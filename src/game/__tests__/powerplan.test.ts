import { describe, it, expect } from 'vitest';
import { milestonesUpTo } from '../data';
import { solvePlan } from '../solver';
import { buildFromPlan } from '../layout';
import { simulate } from '../sim';
import { powerItem, powerTargets, genRecipe, genRecipeId } from '../power';

const ALL = new Set<string>();

function run(item: string, mw: number, opts: { beltMax?: number; pipeMax?: number; tier?: number; alts?: Set<string> } = {}) {
  const plan = solvePlan({ targets: [{ item, rate: mw }], inputs: [], alts: opts.alts ?? ALL, objective: 'resources', ms: opts.tier === undefined ? undefined : milestonesUpTo(opts.tier) });
  expect(plan.ok, plan.message).toBe(true);
  const { nodes, edges } = buildFromPlan(plan, { factoryId: 'f', lineId: null, maxClock: 1, originX: 0, originY: 0, targets: [{ item, rate: mw }], beltMax: opts.beltMax ?? 6, pipeMax: opts.pipeMax ?? 2, ms: opts.tier === undefined ? undefined : milestonesUpTo(opts.tier) });
  const r = simulate(new Map(nodes.map((n) => [n.id, n])), new Map(edges.map((e) => [e.id, e])), { blockOut: true, extIn: false });
  return { plan, nodes, edges, r };
}

describe('Strom als Planungsziel', () => {
  it('Generator-Rezepte haben die Spielwerte', () => {
    const coal = genRecipe(genRecipeId('Desc_GeneratorCoal_C', 'Desc_Coal_C'))!;
    expect(coal.in).toEqual([['Desc_Coal_C', 15], ['Desc_Water_C', 45]]);
    expect(coal.out[0][1]).toBe(75);
    const fuel = genRecipe(genRecipeId('Desc_GeneratorFuel_C', 'Desc_LiquidFuel_C'))!;
    expect(fuel.in).toEqual([['Desc_LiquidFuel_C', 20]]);
    const nuc = genRecipe(genRecipeId('Desc_GeneratorNuclear_C', 'Desc_NuclearFuelRod_C'))!;
    expect(nuc.in[0][1]).toBeCloseTo(0.2);
    expect(nuc.in[1]).toEqual(['Desc_Water_C', 240]);
    expect(nuc.out[1][0]).toBe('Desc_NuclearWaste_C');
    expect(nuc.out[1][1]).toBeCloseTo(10);
    // keine Geothermie (kein Brennstoff) und keine nur von Hand sammelbaren Brennstoffe
    const ids = powerTargets().map((p) => p.fuel);
    expect(ids).toContain('Desc_CompactedCoal_C');
    expect(ids).not.toContain('Desc_Leaves_C');
    expect(powerTargets(milestonesUpTo(2)).length).toBeLessThan(powerTargets(milestonesUpTo(9)).length);
  });

  it('600 MW aus Kohle: 8 Kohlegeneratoren, 120 Kohle, 360 Wasser, läuft zu 100 %', () => {
    const { plan, nodes, r } = run(powerItem('Desc_GeneratorCoal_C', 'Desc_Coal_C'), 600);
    expect(plan.recipes).toHaveLength(1);
    expect(plan.recipes[0].machines).toBeCloseTo(8);
    expect(plan.mined.Desc_Coal_C).toBeCloseTo(120);
    expect(plan.mined.Desc_Water_C).toBeCloseTo(360);
    expect(nodes.filter((n) => n.kind === 'generator')).toHaveLength(8);
    expect(nodes.some((n) => n.kind === 'sink')).toBe(false);
    expect(r.gen).toBeCloseTo(600, 3);
    expect(r.issues).toEqual([]);
  });

  it('krumme Menge: 500 MW → 7 Generatoren mit passender Taktrate', () => {
    const { nodes, r } = run(powerItem('Desc_GeneratorCoal_C', 'Desc_Coal_C'), 500);
    const gens = nodes.filter((n) => n.kind === 'generator');
    expect(gens).toHaveLength(7);
    expect(r.gen).toBeCloseTo(500, 2);
    expect(r.issues).toEqual([]);
  });

  it('Treibstoff aus Rohöl: Raffinerien und Treibstoffgeneratoren laufen zu 100 %', () => {
    const { plan, nodes, r } = run(powerItem('Desc_GeneratorFuel_C', 'Desc_LiquidFuel_C'), 1000);
    expect(nodes.filter((n) => n.kind === 'generator')).toHaveLength(4);
    expect(plan.mined.Desc_LiquidOil_C).toBeGreaterThan(0);
    expect(r.gen).toBeCloseTo(1000, 1);
    expect(r.issues.filter((i) => i.kind !== 'unconnectedOut')).toEqual([]);
  });

  it('Atomkraft: Abfall geht an einen Ausgang', () => {
    const { nodes, r } = run(powerItem('Desc_GeneratorNuclear_C', 'Desc_NuclearFuelRod_C'), 2500);
    expect(nodes.filter((n) => n.kind === 'generator')).toHaveLength(1);
    expect(nodes.some((n) => n.kind === 'sink' && n.item === 'Desc_NuclearWaste_C')).toBe(true);
    expect(r.gen).toBeCloseTo(2500, 0);
  });

  it('gesperrter Generator wird gemeldet', () => {
    const plan = solvePlan({ targets: [{ item: powerItem('Desc_GeneratorNuclear_C', 'Desc_NuclearFuelRod_C'), rate: 2500 }], inputs: [], alts: ALL, objective: 'resources', ms: milestonesUpTo(3) });
    expect(plan.ok).toBe(false);
  });
});
