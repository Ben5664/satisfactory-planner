import { describe, it, expect } from 'vitest';
import { simulate } from '../sim';
import type { EdgeEntity, NodeEntity } from '../../model/types';

const N = (id: string, q: Partial<NodeEntity>): NodeEntity => ({ id, type: 'node', factoryId: 'f', v: 0, kind: 'source', clock: 1, sloops: 0, x: 0, y: 0, ...q });
const E = (id: string, from: string, fp: number, to: string, tp: number): EdgeEntity => ({ id, type: 'edge', factoryId: 'f', v: 0, from, fp, to, tp, tier: 1 });

describe('Zulieferung ohne Item', () => {
  it('liefert nichts in einen Fusionator, der Rest läuft normal weiter', () => {
    const nodes = [
      N('ore', { kind: 'source', item: 'Desc_OreIron_C', rate: 30 }),
      N('sm', { kind: 'machine', building: 'Desc_SmelterMk1_C', recipe: 'Recipe_IngotIron_C' }),
      N('m', { kind: 'merger', building: 'Desc_ConveyorAttachmentMerger_C' }),
      N('kon', { kind: 'machine', building: 'Desc_ConstructorMk1_C', recipe: 'Recipe_IronPlate_C' }),
      N('out', { kind: 'sink' }),
      N('leer', { kind: 'source', rate: 60 }), // noch kein Item gewählt
    ];
    const edges = [E('e1', 'ore', 0, 'sm', 0), E('e2', 'sm', 1, 'm', 0), E('e3', 'm', 3, 'kon', 0), E('e4', 'kon', 1, 'out', 0), E('e5', 'leer', 0, 'm', 1)];
    const r = simulate(new Map(nodes.map((n) => [n.id, n])), new Map(edges.map((e) => [e.id, e])), { blockOut: true, extIn: false });
    expect(r.edges.get('e5')!.flow).toBe(0);
    expect(r.nodes.get('kon')!.eff).toBeCloseTo(1);
    for (const e of r.edges.values()) for (const k of Object.keys(e.items)) expect(k).not.toBe('undefined');
  });
});
