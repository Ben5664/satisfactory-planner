import { describe, it, expect } from 'vitest';
import { Belt, LiveSim, Pipe, MAX_STEP, PIPE_VOLUME, SPACING } from '../live';
import { BELTS } from '../data';
import { simulate } from '../sim';
import { solvePlan } from '../solver';
import { buildFromPlan } from '../layout';
import type { EdgeEntity, NodeEntity } from '../../model/types';

let seq = 0;
const node = (p: Partial<NodeEntity>): NodeEntity => ({ id: p.id || `n${seq++}`, type: 'node', factoryId: 'f', v: 0, kind: 'machine', clock: 1, sloops: 0, x: 0, y: 0, ...p } as NodeEntity);
const edge = (from: NodeEntity, fp: number, to: NodeEntity, tp: number, tier = 6): EdgeEntity => ({ id: `e${seq++}`, type: 'edge', factoryId: 'f', v: 0, from: from.id, to: to.id, fp, tp, tier });
const map = <T extends { id: string }>(l: T[]) => new Map(l.map((x) => [x.id, x]));
const opt = { blockOut: true, extIn: false };
const start = (nodes: NodeEntity[], edges: EdgeEntity[], prev?: LiveSim, o: Partial<ConstructorParameters<typeof LiveSim>[2]> = {}) => new LiveSim(map(nodes), map(edges), { ...opt, ...o }, prev);
const items = (l?: Belt | Pipe) => { const r: string[] = []; (l as Belt).each((it) => r.push(it)); return r; };

const ORE = 'Desc_OreIron_C', INGOT = 'Desc_IronIngot_C', W = 'Desc_Water_C';
const miner = (p: Partial<NodeEntity> = {}) => node({ kind: 'extractor', building: 'Desc_MinerMk1_C', item: ORE, purity: 'normal', ...p });
const smelter = (p: Partial<NodeEntity> = {}) => node({ kind: 'machine', recipe: 'Recipe_IngotIron_C', x: 40, ...p });
const sink = (p: Partial<NodeEntity> = {}) => node({ kind: 'sink', x: 80, ...p });

describe('Band mit einzelnen Teilen', () => {
  it.each(BELTS)('trägt %i Teile pro Minute, egal wie grob der Zeitschritt ist', (rate) => {
    const b = new Belt(37.3, rate);
    let out = 0;
    const secs = 120;
    for (let s = 0; s < secs / MAX_STEP; s++) {
      b.advance(MAX_STEP);
      while (b.front) { b.pop(); if (s * MAX_STEP >= 60) out++; }
      while (b.accepts) b.push('x', MAX_STEP);
    }
    expect(Math.abs(out - rate)).toBeLessThanOrEqual(1);
  });

  it('staut sich voll, mit 1,2 m je Teil', () => {
    const b = new Belt(24, 60);
    for (let s = 0; s < 2000; s++) { b.advance(MAX_STEP); while (b.accepts) b.push('x', MAX_STEP); }
    expect(b.full).toBe(true);
    expect(b.count).toBe(24 / SPACING + 1);
    const pos: number[] = [];
    b.each((_, p) => pos.push(p * b.len));
    expect(pos[0]).toBeCloseTo(24, 5);
    for (let i = 1; i < pos.length; i++) expect(pos[i - 1] - pos[i]).toBeCloseTo(SPACING, 5);
  });
});

describe('Zeitablauf: Rückstau wie im Spiel', () => {
  it('Miner ohne Abnehmer: Band läuft voll, dann der Miner, dann steht alles', () => {
    const m = miner(), c = node({ kind: 'machine', building: 'Desc_SmelterMk1_C', x: 40 }); // kein Rezept
    const e = edge(m, 0, c, 0, 1);
    const s = start([m, c], [e]);
    s.run(5);
    const early = s.lane(e.id) as Belt;
    expect(early.count).toBeGreaterThan(0);
    expect(early.full).toBe(false);
    s.run(600); s.snapshot();
    expect(early.full).toBe(true);
    expect(s.stalled(e.id)).toBe(true);
    expect(s.nodeLive(m.id)).toMatchObject({ state: 'full', why: ORE });
    expect(s.nodeLive(m.id)!.out[0].amount).toBeCloseTo(100, 5);
    expect(s.nodeLive(c.id)!.state).toBe('off');
    s.run(60);
    const r = s.snapshot();
    expect(r.nodes.get(m.id)!.eff).toBe(0);
    expect(r.edges.get(e.id)!.flow).toBe(0);
  });

  it('nichts geht verloren und nichts entsteht aus dem Nichts', () => {
    const m = miner(), f = smelter(), o = sink();
    const e1 = edge(m, 0, f, 0, 1), e2 = edge(f, 1, o, 0, 1);
    const s = start([m, f, o], [e1, e2]);
    s.run(300);
    const a = s.nodeLive(m.id)!, b = s.nodeLive(f.id)!;
    const mined = a.out[0].amount + (s.lane(e1.id) as Belt).count + b.in[0].amount;
    const made = b.out[0].amount + (s.lane(e2.id) as Belt).count + s.nodeLive(o.id)!.got;
    const running = b.progress > 0 ? 1 : 0;
    // Der Miner stand nie, also ist genau eine Rate × Zeit gefördert worden
    expect(mined + made + running).toBeCloseTo(300, 0);
  });

  it('volle Maschine: Eingang ein Stapel, Ausgang ein Stapel, Grund ist das nicht abgenommene Item', () => {
    const m = miner({ building: 'Desc_MinerMk3_C' }), f = smelter();
    const s = start([m, f], [edge(m, 0, f, 0)]);
    s.run(1200); s.snapshot();
    const l = s.nodeLive(f.id)!;
    expect(l).toMatchObject({ state: 'full', why: INGOT });
    expect(l.out[0]).toMatchObject({ item: INGOT, amount: 100, cap: 100 });
    expect(l.in[0].amount).toBe(100);
  });

  it('falsches Item blockiert das Band', () => {
    const m = miner({ item: 'Desc_Coal_C' }), f = smelter();
    const e = edge(m, 0, f, 0, 1);
    const s = start([m, f], [e]);
    s.run(120);
    expect(s.snapshot().edges.get(e.id)!.bad).toBe('Desc_Coal_C');
    expect(s.nodeLive(f.id)).toMatchObject({ state: 'wait', why: ORE });
  });

  it('Lagercontainer füllt sich und staut danach', () => {
    const src = node({ kind: 'source', item: ORE, rate: 0 }), box = node({ kind: 'storage', building: 'Desc_StorageContainerMk1_C', x: 20 });
    const e = edge(src, 0, box, 0);
    const s = start([src, box], [e]);
    s.run(60);
    expect(s.nodeLive(box.id)!.fill!).toBeGreaterThan(0.4);
    expect(s.nodeLive(box.id)!.fill!).toBeLessThan(0.6);
    s.run(120);
    expect(s.nodeLive(box.id)!.store).toEqual([{ item: ORE, amount: 2400, cap: 2400 }]);
    expect((s.lane(e.id) as Belt).full).toBe(true);
  });

  it('Kette aus Lagercontainern: der letzte wird zuerst voll, danach steht der Miner', () => {
    const m = miner({ building: 'Desc_MinerMk3_C', purity: 'pure', clock: 2.5 });
    const box = [40, 60, 80].map((x) => node({ kind: 'storage', building: 'Desc_StorageContainerMk1_C', x }));
    const es = [edge(m, 0, box[0], 0), edge(box[0], 1, box[1], 0), edge(box[1], 1, box[2], 0)];
    const s = start([m, ...box], es);
    s.run(180);
    expect(s.stores().full).toEqual([box[2].id]);
    expect(s.nodeLive(box[2].id)).toMatchObject({ full: true });
    expect(s.nodeLive(box[2].id)!.fullIn).toBeUndefined();
    s.run(400); s.snapshot(); s.run(10); s.snapshot();
    expect(s.stores().full.sort()).toEqual(box.map((b) => b.id).sort());
    for (const b of box) expect(s.nodeLive(b.id)!.store[0].amount).toBe(2400);
    expect(s.nodeLive(m.id)).toMatchObject({ state: 'full', why: ORE });
  });

  it('Lagercontainer mit langsamem Abnehmer sammelt nur den Überschuss und sagt, wann er voll ist', () => {
    const m = miner(), box = node({ kind: 'storage', building: 'Desc_StorageContainerMk1_C', x: 40 }), f = smelter({ x: 60 }), z = sink();
    const s = start([m, box, f, z], [edge(m, 0, box, 0), edge(box, 1, f, 0), edge(f, 1, z, 0)]);
    s.run(1200);
    const l = s.nodeLive(box.id)!; // 60/min Erz, die Schmelze braucht 30/min
    const left = l.store[0].cap - l.store[0].amount;
    expect(l.full).toBe(false);
    expect(l.fullIn! * 60).toBeCloseTo(left / 30, -1);
    s.run(l.fullIn! * 3600 + 120);
    expect(s.nodeLive(box.id)!.full).toBe(true);
    s.snapshot();
    expect(s.nodeLive(f.id)!.state).toBe('run');
  });

  it('gemischtes Lager ist voll, wenn für das wartende Teil kein Platz mehr frei ist', () => {
    const a = node({ kind: 'source', item: ORE, rate: 0 }), b = node({ kind: 'source', item: INGOT, rate: 30, y: 20 });
    const g = node({ kind: 'merger', x: 20 }), box = node({ kind: 'storage', building: 'Desc_StorageContainerMk1_C', x: 40 });
    const s = start([a, b, g, box], [edge(a, 0, g, 0), edge(b, 0, g, 1), edge(g, 3, box, 0)]);
    s.run(600);
    const l = s.nodeLive(box.id)!;
    expect(l.store.length).toBe(2);
    expect(l.full).toBe(true);
  });

  it('Rohre laufen voll; die Raffinerie ohne Abnehmer staut bis zur Pumpe', () => {
    const p = node({ kind: 'extractor', building: 'Desc_WaterPump_C', item: W }), j = node({ kind: 'pjunc', x: 40 }), t = node({ kind: 'tank', x: 80 });
    const e1 = edge(p, 0, j, 0, 1), e2 = edge(j, 1, t, 0, 1);
    const s = start([p, j, t], [e1, e2]);
    s.run(10);
    expect((s.lane(e2.id) as Pipe).full).toBe(false);
    s.run(600); s.snapshot();
    expect(s.nodeLive(t.id)!.fill).toBeCloseTo(1, 5);
    const l = s.lane(e1.id) as Pipe;
    expect(l.full).toBe(true);
    expect(l.amount).toBeCloseTo(l.vol, 1);
    expect(l.vol / PIPE_VOLUME).toBeGreaterThan(1);
    expect(s.nodeLive(p.id)).toMatchObject({ state: 'full', why: W });
  });

  it('Ventil drosselt', () => {
    const p = node({ kind: 'source', item: W, rate: 0 }), v = node({ kind: 'valve', x: 20, limit: 45 }), o = sink({ item: W });
    const s = start([p, v, o], [edge(p, 0, v, 0, 1), edge(v, 1, o, 0, 1)]);
    s.run(180);
    expect(s.snapshot().nodes.get(o.id)!.in[W]).toBeCloseTo(45, 1);
  });

  it('Intelligenter Splitter: Überlauf bekommt erst etwas, wenn vorne voll ist', () => {
    const src = node({ kind: 'source', item: ORE, rate: 60 }), sp = node({ kind: 'splitter', building: 'Desc_ConveyorAttachmentSplitterSmart_C', rules: ['any', 'none', 'overflow'], x: 20 });
    const box = node({ kind: 'machine', building: 'Desc_SmelterMk1_C', x: 40 }), over = sink({ y: 20 }), left = sink({ y: -20 });
    const s = start([src, sp, box, over, left], [edge(src, 0, sp, 0, 2), edge(sp, 1, box, 0, 2), edge(sp, 3, over, 0, 2), edge(sp, 2, left, 0, 2)]);
    s.run(10);
    expect(s.nodeLive(over.id)!.got).toBe(0);
    s.run(300);
    expect(s.nodeLive(over.id)!.got).toBeGreaterThan(200);
    expect(s.nodeLive(left.id)!.got).toBe(0);
  });
});

describe('Zeitablauf läuft auf den eingeschwungenen Zustand zu', () => {
  const same = (nodes: NodeEntity[], edges: EdgeEntity[], secs: number, tol = 0.03) => {
    const st = simulate(map(nodes), map(edges), opt);
    const s = start(nodes, edges);
    s.run(secs);
    const r = s.snapshot();
    for (const n of nodes) if (n.kind === 'machine' || n.kind === 'extractor' || n.kind === 'generator') expect(Math.abs(r.nodes.get(n.id)!.eff - st.nodes.get(n.id)!.eff), `${n.kind} ${n.recipe || n.item}`).toBeLessThan(tol);
    return { st, r };
  };

  it('Splitter mit unterschiedlich schnellen Abnehmern', () => {
    const src = node({ kind: 'source', item: ORE, rate: 0 }), sp = node({ kind: 'splitter', x: 20 });
    const a = smelter({ clock: 0.5 }), b = smelter({ y: 20 }), c = smelter({ y: 40, clock: 2 });
    const outs = [a, b, c].map((_, i) => sink({ y: i * 20 }));
    same([src, sp, a, b, c, ...outs], [edge(src, 0, sp, 0, 2), edge(sp, 1, a, 0, 2), edge(sp, 2, b, 0, 2), edge(sp, 3, c, 0, 2), ...[a, b, c].map((n, i) => edge(n, 1, outs[i], 0, 2))], 1500);
  });

  it('Fusionator nimmt von vollen Bändern gleichmäßig', () => {
    const src = node({ kind: 'source', item: ORE, rate: 0 }), src2 = node({ kind: 'source', item: ORE, rate: 0, y: 20 }), mg = node({ kind: 'merger', x: 20 }), o = sink();
    const e1 = edge(src, 0, mg, 0, 6), e2 = edge(src2, 0, mg, 1, 3);
    const s = start([src, src2, mg, o], [e1, e2, edge(mg, 3, o, 0, 5)]);
    s.run(120);
    const r = s.snapshot();
    expect(r.nodes.get(o.id)!.in[ORE]).toBeGreaterThan(775);
    expect(r.edges.get(e2.id)!.flow).toBeGreaterThan(265);
    expect(r.edges.get(e1.id)!.flow).toBeGreaterThan(505);
  });

  // Verteiler-Stränge brauchen wie im Spiel lange, bis die vorderen Maschinen ihren Stapel voll haben
  it.each([
    ['Desc_IronPlateReinforced_C', 10, 5400],
    ['Desc_Computer_C', 5, 7200],
    ['Desc_AluminumIngot_C', 60, 3600], // Wasser-Kreislauf
  ])('automatisch geplante Fabrik für %s läuft aus dem Leerstand auf volle Auslastung hoch', (item, rate, secs) => {
    const targets = [{ item, rate }];
    const plan = solvePlan({ targets, inputs: [], alts: new Set(), objective: 'resources' });
    const { nodes, edges } = buildFromPlan(plan, { factoryId: 'f', lineId: null, maxClock: 1, originX: 0, originY: 0, targets, beltMax: 6, pipeMax: 2 });
    const s = start(nodes, edges);
    const outs = nodes.filter((n) => n.kind === 'sink' && n.item === item);
    const got = () => outs.reduce((q, n) => q + s.nodeLive(n.id)!.got, 0);
    s.run(secs);
    const before = got();
    s.run(600);
    expect((got() - before) / 10).toBeGreaterThan(rate * 0.97);
    const r = s.snapshot();
    for (const n of nodes) if (n.kind === 'machine') expect(r.nodes.get(n.id)!.eff, n.recipe).toBeGreaterThan(0.95);
  }, 60000);
});

describe('Plan während der Simulation ändern', () => {
  it('Teile, Puffer und Zeit bleiben erhalten', () => {
    const m = miner(), f = smelter(), e = edge(m, 0, f, 0, 1);
    const s = start([m, f], [e]);
    s.run(45);
    const before = items(s.lane(e.id));
    const o = sink();
    const s2 = start([m, f, o], [e, edge(f, 1, o, 0, 1)], s);
    expect(s2.time).toBeCloseTo(45, 6);
    expect(items(s2.lane(e.id))).toEqual(before);
    expect(s2.nodeLive(f.id)!.in).toEqual(s.nodeLive(f.id)!.in);
    // Kürzeres Band: nur was noch passt
    const near = { ...f, x: 20 };
    const s3 = start([m, near], [e], s);
    const l3 = s3.lane(e.id) as Belt;
    expect(l3.count).toBeLessThan(before.length);
    s3.run(30);
    expect(s3.nodeLive(f.id)!.in[0].amount + l3.count).toBeGreaterThan(0);
  });
});
