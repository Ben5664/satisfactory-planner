import { describe, it, expect } from 'vitest';
import { simulate } from '../sim';
import { connectDir, ports, footprint, JUNCTION_T } from '../geometry';
import type { EdgeEntity, NodeEntity } from '../../model/types';

let seq = 0;
const node = (p: Partial<NodeEntity>): NodeEntity => ({ id: p.id || `n${seq++}`, type: 'node', factoryId: 'f', v: 0, kind: 'machine', clock: 1, sloops: 0, x: 0, y: 0, ...p } as NodeEntity);
const edge = (from: NodeEntity, fp: number, to: NodeEntity, tp: number, tier = 2): EdgeEntity => ({ id: `e${seq++}`, type: 'edge', factoryId: 'f', v: 0, from: from.id, to: to.id, fp, tp, tier });
const run = (nodes: NodeEntity[], edges: EdgeEntity[]) =>
  simulate(new Map(nodes.map((n) => [n.id, n])), new Map(edges.map((e) => [e.id, e])), { blockOut: true, extIn: false });
const W = 'Desc_Water_C';
const src = (rate: number) => node({ kind: 'source', item: W, rate });
const sink = () => node({ kind: 'sink', item: W });
const flowInto = (r: ReturnType<typeof run>, n: NodeEntity) => r.nodes.get(n.id)?.in[W] || 0;

describe('Pipeline-Kreuzung wie im Spiel', () => {
  it('Kreuz 4 × 4 m mit 4 Anschlüssen, T 4 × 3 m mit 3 – alle in beide Richtungen', () => {
    const x = node({ kind: 'pjunc' }), t = node({ kind: 'pjunc', building: JUNCTION_T });
    expect(footprint(x)).toEqual([4, 4]);
    expect(footprint(t)).toEqual([4, 3]);
    expect(ports(x).length).toBe(4);
    expect(ports(t).length).toBe(3);
    expect([...ports(x), ...ports(t)].every((p) => p.bi && p.fluid)).toBe(true);
  });

  it('Richtung neuer Rohre richtet sich nach dem Gegenüber', () => {
    const j = ports(node({ kind: 'pjunc' }))[2];
    const machineIn = { out: false, fluid: true, side: 0 as const, t: 0.5 }, machineOut = { ...machineIn, out: true };
    expect(connectDir(j, machineIn)).toBe(1); // Kreuzung → Maschineneingang
    expect(connectDir(j, machineOut)).toBe(-1); // Maschinenausgang → Kreuzung
    expect(connectDir(machineOut, j)).toBe(1);
    expect(connectDir(j, j)).toBe(1); // Kreuzung → Kreuzung: in Zieh-Richtung
    expect(connectDir(j, { ...machineIn, fluid: false })).toBe(0); // kein Band an ein Rohr
  });

  it('beliebige Anschlüsse als Eingang: 1 rein, 3 raus verteilt gleichmäßig', () => {
    const s = src(90), j = node({ kind: 'pjunc' }), a = sink(), b = sink(), c = sink();
    // Zulauf absichtlich an der Seite (Anschluss 3), Abläufe vorne, hinten, links
    const r = run([s, j, a, b, c], [edge(s, 0, j, 3), edge(j, 0, a, 0), edge(j, 1, b, 0), edge(j, 2, c, 0)]);
    expect(r.issues.filter((i) => i.kind === 'portType')).toEqual([]);
    for (const k of [a, b, c]) expect(flowInto(r, k)).toBeCloseTo(30, 6);
  });

  it('3 rein, 1 raus führt zusammen', () => {
    const s1 = src(30), s2 = src(20), s3 = src(10), j = node({ kind: 'pjunc' }), a = sink();
    const r = run([s1, s2, s3, j, a], [edge(s1, 0, j, 1), edge(s2, 0, j, 2), edge(s3, 0, j, 3), edge(j, 0, a, 0)]);
    expect(flowInto(r, a)).toBeCloseTo(60, 6);
  });

  it('2 rein, 2 raus und T-Kreuzung', () => {
    const s1 = src(100), s2 = src(50), j = node({ kind: 'pjunc' }), a = sink(), b = sink();
    const r = run([s1, s2, j, a, b], [edge(s1, 0, j, 0), edge(s2, 0, j, 2), edge(j, 1, a, 0), edge(j, 3, b, 0)]);
    expect(flowInto(r, a) + flowInto(r, b)).toBeCloseTo(150, 6);
    expect(flowInto(r, a)).toBeCloseTo(75, 6);
    const s = src(60), t = node({ kind: 'pjunc', building: JUNCTION_T }), c = sink(), d = sink();
    const r2 = run([s, t, c, d], [edge(s, 0, t, 2), edge(t, 0, c, 0), edge(t, 1, d, 0)]);
    expect(flowInto(r2, c)).toBeCloseTo(30, 6);
    expect(flowInto(r2, d)).toBeCloseTo(30, 6);
  });

  it('alte Kreuzungen (verteilen/zusammenführen) nehmen jetzt auch beide Richtungen an', () => {
    const s = src(40), j = node({ kind: 'pmerge' }), a = sink(), b = sink();
    // früher war Anschluss 3 der einzige Ausgang – jetzt darf auch Anschluss 1 abgeben
    const r = run([s, j, a, b], [edge(s, 0, j, 0), edge(j, 1, a, 0), edge(j, 3, b, 0)]);
    expect(r.issues.filter((i) => i.kind === 'portType')).toEqual([]);
    expect(flowInto(r, a) + flowInto(r, b)).toBeCloseTo(40, 6);
  });
});
