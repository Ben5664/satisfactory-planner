import { describe, expect, it } from 'vitest';
import { ITEMS } from '../data';
import { freeRates, goalDemand, goalState, MILESTONE_GOALS, PHASE_GOALS } from '../goals';
import type { FactoryRow, WorldOverview } from '../overview';
import type { GoalEntity } from '../../model/types';

const PLATE = 'Desc_SpaceElevatorPart_1_C';
const row = (p: { in?: Record<string, number>; out?: Record<string, number>; hub?: 'store' | 'dist'; counts?: boolean }) =>
  ({ f: { hub: !!p.hub, hubMode: p.hub }, s: { inputs: p.in || {}, outputs: p.out || {} }, counts: p.counts !== false }) as unknown as FactoryRow;
const world = (...factories: FactoryRow[]) => ({ factories }) as WorldOverview;
const ent = (p: Partial<GoalEntity>): GoalEntity => ({ id: 'goal:phase1', type: 'goal', goal: 'phase1', v: 0, ...p });

describe('Ziele', () => {
  it('fünf Phasen und alle Meilensteine mit bekannten Waren', () => {
    expect(PHASE_GOALS).toHaveLength(5);
    expect(new Set(MILESTONE_GOALS.map((g) => g.tier))).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9]));
    for (const g of [...PHASE_GOALS, ...MILESTONE_GOALS]) for (const [it] of g.cost) expect(ITEMS[it], it).toBeTruthy();
  });
  it('frei ist, was andere Fabriken nicht brauchen; ein Endlager verbraucht nichts', () => {
    expect(freeRates(world(row({ out: { [PLATE]: 10 } }), row({ in: { [PLATE]: 4 } })), false)).toEqual({ [PLATE]: 6 });
    expect(freeRates(world(row({ out: { [PLATE]: 10 } }), row({ in: { [PLATE]: 10 }, out: { [PLATE]: 10 }, hub: 'store' })), false)).toEqual({ [PLATE]: 10 });
    const w = world(row({ out: { [PLATE]: 10 }, counts: false }));
    expect(freeRates(w, false)).toEqual({}); expect(freeRates(w, true)).toEqual({ [PLATE]: 10 });
  });
  it('rechnet Rest, Zeit und fehlende Menge', () => {
    const g = PHASE_GOALS[0]; // 50 Intelligente Panzerungen
    const s = goalState(g, ent({ have: { [PLATE]: 20 } }), { [PLATE]: 0.25 });
    expect(s.items[0].left).toBe(30); expect(s.hours).toBeCloseTo(2); expect(s.part).toBeCloseTo(0.4);
    expect(goalDemand(s, 1)).toEqual([{ item: PLATE, rate: 0.25 }]);
    expect(goalDemand(s, 2)).toEqual([]);
    expect(goalState(g, undefined, {}).hours).toBe(Infinity);
    expect(goalState(g, ent({ done: true }), {})).toMatchObject({ done: true, part: 1, hours: 0 });
  });
});
