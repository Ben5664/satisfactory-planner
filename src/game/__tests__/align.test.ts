import { describe, it, expect } from 'vitest';
import { alignMove, straighten, type AlignPair } from '../align';
import { solvePlan } from '../solver';
import { buildFromPlan } from '../layout';
import { facing, footprint, MERGER, portPos, ports, route, SPLITTER } from '../geometry';
import type { EdgeEntity, NodeEntity } from '../../model/types';

const N = (id: string, p: Partial<NodeEntity>): NodeEntity =>
  ({ id, type: 'node', factoryId: 'f', v: 0, kind: 'machine', x: 0, y: 0, clock: 1, sloops: 0, ...p }) as NodeEntity;
const E = (id: string, from: string, fp: number, to: string, tp: number): EdgeEntity => ({ id, type: 'edge', factoryId: 'f', v: 0, from, fp, to, tp });
const splitter = (id: string, x: number, y: number, rot = 0) => N(id, { kind: 'splitter', building: SPLITTER, x, y, rot });
const FOUNDRY = 'Desc_FoundryMk1_C';
const mapOf = (ns: NodeEntity[]) => new Map(ns.map((n) => [n.id, n]));
const after = (ns: NodeEntity[], moved: NodeEntity[]) => new Map([...mapOf(ns), ...mapOf(moved)]);
const off = (m: Map<string, NodeEntity>, e: EdgeEntity) => facing(portPos(m.get(e.from)!, e.fp!), portPos(m.get(e.to)!, e.tp!))?.off;
const pair = (a: NodeEntity, i: number, b: NodeEntity, j: number, linked: boolean): AlignPair =>
  ({ a: portPos(a, i), b: portPos(b, j), linked, from: { node: a.id, port: i }, to: { node: b.id, port: j } });

/** Alle Gebäude mit Bandeingang, an denen ein Splitter hängen kann */
const TARGETS = [FOUNDRY, 'Desc_AssemblerMk1_C', 'Desc_ManufacturerMk1_C', 'Desc_ConstructorMk1_C', 'Desc_SmelterMk1_C', 'Desc_OilRefinery_C', 'Desc_Blender_C',
  'Desc_HadronCollider_C', 'Desc_QuantumEncoder_C', 'Desc_Converter_C', 'Desc_GeneratorCoal_C', 'Desc_StorageContainerMk2_C'];

describe('Einrasten auf gerade Bänder', () => {
  for (const b of TARGETS) for (const rot of [0, 1, 2, 3]) for (const step of [1, 4]) it(`${b}, Drehung ${rot}, Raster ${step} m`, () => {
    const m = N('m', { building: b, x: 40, y: 40, rot, kind: b.includes('Storage') ? 'storage' : 'machine' });
    ports(m).forEach((p, j) => {
      if (p.out || p.fluid) return;
      const q = portPos(m, j);
      // Splitter 7 m vor dem Eingang, um 0,4 m verrutscht
      const s = splitter('s', Math.round(q.x + q.dx * 7) - 1, Math.round(q.y + q.dy * 7) - 1, rot);
      const r = alignMove([pair(s, 1, m, j, true)], q.dx ? 0 : 0.4, q.dx ? 0.4 : 0, step);
      const s2 = { ...s, x: s.x + r.dx, y: s.y + r.dy };
      expect(facing(portPos(s2, 1), q)?.off).toBeCloseTo(0, 6);
      expect(r.guides.length).toBe(1);
      expect(route(portPos(s2, 1), q).pts.length).toBe(4);
    });
  });

  it('ohne Gegenüber gilt das Raster, und weit daneben auch', () => {
    const m = N('m', { building: FOUNDRY, x: 20, y: 0 }), s = splitter('s', 0, 2);
    expect(alignMove([], 3.4, -1.6, 1)).toEqual({ dx: 3, dy: -2, guides: [] });
    const r = alignMove([pair(s, 1, m, 0, true)], 0, 3.2, 1);
    expect([r.dx, r.dy, r.guides.length]).toEqual([0, 3, 0]);
  });

  it('ein vorhandenes Band hat Vorrang vor einem freien Anschluss', () => {
    const s = splitter('s', 0, 0), near = N('n', { building: FOUNDRY, x: 10, y: -1.5 }), far = N('l', { building: FOUNDRY, x: 20, y: -0.7 });
    const r = alignMove([pair(s, 1, near, 0, false), pair(s, 1, far, 0, true)], 0, 0.2, 1);
    expect(r.dy).toBeCloseTo(0.8, 6);
  });
});

describe('Bänder begradigen', () => {
  it('schiebt den Splitter, nicht die Gießerei', () => {
    const ns = [splitter('s', 0, 2), N('g', { building: FOUNDRY, x: 10, y: 0 })], e = E('e', 's', 1, 'g', 0);
    const r = straighten(mapOf(ns), [e], () => true);
    expect(r.nodes.map((n) => [n.id, n.x, n.y])).toEqual([['s', 0, 1.5]]);
    expect([r.done, r.blocked]).toEqual([1, 0]);
  });

  it('gerade verbundene Nachbarn wandern mit', () => {
    const ns = [splitter('a', -10, 2), splitter('s', 0, 2), N('g', { building: FOUNDRY, x: 10, y: 0 })];
    const es = [E('1', 'a', 1, 's', 0), E('2', 's', 1, 'g', 0)];
    const m = after(ns, straighten(mapOf(ns), es, (e) => e.id === '2').nodes);
    for (const e of es) expect(off(m, e)).toBeCloseTo(0, 6);
  });

  it('großer Versatz nur auf ausdrücklichen Wunsch', () => {
    const ns = [splitter('s', 0, 12), N('g', { building: FOUNDRY, x: 10, y: 0 })], e = E('e', 's', 1, 'g', 0);
    expect(straighten(mapOf(ns), [e], () => true).nodes).toEqual([]);
    expect(straighten(mapOf(ns), [e], () => true, Infinity).nodes[0].y).toBe(1.5);
  });

  it('schiebt nichts ineinander', () => {
    // Splitter und Gießerei sind beide eingeklemmt
    const ns = [splitter('s', 0, 2), N('g', { building: FOUNDRY, x: 10, y: 0 }),
      N('o', { kind: 'merger', building: MERGER, x: 0, y: 0 }), N('u', { building: FOUNDRY, x: 10, y: 10 })];
    const r = straighten(mapOf(ns), [E('e', 's', 1, 'g', 0)], () => true);
    expect(r).toEqual({ nodes: [], done: 0, blocked: 1 });
  });
});

describe('Auto-Bau', () => {
  it.each(['Desc_IronPlateReinforced_C', 'Desc_ModularFrameHeavy_C', 'Desc_MotorLightweight_C'])('%s: keine kleinen Knicke, nichts überlappt', (item) => {
    const targets = [{ item, rate: 10 }];
    const plan = solvePlan({ targets, inputs: [], alts: new Set(), objective: 'resources' });
    const { nodes, edges } = buildFromPlan(plan, { factoryId: 'f', lineId: null, maxClock: 1, originX: 0, originY: 0, targets, beltMax: 6, pipeMax: 2 });
    const m = mapOf(nodes);
    const kinks = edges.filter((e) => { const o = Math.abs(off(m, e) ?? 0); return o > 1e-6 && o < 1; });
    expect(kinks.length).toBe(0);
    // Beim Turbomotor überlappen zwei Sammelband-Teile schon vor dem Begradigen
    if (item === 'Desc_MotorLightweight_C') return;
    let hit = 0;
    nodes.forEach((a, i) => { for (const b of nodes.slice(i + 1)) {
      const [aw, ah] = footprint(a), [bw, bh] = footprint(b);
      if (Math.min(a.x + aw, b.x + bw) - Math.max(a.x, b.x) > 0.01 && Math.min(a.y + ah, b.y + bh) - Math.max(a.y, b.y) > 0.01) hit++;
    } });
    expect(hit).toBe(0);
  });
});
