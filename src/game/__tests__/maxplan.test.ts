import { describe, it, expect } from 'vitest';
import { solvePlan, solveScaled } from '../solver';

const ACU = 'Desc_SpaceElevatorPart_5_C', PLASTIC = 'Desc_Plastic_C';
const req = (plastic = 60) => ({ targets: [{ item: ACU, rate: 1, max: true }], inputs: [{ item: PLASTIC, rate: plastic }], alts: new Set<string>(), objective: 'resources' as const });

describe('Planer: Maximum aus festem Input', () => {
  it('Adaptive Steuereinheiten aus 60 Kunststoff: Kunststoff begrenzt, wird nicht selbst hergestellt', () => {
    const r = solvePlan(req());
    expect(r.ok).toBe(true);
    expect(r.maxT).toBeGreaterThan(0.1);
    expect(r.inputsUsed[PLASTIC]).toBeCloseTo(60, 2);
    expect(r.recipes.some((x) => x.recipe.includes('Plastic'))).toBe(false);
    expect(r.mined['Desc_LiquidOil_C'] || 0).toBe(0);
    expect(r.limitedBy?.some((l) => l.item === PLASTIC && l.kind === 'input')).toBe(true);
    // doppelter Input → doppelte Menge
    const r2 = solvePlan(req(120));
    expect(r2.maxT!).toBeCloseTo(r.maxT! * 2, 4);
  });
  it('Nachjustieren: weniger als das Maximum spart Input, mehr zeigt den Fehlbetrag', () => {
    const r = solvePlan(req());
    const T = r.maxT!;
    const down = solveScaled(req(), Math.floor(T * 10) / 10);
    expect(down.ok).toBe(true);
    expect(down.inputsUsed[PLASTIC]).toBeLessThan(60);
    expect(down.inputsExtra?.[PLASTIC] || 0).toBe(0);
    const up = solveScaled(req(), T * 1.5);
    expect(up.ok).toBe(true);
    expect(up.inputsExtra![PLASTIC]).toBeCloseTo(30, 1);
    expect(up.targets![0].rate).toBeCloseTo(T * 1.5, 4);
  });
  it('ohne begrenzenden Input: Hinweis statt Riesenfabrik', () => {
    const r = solvePlan({ ...req(), inputs: [{ item: PLASTIC, rate: 60, own: true }] });
    // begrenzt dann nur durch die Weltvorkommen
    expect(r.ok && r.limitedBy?.some((l) => l.kind === 'world')).toBe(true);
  });
  it('mehrere Maximierungsziele im Verhältnis', () => {
    const r = solvePlan({ targets: [{ item: 'Desc_CircuitBoard_C', rate: 2, max: true }, { item: 'Desc_Computer_C', rate: 1, max: true }], inputs: [{ item: PLASTIC, rate: 100 }], alts: new Set(), objective: 'resources' });
    expect(r.ok).toBe(true);
    const cb = r.targets!.find((x) => x.item === 'Desc_CircuitBoard_C')!.rate, pc = r.targets!.find((x) => x.item === 'Desc_Computer_C')!.rate;
    expect(cb / pc).toBeCloseTo(2, 4);
  });
});

import { perfectRate, utilAt, ratioSuggestions } from '../ratio';
describe('Auslastung / perfekte Mengen', () => {
  it('Verstärkte Eisenplatten: bei 10/min laufen alle Maschinen voll', () => {
    const r = solvePlan({ targets: [{ item: 'Desc_IronPlateReinforced_C', rate: 1, max: true }], inputs: [{ item: 'Desc_IronPlate_C', rate: 60 }], alts: new Set(), objective: 'resources' });
    const a = r.recipes.map((x) => x.machines / r.maxT!);
    expect(perfectRate(a)).toBeCloseTo(10, 6);
    expect(utilAt(a, 10).util).toBeCloseTo(1, 6);
  });
  it('Adaptive Steuereinheit: genau voll erst bei 60/min; Vorschläge haben höhere Auslastung', () => {
    const r = solvePlan(req());
    const a = r.recipes.map((x) => x.machines / r.maxT!);
    expect(perfectRate(a)).toBeCloseTo(60, 4);
    const s = ratioSuggestions(a, r.maxT! * 10);
    for (let i = 1; i < s.length; i++) expect(s[i].util).toBeGreaterThan(s[i - 1].util);
  });
});
