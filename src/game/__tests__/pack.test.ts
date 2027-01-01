import { describe, expect, it } from 'vitest';
import { buildFromPlan, enoughArea, type BuildOptions, type Built } from '../layout';
import { solvePlan } from '../solver';
import { simulate } from '../sim';
import { footprint } from '../geometry';

const base = { factoryId: 'f', lineId: null, maxClock: 1, originX: 16, originY: -40, beltMax: 5, pipeMax: 2 };
const make = (item: string, rate: number, area: [number, number, number] | null, extra: Partial<BuildOptions> = {}) => {
  const targets = [{ item, rate }], plan = solvePlan({ targets, inputs: [], alts: new Set(), objective: 'resources' });
  const o: BuildOptions = { ...base, targets, ...extra, area: area ? { w: area[0] * 8, l: area[1] * 8, floors: area[2] } : undefined };
  return { plan, o, b: buildFromPlan(plan, o) };
};
const run = (b: Built) => simulate(new Map(b.nodes.map((n) => [n.id, n])), new Map(b.edges.map((e) => [e.id, e])), { blockOut: true, extIn: false });
const indoor = (b: Built) => b.nodes.filter((n) => n.kind !== 'source' && n.kind !== 'sink' && n.kind !== 'extractor' && n.kind !== 'pressurizer');

const CASES: [string, number, [number, number, number]][] = [
  ['Desc_Computer_C', 5, [10, 10, 3]], ['Desc_Computer_C', 20, [20, 20, 2]], ['Desc_Motor_C', 10, [10, 10, 4]],
  ['Desc_ModularFrameHeavy_C', 5, [16, 16, 4]], ['Desc_Plastic_C', 200, [10, 10, 3]], ['Desc_AluminumIngot_C', 60, [14, 14, 4]],
];

describe('Platzsparend bauen', () => {
  it.each(CASES)('%s %i/min passt auf die Fläche und läuft zu 100 %%', (item, rate, size) => {
    const { b, o } = make(item, rate, size);
    expect(b.pack!.fits).toBe(true);
    expect(b.pack!.floors).toBeLessThanOrEqual(size[2]);
    // dieselbe Anlage wie ohne Vorgabe, nur anders gestellt
    expect(run(b).issues).toEqual([]);
    for (const n of indoor(b)) {
      const [w, l] = footprint(n);
      expect(n.x).toBeGreaterThanOrEqual(b.pack!.x); expect(n.y).toBeGreaterThanOrEqual(b.pack!.y);
      expect(n.x + w).toBeLessThanOrEqual(b.pack!.x + o.area!.w); expect(n.y + l).toBeLessThanOrEqual(b.pack!.y + o.area!.l);
      expect(b.pack!.levels).toContain(n.h ?? 0);
    }
    // nichts steht ineinander
    const ns = b.nodes.map((n) => ({ n, f: footprint(n) }));
    for (let i = 0; i < ns.length; i++) for (let j = 0; j < i; j++) {
      const p = ns[i], q = ns[j];
      if ((p.n.h ?? 0) !== (q.n.h ?? 0)) continue;
      const dx = Math.min(p.n.x + p.f[0], q.n.x + q.f[0]) - Math.max(p.n.x, q.n.x), dy = Math.min(p.n.y + p.f[1], q.n.y + q.f[1]) - Math.max(p.n.y, q.n.y);
      if (dx > 0.01 && dy > 0.01) throw new Error(`${p.n.kind} ${p.n.x},${p.n.y} und ${q.n.kind} ${q.n.x},${q.n.y}`);
    }
  });

  it('braucht deutlich weniger Grundfläche als ohne Vorgabe', () => {
    const size = (b: Built) => { const ns = indoor(b); return (Math.max(...ns.map((n) => n.x + footprint(n)[0])) - Math.min(...ns.map((n) => n.x))) * (Math.max(...ns.map((n) => n.y + footprint(n)[1])) - Math.min(...ns.map((n) => n.y))); };
    expect(size(make('Desc_Computer_C', 20, [20, 20, 2]).b)).toBeLessThan(size(make('Desc_Computer_C', 20, null).b) / 3);
  });

  it('passt es nicht, werden die nötigen Etagen und eine ausreichende Fläche genannt', () => {
    const { plan, o, b } = make('Desc_Computer_C', 20, [10, 10, 1]);
    expect(b.pack!.fits).toBe(false);
    expect(b.pack!.floors).toBeGreaterThan(1);
    expect(buildFromPlan(plan, { ...o, area: { ...o.area!, floors: b.pack!.floors } }).pack!.fits).toBe(true);
    const more = enoughArea(plan, { ...o, area: o.area! })!;
    expect(more.floors).toBe(1);
    expect(buildFromPlan(plan, { ...o, area: more }).pack!.fits).toBe(true);
  });

  it('meldet ein Gebäude, das größer ist als die Fläche', () => {
    const { b } = make('Desc_Computer_C', 5, [2, 2, 5]);
    expect(b.pack).toMatchObject({ fits: false, floors: Infinity });
    expect(b.pack!.tooBig!.building).toBeTruthy();
  });

  it('geht auch mit eigenen Vorkommen', () => {
    const { b } = make('Desc_IronPlateReinforced_C', 20, [10, 10, 2], { nodes: [{ item: 'Desc_OreIron_C', purity: 'normal', count: 6 }] as BuildOptions['nodes'] });
    expect(b.pack!.fits).toBe(true);
    expect(run(b).issues.filter((i) => i.kind !== 'unused')).toEqual([]);
  });
});
