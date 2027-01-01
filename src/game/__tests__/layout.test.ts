import { describe, it, expect } from 'vitest';
import { solvePlan } from '../solver';
import { buildFromPlan } from '../layout';
import { simulate } from '../sim';
import { RECIPES, milestonesUpTo } from '../data';

const ALL_ALTS = new Set(Object.keys(RECIPES).filter((r) => RECIPES[r].alt));

function check(item: string, rate: number, alts: Set<string>, beltMax = 6, pipeMax = 2) {
  const plan = solvePlan({ targets: [{ item, rate }], inputs: [], alts, objective: 'resources' });
  expect(plan.ok).toBe(true);
  const { nodes, edges } = buildFromPlan(plan, { factoryId: 'f', lineId: null, maxClock: 1, originX: 0, originY: 0, targets: [{ item, rate }], beltMax, pipeMax });
  const r = simulate(new Map(nodes.map((n) => [n.id, n])), new Map(edges.map((e) => [e.id, e])), { blockOut: true, extIn: false });
  let minEff = 1, worst = '';
  for (const n of nodes) if (n.kind === 'machine' || n.kind === 'extractor') { const e = r.nodes.get(n.id)!.eff; if (e < minEff) { minEff = e; worst = n.recipe || n.building!; } }
  // Rohstoffe kommen aus echten Abbaugebäuden, nicht aus abstrakten Quellen
  expect(nodes.filter((n) => n.kind === 'source' && n.label === 'raw').length).toBe(0);
  const sink = nodes.find((n) => n.kind === 'sink' && n.label === 'target' && n.item === item)!;
  let got = 0;
  for (const n of nodes) if (n.kind === 'sink' && n.item === item && n.label === 'target') got += r.nodes.get(n.id)!.in[item] || 0;
  // jede Verbindung nutzt einen gültigen Anschluss und höchstens einen pro Port
  const used = new Set<string>();
  for (const e of edges) {
    for (const k of [`${e.from}:o${e.fp}`, `${e.to}:i${e.tp}`]) { expect(used.has(k)).toBe(false); used.add(k); }
  }
  expect(r.issues.filter((i) => i.kind === 'portType')).toEqual([]);
  return { minEff, worst, got, nodes: nodes.length, edges: edges.length, it: r.iterations, sink: !!sink, issues: r.issues };
}

describe('Auto-Bau', () => {
  for (const [item, rate, alts] of [
    ['Desc_IronPlateReinforced_C', 10, new Set<string>()],
    ['Desc_ModularFrame_C', 10, new Set<string>()],
    ['Desc_Computer_C', 5, new Set<string>()],
    ['Desc_Plastic_C', 60, new Set<string>()],
    ['Desc_SpaceElevatorPart_5_C', 2, ALL_ALTS],
    ['Desc_IronPlate_C', 900, new Set<string>()],
    // mehrere Sammelbänder je Item (Splitter teilen 50/50 – Zuteilung muss trotzdem aufgehen)
    ['Desc_ModularFrameHeavy_C', 10, new Set<string>()],
    // Wasser-Kreislauf (Aluminium) und Nebenprodukte
    ['Desc_MotorLightweight_C', 10, new Set<string>()],
  ] as [string, number, Set<string>][]) {
    it(`${item} ${rate}/min läuft mit voller Auslastung`, () => {
      const res = check(item, rate, alts);
      console.log(item, res.nodes, 'Gebäude', res.edges, 'Bänder', 'Iter', res.it, 'min', res.minEff.toFixed(3), res.worst, 'Ziel', res.got.toFixed(2),
        res.issues.slice(0, 4).map((i) => `${i.kind}:${i.item}:${i.a?.toFixed?.(1)}/${i.b?.toFixed?.(1)}`).join(' '));
      expect(res.got).toBeGreaterThan(rate * 0.98);
      expect(res.minEff).toBeGreaterThan(0.97);
    });
  }
  it('niedrige Bandstufe: viele Sammelbänder, trotzdem volle Auslastung', () => {
    const res = check('Desc_ModularFrame_C', 20, new Set(), 3, 1);
    expect(res.got).toBeGreaterThan(19.6);
    expect(res.minEff).toBeGreaterThan(0.97);
  });
  it('setzt Miner auf Vorkommen mit gewählter Reinheit', () => {
    const plan = solvePlan({ targets: [{ item: 'Desc_IronPlate_C', rate: 300 }], inputs: [], alts: new Set(), objective: 'resources' });
    const { nodes } = buildFromPlan(plan, { factoryId: 'f', lineId: null, maxClock: 1, originX: 0, originY: 0, targets: [{ item: 'Desc_IronPlate_C', rate: 300 }], beltMax: 6, pipeMax: 2, ms: milestonesUpTo(4), purity: 'pure' });
    const ex = nodes.filter((n) => n.kind === 'extractor');
    // 450 Eisenerz/min, Miner Mk.2 auf reinem Vorkommen = 240/min → 2 Miner
    expect(ex.length).toBe(2);
    expect(ex.every((n) => n.building === 'Desc_MinerMk2_C' && n.purity === 'pure' && n.item === 'Desc_OreIron_C')).toBe(true);
    expect(ex.reduce((s, n) => s + 240 * n.clock, 0)).toBeCloseTo(450, 3);
  });
  it('Stickstoff aus Quellenextraktoren mit Kompressor', () => {
    const plan = solvePlan({ targets: [{ item: 'Desc_NitricAcid_C', rate: 30 }], inputs: [], alts: new Set(), objective: 'resources' });
    const { nodes } = buildFromPlan(plan, { factoryId: 'f', lineId: null, maxClock: 1, originX: 0, originY: 0, targets: [{ item: 'Desc_NitricAcid_C', rate: 30 }], beltMax: 6, pipeMax: 2 });
    const wells = nodes.filter((n) => n.building === 'Desc_FrackingExtractor_C');
    expect(wells.length).toBeGreaterThan(0);
    expect(wells.every((n) => n.item === 'Desc_NitrogenGas_C')).toBe(true);
    expect(nodes.filter((n) => n.kind === 'pressurizer').length).toBe(Math.ceil(wells.length / 8));
    expect(nodes.some((n) => n.building === 'Desc_WaterPump_C' && !n.purity)).toBe(true);
    const res = check('Desc_NitricAcid_C', 30, new Set());
    expect(res.minEff).toBeGreaterThan(0.97);
  });
  it('respektiert Bandstufe Mk.1', () => {
    const res = check('Desc_IronPlate_C', 120, new Set(), 1, 1);
    expect(res.got).toBeGreaterThan(119);
  });
});
