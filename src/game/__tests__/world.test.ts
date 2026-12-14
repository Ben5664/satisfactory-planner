import { describe, it, expect, beforeAll } from 'vitest';
import { Doc } from '../../model/doc';
import type { Entity, NodeEntity, EdgeEntity } from '../../model/types';
import { factoryResult, worldFlow } from '../calc';

beforeAll(() => { (globalThis as unknown as { requestAnimationFrame: (cb: () => void) => void }).requestAnimationFrame = (cb) => setTimeout(cb, 0); });

let k = 0;
const node = (factoryId: string, p: Partial<NodeEntity>): NodeEntity => ({ id: 'n' + k++, type: 'node', factoryId, v: 1, kind: 'machine', clock: 1, sloops: 0, x: k * 20, y: 0, ...p });
const edge = (factoryId: string, a: NodeEntity, b: NodeEntity, fp = 0, tp = 0): EdgeEntity => ({ id: 'e' + k++, type: 'edge', factoryId, v: 1, from: a.id, to: b.id, fp, tp, tier: 6 });

/** A: 1 Miner → 1 Schmelzofen (30 Eisenbarren) → Ausgang. B: Zulieferung 60 Barren → 4 Konstruktoren (Platten) → Ausgang. */
function world(smelters: number) {
  const ents: Entity[] = [
    { id: 'A', type: 'factory', name: 'A', v: 1 },
    { id: 'B', type: 'factory', name: 'B', v: 1 },
  ];
  const mi = node('A', { kind: 'extractor', building: 'Desc_MinerMk1_C', item: 'Desc_OreIron_C', purity: 'normal', clock: smelters * 0.5 });
  const sm: NodeEntity[] = [];
  const sa = node('A', { kind: 'sink', item: 'Desc_IronIngot_C', label: 'target' });
  ents.push(mi, sa);
  // ein Schmelzofen je 30/min, über Splitter/Merger wäre aufwendig – für den Test reicht 1 oder 2 einzeln
  const split = node('A', { kind: 'splitter' }), merge = node('A', { kind: 'merger' });
  ents.push(split, merge, edge('A', mi, split));
  for (let i = 0; i < smelters; i++) {
    const s = node('A', { recipe: 'Recipe_IngotIron_C', building: 'Desc_SmelterMk1_C' });
    sm.push(s); ents.push(s, edge('A', split, s, 1 + i, 0), edge('A', s, merge, 1, i));
  }
  ents.push(edge('A', merge, sa, 3, 0));
  const src = node('B', { kind: 'source', item: 'Desc_IronIngot_C', rate: 60, label: 'input' });
  const c1 = node('B', { recipe: 'Recipe_IronPlate_C', building: 'Desc_ConstructorMk1_C' });
  const c2 = node('B', { recipe: 'Recipe_IronPlate_C', building: 'Desc_ConstructorMk1_C' });
  const sp = node('B', { kind: 'splitter' }), mg = node('B', { kind: 'merger' });
  const sb = node('B', { kind: 'sink', item: 'Desc_IronPlate_C', label: 'target' });
  ents.push(src, c1, c2, sp, mg, sb, edge('B', src, sp), edge('B', sp, c1, 1, 0), edge('B', sp, c2, 2, 0), edge('B', c1, mg, 1, 0), edge('B', c2, mg, 1, 1), edge('B', mg, sb, 3, 0));
  const d = new Doc();
  d.load(ents);
  return { d, src, c1, sb };
}

describe('Gesamtplan', () => {
  it('ohne Verbindung: B läuft mit seiner eingetragenen Zulieferung', () => {
    const { d, c1 } = world(1);
    expect(factoryResult(d, 'B').nodes.get(c1.id)!.eff).toBeCloseTo(1, 4);
  });
  it('A liefert zu wenig: B läuft langsamer und meldet es', () => {
    const { d, c1, src, sb } = world(1);
    d.load([...d.snapshot(), { id: 'L1', type: 'flink', from: 'A', to: 'B', item: 'Desc_IronIngot_C', v: 1 }]);
    const wf = worldFlow(d);
    expect(wf.links.get('L1')!.flow).toBeCloseTo(30, 3);
    expect(wf.links.get('L1')!.want).toBeCloseTo(60, 3);
    const r = factoryResult(d, 'B');
    expect(r.nodes.get(c1.id)!.eff).toBeCloseTo(0.5, 3);
    expect(r.nodes.get(sb.id)!.in['Desc_IronPlate_C']).toBeCloseTo(20, 3);
    expect(r.nodes.get(src.id)!.issues[0].kind).toBe('supplyShort');
    expect(wf.ins.get('B')!['Desc_IronIngot_C'].got).toBeCloseTo(30, 3);
  });
  it('A liefert genug: B läuft voll', () => {
    const { d, c1 } = world(2);
    d.load([...d.snapshot(), { id: 'L1', type: 'flink', from: 'A', to: 'B', item: 'Desc_IronIngot_C', v: 1 }]);
    expect(factoryResult(d, 'B').nodes.get(c1.id)!.eff).toBeCloseTo(1, 4);
    expect(worldFlow(d).links.get('L1')!.flow).toBeCloseTo(60, 3);
  });
  it('Fabrik löschen entfernt ihre Verbindungen', () => {
    const { d } = world(1);
    d.load([...d.snapshot(), { id: 'L1', type: 'flink', from: 'A', to: 'B', item: 'Desc_IronIngot_C', v: 1 }]);
    d.deleteFactory('A');
    expect(d.flinks().length).toBe(0);
  });
});
