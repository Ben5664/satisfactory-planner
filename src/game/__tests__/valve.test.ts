import { describe, it, expect, beforeAll } from 'vitest';
import { simulate } from '../sim';
import { footprint, portPos, ports, route } from '../geometry';
import { flipValve, splitPipe, valveOnRoute } from '../valve';
import { CATALOG } from '../catalog';
import { doc } from '../../model/doc';
import { factoryResult } from '../calc';
import { suggestFixes } from '../../ui/fixes';
import type { EdgeEntity, NodeEntity } from '../../model/types';

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  g.localStorage = { getItem: () => null, setItem: () => {} };
});

let seq = 0;
const node = (p: Partial<NodeEntity>): NodeEntity => ({ id: `n${seq++}`, type: 'node', factoryId: 'F', v: 1, kind: 'machine', clock: 1, sloops: 0, x: 0, y: 0, ...p } as NodeEntity);
const edge = (from: NodeEntity, fp: number, to: NodeEntity, tp: number, tier = 2): EdgeEntity => ({ id: `e${seq++}`, type: 'edge', factoryId: 'F', v: 1, from: from.id, to: to.id, fp, tp, tier });
const run = (nodes: NodeEntity[], edges: EdgeEntity[]) =>
  simulate(new Map(nodes.map((n) => [n.id, n])), new Map(edges.map((e) => [e.id, e])), { blockOut: true, extIn: false });
const W = 'Desc_Water_C';
const src = (rate: number, p: Partial<NodeEntity> = {}) => node({ kind: 'source', item: W, rate, ...p });
const sink = (p: Partial<NodeEntity> = {}) => node({ kind: 'sink', item: W, ...p });
const valve = (limit?: number, p: Partial<NodeEntity> = {}) => node({ kind: 'valve', limit, ...p });
const junc = (p: Partial<NodeEntity> = {}) => node({ kind: 'pjunc', ...p });
const into = (r: ReturnType<typeof run>, n: NodeEntity) => r.nodes.get(n.id)?.in[W] || 0;

describe('Ventil', () => {
  it('2 × 2 m, ein Eingang, ein Ausgang, ab Stufe 5', () => {
    const v = valve();
    expect(footprint(v)).toEqual([2, 2]);
    expect(ports(v).map((p) => [p.out, p.fluid, !!p.bi])).toEqual([[false, true, false], [true, true, false]]);
    expect(CATALOG.find((c) => c.key === 'valve')?.u).toBe(5);
  });

  it.each([[undefined, 200], [600, 200], [120, 120], [0, 0]])('Grenze %s lässt von 200 m³/min %i durch', (limit, want) => {
    const s = src(200), v = valve(limit), a = sink();
    const r = run([s, v, a], [edge(s, 0, v, 0), edge(v, 1, a, 0)]);
    expect(into(r, a)).toBeCloseTo(want, 6);
    expect(r.nodes.get(s.id)!.out[W] || 0).toBeCloseTo(want, 6);
  });

  it('gedrosselter Abzweig: der Rest geht an den anderen Ausgang der Kreuzung', () => {
    const s = src(300), j = junc(), v = valve(50), a = sink(), b = sink();
    const r = run([s, j, v, a, b], [edge(s, 0, j, 0), edge(j, 1, v, 0), edge(v, 1, a, 0), edge(j, 2, b, 0)]);
    expect(into(r, a)).toBeCloseTo(50, 6);
    expect(into(r, b)).toBeCloseTo(250, 6);
  });

  it('offenes Ventil vor einer Maschine ändert den Verteiler-Strang nicht', () => {
    const build = (withValve: boolean) => {
      const s = src(100), j = junc(), g = node({ kind: 'generator', building: 'Desc_GeneratorCoal_C', item: 'Desc_Coal_C' });
      const c = node({ kind: 'source', item: 'Desc_Coal_C', rate: 60 }), b = sink(), v = valve();
      const pipes = withValve ? [edge(j, 1, v, 0), edge(v, 1, g, 1)] : [edge(j, 1, g, 1)];
      return [run([s, j, g, c, b, ...(withValve ? [v] : [])], [edge(s, 0, j, 0), edge(c, 0, g, 0, 6), ...pipes, edge(j, 2, b, 0)]), g, b] as const;
    };
    const [r0, g0, b0] = build(false), [r1, g1, b1] = build(true);
    expect(r0.nodes.get(g0.id)!.eff).toBeCloseTo(1, 6);
    expect(r1.nodes.get(g1.id)!.eff).toBeCloseTo(1, 6);
    expect(into(r1, b1)).toBeCloseTo(into(r0, b0), 6);
  });

  it('lässt nichts zurück: Rohre zwischen Kreuzungen drehen sich, ein Ventil dazwischen sperrt', () => {
    // Zulauf rechts, Abnehmer links; gezeichnet von links nach rechts
    const s = src(100), l = junc(), r = junc(), a = sink();
    expect(into(run([s, l, r, a], [edge(s, 0, r, 1), edge(l, 0, a, 0), edge(l, 1, r, 0)]), a)).toBeCloseTo(100, 6);
    const v = valve();
    expect(into(run([s, l, r, a, v], [edge(s, 0, r, 1), edge(l, 0, a, 0), edge(l, 1, v, 0), edge(v, 1, r, 0)]), a)).toBeCloseTo(0, 6);
    expect(into(run([s, l, r, a, v], [edge(s, 0, r, 1), edge(l, 0, a, 0), edge(r, 0, v, 0), edge(v, 1, l, 1)]), a)).toBeCloseTo(100, 6);
  });

  it('Rohre hinter einem Ventil im Netz werden weiter richtig ausgerichtet', () => {
    // Zulauf → J1 → Ventil → J2 – J3 (falsch herum gezeichnet) → Abnehmer
    const s = src(200), j1 = junc(), j2 = junc(), j3 = junc(), v = valve(80), a = sink(), b = sink();
    const back = edge(j3, 0, j2, 1);
    const r = run([s, j1, j2, j3, v, a, b], [edge(s, 0, j1, 0), edge(j1, 1, v, 0), edge(v, 1, j2, 0), back, edge(j3, 1, a, 0), edge(j1, 2, b, 0)]);
    expect(r.edges.get(back.id)!.rev).toBe(true);
    expect(into(r, a)).toBeCloseTo(80, 5);
    expect(into(r, b)).toBeCloseTo(120, 5);
  });
});

describe('Ventil auf ein Rohr setzen', () => {
  const xs = (pts: number[]) => pts.filter((_, i) => i % 2 === 0), ys = (pts: number[]) => pts.filter((_, i) => i % 2 === 1);
  /** Liegt jeder Punkt des neuen Verlaufs auf dem alten? */
  const onOld = (old: number[], pts: number[]) => {
    for (let i = 0; i < pts.length; i += 2) {
      let ok = false;
      for (let k = 2; k < old.length; k += 2) {
        const [x0, y0, x1, y1] = [old[k - 2], old[k - 1], old[k], old[k + 1]];
        if (pts[i] >= Math.min(x0, x1) - 1e-6 && pts[i] <= Math.max(x0, x1) + 1e-6 && pts[i + 1] >= Math.min(y0, y1) - 1e-6 && pts[i + 1] <= Math.max(y0, y1) + 1e-6) ok = true;
      }
      if (!ok) return false;
    }
    return true;
  };

  it.each([[10, 2], [31, 20], [50, 42]])('teilt ein Rohr mit verschobener Mitte bei (%i, %i), Verlauf bleibt', (wx, wy) => {
    const a = src(100), b = sink({ x: 60, y: 40 });
    const e = { ...edge(a, 0, b, 0), mid: -1 };
    const old = route(portPos(a, 0), portPos(b, 0), -1).pts;
    const pos = valveOnRoute(old, wx, wy)!;
    const v = valve(60, pos);
    const [e1, e2] = splitPipe(e, a, b, v, 'neu');
    expect([e1.id, e1.from, e1.to, e2.id, e2.from, e2.to]).toEqual([e.id, a.id, v.id, 'neu', v.id, b.id]);
    expect([e1.tier, e2.tier]).toEqual([2, 2]);
    expect(onOld(old, route(portPos(a, 0), portPos(v, 0), e1.mid || 0).pts)).toBe(true);
    expect(onOld(old, route(portPos(v, 1), portPos(b, 0), e2.mid || 0).pts)).toBe(true);
    expect(into(run([a, b, v], [e1, e2]), b)).toBeCloseTo(60, 6);
  });

  it.each([0, 1, 2, 3])('dreht sich in Fließrichtung (Rohr in Richtung %i)', (rot) => {
    const [dx, dy] = [[1, 0], [0, 1], [-1, 0], [0, -1]][rot];
    const pts = [0, 0, dx * 20, dy * 20];
    expect(valveOnRoute(pts, dx * 9, dy * 9)!.rot).toBe(rot);
    expect(valveOnRoute(pts, dx * 9, dy * 9, true)!.rot).toBe((rot + 2) % 4);
  });

  it('Rohr, das entgegen der gezeichneten Richtung fließt: Ventil folgt dem Fluss', () => {
    const s = src(100, { x: 60, rot: 2 }), l = junc({ x: 10 }), r = junc({ x: 40 }), a = sink({ x: -10, rot: 2 });
    const e = edge(l, 1, r, 0), rest = [edge(s, 0, r, 1), edge(l, 0, a, 0)];
    expect(run([s, l, r, a], [e, ...rest]).edges.get(e.id)!.rev).toBe(true);
    const pos = valveOnRoute(route(portPos(l, 1), portPos(r, 0)).pts, 25, 2, true)!;
    const v = valve(70, pos);
    const sp = splitPipe(e, l, r, v, 'neu', true);
    const pts = sp.flatMap((q) => { const m = new Map([l, r, v].map((n) => [n.id, n])); return route(portPos(m.get(q.from)!, q.fp!), portPos(m.get(q.to)!, q.tp!), q.mid || 0).pts; });
    expect(Math.min(...xs(pts))).toBe(14);
    expect(Math.max(...xs(pts))).toBe(40);
    expect(new Set(ys(pts))).toEqual(new Set([2]));
    expect(into(run([s, l, r, a, v], [...sp, ...rest]), a)).toBeCloseTo(70, 6);
    // Umgedreht sperrt es
    const m = new Map([s, l, r, a, v].map((n) => [n.id, n]));
    const f = flipValve(v, sp, (id) => m.get(id))!;
    expect(portPos(f.node, 0).x).toBe(portPos(v, 1).x);
    expect(into(run([s, l, r, a, f.node], [...f.edges, ...rest]), a)).toBeCloseTo(0, 6);
  });

  it('umdrehen geht nicht, wenn eine Maschine oder Zulieferung dranhängt', () => {
    const s = src(100), v = valve(), j = junc();
    const m = new Map([s, v, j].map((n) => [n.id, n]));
    expect(flipValve(v, [edge(s, 0, v, 0), edge(v, 1, j, 0)], (id) => m.get(id))).toBeNull();
  });
});

it('Lösungsvorschlag: gedrosseltes Ventil weiter öffnen', () => {
  const s = src(200), v = valve(20);
  const g = node({ kind: 'generator', building: 'Desc_GeneratorCoal_C', item: 'Desc_Coal_C' }), c = node({ kind: 'source', item: 'Desc_Coal_C', rate: 60 });
  doc.load([{ id: 'F', type: 'factory', name: 'F', v: 1 }, s, v, g, c, edge(s, 0, v, 0), edge(v, 1, g, 1), edge(c, 0, g, 0, 6)]);
  const is = factoryResult(doc, 'F').issues.find((i) => i.kind === 'starved' && i.item === W)!;
  const f = suggestFixes('F', is)[0];
  f.apply!();
  expect(doc.get<NodeEntity>(v.id)!.limit).toBe(45);
  expect(factoryResult(doc, 'F').nodes.get(g.id)!.eff).toBeCloseTo(1, 6);
});
