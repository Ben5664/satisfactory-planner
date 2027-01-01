import { beforeAll, describe, expect, it } from 'vitest';
import { Doc } from '../../model/doc';
import type { Entity } from '../../model/types';
import { ALL_MILESTONES, buildingUnlocked, GAME, maxBelt, maxPipe, milestonesUpTo, recipeUnlocked } from '../data';
import { MILESTONE_GIVES } from '../goals';
import { powerItem } from '../power';
import { hasProgress, milestoneDone, setMilestones, setTier, startProgress, worldMilestones } from '../progress';
import { solvePlan } from '../solver';
import { summarize } from '../changelog';
import { vehicleUnlocked } from '../transport';

const OIL = 'Schematic_5-1_C', POWER = 'Schematic_5-5_C', BELT4 = 'Schematic_6-1_C', COAL = 'Schematic_3-1_C';
const world = (tier?: number, goals: Record<string, boolean> = {}) => {
  const d = new Doc();
  d.load([{ id: 'settings', type: 'settings', alts: [], tier, v: 1 }, ...Object.entries(goals).map(([goal, done]) => ({ id: 'goal:' + goal, type: 'goal', goal, done, v: 1 }))] as Entity[]);
  return d;
};
const done = (d: Doc, id: string) => milestoneDone(d, GAME.milestones.find((m) => m.id === id)!);
beforeAll(() => { globalThis.requestAnimationFrame ??= ((f: FrameRequestCallback) => { f(0); return 0; }) as typeof requestAnimationFrame; });

describe('Stand der Meilensteine', () => {
  it('ältere Welten: Stufe zählt weiter, einzelne Haken kommen dazu', () => {
    expect(worldMilestones(world(4))).toEqual(milestonesUpTo(4));
    expect(worldMilestones(world(4, { [OIL]: true }))).toEqual(new Set([...milestonesUpTo(4), OIL]));
  });
  it('ohne eingetragenen Stand darf der Planer alles, die Haken bleiben als Ziele sichtbar', () => {
    const d = world(undefined, { [COAL]: true });
    expect(worldMilestones(d)).toEqual(ALL_MILESTONES);
    expect(done(d, COAL)).toBe(true); expect(done(d, OIL)).toBe(false);
    startProgress(d);
    expect(worldMilestones(d)).toEqual(new Set([COAL]));
  });
  it('einzelner Meilenstein innerhalb einer Stufe entscheidet über Gebäude, Rezepte, Bänder und Fahrzeuge', () => {
    const d = world(4); setMilestones(d, [OIL], true);
    const ms = worldMilestones(d);
    expect(buildingUnlocked('Desc_OilRefinery_C', ms)).toBe(true); expect(recipeUnlocked('Recipe_Plastic_C', ms, new Set())).toBe(true);
    expect(buildingUnlocked('Desc_GeneratorFuel_C', ms)).toBe(false); expect(maxBelt(ms)).toBe(3); expect(vehicleUnlocked('truck', ms)).toBe(false);
    const fuel = { targets: [{ item: powerItem('Desc_GeneratorFuel_C', 'Desc_LiquidFuel_C'), rate: 250 }], inputs: [], alts: new Set<string>(), objective: 'resources' as const };
    expect(solvePlan({ ...fuel, ms }).ok).toBe(false);
    setMilestones(d, [POWER, BELT4], true);
    expect(solvePlan({ ...fuel, ms: worldMilestones(d) }).ok).toBe(true); expect(maxBelt(worldMilestones(d))).toBe(4); expect(vehicleUnlocked('truck', worldMilestones(d))).toBe(true);
    // Wieder öffnen gilt auch gegen die eingestellte Stufe
    setMilestones(d, [COAL], false);
    expect(buildingUnlocked('Desc_GeneratorCoal_C', worldMilestones(d))).toBe(false);
  });
  it('bleibt dasselbe Objekt, solange sich der Stand nicht ändert', () => {
    const d = world(4), a = worldMilestones(d);
    d.put({ id: 'f', type: 'factory', name: 'F', v: 0 });
    expect(worldMilestones(d)).toBe(a);
    setMilestones(d, [OIL], true); expect(worldMilestones(d)).not.toBe(a);
  });
  it('„alles bis Stufe“ behält Haken darüber und nimmt einen Fehlklick zurück', () => {
    const d = world(undefined, { [OIL]: true });
    setTier(d, 3); expect(hasProgress(d)).toBe(true); expect(worldMilestones(d)).toEqual(new Set([...milestonesUpTo(3), OIL]));
    setTier(d, 9); expect(worldMilestones(d)).toEqual(ALL_MILESTONES);
    setTier(d, 3); expect(worldMilestones(d)).toEqual(milestonesUpTo(3));
    d.undo(); expect(worldMilestones(d)).toEqual(ALL_MILESTONES);
  });
  it('alle Meilensteine zusammen schalten alles frei, wofür es einen gibt', () => {
    expect(maxBelt(ALL_MILESTONES)).toBe(6); expect(maxPipe(ALL_MILESTONES)).toBe(2); expect(maxBelt(new Set())).toBe(1);
    for (const x of [...Object.values(GAME.buildings), ...Object.values(GAME.recipes)]) if (x.u) expect(ALL_MILESTONES.has(x.m!)).toBe(true);
    expect(MILESTONE_GIVES[BELT4].belt).toBe(4); expect(MILESTONE_GIVES[OIL].b).toContain('Desc_OilPump_C');
  });
  it('Verlauf nennt Haken und Wiederöffnen', () => {
    const g = (d?: boolean) => ({ id: 'goal:' + OIL, type: 'goal', goal: OIL, done: d, v: 0 }) as Entity;
    expect(summarize([{ after: g(true) }], () => undefined)[0]).toMatchObject({ op: 'mod', d: [['done', null, true]] });
    expect(summarize([{ after: g(false) }], () => undefined)[0]).toMatchObject({ op: 'mod', d: [['done', null, false]] });
  });
});
