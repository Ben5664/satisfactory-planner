import { describe, it, expect, beforeAll } from 'vitest';
import { Doc } from '../../model/doc';
import type { Entity, NodeEntity, EdgeEntity } from '../../model/types';
import { simulate } from '../sim';
import { factoryResult, worldFlow } from '../calc';
import { buildHub, hubCandidates, hubLinks, storageFill, containersFor, containerCap } from '../hub';
import { SMART_SPLITTER, footprint } from '../geometry';
import { buildingAvailable, unlockSet, itemName, milestonesUpTo } from '../data';

beforeAll(() => { (globalThis as unknown as { requestAnimationFrame: (cb: () => void) => void }).requestAnimationFrame = (cb) => setTimeout(cb, 0); });

let k = 0;
const N = (factoryId: string, p: Partial<NodeEntity>): NodeEntity => ({ id: 'n' + k++, type: 'node', factoryId, v: 1, kind: 'source', clock: 1, sloops: 0, x: k * 20, y: 0, ...p });
const E = (factoryId: string, a: NodeEntity, fp: number, b: NodeEntity, tp: number): EdgeEntity => ({ id: 'e' + k++, type: 'edge', factoryId, v: 1, from: a.id, fp, to: b.id, tp, tier: 5 });
const sim = (nodes: NodeEntity[], edges: EdgeEntity[]) =>
  simulate(new Map(nodes.map((n) => [n.id, n])), new Map(edges.map((e) => [e.id, e])), { blockOut: true, extIn: false });

const PLATE = 'Desc_IronPlate_C', ROD = 'Desc_IronRod_C';

describe('Intelligenter Splitter', () => {
  it('Überlauf bekommt nur, was der Beliebig-Ausgang nicht abnimmt', () => {
    const src = N('f', { item: 'Desc_OreIron_C', rate: 60 });
    const sp = N('f', { kind: 'splitter', building: SMART_SPLITTER, rules: ['any', 'none', 'overflow'] });
    const m = N('f', { kind: 'machine', recipe: 'Recipe_IngotIron_C' }); // nimmt 30/min
    const ing = N('f', { kind: 'sink', item: 'Desc_IronIngot_C' });
    const aw = N('f', { kind: 'awesome' });
    const es = [E('f', src, 0, sp, 0), E('f', sp, 1, m, 0), E('f', sp, 3, aw, 0), E('f', m, 1, ing, 0)];
    const r = sim([src, sp, m, ing, aw], es);
    expect(r.edges.get(es[1].id)!.flow).toBeCloseTo(30, 3);
    expect(r.edges.get(es[2].id)!.flow).toBeCloseTo(30, 3);
    expect(r.nodes.get(m.id)!.eff).toBeCloseTo(1, 3);
  });

  it('Beliebig nimmt alles, wenn es kann – Überlauf geht leer aus', () => {
    const src = N('f', { item: 'Desc_OreIron_C', rate: 60 });
    const sp = N('f', { kind: 'splitter', building: SMART_SPLITTER, rules: ['any', 'none', 'overflow'] });
    const out = N('f', { kind: 'sink', item: 'Desc_OreIron_C' });
    const aw = N('f', { kind: 'awesome' });
    const es = [E('f', src, 0, sp, 0), E('f', sp, 1, out, 0), E('f', sp, 3, aw, 0)];
    const r = sim([src, sp, out, aw], es);
    expect(r.edges.get(es[1].id)!.flow).toBeCloseTo(60, 3);
    expect(r.edges.get(es[2].id)!.flow).toBeCloseTo(0, 3);
  });

  it('„Nichts“ sperrt einen Ausgang, normaler Splitter bleibt unverändert', () => {
    const src = N('f', { item: 'Desc_OreIron_C', rate: 60 });
    const sp = N('f', { kind: 'splitter', building: SMART_SPLITTER, rules: ['any', 'none', 'any'] });
    const a = N('f', { kind: 'sink', item: 'Desc_OreIron_C' }), b = N('f', { kind: 'sink', item: 'Desc_OreIron_C' }), c = N('f', { kind: 'sink', item: 'Desc_OreIron_C' });
    const es = [E('f', src, 0, sp, 0), E('f', sp, 1, a, 0), E('f', sp, 2, b, 0), E('f', sp, 3, c, 0)];
    const r = sim([src, sp, a, b, c], es);
    expect(r.edges.get(es[1].id)!.flow).toBeCloseTo(30, 3);
    expect(r.edges.get(es[2].id)!.flow).toBeCloseTo(0, 3);
    expect(r.edges.get(es[3].id)!.flow).toBeCloseTo(30, 3);
    const plain = N('f', { kind: 'splitter', rules: ['any', 'none', 'any'] });
    const es2 = [E('f', src, 0, plain, 0), E('f', plain, 1, a, 0), E('f', plain, 2, b, 0), E('f', plain, 3, c, 0)];
    const r2 = sim([src, plain, a, b, c], es2);
    expect(r2.edges.get(es2[2].id)!.flow).toBeCloseTo(20, 3);
  });
});

/** P: liefert 60 Eisenplatten (Zulieferung → Ausgang). C: braucht 20 Eisenplatten. Dazu ein Zentrallager. */
function world(withConsumer = true) {
  const ents: Entity[] = [
    { id: 'P', type: 'factory', name: 'Plattenwerk', v: 1 },
    { id: 'C', type: 'factory', name: 'Rotoren', v: 1 },
  ];
  const pin = N('P', { item: PLATE, rate: 60, label: 'raw' });
  const pout = N('P', { kind: 'sink', item: PLATE });
  ents.push(pin, pout, E('P', pin, 0, pout, 0));
  const cin = N('C', { item: PLATE, rate: withConsumer ? 20 : 0.0001, label: 'input' });
  const use = N('C', { kind: 'awesome' }); // verbraucht die Platten
  ents.push(cin, use, E('C', cin, 0, use, 0));
  // Zweites Item ohne Abnehmer: Stangen
  const rin = N('P', { item: ROD, rate: 15, label: 'raw' });
  const rout = N('P', { kind: 'sink', item: ROD });
  ents.push(rin, rout, E('P', rin, 0, rout, 0));
  const d = new Doc();
  d.load(ents);
  return d;
}

describe('Zentrallager', () => {
  it('schlägt offene Ein-/Ausgänge vor und verbindet sie', () => {
    const d = world();
    const c = hubCandidates(d);
    expect(c.map((x) => x.item).sort()).toEqual([PLATE, ROD].sort());
    expect(c.find((x) => x.item === PLATE)).toMatchObject({ producers: ['P'], consumers: ['C'] });
    d.load([...d.snapshot(), { id: 'H', type: 'factory', name: 'Lager', hub: true, v: 1 }]);
    const ls = hubLinks(d, 'H', [PLATE]);
    expect(ls.map((l) => `${l.from}>${l.to}`).sort()).toEqual(['H>C', 'P>H']);
  });

  it('gibt ab, was die Fabriken abholen; der Rest geht in den AWESOME-Schredder', () => {
    const d = world();
    const { nodes, edges } = buildHub({ factoryId: 'H', mode: 'dist', items: [PLATE, ROD], ms: milestonesUpTo(9), overflow: true });
    d.load([...d.snapshot(), { id: 'H', type: 'factory', name: 'Lager', hub: true, v: 1 }, ...nodes, ...edges]);
    d.load([...d.snapshot(), ...hubLinks(d, 'H', [PLATE, ROD])]);
    expect(nodes.filter((n) => n.kind === 'awesome')).toHaveLength(1);
    expect(nodes.filter((n) => n.kind === 'storage').every((n) => n.building === 'Desc_StorageContainerMk2_C')).toBe(true);
    const wf = worldFlow(d);
    const toC = [...wf.links.entries()].find(([id]) => d.flinkMap.get(id)!.to === 'C')![1];
    expect(toC.flow).toBeCloseTo(20, 3);
    const r = factoryResult(d, 'H');
    const aw = nodes.find((n) => n.kind === 'awesome')!;
    // 40 Platten Überschuss + 15 Stangen ohne Abnehmer
    expect(r.nodes.get(aw.id)!.in[PLATE]).toBeCloseTo(40, 2);
    expect(r.nodes.get(aw.id)!.in[ROD]).toBeCloseTo(15, 2);
    // Lieferant läuft voll, nichts staut zurück
    expect(factoryResult(d, 'P').issues.filter((i) => i.kind === 'supplyShort')).toHaveLength(0);
    const pToH = wf.links.get([...d.flinkMap.values()].find((l) => l.from === 'P' && l.item === PLATE)!.id)!;
    expect(pToH.flow).toBeCloseTo(60, 3);
    // Lager nimmt, was kommt: kein „zu wenig geliefert“
    expect(pToH.want).toBeCloseTo(60, 3);
    expect(r.issues.filter((i) => i.kind === 'supplyShort')).toHaveLength(0);
    expect(wf.ins.get('H')![PLATE]).toEqual({ want: 60, got: 60 });
  });

  it('ohne Verbindung kommt im Lager nichts an', () => {
    const d = world();
    const { nodes, edges } = buildHub({ factoryId: 'H', mode: 'dist', items: [PLATE], ms: milestonesUpTo(9), overflow: true });
    d.load([...d.snapshot(), { id: 'H', type: 'factory', name: 'Lager', hub: true, v: 1 }, ...nodes, ...edges]);
    const r = factoryResult(d, 'H');
    const aw = nodes.find((n) => n.kind === 'awesome')!;
    expect(r.nodes.get(aw.id)!.in[PLATE] || 0).toBeCloseTo(0, 6);
    expect(r.issues.filter((i) => i.kind === 'supplyShort')).toHaveLength(0);
  });

  it('Layout: eine Reihe je Fundament, keine Überlappungen', () => {
    const items = ['Desc_IronPlate_C', 'Desc_IronRod_C', 'Desc_Wire_C', 'Desc_Cable_C', 'Desc_Cement_C', 'Desc_IronScrew_C', 'Desc_IronPlateReinforced_C',
      'Desc_Rotor_C', 'Desc_ModularFrame_C', 'Desc_SteelPlate_C', 'Desc_SteelPipe_C', 'Desc_CopperSheet_C', 'Desc_Stator_C', 'Desc_Motor_C', 'Desc_Water_C'];
    const { nodes } = buildHub({ factoryId: 'H', mode: 'dist', items, ms: milestonesUpTo(9), overflow: true });
    expect(nodes.filter((n) => n.kind === 'storage')).toHaveLength(14); // Wasser (Fluid) fällt weg
    expect(nodes.filter((n) => n.kind === 'awesome')).toHaveLength(2); // 12 Reihen je Schredder
    const boxes = nodes.map((n) => { const [w, h] = footprint(n); return [n.x, n.y, n.x + w, n.y + h]; });
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i], boxes[j]];
      const overlap = a[0] < b[2] - 1e-6 && b[0] < a[2] - 1e-6 && a[1] < b[3] - 1e-6 && b[1] < a[3] - 1e-6;
      expect(overlap, `${nodes[i].kind} / ${nodes[j].kind}`).toBe(false);
    }
  });

  it('ohne Intelligenten Splitter: kein Überlauf, Lager lässt nur durch, was abgeholt wird', () => {
    const d = world();
    const { nodes, edges } = buildHub({ factoryId: 'H', mode: 'dist', items: [PLATE], ms: milestonesUpTo(9), overflow: true, smart: false });
    expect(nodes.some((n) => n.kind === 'awesome' || n.kind === 'splitter')).toBe(false);
    d.load([...d.snapshot(), { id: 'H', type: 'factory', name: 'Lager', hub: true, v: 1 }, ...nodes, ...edges]);
    d.load([...d.snapshot(), ...hubLinks(d, 'H', [PLATE])]);
    const wf = worldFlow(d);
    const pToH = [...d.flinkMap.values()].find((l) => l.from === 'P')!, hToC = [...d.flinkMap.values()].find((l) => l.to === 'C')!;
    expect(wf.links.get(hToC.id)!.flow).toBeCloseTo(20, 3);
    // Der Rest staut: über die Verbindung zum Lager laufen nur die 20, die abgeholt werden
    expect(wf.links.get(pToH.id)!.flow).toBeCloseTo(20, 3);
    expect(wf.links.get(pToH.id)!.want).toBeCloseTo(20, 3);
    expect(factoryResult(d, 'H').issues.filter((i) => i.kind === 'supplyShort')).toHaveLength(0);
  });

  it('Intelligenter Splitter gilt erst als vorhanden, wenn er erforscht ist', () => {
    expect(buildingAvailable(SMART_SPLITTER, milestonesUpTo(9), unlockSet({ alts: [] }))).toBe(false);
    expect(buildingAvailable(SMART_SPLITTER, milestonesUpTo(9), unlockSet({ alts: [], research: ['Research_Caterium_4_1_1_C'] }))).toBe(true);
    expect(buildingAvailable(SMART_SPLITTER, milestonesUpTo(0), unlockSet({ alts: [], research: [SMART_SPLITTER] }))).toBe(false);
    expect(buildingAvailable('Desc_ConveyorAttachmentSplitter_C', milestonesUpTo(9), new Set())).toBe(true);
  });

  it('vor Stufe 2: ohne Überlauf, Lagercontainer Mk.1', () => {
    const { nodes } = buildHub({ factoryId: 'H', items: [PLATE], ms: milestonesUpTo(1), overflow: true });
    expect(nodes.some((n) => n.kind === 'awesome' || n.kind === 'splitter')).toBe(false);
    expect(nodes.find((n) => n.kind === 'storage')!.building).toBe('Desc_StorageContainerMk1_C');
  });
});

describe('Endlager', () => {
  const hub = { id: 'H', type: 'factory' as const, name: 'Lager', hub: true, hubMode: 'store' as const, v: 1 };

  it('ist Standard: nur Annahme, keine Ausgänge, Container-Kette je Item', () => {
    const { nodes, edges } = buildHub({ factoryId: 'H', items: [PLATE, ROD], ms: milestonesUpTo(9), overflow: false, boxes: { [PLATE]: 3 } });
    expect(nodes.some((n) => n.kind === 'sink' || n.kind === 'awesome' || n.kind === 'splitter')).toBe(false);
    const boxes = nodes.filter((n) => n.kind === 'storage');
    expect(boxes).toHaveLength(4);
    // Kette: Zulieferung → Container → Container → Container (letzter ohne Ausgang)
    expect(boxes.filter((b) => b.label === itemName(PLATE))).toHaveLength(3);
    expect(edges.filter((e) => boxes.some((b) => b.id === e.from) && boxes.some((b) => b.id === e.to))).toHaveLength(2);
  });

  it('verbindet nur Ausgänge der Fabriken, nimmt alles an und sagt, wann es voll ist', () => {
    const d = world();
    const { nodes, edges } = buildHub({ factoryId: 'H', items: [PLATE, ROD], ms: milestonesUpTo(9), overflow: true, boxes: { [PLATE]: 2 } });
    d.load([...d.snapshot(), hub, ...nodes, ...edges]);
    const ls = hubLinks(d, 'H', [PLATE, ROD]);
    expect(ls.every((l) => l.to === 'H')).toBe(true);
    expect(ls).toHaveLength(2);
    d.load([...d.snapshot(), ...ls]);
    const wf = worldFlow(d);
    for (const l of ls) expect(wf.links.get(l.id)!.flow).toBeCloseTo(l.item === PLATE ? 60 : 15, 3);
    const r = factoryResult(d, 'H');
    // Überlauf bleibt leer, solange die Container nicht voll sind
    const aw = nodes.find((n) => n.kind === 'awesome')!;
    expect(r.nodes.get(aw.id)!.in[PLATE] || 0).toBeCloseTo(0, 6);
    expect(factoryResult(d, 'P').issues.filter((i) => i.kind === 'supplyShort')).toHaveLength(0);
    const box = nodes.find((n) => n.kind === 'storage' && n.y < nodes.find((m) => m.item === ROD)!.y)!;
    const fill = storageFill(d, 'H', box.id, r)!;
    expect(fill.boxes).toBe(2);
    expect(fill.item).toBe(PLATE);
    expect(fill.net).toBeCloseTo(60, 3);
    expect(fill.hours).toBeCloseTo((2 * containerCap('Desc_StorageContainerMk2_C', PLATE)) / 60 / 60, 3);
  });

  it('Container für eine Laufzeit', () => {
    const cap = containerCap('Desc_StorageContainerMk2_C', PLATE); // 48 × 200
    expect(containersFor(PLATE, 60, 24, milestonesUpTo(9))).toBe(Math.ceil((60 * 60 * 24) / cap));
    expect(containersFor(PLATE, 0, 24, milestonesUpTo(9))).toBe(1);
    expect(containersFor(PLATE, 6000, 1000, milestonesUpTo(9))).toBe(20);
  });

  it('Layout mit Überlauf und Ketten: keine Überlappungen', () => {
    const items = ['Desc_IronPlate_C', 'Desc_IronRod_C', 'Desc_Wire_C', 'Desc_Cable_C', 'Desc_Cement_C', 'Desc_IronScrew_C', 'Desc_IronPlateReinforced_C',
      'Desc_Rotor_C', 'Desc_ModularFrame_C', 'Desc_SteelPlate_C', 'Desc_SteelPipe_C', 'Desc_CopperSheet_C', 'Desc_Stator_C', 'Desc_Motor_C'];
    const { nodes } = buildHub({ factoryId: 'H', items, ms: milestonesUpTo(9), overflow: true, boxes: { Desc_Wire_C: 4, Desc_Motor_C: 2 } });
    expect(nodes.filter((n) => n.kind === 'awesome')).toHaveLength(2);
    const boxes = nodes.map((n) => { const [w, h] = footprint(n); return [n.x, n.y, n.x + w, n.y + h]; });
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i], boxes[j]];
      const overlap = a[0] < b[2] - 1e-6 && b[0] < a[2] - 1e-6 && a[1] < b[3] - 1e-6 && b[1] < a[3] - 1e-6;
      expect(overlap, `${nodes[i].kind} / ${nodes[j].kind}`).toBe(false);
    }
  });
});
