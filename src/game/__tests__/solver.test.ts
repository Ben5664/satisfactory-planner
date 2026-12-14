import { describe, it, expect } from 'vitest';
import { solvePlan } from '../solver';
import { RECIPES } from '../data';

const allAlts = new Set(Object.keys(RECIPES).filter((r) => RECIPES[r].alt));

describe('solver', () => {
  it('Reinforced Iron Plate ohne Alternativen', () => {
    const t0 = performance.now();
    const r = solvePlan({ targets: [{ item: 'Desc_IronPlateReinforced_C', rate: 5 }], inputs: [], alts: new Set(), objective: 'resources' });
    console.log('ms', performance.now() - t0, JSON.stringify(r));
    expect(r.ok).toBe(true);
    expect(r.mined['Desc_OreIron_C']).toBeCloseTo(60, 3);
  });
  it('Heavy Modular Frame mit allen Alternativen', () => {
    const t0 = performance.now();
    const r = solvePlan({ targets: [{ item: 'Desc_ModularFrameHeavy_C', rate: 10 }], inputs: [], alts: allAlts, objective: 'resources' });
    console.log('ms', performance.now() - t0, JSON.stringify(r.recipes.map(x=>[RECIPES[x.recipe].n, +x.machines.toFixed(3)])), JSON.stringify(r.mined));
    expect(r.ok).toBe(true);
  });
  it('Nuclear Pasta', () => {
    const t0 = performance.now();
    const r = solvePlan({ targets: [{ item: 'Desc_SpaceElevatorPart_9_C', rate: 1 }, { item: 'Desc_Computer_C', rate: 5 }], inputs: [], alts: new Set(), objective: 'resources' });
    console.log('ms', performance.now() - t0, r.ok, r.recipes.length, JSON.stringify(r.mined), JSON.stringify(r.surplus));
    expect(r.ok).toBe(true);
  });
});
