import { beforeAll, describe, expect, it } from 'vitest';
import { common, groupNodes, patchNodes, tally, withExtractor, withRules } from '../bulk';
import { SMART_SPLITTER } from '../geometry';
import { BUILDINGS, RECIPES } from '../data';
import { Doc } from '../../model/doc';
import type { NodeEntity } from '../../model/types';

beforeAll(() => { (globalThis as unknown as Record<string, unknown>).requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0); });

let seq = 0;
const node = (p: Partial<NodeEntity>): NodeEntity => ({ id: `n${seq++}`, type: 'node', factoryId: 'F', v: 1, kind: 'machine', clock: 1, sloops: 0, x: 0, y: 0, ...p } as NodeEntity);
const smart = (p: Partial<NodeEntity> = {}) => node({ kind: 'splitter', building: SMART_SPLITTER, ...p });
const world = (nodes: NodeEntity[]) => { const d = new Doc(); d.load(nodes); return { d, now: () => nodes.map((n) => d.get<NodeEntity>(n.id)!) }; };

describe('Mehrere gleiche Gebäude bearbeiten', () => {
  it('fasst nach Gebäudeart zusammen, Maschinen auch bei verschiedenen Rezepten', () => {
    const foundry = Object.keys(RECIPES).filter((r) => RECIPES[r].b === 'Desc_FoundryMk1_C');
    expect(foundry.length).toBeGreaterThan(1);
    const g = groupNodes([smart(), node({ recipe: foundry[0] }), node({ recipe: foundry[1] }), node({ building: 'Desc_FoundryMk1_C' }), node({ kind: 'splitter' })]);
    expect(g.map((x) => [x.kind, x.nodes.length, x.editable])).toEqual(expect.arrayContaining([['machine', 3, true], ['splitter', 1, true], ['splitter', 1, false]]));
    expect(g).toHaveLength(3);
    expect(g[0].nodes).toHaveLength(3);
  });

  it('erkennt gemeinsame und verschiedene Werte', () => {
    const a = node({ clock: 1.5 }), b = node({ clock: 1.5, sloops: 1 });
    expect(common([a, b], (n) => n.clock)).toEqual({ mixed: false, value: 1.5 });
    expect(common([a, b], (n) => n.sloops)).toEqual({ mixed: true, value: undefined });
    expect(tally([a, b, node({ clock: 1 })], (n) => n.clock)).toEqual([[1.5, 2], [1, 1]]);
  });

  it('ändert nur den gewählten Splitter-Ausgang und lässt die anderen Regeln stehen', () => {
    const { d, now } = world([smart(), smart({ rules: ['none', 'overflow', 'any'] })]);
    patchNodes(d, now(), withRules(3, ['overflow']));
    expect(now().map((n) => n.rules)).toEqual([['any', 'any', 'overflow'], ['none', 'overflow', 'overflow']]);
  });

  it('ist ein Schritt für Rückgängig', () => {
    const { d, now } = world([node({ clock: 1 }), node({ clock: 0.5 }), node({ clock: 2 })]);
    patchNodes(d, now(), { clock: 2.5 });
    expect(now().map((n) => n.clock)).toEqual([2.5, 2.5, 2.5]);
    d.undo();
    expect(now().map((n) => n.clock)).toEqual([1, 0.5, 2]);
  });

  it('überschreibt nicht, was andere inzwischen geändert haben, und legt Gelöschtes nicht neu an', () => {
    const { d, now } = world([node({}), node({})]);
    const old = now();
    d.patch<NodeEntity>(old[0].id, { x: 40 });
    d.del([old[1].id]);
    patchNodes(d, old, { clock: 2 });
    expect(d.get<NodeEntity>(old[0].id)).toMatchObject({ x: 40, clock: 2 });
    expect(d.get(old[1].id)).toBeUndefined();
  });

  it('behält beim Wechsel des Abbaugebäudes den Rohstoff, wenn es ihn fördern kann', () => {
    const iron = node({ kind: 'extractor', building: 'Desc_MinerMk1_C', item: 'Desc_OreIron_C' });
    expect(withExtractor('Desc_MinerMk2_C')(iron)).toEqual({ building: 'Desc_MinerMk2_C', item: 'Desc_OreIron_C' });
    expect(withExtractor('Desc_WaterPump_C')(iron).item).toBe(BUILDINGS.Desc_WaterPump_C.res![0]);
  });
});
