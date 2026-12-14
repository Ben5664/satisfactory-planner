import { describe, it, expect } from 'vitest';
import { simulate } from '../sim';
import { extractRate } from '../data';
import type { EdgeEntity, NodeEntity } from '../../model/types';

let seq = 0;
const node = (p: Partial<NodeEntity>): NodeEntity => ({ id: p.id || `n${seq++}`, type: 'node', factoryId: 'f', v: 0, kind: 'machine', clock: 1, sloops: 0, x: 0, y: 0, ...p } as NodeEntity);
const edge = (from: NodeEntity, fp: number, to: NodeEntity, tp: number, tier = 2): EdgeEntity => ({ id: `e${seq++}`, type: 'edge', factoryId: 'f', v: 0, from: from.id, to: to.id, fp, tp, tier });

/** Kohlekraftwerk wie im Spiel: 1 Miner Mk.2 (normal, 120/min) → 8 Kohlegeneratoren, Wasser über Pipeline-Kreuzungen. */
function coalPlant(waters: number, pipeTier: number, rightWaters = 0) {
  const m = node({ id: 'miner', kind: 'extractor', building: 'Desc_MinerMk2_C', item: 'Desc_Coal_C', purity: 'normal' });
  const gens = Array.from({ length: 8 }, () => node({ kind: 'generator', building: 'Desc_GeneratorCoal_C', item: 'Desc_Coal_C' }));
  const ws = Array.from({ length: waters }, () => node({ kind: 'extractor', building: 'Desc_WaterPump_C', item: 'Desc_Water_C' }));
  const wm = node({ kind: 'pjunc' });
  const nodes = [m, wm, ...gens, ...ws];
  const E: EdgeEntity[] = ws.map((w, i) => edge(w, 0, wm, [0, 2, 3][i], pipeTier));
  let coal: [NodeEntity, number] = [m, 0], water: [NodeEntity, number] = [wm, 1];
  gens.forEach((g, i) => {
    if (i === gens.length - 1) { E.push(edge(coal[0], coal[1], g, 0), edge(water[0], water[1], g, 1, pipeTier)); return; }
    const s = node({ kind: 'splitter' }), j = node({ kind: 'pjunc' });
    nodes.push(s, j);
    E.push(edge(coal[0], coal[1], s, 0), edge(s, 2, g, 0), edge(water[0], water[1], j, 0, pipeTier), edge(j, 2, g, 1, pipeTier));
    coal = [s, 1]; water = [j, 1];
  });
  // Wasser auch vom anderen Ende: Rohre zwischen den Kreuzungen sind trotzdem alle von links nach rechts gezeichnet
  if (rightWaters) {
    const last = node({ kind: 'pjunc' });
    nodes.push(last);
    const g = gens[gens.length - 1];
    const k = E.findIndex((e) => e.to === g.id && e.tp === 1);
    E[k] = edge(water[0], water[1], last, 0, pipeTier);
    E.push(edge(last, 2, g, 1, pipeTier));
    for (let i = 0; i < rightWaters; i++) { const w = node({ kind: 'extractor', building: 'Desc_WaterPump_C', item: 'Desc_Water_C' }); nodes.push(w); E.push(edge(w, 0, last, [1, 3][i], pipeTier)); }
  }
  const r = simulate(new Map(nodes.map((n) => [n.id, n])), new Map(E.map((e) => [e.id, e])), { blockOut: true, extIn: false });
  const mw = [...r.nodes.values()].reduce((s, x) => s + (x.gen || 0), 0);
  return { r, gens, coal: r.nodes.get('miner')!.out['Desc_Coal_C'] || 0, mw };
}

describe('Zahlen wie im Spiel', () => {
  it('Förderraten: Miner Mk.1/2/3 je Reinheit, Wasser- und Ölpumpe', () => {
    expect([extractRate('Desc_MinerMk1_C', 'impure'), extractRate('Desc_MinerMk1_C', 'normal'), extractRate('Desc_MinerMk1_C', 'pure')]).toEqual([30, 60, 120]);
    expect([extractRate('Desc_MinerMk2_C', 'impure'), extractRate('Desc_MinerMk2_C', 'normal'), extractRate('Desc_MinerMk2_C', 'pure')]).toEqual([60, 120, 240]);
    expect([extractRate('Desc_MinerMk3_C', 'impure'), extractRate('Desc_MinerMk3_C', 'normal'), extractRate('Desc_MinerMk3_C', 'pure')]).toEqual([120, 240, 480]);
    expect(extractRate('Desc_WaterPump_C', 'pure')).toBe(120);
    expect(extractRate('Desc_OilPump_C', 'normal')).toBe(120);
    expect(extractRate('Desc_MinerMk1_C', 'normal', 2.5)).toBe(150);
  });

  it('8 Kohlegeneratoren an 120 Kohle und 3 Wasserextraktoren (Rohr Mk.2): 600 MW', () => {
    const { coal, mw, r } = coalPlant(3, 2);
    expect(coal).toBeCloseTo(120, 6);
    expect(mw).toBeCloseTo(600, 6);
    expect(r.issues.length).toBe(0);
  });

  it('zu wenig Wasser: Miner staut auf 80/min zurück, Ursache ist das Wasser, nicht die Kohle', () => {
    const { coal, mw, r, gens } = coalPlant(2, 2);
    expect(coal).toBeCloseTo(80, 6);
    expect(mw).toBeCloseTo(400, 6);
    const starved = gens.flatMap((g) => r.nodes.get(g.id)!.issues).filter((i) => i.kind === 'starved');
    expect(starved.length).toBeGreaterThan(0);
    expect(starved.every((i) => i.item === 'Desc_Water_C')).toBe(true);
  });

  it('von zwei Seiten gespeist reicht Rohr Mk.1 (wie im Spiel), auch wenn alle Rohre in eine Richtung gezeichnet sind', () => {
    const { coal, mw, r } = coalPlant(2, 1, 1);
    expect(coal).toBeCloseTo(120, 6);
    expect(mw).toBeCloseTo(600, 6);
    expect(r.issues.length).toBe(0);
    expect([...r.edges.values()].some((e) => e.rev)).toBe(true);
    expect(Math.max(...[...r.edges.values()].filter((e) => e.fluid).map((e) => e.flow))).toBeLessThanOrEqual(300 + 1e-6);
  });

  it('Rohr Mk.1 (300 m³/min) reicht nicht für 8 Generatoren (360 m³/min)', () => {
    const { coal, r } = coalPlant(3, 1);
    expect(coal).toBeCloseTo(100, 6);
    expect(r.issues.some((i) => i.kind === 'beltLimit')).toBe(true);
  });
});
