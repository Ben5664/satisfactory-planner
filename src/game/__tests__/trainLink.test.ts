import { describe, it, expect, beforeAll } from 'vitest';
import { Doc } from '../../model/doc';
import type { Entity, NodeEntity, EdgeEntity } from '../../model/types';
import { factoryDocks, worldFlow, factoryResult } from '../calc';
import { planTrainLink } from '../trainLink';
import { computeDocks, dockSide } from '../transport';

beforeAll(() => { (globalThis as unknown as { requestAnimationFrame: (cb: () => void) => void }).requestAnimationFrame = (cb) => setTimeout(cb, 0); });

let k = 0;
const node = (factoryId: string, p: Partial<NodeEntity>): NodeEntity => ({ id: 'n' + k++, type: 'node', factoryId, v: 1, kind: 'machine', clock: 1, sloops: 0, x: 0, y: 0, ...p });
const edge = (factoryId: string, a: NodeEntity, b: NodeEntity, fp = 0, tp = 0, tier = 5): EdgeEntity => ({ id: 'e' + k++, type: 'edge', factoryId, v: 1, from: a.id, to: b.id, fp, tp, tier });
const fac = (id: string): Entity => ({ id, type: 'factory', name: id, v: 1 });
const part = (f: string, b: string, x: number, p: Partial<NodeEntity> = {}) => node(f, { kind: 'station', building: b, x, y: 0, ...p });

describe('Zughalt: Andocken wie im Spiel', () => {
  it('Plattformen hintereinander am Bahnhof sind angedockt, lose oder verdrehte nicht', () => {
    const st = part('A', 'Desc_TrainStation_C', 0);
    const p1 = part('A', 'Desc_TrainDockingStation_C', 16, { mode: 'load' });
    const p2 = part('A', 'Desc_TrainDockingStation_C', 32, { mode: 'unload' });
    const p3 = part('A', 'Desc_TrainDockingStation_C', -16, { mode: 'load' });
    const loose = part('A', 'Desc_TrainDockingStation_C', 60, { mode: 'load' });
    const turned = part('A', 'Desc_TrainDockingStation_C', 48, { rot: 1 });
    expect(dockSide(st, p1)).toBe(1);
    expect(dockSide(st, p3)).toBe(-1);
    const { docks, halts } = computeDocks([st, p1, p2, p3, loose, turned]);
    expect(docks.get(p1.id)).toEqual({ station: st.id, idx: 1 });
    expect(docks.get(p2.id)).toEqual({ station: st.id, idx: 2 });
    expect(docks.get(p3.id)?.idx).toBe(1);
    expect(docks.has(loose.id)).toBe(false);
    expect(docks.has(turned.id)).toBe(false);
    expect(halts.get(st.id)?.platforms.map((p) => p.id)).toEqual([p1.id, p3.id, p2.id]);
  });
  it('Lose Plattform bekommt einen Hinweis', () => {
    const d = new Doc();
    const st = part('A', 'Desc_TrainStation_C', 0), lp = part('A', 'Desc_TrainDockingStation_C', 60, { mode: 'load' });
    d.apply([fac('A'), st, lp].map((e) => ({ t: 'put', e })), true);
    expect(factoryResult(d, 'A').nodes.get(lp.id)?.issues.some((i) => i.kind === 'notDocked')).toBe(true);
  });
});

describe('Bahnanbindung automatisch planen', () => {
  it('Ausgang → Zughalt, Gegenseite und Route; Ware kommt komplett an', () => {
    const d = new Doc();
    const src = node('A', { kind: 'source', item: 'Desc_IronIngot_C', rate: 300, x: 0, y: 0 });
    const out = node('A', { kind: 'sink', item: 'Desc_IronIngot_C', x: 40, y: 0 });
    const inB = node('B', { kind: 'source', item: 'Desc_IronIngot_C', x: 0, y: 0, take: true });
    const useB = node('B', { kind: 'sink', item: 'Desc_IronIngot_C', x: 40, y: 0 });
    const ents: Entity[] = [fac('A'), fac('B'), src, out, inB, useB, edge('A', src, out), edge('B', inB, useB),
      { id: 'L1', type: 'flink', v: 1, from: 'A', to: 'B', item: 'Desc_IronIngot_C' }];
    d.apply(ents.map((e) => ({ t: 'put', e })), true);
    const res = planTrainLink(d, { factoryId: 'A', item: 'Desc_IronIngot_C', dir: 'load', tier: 5, counterpart: true });
    expect(res?.sides).toHaveLength(2);
    expect(res?.newRoute).toBe(true);
    expect(d.flinks()).toHaveLength(0);
    // Ausgang ersetzt, Plattform am Bahnhof angedockt
    expect(d.nodes('A').has(out.id)).toBe(false);
    const a = res!.sides[0].plan;
    expect(factoryDocks(d, 'A').docks.get(a.platforms[0])?.station).toBe(a.stationId);
    const b = res!.sides[1].plan;
    expect(factoryDocks(d, 'B').docks.get(b.platforms[0])?.station).toBe(b.stationId);
    const rf = worldFlow(d).routes.get(res!.routeId!);
    expect(rf?.carried['Desc_IronIngot_C']).toBeCloseTo(300, 0);
    expect(factoryResult(d, 'B').nodes.get(useB.id)?.in['Desc_IronIngot_C']).toBeCloseTo(300, 0);
  });
  it('Vorhandenen Bahnhof weiterverwenden und Plattform ans Ende hängen; viele Bänder → mehrere Plattformen', () => {
    const d = new Doc();
    const st = part('C', 'Desc_TrainStation_C', 0, { y: 100 });
    const p1 = part('C', 'Desc_TrainDockingStation_C', 16, { y: 100, mode: 'unload' });
    const srcs = [0, 1, 2].map((i) => node('C', { kind: 'source', item: 'Desc_Wire_C', rate: 700, x: i * 10, y: 0 }));
    const out = node('C', { kind: 'sink', item: 'Desc_Wire_C', x: 60, y: 0 });
    d.apply([fac('C'), st, p1, ...srcs, out, ...srcs.map((s) => edge('C', s, out))].map((e) => ({ t: 'put', e })), true);
    const res = planTrainLink(d, { factoryId: 'C', item: 'Desc_Wire_C', dir: 'load', tier: 5, stationId: st.id, counterpart: false });
    const plan = res!.sides[0].plan;
    expect(plan.newStation).toBe(false);
    expect(plan.platforms).toHaveLength(2);
    const { halts } = factoryDocks(d, 'C');
    expect(halts.get(st.id)?.platforms).toHaveLength(3);
  });
});
