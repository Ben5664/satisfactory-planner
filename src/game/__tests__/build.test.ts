import { describe, expect, it } from 'vitest';
import { Doc } from '../../model/doc';
import type { Entity, FactoryEntity, NodeEntity } from '../../model/types';
import { BUILDINGS, GAME, ITEMS } from '../data';
import { buildPlan, edgeCost, markBuilt, nodeCost, SHARD, SLOOP } from '../build';
import { copyInto, makeTemplate, packBox, turned } from '../template';

(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame ??= () => 0;
const node = (id: string, p: Partial<NodeEntity>): NodeEntity => ({ id, type: 'node', v: 0, factoryId: 'F', kind: 'machine', clock: 1, sloops: 0, x: 0, y: 0, ...p });
const put = (d: Doc, ...es: Entity[]) => d.commit(es.map((e) => ({ t: 'put' as const, e })));
const small = () => {
  const d = new Doc();
  put(d, { id: 'F', type: 'factory', v: 0, name: 'F', status: 'concept' } as FactoryEntity,
    node('a', { building: 'Desc_SmelterMk1_C', recipe: 'Recipe_IngotIron_C' }),
    node('b', { building: 'Desc_ConstructorMk1_C', recipe: 'Recipe_IronPlate_C', x: 20 }),
    node('c', { building: 'Desc_ConstructorMk1_C', recipe: 'Recipe_IronPlate_C', x: 20, y: 20 }),
    node('s', { kind: 'source', item: 'Desc_OreIron_C', x: -10 }),
    { id: 'e', type: 'edge', v: 0, factoryId: 'F', from: 'a', to: 'b', fp: 1, tp: 0, tier: 1 });
  return d;
};

describe('Materialliste', () => {
  it('jedes Gebäude hat Baukosten aus bekannten Items', () => {
    for (const [id, b] of Object.entries(BUILDINGS)) { expect(b.c?.length, id).toBeGreaterThan(0); for (const [it, n] of b.c!) { expect(ITEMS[it], it).toBeTruthy(); expect(n).toBeGreaterThan(0); } }
    expect(GAME.buildCost.belt).toHaveLength(6);
    expect(BUILDINGS.Desc_ConstructorMk1_C.c).toEqual(expect.arrayContaining([['Desc_IronPlateReinforced_C', 2], ['Desc_Cable_C', 8]]));
  });
  it('Power Shards und Somersloops zählen mit', () => {
    const c = nodeCost(node('x', { building: 'Desc_ConstructorMk1_C', clock: 2, sloops: 1 }));
    expect(c[SHARD]).toBe(2); expect(c[SLOOP]).toBe(1);
  });
  it('Bänder je angefangene 2 m, Förderlift wie im Wiki (9–10 m = 10 Eisenplatten)', () => {
    expect(edgeCost(false, 1, 9, 0)).toEqual({ Desc_IronPlate_C: 5 });
    expect(edgeCost(false, 1, 0, 9)).toEqual({ Desc_IronPlate_C: 10 });
    expect(edgeCost(true, 2, 4, 0)).toEqual({ Desc_CopperSheet_C: 4, Desc_Plastic_C: 2 });
  });
  it('Abhaken zählt, senkt das fehlende Material und setzt „In Aufbau“', () => {
    const d = small();
    const p = buildPlan(d, 'F');
    expect(p.total).toBe(4); expect(p.done).toBe(0); expect(p.left).toEqual(p.cost);
    expect(p.groups.find((g) => g.what === 'Recipe_IronPlate_C')!.ids).toEqual(['b', 'c']);
    markBuilt(d, 'F', ['b', 'e'], true);
    const q = buildPlan(d, 'F');
    expect(q.done).toBe(2); expect(q.cost).toEqual(p.cost);
    expect(q.left.Desc_Cable_C).toBe(p.left.Desc_Cable_C - 8);
    expect(d.get<FactoryEntity>('F')!.status).toBe('building');
    d.undo();
    expect(buildPlan(d, 'F').done).toBe(0); expect(d.get<FactoryEntity>('F')!.status).toBe('concept');
    d.patch<FactoryEntity>('F', { status: 'built' });
    expect(buildPlan(d, 'F').left).toEqual({});
  });
});

describe('Vorlagen', () => {
  it('liegt bei 0/0, ohne Linie und Haken, und lässt sich in eine andere Fabrik einsetzen', () => {
    const d = small();
    markBuilt(d, 'F', ['a', 'b'], true);
    const nodes = [...d.nodes('F').values()].filter((n) => n.kind === 'machine').map((n) => ({ ...n, lineId: 'L' })), edges = [...d.edges('F').values()];
    const tpl = makeTemplate('Platten', { nodes, edges });
    expect(packBox(tpl.nodes)).toMatchObject({ x0: 0, y0: 0 });
    expect(tpl.nodes.every((n) => !n.lineId && !n.built)).toBe(true);
    expect(tpl.icon).toBe('Desc_IronPlate_C');
    for (const rot of [0, 1, 2, 3]) {
      const t = turned(tpl, rot), b = packBox(t.nodes), b0 = packBox(tpl.nodes);
      expect([b.x0, b.y0]).toEqual([0, 0]);
      expect([b.w, b.h]).toEqual(rot % 2 ? [b0.h, b0.w] : [b0.w, b0.h]);
      expect(t.edges).toHaveLength(1);
      const c = copyInto(t, 'G', 100, 50);
      expect(c.nodes.every((n) => n.factoryId === 'G' && !nodes.some((o) => o.id === n.id))).toBe(true);
      expect(c.nodes.map((n) => n.id)).toEqual(expect.arrayContaining([c.edges[0].from, c.edges[0].to]));
    }
  });
  it('Plattformen zeigen auf den mitkopierten Bahnhof', () => {
    const p = { nodes: [node('s', { kind: 'station' }), node('p', { kind: 'station', station: 's' })], edges: [] };
    const c = copyInto(makeTemplate('B', p), 'G', 0, 0);
    expect(c.nodes[1].station).toBe(c.nodes[0].id);
  });
});
