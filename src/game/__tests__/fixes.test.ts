import { describe, it, expect, beforeAll } from 'vitest';
import { doc } from '../../model/doc';
import type { Entity, NodeEntity, EdgeEntity } from '../../model/types';
import { factoryResult } from '../calc';
import { suggestFixes } from '../../ui/fixes';

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  g.localStorage = { getItem: () => null, setItem: () => {} };
});

let k = 0;
const node = (p: Partial<NodeEntity>): NodeEntity => ({ id: 'n' + k++, type: 'node', factoryId: 'F', v: 1, kind: 'machine', clock: 1, sloops: 0, x: k * 20, y: 0, ...p });
const edge = (a: NodeEntity, b: NodeEntity, fp = 0, tp = 0, tier = 6): EdgeEntity => ({ id: 'e' + k++, type: 'edge', factoryId: 'F', v: 1, from: a.id, to: b.id, fp, tp, tier });
const load = (ents: Entity[]) => doc.load([{ id: 'F', type: 'factory', name: 'F', v: 1 }, ...ents]);
const fixesFor = (kind: string) => {
  const is = factoryResult(doc, 'F').issues.find((i) => i.kind === kind);
  expect(is, kind).toBeTruthy();
  return suggestFixes('F', is!);
};

describe('Lösungsvorschläge', () => {
  it('Band zu langsam → Bandstufe aufrüsten', () => {
    const src = node({ kind: 'source', item: 'Desc_OreIron_C', rate: 120 });
    const snk = node({ kind: 'sink', item: 'Desc_OreIron_C' });
    const e = edge(src, snk, 0, 0, 1);
    load([src, snk, e]);
    const f = fixesFor('beltLimit');
    expect(f[0].label).toBe('Mk.2');
    f[0].apply!();
    expect(doc.get<EdgeEntity>(e.id)!.tier).toBe(2);
    expect(factoryResult(doc, 'F').issues.filter((i) => i.kind === 'beltLimit').length).toBe(0);
  });
  it('zu wenig Eingang → Zulieferung erhöhen', () => {
    const src = node({ kind: 'source', item: 'Desc_IronIngot_C', rate: 15 });
    const m = node({ recipe: 'Recipe_IronPlate_C', building: 'Desc_ConstructorMk1_C' });
    const snk = node({ kind: 'sink', item: 'Desc_IronPlate_C' });
    load([src, m, snk, edge(src, m, 0, 0), edge(m, snk, 1, 0)]);
    const f = fixesFor('starved');
    expect(f[0].text).toContain('30');
    f[0].apply!();
    expect(doc.get<NodeEntity>(src.id)!.rate).toBe(30);
    expect(factoryResult(doc, 'F').nodes.get(m.id)!.eff).toBeCloseTo(1, 4);
  });
  it('zu wenig Erz → Miner übertakten', () => {
    const mi = node({ kind: 'extractor', building: 'Desc_MinerMk1_C', item: 'Desc_OreIron_C', purity: 'impure' });
    const sm = node({ recipe: 'Recipe_IngotIron_C', building: 'Desc_SmelterMk1_C', clock: 2 });
    const snk = node({ kind: 'sink', item: 'Desc_IronIngot_C' });
    load([mi, sm, snk, edge(mi, sm, 0, 0), edge(sm, snk, 1, 0)]);
    const f = fixesFor('starved');
    expect(f[0].label).toBe('200 %');
    f[0].apply!();
    expect(factoryResult(doc, 'F').nodes.get(sm.id)!.eff).toBeCloseTo(1, 4);
    // zweiter Vorschlag: Taktrate des Schmelzofens auf die Lieferung senken
    expect(f[1].label).toBe('100 %');
  });
  it('fehlender Eingang → Zulieferung anlegen und verbinden', () => {
    const m = node({ recipe: 'Recipe_IronPlate_C', building: 'Desc_ConstructorMk1_C' });
    const snk = node({ kind: 'sink', item: 'Desc_IronPlate_C' });
    load([m, snk, edge(m, snk, 1, 0)]);
    const f = fixesFor('noInput');
    f[0].apply!();
    expect(factoryResult(doc, 'F').nodes.get(m.id)!.eff).toBeCloseTo(1, 4);
    expect([...doc.nodes('F').values()].some((n) => n.kind === 'source' && n.item === 'Desc_IronIngot_C' && n.rate === 30)).toBe(true);
  });
  it('zu viel Zulieferung → senken', () => {
    const src = node({ kind: 'source', item: 'Desc_IronIngot_C', rate: 50 });
    const m = node({ recipe: 'Recipe_IronPlate_C', building: 'Desc_ConstructorMk1_C' });
    const snk = node({ kind: 'sink', item: 'Desc_IronPlate_C' });
    load([src, m, snk, edge(src, m, 0, 0), edge(m, snk, 1, 0)]);
    const f = fixesFor('unused');
    f[0].apply!();
    expect(doc.get<NodeEntity>(src.id)!.rate).toBe(30);
  });
  it('Ausgang fehlt → Ausgang anlegen', () => {
    const src = node({ kind: 'source', item: 'Desc_IronIngot_C', rate: 30 });
    const m = node({ recipe: 'Recipe_IronPlate_C', building: 'Desc_ConstructorMk1_C' });
    load([src, m, edge(src, m, 0, 0)]);
    const f = fixesFor('unconnectedOut');
    f[0].apply!();
    expect(factoryResult(doc, 'F').nodes.get(m.id)!.eff).toBeCloseTo(1, 4);
  });
  it('Eisenbarren an Schrauben-Konstruktor → auf freigeschaltete Gussschrauben umstellen (auch alle gleichen)', () => {
    const settings = { id: 'settings', type: 'settings', alts: ['Recipe_Alternate_Screw_C'], v: 1 } as unknown as Entity;
    const ms: Entity[] = [];
    for (let i = 0; i < 2; i++) {
      const src = node({ kind: 'source', item: 'Desc_IronIngot_C', rate: 15 });
      const m = node({ recipe: 'Recipe_Screw_C', building: 'Desc_ConstructorMk1_C' });
      const snk = node({ kind: 'sink' });
      ms.push(src, m, snk, edge(src, m, 0, 0), edge(m, snk, 1, 0));
    }
    load([settings, ...ms]);
    const f = fixesFor('wrongItem');
    expect(f[0].label).toBe('Umstellen');
    expect(f[1].label).toBe('Alle 2');
    f[1].apply!();
    const r = factoryResult(doc, 'F');
    expect(r.issues.filter((i) => i.kind === 'wrongItem').length).toBe(0);
    for (const n of doc.nodes('F').values()) if (n.kind === 'machine') { expect(n.recipe).toBe('Recipe_Alternate_Screw_C'); expect(r.nodes.get(n.id)!.eff).toBeCloseTo(1); }
  });
  it('ohne Freischaltung kein Umstell-Vorschlag', () => {
    const src = node({ kind: 'source', item: 'Desc_IronIngot_C', rate: 15 });
    const m = node({ recipe: 'Recipe_Screw_C', building: 'Desc_ConstructorMk1_C' });
    load([src, m, edge(src, m, 0, 0)]);
    expect(fixesFor('wrongItem').some((x) => x.label === 'Umstellen')).toBe(false);
  });
});
