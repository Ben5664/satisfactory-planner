import { describe, it, expect, beforeAll } from 'vitest';
import { Doc } from '../../model/doc';
import type { Entity } from '../../model/types';
import { trainPower, worldOverview } from '../overview';

beforeAll(() => { (globalThis as unknown as { requestAnimationFrame: (cb: () => void) => void }).requestAnimationFrame = (cb) => setTimeout(cb, 0); });

const IRON = 'Desc_IronIngot_C';
/** Fabrik, die `rate` Barren von außen holt und unverändert abgibt */
const pass = (id: string, rate: number, status?: string) => [
  { id, type: 'factory', name: id, status, order: 1, v: 1 },
  { id: id + 'L', type: 'line', factoryId: id, name: 'Linie', color: '#fff', v: 1 },
  { id: id + 'a', type: 'node', factoryId: id, kind: 'source', item: IRON, rate, x: 0, y: 0, rot: 0, v: 1, lineId: id + 'L' },
  { id: id + 'b', type: 'node', factoryId: id, kind: 'sink', item: IRON, x: 40, y: 0, rot: 0, v: 1 },
  { id: id + 'e', type: 'edge', factoryId: id, from: id + 'a', to: id + 'b', v: 1 },
] as unknown as Entity[];
const open = (...e: Entity[][]) => { const d = new Doc(); d.load(e.flat()); return worldOverview(d); };

describe('Übersicht', () => {
  it('summiert nur aufgebaute Fabriken, listet aber alle', () => {
    const w = open(pass('A', 30, 'built'), pass('B', 20, 'concept'), pass('C', 10));
    expect(w.factories.map((r) => r.counts)).toEqual([true, false, false]);
    expect([w.built, w.lineCount, w.lines.length]).toEqual([1, 1, 3]);
    expect(w.items).toHaveLength(1);
    expect(w.items[0]).toMatchObject({ id: IRON, inputs: 30, outputs: 30, net: 0 });
  });

  it('zeigt netto, was fehlt oder übrig bleibt', () => {
    const ORE = 'Desc_OreIron_C';
    const w = open([
      { id: 'S', type: 'factory', name: 'S', status: 'built', v: 1 },
      { id: 'a', type: 'node', factoryId: 'S', kind: 'source', item: ORE, rate: 30, x: 0, y: 0, rot: 0, v: 1 },
      { id: 'm', type: 'node', factoryId: 'S', kind: 'machine', recipe: 'Recipe_IngotIron_C', count: 1, clock: 100, x: 20, y: 0, rot: 0, v: 1 },
      { id: 'b', type: 'node', factoryId: 'S', kind: 'sink', item: IRON, x: 40, y: 0, rot: 0, v: 1 },
      { id: 'e1', type: 'edge', factoryId: 'S', from: 'a', to: 'm', v: 1 }, { id: 'e2', type: 'edge', factoryId: 'S', from: 'm', to: 'b', v: 1 },
    ] as unknown as Entity[]);
    expect(Object.fromEntries(w.items.map((i) => [i.id, Math.round(i.net)]))).toEqual({ [ORE]: -30, [IRON]: 30 });
    expect(w.machines.reduce((a, m) => a + m.n, 0)).toBe(w.machineCount);
  });

  it('zählt Loks erst mit, wenn alle Halte aufgebaut sind', () => {
    const route = (id: string, ...at: string[]) => ({ id, type: 'route', name: id, vehicle: 'train', count: 2, locos: 1, stops: at.map((factoryId) => ({ factoryId })), v: 1 });
    const d = new Doc();
    d.load([...pass('A', 30, 'built'), ...pass('B', 20, 'built'), ...pass('C', 10, 'concept'), route('r1', 'A', 'B'), route('r2', 'A', 'C')] as unknown as Entity[]);
    expect(trainPower(d).get('concept')).toEqual({ min: 50, max: 220 });
    const w = worldOverview(d);
    expect([w.trains, w.power]).toEqual([220, 220]);
  });
});
