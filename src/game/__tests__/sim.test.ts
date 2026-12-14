import { describe, it, expect } from 'vitest';
import { simulate, fairShare } from '../sim';
import type { EdgeEntity, NodeEntity } from '../../model/types';

let seq = 0;
const node = (p: Partial<NodeEntity>): NodeEntity => ({ id: p.id || `n${seq++}`, type: 'node', factoryId: 'f', v: 0, kind: 'machine', clock: 1, sloops: 0, x: 0, y: 0, ...p } as NodeEntity);
const edge = (from: NodeEntity, fp: number, to: NodeEntity, tp: number, tier = 6): EdgeEntity => ({ id: `e${seq++}`, type: 'edge', factoryId: 'f', v: 0, from: from.id, to: to.id, fp, tp, tier });
const run = (nodes: NodeEntity[], edges: EdgeEntity[], blockOut = true) =>
  simulate(new Map(nodes.map((n) => [n.id, n])), new Map(edges.map((e) => [e.id, e])), { blockOut, extIn: false });

const ORE = 'Desc_OreIron_C';
const smelter = () => node({ kind: 'machine', recipe: 'Recipe_IngotIron_C' });
const sink = () => node({ kind: 'sink' });

describe('fairShare', () => {
  it('teilt gleichmäßig mit Überlauf', () => {
    expect(fairShare(60, [60])).toBe(30);
    expect(fairShare(60, [10])).toBe(50);
    expect(fairShare(60, [10, 30])).toBe(25);
    expect(fairShare(60, [])).toBe(60);
  });
});

describe('Simulation', () => {
  it('Miner → Schmelzofen → Konstruktor: Rückstau am Miner', () => {
    const m = node({ kind: 'extractor', building: 'Desc_MinerMk1_C', item: ORE, purity: 'normal' });
    const s = smelter();
    const c = node({ kind: 'machine', recipe: 'Recipe_IronPlate_C' });
    const out = sink();
    const r = run([m, s, c, out], [edge(m, 0, s, 0, 1), edge(s, 1, c, 0, 1), edge(c, 1, out, 0, 1)]);
    expect(r.nodes.get(s.id)!.eff).toBeCloseTo(1, 4);
    expect(r.nodes.get(c.id)!.eff).toBeCloseTo(1, 4);
    expect(r.nodes.get(m.id)!.eff).toBeCloseTo(0.5, 4);
    expect(r.nodes.get(m.id)!.issues[0].kind).toBe('blocked');
    expect(r.nodes.get(out.id)!.in['Desc_IronPlate_C']).toBeCloseTo(20, 4);
  });

  it('Splitter verteilt gleichmäßig, Band begrenzt', () => {
    const src = node({ kind: 'source', item: ORE, rate: 0 });
    const sp = node({ kind: 'splitter' });
    const a = smelter(), b = smelter(), c = smelter();
    const sinks = [sink(), sink(), sink()];
    const es = [edge(src, 0, sp, 0, 1), edge(sp, 1, a, 0, 1), edge(sp, 2, b, 0, 1), edge(sp, 3, c, 0, 1),
      edge(a, 1, sinks[0], 0, 1), edge(b, 1, sinks[1], 0, 1), edge(c, 1, sinks[2], 0, 1)];
    const r = run([src, sp, a, b, c, ...sinks], es);
    for (const x of [a, b, c]) expect(r.nodes.get(x.id)!.eff).toBeCloseTo(2 / 3, 3);
    expect(r.edges.get(es[0].id)!.limit).toBe(true);
    expect(r.nodes.get(a.id)!.issues[0].kind).toBe('starved');
  });

  it('Splitter mit Überlauf: zwei Abnehmer bekommen genug', () => {
    const src = node({ kind: 'source', item: ORE, rate: 60 });
    const sp = node({ kind: 'splitter' });
    const a = smelter(), b = smelter();
    const s1 = sink(), s2 = sink();
    const r = run([src, sp, a, b, s1, s2], [edge(src, 0, sp, 0), edge(sp, 1, a, 0), edge(sp, 2, b, 0), edge(a, 1, s1, 0), edge(b, 1, s2, 0)]);
    expect(r.nodes.get(a.id)!.eff).toBeCloseTo(1, 4);
    expect(r.nodes.get(b.id)!.eff).toBeCloseTo(1, 4);
  });

  it('Merger nimmt fair auf', () => {
    const s1 = node({ kind: 'source', item: ORE, rate: 20 });
    const s2 = node({ kind: 'source', item: ORE, rate: 20 });
    const mg = node({ kind: 'merger' });
    const a = smelter(), out = sink();
    const r = run([s1, s2, mg, a, out], [edge(s1, 0, mg, 0), edge(s2, 0, mg, 1), edge(mg, 3, a, 0), edge(a, 1, out, 0)]);
    expect(r.nodes.get(a.id)!.eff).toBeCloseTo(1, 4);
    expect(r.nodes.get(s1.id)!.out[ORE]).toBeCloseTo(15, 4);
  });

  it('Unverbundener Ausgang staut', () => {
    const src = node({ kind: 'source', item: ORE, rate: 30 });
    const a = smelter();
    const r = run([src, a], [edge(src, 0, a, 0)]);
    expect(r.nodes.get(a.id)!.eff).toBe(0);
    expect(r.nodes.get(a.id)!.issues[0].kind).toBe('unconnectedOut');
    const r2 = run([src, a], [edge(src, 0, a, 0)], false);
    expect(r2.nodes.get(a.id)!.eff).toBeCloseTo(1, 4);
  });

  it('Falsches Item blockiert das Band', () => {
    const src = node({ kind: 'source', item: 'Desc_OreCopper_C', rate: 30 });
    const a = smelter(), out = sink();
    const r = run([src, a, out], [edge(src, 0, a, 0), edge(a, 1, out, 0)]);
    expect(r.nodes.get(a.id)!.eff).toBe(0);
    expect(r.nodes.get(a.id)!.issues.some((i) => i.kind === 'wrongItem')).toBe(true);
  });

  it('Kreislauf konvergiert', () => {
    const src = node({ kind: 'source', item: ORE, rate: 60 });
    const mg = node({ kind: 'merger' });
    const sp = node({ kind: 'splitter' });
    const a = smelter(), out = sink();
    const r = run([src, mg, sp, a, out], [edge(src, 0, mg, 0), edge(mg, 3, sp, 0), edge(sp, 1, a, 0), edge(sp, 2, mg, 1), edge(a, 1, out, 0)]);
    expect(r.nodes.get(a.id)!.eff).toBeCloseTo(1, 3);
    expect(r.iterations).toBeLessThan(400);
  });

  it('Kohlegenerator braucht Kohle und Wasser', () => {
    const coal = node({ kind: 'source', item: 'Desc_Coal_C', rate: 15 });
    const water = node({ kind: 'source', item: 'Desc_Water_C', rate: 45 });
    const g = node({ kind: 'generator', building: 'Desc_GeneratorCoal_C', item: 'Desc_Coal_C' });
    const r = run([coal, water, g], [edge(coal, 0, g, 0), edge(water, 0, g, 1, 1)]);
    expect(r.nodes.get(g.id)!.gen).toBeCloseTo(75, 3);
  });
});
