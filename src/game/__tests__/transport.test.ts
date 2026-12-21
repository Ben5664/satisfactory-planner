import { describe, it, expect, beforeAll } from 'vitest';
import { Doc } from '../../model/doc';
import type { Entity, NodeEntity, EdgeEntity, RouteEntity } from '../../model/types';
import { factoryResult, worldFlow } from '../calc';
import { ports } from '../geometry';
import { routeCapacity } from '../transport';

beforeAll(() => { (globalThis as unknown as { requestAnimationFrame: (cb: () => void) => void }).requestAnimationFrame = (cb) => setTimeout(cb, 0); });

let k = 0;
const node = (factoryId: string, p: Partial<NodeEntity>): NodeEntity => ({ id: 'n' + k++, type: 'node', factoryId, v: 1, kind: 'machine', clock: 1, sloops: 0, x: k * 40, y: 0, ...p });
const edge = (factoryId: string, a: NodeEntity, b: NodeEntity, fp = 0, tp = 0, tier = 6): EdgeEntity => ({ id: 'e' + k++, type: 'edge', factoryId, v: 1, from: a.id, to: b.id, fp, tp, tier });
const fac = (id: string): Entity => ({ id, type: 'factory', name: id, v: 1 });
const station = (f: string) => node(f, { kind: 'station', building: 'Desc_TrainStation_C' });
const platform = (f: string, mode: 'load' | 'unload') => node(f, { kind: 'station', building: 'Desc_TrainDockingStation_C', mode });
const route = (p: Partial<RouteEntity>): RouteEntity => ({ id: 'R' + k++, type: 'route', name: 'R', vehicle: 'train', count: 1, cars: 1, roundTrip: 120, stops: [], color: '#fff', v: 1, ...p });

describe('Transport: Stationen', () => {
  it('Frachtplattform: 2 Band-Eingänge und 2 Band-Ausgänge auf einer Seite, Lkw-Station mit Treibstoff-Eingang', () => {
    const p = ports(platform('X', 'load'));
    expect(p.filter((q) => !q.out && !q.fluid)).toHaveLength(2);
    expect(p.filter((q) => q.out && !q.fluid)).toHaveLength(2);
    expect(new Set(p.map((q) => q.side)).size).toBe(1);
    const t = ports(node('X', { kind: 'station', building: 'Desc_TruckStation_C' }));
    expect(t.filter((q) => q.fuel)).toHaveLength(1);
    expect(t.filter((q) => !q.out && !q.fuel)).toHaveLength(2);
    expect(t.filter((q) => q.out)).toHaveLength(2);
  });
  it('Kapazität: 1 Zug, 2 Güterwagen, 2 min Rundfahrt = 32 Stapel/min', () => {
    expect(routeCapacity(route({ cars: 2, roundTrip: 120 })).slots).toBeCloseTo(32);
  });
});

describe('Transport: Zugroute', () => {
  /** A: 60 Eisenbarren/min → Plattform (beladen). B: Plattform (entladen) → Ausgang. */
  function simple(roundTrip: number, rate = 60) {
    const sa = station('A'), pa = platform('A', 'load'), src = node('A', { kind: 'source', item: 'Desc_IronIngot_C', rate, label: 'input' });
    const sb = station('B'), pb = platform('B', 'unload'), out = node('B', { kind: 'sink' });
    const r = route({ stops: [{ factoryId: 'A', node: sa.id }, { factoryId: 'B', node: sb.id }], roundTrip });
    const d = new Doc();
    d.load([fac('A'), fac('B'), sa, pa, src, sb, pb, out, edge('A', src, pa, 0, 0), edge('B', pb, out, 2, 0), r]);
    return { d, src, out, r, pa, pb };
  }
  it('liefert alles, wenn der Zug genug Platz hat', () => {
    const { d, out, src } = simple(120);
    expect(factoryResult(d, 'B').nodes.get(out.id)!.in['Desc_IronIngot_C']).toBeCloseTo(60, 3);
    expect(factoryResult(d, 'A').nodes.get(src.id)!.out['Desc_IronIngot_C']).toBeCloseTo(60, 3);
  });
  it('Zug zu klein: nur die Kapazität kommt an, an der Ladestation staut es zurück', () => {
    // 1 Wagen = 32 × 100 Barren pro Rundfahrt von 1 h → 53,33/min
    const { d, out, src, r, pa } = simple(3600);
    expect(factoryResult(d, 'B').nodes.get(out.id)!.in['Desc_IronIngot_C']).toBeCloseTo(3200 / 60, 2);
    expect(factoryResult(d, 'A').nodes.get(src.id)!.out['Desc_IronIngot_C']).toBeCloseTo(3200 / 60, 2);
    expect(worldFlow(d).routes.get(r.id)!.full).toBe(true);
    expect(factoryResult(d, 'A').nodes.get(pa.id)!.issues.some((i) => i.kind === 'routeFull')).toBe(true);
  });
  it('mehrere Halte: B nimmt, was es braucht, der Rest fährt weiter nach C', () => {
    const sa = station('A'), pa = platform('A', 'load'), src = node('A', { kind: 'source', item: 'Desc_IronIngot_C', rate: 60, label: 'input' });
    // B: 1 Konstruktor Eisenstangen braucht 15 Barren/min
    const sb = station('B'), pb = platform('B', 'unload'), rod = node('B', { recipe: 'Recipe_IronRod_C', building: 'Desc_ConstructorMk1_C' }), ob = node('B', { kind: 'sink' });
    const sc = station('C'), pc = platform('C', 'unload'), oc = node('C', { kind: 'sink' });
    const r = route({ stops: [{ factoryId: 'A', node: sa.id }, { factoryId: 'B', node: sb.id }, { factoryId: 'C', node: sc.id }] });
    const d = new Doc();
    d.load([fac('A'), fac('B'), fac('C'), sa, pa, src, sb, pb, rod, ob, sc, pc, oc,
      edge('A', src, pa, 0, 0), edge('B', pb, rod, 2, 0), edge('B', rod, ob, 1, 0), edge('C', pc, oc, 2, 0), r]);
    expect(factoryResult(d, 'B').nodes.get(rod.id)!.eff).toBeCloseTo(1, 3);
    expect(factoryResult(d, 'C').nodes.get(oc.id)!.in['Desc_IronIngot_C']).toBeCloseTo(45, 2);
    const rf = worldFlow(d).routes.get(r.id)!;
    expect(rf.stops[1].unload['Desc_IronIngot_C']).toBeCloseTo(15, 2);
  });
  it('Kette: A → (Zug) → B verarbeitet → (Lkw) → C, ohne gegenseitiges Warten', () => {
    const sa = station('A'), pa = platform('A', 'load'), src = node('A', { kind: 'source', item: 'Desc_OreIron_C', rate: 30, label: 'input' });
    const sb = station('B'), pb = platform('B', 'unload'), sm = node('B', { recipe: 'Recipe_IngotIron_C', building: 'Desc_SmelterMk1_C' });
    const tb = node('B', { kind: 'station', building: 'Desc_TruckStation_C', mode: 'load' });
    const tc = node('C', { kind: 'station', building: 'Desc_TruckStation_C', mode: 'unload' }), oc = node('C', { kind: 'sink' });
    const r1 = route({ stops: [{ factoryId: 'A', node: sa.id }, { factoryId: 'B', node: sb.id }] });
    const r2 = route({ vehicle: 'truck', stops: [{ factoryId: 'B', node: tb.id }, { factoryId: 'C', node: tc.id }], roundTrip: 90 });
    const d = new Doc();
    d.load([fac('A'), fac('B'), fac('C'), sa, pa, src, sb, pb, sm, tb, tc, oc,
      edge('A', src, pa, 0, 0), edge('B', pb, sm, 2, 0), edge('B', sm, tb, 1, 1), edge('C', tc, oc, 3, 0), r1, r2]);
    expect(factoryResult(d, 'B').nodes.get(sm.id)!.eff).toBeCloseTo(1, 3);
    expect(factoryResult(d, 'C').nodes.get(oc.id)!.in['Desc_IronIngot_C']).toBeCloseTo(30, 2);
  });
  it('Drohne fliegt in beide Richtungen mit Ladung', () => {
    const da = node('A', { kind: 'station', building: 'Desc_DroneStation_C' }), db = node('B', { kind: 'station', building: 'Desc_DroneStation_C' });
    const sA = node('A', { kind: 'source', item: 'Desc_IronPlate_C', rate: 20, label: 'input' }), oA = node('A', { kind: 'sink' });
    const sB = node('B', { kind: 'source', item: 'Desc_IronRod_C', rate: 10, label: 'input' }), oB = node('B', { kind: 'sink' });
    const r = route({ vehicle: 'drone', stops: [{ factoryId: 'A', node: da.id }, { factoryId: 'B', node: db.id }], roundTrip: 60 });
    const d = new Doc();
    d.load([fac('A'), fac('B'), da, db, sA, oA, sB, oB, edge('A', sA, da, 0, 0), edge('A', da, oA, 2, 0), edge('B', sB, db, 0, 0), edge('B', db, oB, 2, 0), r]);
    expect(factoryResult(d, 'B').nodes.get(oB.id)!.in['Desc_IronPlate_C']).toBeCloseTo(20, 2);
    expect(factoryResult(d, 'A').nodes.get(oA.id)!.in['Desc_IronRod_C']).toBeCloseTo(10, 2);
  });
  it('Station ohne Route staut (lädt nichts)', () => {
    const pa = platform('A', 'load'), sa = station('A'), src = node('A', { kind: 'source', item: 'Desc_IronIngot_C', rate: 60, label: 'input' });
    const d = new Doc();
    d.load([fac('A'), sa, pa, src, edge('A', src, pa, 0, 0)]);
    expect(factoryResult(d, 'A').nodes.get(src.id)!.out['Desc_IronIngot_C'] || 0).toBeCloseTo(0, 5);
  });
});

describe('Transport: fester Wagen je Plattform', () => {
  const ORE = 'Desc_OreCopper_C', PLASTIC = 'Desc_Plastic_C';
  const part = (f: string, building: string, i: number, p: Partial<NodeEntity> = {}) => node(f, { kind: 'station', building, x: 16 * i, y: 0, ...p });
  const PF = 'Desc_TrainDockingStation_C', EMPTY = 'Desc_TrainPlatformEmpty_C', ST = 'Desc_TrainStation_C';
  /** A lädt Kunststoff (P1), B lädt Erz (P2), C entlädt beides getrennt; L (Endlager) entlädt nur P3 */
  function ring(p: Partial<RouteEntity>, orePort = 2) {
    const sa = part('A', ST, 0), pa = part('A', PF, 1, { mode: 'load' }), srcA = node('A', { kind: 'source', item: PLASTIC, rate: 160 });
    const sb = part('B', ST, 0), eb = [1, 2].filter((i) => i < orePort).map((i) => part('B', EMPTY, i)), pb = part('B', PF, orePort, { mode: 'load' }), srcB = node('B', { kind: 'source', item: ORE, rate: 120 });
    const sc = part('C', ST, 0), c1 = part('C', PF, 1, { mode: 'unload' }), c2 = part('C', PF, 2, { mode: 'unload' }), o1 = node('C', { kind: 'sink' }), o2 = node('C', { kind: 'sink' });
    const sl = part('L', ST, 0), l1 = part('L', EMPTY, 1), l2 = part('L', EMPTY, 2), l3 = part('L', PF, 3, { mode: 'unload' }), ol = node('L', { kind: 'sink' });
    const r = route({ cars: 3, roundTrip: 600, fixedCars: true, stops: [['L', sl], ['A', sa], ['B', sb], ['C', sc]].map(([f, s]) => ({ factoryId: f as string, node: (s as NodeEntity).id })), ...p });
    const d = new Doc();
    d.load([fac('A'), fac('B'), fac('C'), { ...fac('L'), hub: true, hubMode: 'store' } as Entity, sa, pa, srcA, sb, ...eb, pb, srcB, sc, c1, c2, o1, o2, sl, l1, l2, l3, ol,
      edge('A', srcA, pa), edge('B', srcB, pb), edge('C', c1, o1, 2), edge('C', c2, o2, 2), edge('L', l3, ol, 2), r]);
    const into = (f: string, n: NodeEntity) => factoryResult(d, f).nodes.get(n.id)!.in;
    return { d, r, o1: into('C', o1), o2: into('C', o2), ol: into('L', ol) };
  }
  it('jede Ware kommt nur an der Plattform ihres Wagens an, nichts landet im Lager', () => {
    const { o1, o2, ol } = ring({});
    expect(o1[PLASTIC]).toBeCloseTo(160, 2); expect(o1[ORE] || 0).toBeCloseTo(0, 6);
    expect(o2[ORE]).toBeCloseTo(120, 2); expect(o2[PLASTIC] || 0).toBeCloseTo(0, 6);
    expect(Object.values(ol).reduce((a, b) => a + b, 0)).toBeCloseTo(0, 6);
  });
  it('ohne festen Wagen bleibt es beim gemeinsamen Laderaum', () => {
    const { o1 } = ring({ fixedCars: undefined });
    expect(o1[PLASTIC]).toBeGreaterThan(1); expect(o1[ORE]).toBeGreaterThan(1);
  });
  it('Kapazität gilt je Wagen: ein Wagen Erz in 60 min = 3.200 Stück', () => {
    const { d, r, o2 } = ring({ roundTrip: 3600 });
    expect(o2[ORE]).toBeCloseTo(3200 / 60, 2);
    expect(worldFlow(d).routes.get(r.id)!.full).toBe(true);
  });
  it('Wagen ohne Gegenstück: Ladung findet keinen Abnehmer', () => {
    // Zug mit nur 2 Wagen: Plattform 3 wird nie bedient
    const { d, r, ol } = ring({ cars: 2 }, 3);
    expect(ol[ORE] || 0).toBeCloseTo(0, 6);
    expect(worldFlow(d).routes.get(r.id)!.carried[ORE] || 0).toBeCloseTo(0, 6);
  });
});
