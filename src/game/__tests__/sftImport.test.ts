import { describe, it, expect, beforeAll } from 'vitest';
import text from './fixtures/computer-factory.sft?raw';
import { parseSft } from '../sftImport';
import { buildFromPlan } from '../layout';
import { Doc } from '../../model/doc';
import { factoryResult } from '../calc';

beforeAll(() => { (globalThis as unknown as { requestAnimationFrame: (cb: () => void) => void }).requestAnimationFrame = (cb) => setTimeout(cb, 0); });

describe('Import aus Satisfactory Tools (.sft)', () => {
  it('liest den Computer-Plan', async () => {
    const [p] = await parseSft(text);
    expect(p.name).toBe('Computer factory');
    expect(p.targets).toEqual([{ item: 'Desc_Computer_C', rate: 10 }]);
    expect(p.plan.recipes.find((r) => r.recipe === 'Recipe_Computer_C')!.machines).toBeCloseTo(4, 6);
    expect(p.plan.recipes.find((r) => r.recipe === 'Recipe_Alternate_CircuitBoard_1_C')!.machines).toBeCloseTo(3.2, 6);
    expect(p.plan.mined['Desc_LiquidOil_C']).toBeCloseTo(240, 6);
    expect(p.plan.surplus['Desc_HeavyOilResidue_C']).toBeCloseTo(80, 6);
    expect(p.alts).toContain('Recipe_Alternate_FusedWire_C');
    expect(p.warnings).toEqual([]);
  });
  it('baut daraus eine laufende Fabrik', async () => {
    const [p] = await parseSft(text);
    const d = new Doc();
    d.load([{ id: 'F', type: 'factory', name: 'F', v: 1 }]);
    const { nodes, edges } = buildFromPlan(p.plan, { factoryId: 'F', lineId: null, maxClock: 1, originX: 0, originY: 0, targets: p.targets, beltMax: 6, pipeMax: 2 });
    d.load([...d.snapshot(), ...nodes, ...edges]);
    const r = factoryResult(d, 'F');
    const sink = nodes.find((n) => n.kind === 'sink' && n.item === 'Desc_Computer_C')!;
    expect(r.nodes.get(sink.id)!.in['Desc_Computer_C']).toBeCloseTo(10, 2);
  });
});

import { compactGraph } from '../compact';
describe('Kompaktansicht', () => {
  it('fasst die importierte Computer-Fabrik nach Rezept zusammen und verfolgt die Flüsse durch Splitter/Merger', async () => {
    const [p] = await parseSft(text);
    const d = new Doc();
    d.load([{ id: 'F', type: 'factory', name: 'F', v: 1 }]);
    const { nodes, edges } = buildFromPlan(p.plan, { factoryId: 'F', lineId: null, maxClock: 1, originX: 0, originY: 0, targets: p.targets, beltMax: 6, pipeMax: 2 });
    d.load([...d.snapshot(), ...nodes, ...edges]);
    const { groups, links } = compactGraph(d, 'F', factoryResult(d, 'F'));
    const comp = groups.find((g) => g.recipe === 'Recipe_Computer_C')!;
    expect(comp.count).toBe(4);
    const cb = groups.find((g) => g.recipe === 'Recipe_Alternate_CircuitBoard_1_C')!;
    const l = links.find((x) => x.from === cb.key && x.to === comp.key && x.item === 'Desc_CircuitBoard_C')!;
    expect(l.rate).toBeCloseTo(40, 1);
    const out = groups.find((g) => g.kind === 'sink' && g.item === 'Desc_Computer_C')!;
    expect(out.col).toBeGreaterThan(comp.col);
    expect(links.find((x) => x.from === comp.key && x.to === out.key)!.rate).toBeCloseTo(10, 2);
    // keine Splitter/Merger als Kasten
    expect(groups.every((g) => g.kind !== 'other')).toBe(true);
    // Pfeile laufen nicht durch Kästen, Beschriftungen überlappen weder Kästen noch einander
    const BW = 250;
    for (const l of links) {
      for (const [xi, xo, y] of l.way) {
        for (const g of groups) {
          const xOverlap = Math.min(xo, g.x + BW) - Math.max(xi, g.x) > 0;
          if (xOverlap) expect(y < g.y - 1 || y > g.y + g.h + 1).toBe(true);
        }
      }
    }
    const rects = [...groups.map((g) => [g.x, g.y, g.x + BW, g.y + g.h]), ...links.map((l) => [l.label.x - l.label.w / 2, l.label.y - 15, l.label.x + l.label.w / 2, l.label.y + 15])];
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const [a, b] = [rects[i], rects[j]];
      expect(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1]).toBe(true);
    }
  });
});
