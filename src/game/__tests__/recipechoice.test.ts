import { describe, it, expect } from 'vitest';
import { solvePlan, recipeChoices, type PlanRequest } from '../solver';
import { buildFromPlan } from '../layout';
import { simulate } from '../sim';
import { RECIPES, milestonesUpTo } from '../data';

const INGOT = 'Desc_IronIngot_C', SCREW = 'Desc_IronScrew_C', RIP = 'Desc_IronPlateReinforced_C', WATER = 'Desc_Water_C';
const ALL_ALTS = new Set(Object.keys(RECIPES).filter((r) => RECIPES[r].alt));
const req = (p: Partial<PlanRequest> = {}): PlanRequest => ({ targets: [{ item: RIP, rate: 10 }], inputs: [], alts: ALL_ALTS, objective: 'resources', ms: milestonesUpTo(9), ...p });
const standard = (r: PlanRequest, item: string) => recipeChoices(r, item).find((id) => !RECIPES[id].alt)!;
/** Rezepte im Plan mit diesem Hauptprodukt */
const making = (r: ReturnType<typeof solvePlan>, item: string) => r.recipes.map((x) => x.recipe).filter((id) => RECIPES[id].out[0][0] === item);

describe('Planer: Rezept von Hand wählen', () => {
  it('Auswahl: nur freigeschaltete Rezepte mit diesem Hauptprodukt, Standard zuerst', () => {
    const all = recipeChoices(req(), INGOT);
    expect(all.length).toBeGreaterThan(2);
    expect(RECIPES[all[0]].alt).toBe(false);
    expect(all.every((id) => RECIPES[id].out[0][0] === INGOT)).toBe(true);
    const some = recipeChoices(req({ alts: new Set() }), INGOT);
    expect(some.some((id) => RECIPES[id].alt)).toBe(false);
  });
  it('Standardrezept statt Alternative: rechnet neu und nutzt nur das gewählte', () => {
    const auto = solvePlan(req());
    const std = standard(req(), INGOT);
    expect(making(auto, INGOT)).not.toContain(std);
    const r = solvePlan(req({ chosen: { [INGOT]: std } }));
    expect(r.ok).toBe(true);
    expect(making(r, INGOT)).toEqual([std]);
    expect(r.mined[WATER] || 0).toBeLessThan(auto.mined[WATER]);
  });
  it('das gewählte Rezept wird nicht über andere Vorprodukte umgangen, der Rest bleibt gleich', () => {
    const q = req({ targets: [{ item: 'Desc_Motor_C', rate: 10 }] });
    const auto = solvePlan(q);
    const std = standard(q, INGOT);
    expect(making(auto, INGOT)).not.toContain(std);
    const r = solvePlan({ ...q, chosen: { [INGOT]: std } });
    expect(making(r, INGOT)).toEqual([std]);
    for (const { recipe } of r.recipes) if (recipe !== std) expect(auto.recipes.map((x) => x.recipe)).toContain(recipe);
  });
  it('ein nicht (mehr) freigeschaltetes Rezept wird ignoriert', () => {
    const alt = recipeChoices(req(), INGOT).find((id) => RECIPES[id].alt)!;
    const r = solvePlan(req({ alts: new Set(), chosen: { [INGOT]: alt } }));
    expect(r).toEqual(solvePlan(req({ alts: new Set() })));
  });
  it('gilt auch beim Maximieren', () => {
    const max = { targets: [{ item: RIP, rate: 1, max: true }], nodes: { Desc_OreIron_C: 240 }, alts: new Set<string>() };
    const a = solvePlan(req({ ...max, alts: new Set(['Recipe_Alternate_Screw_C']) }));
    const std = solvePlan(req({ ...max, alts: new Set(['Recipe_Alternate_Screw_C']), chosen: { [SCREW]: standard(req(), SCREW) } }));
    expect(making(a, SCREW)).toEqual(['Recipe_Alternate_Screw_C']);
    expect(making(std, SCREW)).toEqual([standard(req(), SCREW)]);
    expect(std.maxT).toBeCloseTo(solvePlan(req(max)).maxT!, 4);
  });
  it('geht der Plan mit der Wahl nicht auf, sagt die Meldung warum', () => {
    const pick = recipeChoices(req(), INGOT).find((id) => RECIPES[id].in.some(([it]) => it === WATER) === false && RECIPES[id].in.length > 1)!;
    const r = solvePlan(req({ nodes: { Desc_OreIron_C: 240 }, chosen: { [INGOT]: pick } }));
    expect(r.ok).toBe(false);
    expect(r.message).toContain('fehlen Vorkommen');
    // Kraftstoff nur aus verpacktem Kraftstoff, der wiederum Kraftstoff braucht
    const loop = solvePlan(req({ alts: new Set(), targets: [{ item: 'Desc_LiquidFuel_C', rate: 60 }], chosen: { Desc_LiquidFuel_C: 'Recipe_UnpackageFuel_C' } }));
    expect(loop.ok).toBe(false);
    expect(loop.message).toContain('geänderten Rezepten');
  });
  it('gebaut wie gerechnet', () => {
    const plan = solvePlan(req({ chosen: { [INGOT]: standard(req(), INGOT), [SCREW]: standard(req(), SCREW) } }));
    const { nodes, edges } = buildFromPlan(plan, { factoryId: 'f', lineId: null, maxClock: 1, originX: 0, originY: 0, targets: plan.targets!, beltMax: 6, pipeMax: 2, ms: milestonesUpTo(9) });
    const r = simulate(new Map(nodes.map((n) => [n.id, n])), new Map(edges.map((e) => [e.id, e])), { blockOut: true, extIn: false });
    const got = nodes.filter((n) => n.kind === 'sink' && n.item === RIP && n.label === 'target').reduce((s, n) => s + (r.nodes.get(n.id)!.in[RIP] || 0), 0);
    expect(got).toBeCloseTo(10, 1);
  });
});
