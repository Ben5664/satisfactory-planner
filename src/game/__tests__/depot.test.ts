import { describe, it, expect } from 'vitest';
import { simulate } from '../sim';
import { LiveSim } from '../live';
import { ports, footprint } from '../geometry';
import { BUILDINGS, buildingAvailable, unlockSet, milestonesUpTo } from '../data';
import { depotCap, depotSpec } from '../depot';
import type { EdgeEntity, NodeEntity } from '../../model/types';

const ORE = 'Desc_OreIron_C', B = 'Desc_CentralStorage_C'; // Eisenerz: 100 je Stapel
const N = (id: string, q: Partial<NodeEntity>): NodeEntity => ({ id, type: 'node', factoryId: 'f', v: 0, kind: 'source', clock: 1, sloops: 0, x: 0, y: 0, ...q });
const E = (id: string, from: string, fp: number, to: string, tp: number): EdgeEntity => ({ id, type: 'edge', factoryId: 'f', v: 0, from, fp, to, tp, tier: 3 });
const map = <T extends { id: string }>(l: T[]) => new Map(l.map((x) => [x.id, x]));
const opt = { blockOut: true, extIn: false };
const up = (id = 'd', q: Partial<NodeEntity> = {}) => N(id, { kind: 'depot', building: B, x: 20, ...q });
const R = (s: string) => `Research_Alien_Central${s}_C`;

describe('Hochlader für das Dimensionale Depot', () => {
  it('5 × 10 m, ein Bandeingang, kein Ausgang, kein Strom', () => {
    expect(footprint(up())).toEqual([10, 5]);
    expect(ports(up())).toMatchObject([{ out: false, fluid: false }]);
    expect(BUILDINGS[B].p).toBe(0);
  });

  it('erst nach der M.A.M.-Forschung verfügbar', () => {
    expect(buildingAvailable(B, milestonesUpTo(9), unlockSet({ alts: [] }))).toBe(false);
    expect(buildingAvailable(B, milestonesUpTo(9), unlockSet({ alts: [], research: [R('Storage')] }))).toBe(true);
  });

  it('Ausbau-Forschungen bestimmen Tempo und Platz', () => {
    expect(depotSpec(undefined)).toEqual({ rate: 15, stacks: 1 });
    expect(depotSpec([R('UploadBoost_01'), R('UploadBoost_02'), R('StackExpansion_01')])).toEqual({ rate: 60, stacks: 2 });
    expect(depotSpec([R('UploadBoost_04'), R('StackExpansion_04')])).toEqual({ rate: 240, stacks: 5 });
    expect(depotCap({ rate: 15, stacks: 5 }, ORE)).toBe(500);
  });

  it('nimmt höchstens das Hochlade-Tempo, der Rest geht an die anderen Abnehmer', () => {
    const nodes = map([N('a', { item: ORE, rate: 120 }), N('s', { kind: 'splitter' }), up(), N('z', { kind: 'sink', item: ORE })]);
    const edges = map([E('e1', 'a', 0, 's', 0), E('e2', 's', 1, 'd', 0), E('e3', 's', 2, 'z', 0)]);
    const r = simulate(nodes, edges, opt);
    expect(r.edges.get('e2')!.flow).toBeCloseTo(15);
    expect(r.edges.get('e3')!.flow).toBeCloseTo(105);
    expect(simulate(nodes, edges, { ...opt, depot: { rate: 30, stacks: 1 } }).edges.get('e2')!.flow).toBeCloseTo(30);
  });

  it('Zeitablauf: lädt mit 15/min hoch, bis ein Stapel im Depot liegt, dann staut es', () => {
    const e = E('e1', 'a', 0, 'd', 0);
    const s = new LiveSim(map([N('a', { item: ORE, rate: 60 }), up()]), map([e]), opt);
    s.run(180); s.snapshot();
    expect(s.depot[ORE]).toBeGreaterThanOrEqual(43);
    expect(s.depot[ORE]).toBeLessThanOrEqual(46);
    expect(s.nodeLive('d')).toMatchObject({ state: 'run', full: false });
    s.run(1200); s.snapshot();
    expect(s.depot[ORE]).toBe(100);
    expect(s.nodeLive('d')).toMatchObject({ state: 'full', full: true, fill: 1, got: 100, in: [{ item: ORE, amount: 100 }] });
    expect(s.stalled('e1')).toBe(true);
    expect(s.stores().full).toEqual(['d']);
  });

  it('mehrere Hochlader laden schneller, teilen sich aber den Platz je Item', () => {
    const s = new LiveSim(map([N('a', { item: ORE, rate: 60 }), up('d'), N('b', { item: ORE, rate: 60 }), up('d2')]), map([E('e1', 'a', 0, 'd', 0), E('e2', 'b', 0, 'd2', 0)]), opt);
    s.run(120);
    expect(s.depot[ORE]).toBeGreaterThan(55);
    s.run(1200);
    expect(s.depot[ORE]).toBe(100);
  });

  it('nach einer Planänderung mit mehr Platz geht es vom alten Stand weiter', () => {
    const nodes = map([N('a', { item: ORE, rate: 60 }), up()]), edges = map([E('e1', 'a', 0, 'd', 0)]);
    const s = new LiveSim(nodes, edges, opt);
    s.run(1200);
    const s2 = new LiveSim(nodes, edges, { ...opt, depot: { rate: 240, stacks: 2 } }, s);
    expect(s2.depot[ORE]).toBe(100);
    s2.run(600);
    expect(s2.depot[ORE]).toBe(200);
  });
});
