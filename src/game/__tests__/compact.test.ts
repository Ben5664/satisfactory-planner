import { describe, expect, it } from 'vitest';
import { Doc } from '../../model/doc';
import type { EdgeEntity, NodeEntity } from '../../model/types';
import { factoryResult } from '../calc';
import { compactGraph } from '../compact';

(globalThis as unknown as { requestAnimationFrame: (cb: () => void) => void }).requestAnimationFrame = (cb) => setTimeout(cb, 0);

const ORE = 'Desc_OreIron_C', INGOT = 'Desc_IronIngot_C', BOX = 'Desc_StorageContainerMk1_C';
const N = (id: string, q: Partial<NodeEntity>): NodeEntity => ({ id, type: 'node', factoryId: 'F', v: 1, kind: 'storage', clock: 1, sloops: 0, x: 0, y: 0, ...(q.kind && q.kind !== 'storage' ? {} : { building: BOX }), ...q });
const E = (from: string, fp: number, to: string, tp = 0): EdgeEntity => ({ id: `${from}-${to}`, type: 'edge', factoryId: 'F', v: 1, from, fp, to, tp, tier: 3 });
const graph = (nodes: NodeEntity[], edges: EdgeEntity[], filter?: (n: NodeEntity) => boolean) => {
  const d = new Doc();
  d.load([{ id: 'F', type: 'factory', name: 'F', v: 1 }, ...nodes, ...edges]);
  return compactGraph(d, 'F', factoryResult(d, 'F'), filter);
};
const src = N('s', { kind: 'source', item: ORE, rate: 30 }), smelter = N('m', { kind: 'machine', recipe: 'Recipe_IngotIron_C' });

describe('Lager in der Kompaktansicht', () => {
  it('Zwischenlager und Endlager stehen als Kasten im Fluss', () => {
    const { groups, links } = graph([src, smelter, N('a', {}), N('b', {})], [E('s', 0, 'a'), E('a', 1, 'm'), E('m', 1, 'b')]);
    const a = groups.find((g) => g.nodes.includes('a'))!, b = groups.find((g) => g.nodes.includes('b'))!, m = groups.find((g) => g.kind === 'machine')!;
    expect([a.kind, a.item, b.kind, b.item]).toEqual(['storage', ORE, 'storage', INGOT]);
    expect(links.find((l) => l.from === a.key && l.to === m.key)!.rate).toBeCloseTo(30, 2);
    expect(links.find((l) => l.from === m.key && l.to === b.key)!.rate).toBeCloseTo(30, 2);
    expect(a.issues + b.issues).toBe(0);
    expect(b.col).toBeGreaterThan(m.col);
  });

  it('eine Container-Kette ist ein Kasten und zählt die Menge nur einmal', () => {
    const { groups } = graph([src, N('a', {}), N('b', {}), N('c', {})], [E('s', 0, 'a'), E('a', 1, 'b'), E('b', 1, 'c')]);
    const g = groups.filter((x) => x.kind === 'storage');
    expect(g).toHaveLength(1);
    expect(g[0].count).toBe(3);
    expect(g[0].in[ORE]).toBeCloseTo(30, 2);
    expect(g[0].out[ORE] || 0).toBeCloseTo(0, 2);
  });

  it('gleicher Inhalt: Zwischen- und Endlager sowie andere Schilder bleiben getrennt', () => {
    const sp = N('sp', { kind: 'splitter' });
    const { groups } = graph([{ ...src, rate: 60 }, sp, smelter, N('a', {}), N('b', {}), N('c', { label: 'Reserve' })],
      [E('s', 0, 'sp'), E('sp', 1, 'a'), E('sp', 2, 'b'), E('sp', 3, 'c'), E('a', 1, 'm')]);
    expect(groups.filter((g) => g.kind === 'storage').map((g) => g.nodes.join()).sort()).toEqual(['a', 'b', 'c']);
  });

  it('nicht angeschlossene Lager und Flüssigkeitsspeicher fehlen nicht', () => {
    const { groups } = graph([N('a', {}), N('t', { kind: 'tank', building: 'Desc_PipeStorageTank_C' })], []);
    expect(groups.map((g) => [g.kind, g.nodes[0]]).sort()).toEqual([['storage', 'a'], ['storage', 't']]);
  });

  it('nur eine Linie gezeigt: Lager anderer Linien bleiben Durchgang', () => {
    const { groups, links } = graph([{ ...src, lineId: 'L' }, { ...smelter, lineId: 'L' }, N('a', {}), N('k', { kind: 'sink', item: INGOT, lineId: 'L' })], [E('s', 0, 'a'), E('a', 1, 'm'), E('m', 1, 'k')], (n) => n.lineId === 'L');
    expect(groups.some((g) => g.kind === 'storage')).toBe(false);
    expect(links.find((l) => l.item === ORE)!.rate).toBeCloseTo(30, 2);
  });
});
