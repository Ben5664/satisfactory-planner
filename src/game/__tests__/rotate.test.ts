import { describe, it, expect } from 'vitest';
import { solvePlan } from '../solver';
import { buildFromPlan } from '../layout';
import { simulate } from '../sim';
import { rotateGroup, route, portPos, polyLength, footprint } from '../geometry';
import type { EdgeEntity, NodeEntity } from '../../model/types';

function plant() {
  const targets = [{ item: 'Desc_IronPlateReinforced_C', rate: 10 }];
  const plan = solvePlan({ targets, inputs: [], alts: new Set(), objective: 'resources' });
  return buildFromPlan(plan, { factoryId: 'f', lineId: null, maxClock: 1, originX: 0, originY: 0, targets, beltMax: 6, pipeMax: 2 });
}
const sim = (nodes: NodeEntity[], edges: EdgeEntity[]) => simulate(new Map(nodes.map((n) => [n.id, n])), new Map(edges.map((e) => [e.id, e])), { blockOut: true, extIn: false });
const beltLen = (nodes: NodeEntity[], edges: EdgeEntity[]) => {
  const m = new Map(nodes.map((n) => [n.id, n]));
  return edges.map((e) => polyLength(route(portPos(m.get(e.from)!, e.fp!), portPos(m.get(e.to)!, e.tp!), e.mid).pts));
};
const merge = (edges: EdgeEntity[], changed: EdgeEntity[]) => edges.map((e) => changed.find((c) => c.id === e.id) ?? e);

describe('Bereich als Ganzes drehen', () => {
  it('Bänder behalten ihre Länge, die Anlage läuft weiter wie vorher', () => {
    const { nodes, edges: raw } = plant();
    // von Hand verschobene Mittelabschnitte müssen mitdrehen
    const m0 = new Map(nodes.map((n) => [n.id, n]));
    const edges = raw.map((e, i) => (route(portPos(m0.get(e.from)!, e.fp!), portPos(m0.get(e.to)!, e.tp!)).axis && i % 2 ? { ...e, mid: 1.5 } : e));
    expect(edges.some((e) => e.mid)).toBe(true);
    const before = sim(nodes, edges);
    const len0 = beltLen(nodes, edges);
    let ns = nodes, es = edges;
    for (const steps of [1, 1, 3, 1]) {
      const r = rotateGroup(ns, es, steps);
      ns = r.nodes; es = merge(es, r.edges);
      expect(beltLen(ns, es).map((v) => +v.toFixed(6))).toEqual(len0.map((v) => +v.toFixed(6)));
      const after = sim(ns, es);
      expect(after.issues.length).toBe(before.issues.length);
      // ganze Meter bleiben ganze Meter
      for (const n of ns) { expect(Number.isInteger(n.x * 2)).toBe(true); expect(Number.isInteger(n.y * 2)).toBe(true); }
    }
  });

  it('dreht Positionen um die gemeinsame Mitte und jedes Gebäude in sich', () => {
    const N = (id: string, x: number, y: number, rot = 0): NodeEntity => ({ id, type: 'node', factoryId: 'f', v: 0, kind: 'machine', recipe: 'Recipe_IronPlate_C', clock: 1, sloops: 0, x, y, rot });
    const a = N('a', 0, 0), b = N('b', 20, 0);
    const [w, h] = footprint(a);
    const r = rotateGroup([a, b], [], 1);
    const [ra, rb] = r.nodes;
    expect(ra.rot).toBe(1); expect(rb.rot).toBe(1);
    // nebeneinander → übereinander (im Uhrzeigersinn: a oben, b unten), gleicher Abstand der Mitten
    const c = (n: NodeEntity) => { const [fw, fh] = footprint(n); return [n.x + fw / 2, n.y + fh / 2]; };
    expect(c(ra)[0]).toBeCloseTo(c(rb)[0]);
    expect(c(rb)[1] - c(ra)[1]).toBeCloseTo(20);
    expect(footprint(ra)).toEqual([h, w]);
    // Fundament-Raster: Mitten bleiben auf dem 4-m-Raster
    const g = rotateGroup([N('a', 4 - w / 2, 4 - h / 2), N('b', 36 - w / 2, 12 - h / 2)], [], 1, 4).nodes;
    for (const n of g) { const [x, y] = c(n); expect(x % 4).toBeCloseTo(0); expect(y % 4).toBeCloseTo(0); }
  });
});
