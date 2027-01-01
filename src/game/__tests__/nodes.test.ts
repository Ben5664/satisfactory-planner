import { describe, it, expect } from 'vitest';
import { solvePlan, solveScaled, suggestProducts, type PlanRequest } from '../solver';
import { nodeSupply, assignNodes, type ResourceNodes, type NodeOptions } from '../nodes';
import { buildFromPlan } from '../layout';
import { simulate } from '../sim';
import { powerItem } from '../power';
import { ITEMS, RECIPES, milestonesUpTo } from '../data';

const IRON = 'Desc_OreIron_C', COPPER = 'Desc_OreCopper_C', STONE = 'Desc_Stone_C', COAL = 'Desc_Coal_C', OIL = 'Desc_LiquidOil_C';
const ALL_ALTS = new Set(Object.keys(RECIPES).filter((r) => RECIPES[r].alt));
const opt: NodeOptions = { ms: milestonesUpTo(9), clock: 1, beltMax: 6, pipeMax: 2 };

function request(item: string, nodes: ResourceNodes[], o: NodeOptions = opt, p: Partial<PlanRequest> = {}): PlanRequest {
  return { targets: [{ item, rate: 1, max: true }], inputs: [], alts: new Set(), objective: 'resources', ms: o.ms, nodes: nodeSupply(nodes, o), ...p };
}
/** Plant, baut und simuliert: Ausbeute am Ziel und schlechteste Auslastung */
function build(req: PlanRequest, nodes: ResourceNodes[], o: NodeOptions = opt, maxClock = 1, plan = solvePlan(req)) {
  expect(plan.message).toBeUndefined();
  const { nodes: ns, edges } = buildFromPlan(plan, { factoryId: 'f', lineId: null, maxClock, originX: 0, originY: 0, targets: plan.targets!, beltMax: o.beltMax, pipeMax: o.pipeMax, ms: o.ms, miner: o.miner, nodes, nodeClock: o.clock });
  const r = simulate(new Map(ns.map((n) => [n.id, n])), new Map(edges.map((e) => [e.id, e])), { blockOut: true, extIn: false });
  const target = plan.targets![0];
  let got = 0, minEff = 1;
  for (const n of ns) {
    if (n.kind === 'sink' && n.item === target.item && n.label === 'target') got += r.nodes.get(n.id)!.in[target.item] || 0;
    if (n.kind === 'machine' || n.kind === 'extractor' || n.kind === 'generator') minEff = Math.min(minEff, r.nodes.get(n.id)!.eff);
  }
  const used = new Set<string>();
  for (const e of edges) for (const k of [`${e.from}:o${e.fp}`, `${e.to}:i${e.tp}`]) { expect(used.has(k)).toBe(false); used.add(k); }
  expect(ns.every((n) => n.clock <= Math.max(maxClock, o.clock) + 1e-6)).toBe(true);
  return { plan, ns, got, want: target.rate, minEff, miners: ns.filter((n) => n.kind === 'extractor' && n.purity) };
}

describe('Vorkommen: Fördermenge', () => {
  it('Reinheit, Anzahl, Miner, Takt und Bandgrenze', () => {
    const n: ResourceNodes[] = [{ item: IRON, purity: 'pure', count: 2 }, { item: IRON, purity: 'impure', count: 1 }];
    expect(nodeSupply(n, { ...opt, ms: milestonesUpTo(0), beltMax: 6 })[IRON]).toBe(2 * 120 + 30);
    expect(nodeSupply(n, opt)[IRON]).toBe(2 * 480 + 120);
    expect(nodeSupply(n, { ...opt, clock: 2.5 })[IRON]).toBe(2 * 1200 + 300);
    // Band Mk.3 schafft nur 270/min je Miner
    expect(nodeSupply(n, { ...opt, beltMax: 3 })[IRON]).toBe(2 * 270 + 120);
  });
  it('übertaktet nur so weit wie nötig und nutzt die besten Vorkommen zuerst', () => {
    const n: ResourceNodes[] = [{ item: IRON, purity: 'impure', count: 2 }, { item: IRON, purity: 'pure', count: 1 }];
    const low = assignNodes(IRON, 300, n, { ...opt, clock: 2.5 });
    expect(low.map((x) => x.purity)).toEqual(['pure']);
    expect(low[0].clock).toBeCloseTo(300 / 480, 6);
    const high = assignNodes(IRON, 1000, n, { ...opt, clock: 2.5 });
    expect(high.every((x) => !x.extra && x.clock <= 1.5 + 1e-9)).toBe(true);
    expect(high.reduce((s, x) => s + x.rate, 0)).toBeCloseTo(1000, 3);
    // mehr als vorhanden: fehlende Vorkommen als „Variabel“
    const over = assignNodes(IRON, 900, n, opt);
    expect(over.filter((x) => x.extra).map((x) => x.purity)).toEqual(['variable']);
  });
});

describe('Vorkommen: beste Fabrik planen', () => {
  it('Eisenplatten aus einem normalen Vorkommen: 240 Erz → 160 Platten', () => {
    const r = solvePlan(request('Desc_IronPlate_C', [{ item: IRON, purity: 'normal', count: 1 }]));
    expect(r.maxT).toBeCloseTo(160, 4);
    expect(r.limitedBy).toEqual([{ item: IRON, kind: 'node' }]);
  });
  it('fehlender Rohstoff wird benannt; mit Häkchen wird er zusätzlich abgebaut', () => {
    const n: ResourceNodes[] = [{ item: IRON, purity: 'normal', count: 1 }];
    const r = solvePlan(request('Desc_Motor_C', n));
    expect(r.ok).toBe(false);
    expect(r.message).toContain('Kupfererz');
    const more = solvePlan(request('Desc_Motor_C', n, opt, { mineOthers: true }));
    expect(more.ok).toBe(true);
    expect(more.mined[COPPER]).toBeGreaterThan(0);
    expect(more.mined[IRON]).toBeCloseTo(240, 2);
    // Konverter dürfen das angegebene Eisen nicht aus SAM ersetzen
    expect(more.recipes.some((x) => RECIPES[x.recipe]?.out[0][0] === IRON)).toBe(false);
    expect(more.limitedBy).toEqual([{ item: IRON, kind: 'node' }]);
  });
  it('feste Menge über den Vorkommen: sagt, wie viel nötig wäre', () => {
    const r = solvePlan({ ...request('Desc_IronPlate_C', [{ item: IRON, purity: 'normal', count: 1 }]), targets: [{ item: 'Desc_IronPlate_C', rate: 300 }] });
    expect(r.ok).toBe(false);
    expect(r.message).toContain('450');
  });
  it('Zulieferung zusätzlich zu den Vorkommen', () => {
    const n: ResourceNodes[] = [{ item: IRON, purity: 'normal', count: 1 }];
    const req = request('Desc_IronPlate_C', n, opt, { inputs: [{ item: 'Desc_IronIngot_C', rate: 60 }, { item: IRON, rate: 30 }] });
    // Barren als fester Input werden sonst nicht selbst hergestellt – hier ausdrücklich erlaubt
    req.inputs[0].own = true;
    const b = build(req, n);
    expect(b.want).toBeCloseTo((240 + 30 + 60) / 1.5, 3);
    expect(b.got).toBeCloseTo(b.want, 1);
  });

  const cases: [string, string, ResourceNodes[], NodeOptions, number, Set<string>][] = [
    ['Verstärkte Platten, gemischte Reinheiten', 'Desc_IronPlateReinforced_C', [{ item: IRON, purity: 'pure', count: 1 }, { item: IRON, purity: 'normal', count: 2 }, { item: IRON, purity: 'impure', count: 1 }], opt, 1, new Set()],
    ['Motoren aus vier Rohstoffen', 'Desc_Motor_C', [{ item: IRON, purity: 'pure', count: 2 }, { item: COPPER, purity: 'normal', count: 1 }, { item: COAL, purity: 'impure', count: 3 }, { item: STONE, purity: 'normal', count: 1 }], opt, 1, new Set()],
    ['niedrige Stufe, Band Mk.2, viele kleine Vorkommen', 'Desc_ModularFrame_C', [{ item: IRON, purity: 'pure', count: 3 }, { item: IRON, purity: 'impure', count: 2 }], { ms: milestonesUpTo(2), clock: 1, beltMax: 2, pipeMax: 1 }, 1, new Set()],
    ['übertaktete Miner und Maschinen', 'Desc_ModularFrameHeavy_C', [{ item: IRON, purity: 'pure', count: 2 }, { item: COAL, purity: 'normal', count: 1 }, { item: STONE, purity: 'normal', count: 1 }], { ...opt, clock: 2.5 }, 2.5, new Set()],
    ['Öl mit Nebenprodukt', 'Desc_Plastic_C', [{ item: OIL, purity: 'pure', count: 1 }, { item: OIL, purity: 'impure', count: 2 }], opt, 1, new Set()],
    ['Computer mit Alternativrezepten', 'Desc_Computer_C', [{ item: OIL, purity: 'normal', count: 2 }, { item: COPPER, purity: 'pure', count: 1 }, { item: IRON, purity: 'normal', count: 1 }, { item: COAL, purity: 'normal', count: 1 }, { item: STONE, purity: 'normal', count: 1 }], opt, 1, ALL_ALTS],
    ['Aluminium mit Wasserkreislauf', 'Desc_AluminumIngot_C', [{ item: 'Desc_OreBauxite_C', purity: 'normal', count: 3 }, { item: COAL, purity: 'normal', count: 2 }, { item: 'Desc_RawQuartz_C', purity: 'pure', count: 1 }], opt, 1, new Set()],
    ['Strom aus Kohle', powerItem('Desc_GeneratorCoal_C', COAL), [{ item: COAL, purity: 'normal', count: 2 }, { item: COAL, purity: 'pure', count: 1 }], opt, 1, new Set()],
  ];
  for (const [name, item, nodes, o, clock, alts] of cases) it(`${name}: gebaut wie gerechnet`, () => {
    const b = build(request(item, nodes, o, { alts }), nodes, o, clock);
    if (!item.startsWith('__power')) expect(b.got).toBeGreaterThan(b.want * 0.99);
    expect(b.minEff).toBeGreaterThan(0.97);
    // nie mehr Miner je Reinheit als Vorkommen angegeben
    const have = new Map<string, number>();
    for (const n of nodes) have.set(n.item + n.purity, (have.get(n.item + n.purity) || 0) + n.count);
    const used = new Map<string, number>();
    for (const m of b.miners) used.set(m.item! + m.purity, (used.get(m.item! + m.purity) || 0) + 1);
    for (const [k, v] of used) expect(v).toBeLessThanOrEqual(have.get(k) || 0);
  });

  it('mehr als das Maximum: Fehlmenge und zusätzliches Vorkommen', () => {
    const n: ResourceNodes[] = [{ item: IRON, purity: 'normal', count: 1 }];
    const req = request('Desc_IronPlate_C', n);
    const up = solveScaled(req, 200);
    expect(up.minedExtra![IRON]).toBeCloseTo(60, 3);
    expect(up.mined[IRON]).toBeCloseTo(300, 3);
    const b = build(req, n, opt, 1, up);
    expect(b.miners.map((m) => m.purity)).toEqual(['normal', 'variable']);
    expect(b.got).toBeCloseTo(200, 1);
  });
  it('Produktvorschläge: nur Herstellbares, nach AWESOME-Punkten sortiert', () => {
    const s = suggestProducts(request('', [{ item: IRON, purity: 'normal', count: 2 }, { item: STONE, purity: 'normal', count: 1 }], opt, { targets: [] }));
    const big = suggestProducts(request('', [IRON, COPPER, STONE, COAL, OIL, 'Desc_OreGold_C', 'Desc_RawQuartz_C', 'Desc_Sulfur_C', 'Desc_OreBauxite_C'].map((item) => ({ item, purity: 'pure' as const, count: 2 })), opt, { targets: [], alts: ALL_ALTS }));
    // Flüssigkeiten lassen sich nicht schreddern und haben keinen vergleichbaren Wert
    expect(big.length).toBeGreaterThan(40);
    expect(big.some((x) => ITEMS[x.item].liq)).toBe(false);
    expect(s.some((x) => x.item === 'Desc_ModularFrame_C')).toBe(true);
    expect(s.some((x) => x.item === 'Desc_Motor_C')).toBe(false);
    for (let i = 1; i < s.length; i++) expect(s[i].points).toBeLessThanOrEqual(s[i - 1].points);
  });
});
