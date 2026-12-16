import { describe, it, expect } from 'vitest';
import { simulate } from '../sim';
import { ports, footprint } from '../geometry';
import type { EdgeEntity, NodeEntity } from '../../model/types';

const N = (id: string, q: Partial<NodeEntity>): NodeEntity => ({ id, type: 'node', factoryId: 'f', v: 0, kind: 'source', clock: 1, sloops: 0, x: 0, y: 0, ...q });
const E = (id: string, from: string, fp: number, to: string, tp: number): EdgeEntity => ({ id, type: 'edge', factoryId: 'f', v: 0, from, fp, to, tp, tier: 3 });

describe('Industrieller Lagercontainer', () => {
  it('hat 2 Eingänge und 2 Ausgänge und die Grundfläche des Lagercontainers', () => {
    const c = N('c', { kind: 'storage', building: 'Desc_StorageContainerMk2_C' });
    const ps = ports(c);
    expect(ps.filter((p) => !p.out)).toHaveLength(2);
    expect(ps.filter((p) => p.out)).toHaveLength(2);
    expect(footprint(c)).toEqual(footprint(N('d', { kind: 'storage', building: 'Desc_StorageContainerMk1_C' })));
  });

  it('zwei Zuläufe, zwei Abnehmer: was einer nicht nimmt, bekommt der andere', () => {
    const nodes = [
      N('a', { kind: 'source', item: 'Desc_OreIron_C', rate: 60 }),
      N('b', { kind: 'source', item: 'Desc_OreIron_C', rate: 60 }),
      N('c', { kind: 'storage', building: 'Desc_StorageContainerMk2_C' }),
      N('m', { kind: 'machine', recipe: 'Recipe_IngotIron_C' }), // nimmt 30/min
      N('s', { kind: 'sink', item: 'Desc_OreIron_C' }),
      N('t', { kind: 'sink', item: 'Desc_IronIngot_C' }),
    ];
    const edges = [E('e1', 'a', 0, 'c', 0), E('e2', 'b', 0, 'c', 1), E('e3', 'c', 2, 'm', 0), E('e4', 'c', 3, 's', 0), E('e5', 'm', 1, 't', 0)];
    const r = simulate(new Map(nodes.map((n) => [n.id, n])), new Map(edges.map((e) => [e.id, e])), { blockOut: true, extIn: false });
    expect(r.edges.get('e3')!.flow).toBeCloseTo(30);
    expect(r.edges.get('e4')!.flow).toBeCloseTo(90);
  });
});
