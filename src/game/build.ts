import type { Doc } from '../model/doc';
import type { EdgeEntity, FactoryEntity, NodeEntity, Op } from '../model/types';
import { GAME, BUILDINGS, shardsFor } from './data';
import { isVirtual, nodeBuilding, polyLength, portPos, route } from './geometry';
import { factoryResult, type Rates } from './calc';

/** Bänder, Lifte und Rohre kosten je angefangene 2 m (Bänder und Lifte laut Wiki; Rohre gleich gerechnet, ungeprüft) */
const METERS_PER_COST = 2;
export const SHARD = 'Desc_CrystalShard_C';
export const SLOOP = 'Desc_WAT1_C';

/** Gleiche Gebäude mit gleichem Rezept bzw. Bänder einer Stufe: eine Zeile der Checkliste */
export interface BuildGroup {
  key: string; kind: 'node' | 'belt' | 'pipe';
  building?: string; /** Rezept, Rohstoff oder Brennstoff */ what?: string;
  tier?: number; /** Meter (Bänder und Rohre) */ length: number;
  ids: string[]; /** noch nicht gebaut */ open: string[];
}
export interface BuildPlan { groups: BuildGroup[]; total: number; done: number; /** Material insgesamt und für das, was noch fehlt */ cost: Rates; left: Rates }

const pay = (to: Rates, cost: [string, number][] | undefined, n = 1) => { for (const [it, a] of cost || []) to[it] = (to[it] || 0) + a * n; };

/** Anschaffungskosten eines Gebäudes samt Power Shards und Somersloops */
export function nodeCost(n: NodeEntity): Rates {
  const out: Rates = {}, b = nodeBuilding(n), k = Math.max(1, n.count || 1);
  if (isVirtual(n) || !b) return out;
  pay(out, BUILDINGS[b]?.c, k);
  const sh = shardsFor(n.clock ?? 1) * k, sl = (n.sloops || 0) * k;
  if (sh) out[SHARD] = sh;
  if (sl) out[SLOOP] = sl;
  return out;
}

/** Kosten eines Bands oder Rohrs: `len` Meter am Boden, `rise` Meter Höhenunterschied (Band: Förderlift) */
export function edgeCost(fluid: boolean, tier: number, len: number, rise: number): Rates {
  const out: Rates = {}, c = GAME.buildCost, units = (m: number) => Math.ceil(m / METERS_PER_COST - 1e-6);
  if (fluid) pay(out, c.pipe[tier - 1], Math.max(1, units(len + rise)));
  else {
    if (len > 0.01 || rise < 0.01) pay(out, c.belt[tier - 1], Math.max(1, units(len)));
    if (rise > 0.01) pay(out, c.lift[tier - 1], units(rise));
  }
  return out;
}

const KIND_ORDER: Partial<Record<NodeEntity['kind'], number>> = { extractor: 0, pressurizer: 1, machine: 2, generator: 3, station: 4, storage: 5, tank: 5, awesome: 6, depot: 6 };

/** Checkliste und Material einer Fabrik. Steht sie schon („Aufgebaut“), gilt alles als gebaut. */
export function buildPlan(d: Doc, factoryId: string): BuildPlan {
  const all = d.get<FactoryEntity>(factoryId)?.status === 'built';
  const p: BuildPlan = { groups: [], total: 0, done: 0, cost: {}, left: {} };
  const by = new Map<string, BuildGroup & { order: number }>();
  const add = (e: NodeEntity | EdgeEntity, g: Omit<BuildGroup, 'ids' | 'open' | 'length'>, order: number, length: number, cost: Rates) => {
    let x = by.get(g.key);
    if (!x) by.set(g.key, (x = { ...g, ids: [], open: [], length: 0, order }));
    x.ids.push(e.id); x.length += length;
    p.total++;
    pay(p.cost, Object.entries(cost));
    if (all || e.built) p.done++; else { x.open.push(e.id); pay(p.left, Object.entries(cost)); }
  };
  const nodes = d.nodes(factoryId), fr = factoryResult(d, factoryId);
  const rows = [...nodes.values()].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const n of rows) {
    const b = nodeBuilding(n);
    if (isVirtual(n) || !b) continue;
    const what = n.kind === 'machine' ? n.recipe : n.kind === 'extractor' || n.kind === 'generator' ? n.item : undefined;
    add(n, { key: `${b}|${what || ''}`, kind: 'node', building: b, what }, KIND_ORDER[n.kind] ?? 7, 0, nodeCost(n));
  }
  for (const e of d.edges(factoryId).values()) {
    const a = nodes.get(e.from), b = nodes.get(e.to), r = fr.edges.get(e.id);
    if (!a || !b || !r) continue;
    const len = polyLength(route(portPos(a, r.fp), portPos(b, r.tp), e.mid || 0).pts), rise = Math.abs((a.h || 0) - (b.h || 0));
    const kind = r.fluid ? 'pipe' : 'belt';
    add(e, { key: `${kind}${r.tier}`, kind, tier: r.tier }, r.fluid ? 9 : 8, len + rise, edgeCost(r.fluid, r.tier, len, rise));
  }
  p.groups = [...by.values()].sort((a, b) => a.order - b.order || b.ids.length - a.ids.length || a.key.localeCompare(b.key));
  return p;
}

/** Als gebaut (oder wieder offen) markieren. Wer in einem Konzept etwas abhakt, baut: Status wird „In Aufbau“. */
export function markBuilt(d: Doc, factoryId: string, ids: string[], built: boolean) {
  const ops: Op[] = [];
  for (const id of ids) {
    const e = d.get(id);
    if ((e?.type === 'node' || e?.type === 'edge') && !!e.built !== built) ops.push({ t: 'put', e: { ...e, built: built || undefined } });
  }
  const f = d.get<FactoryEntity>(factoryId);
  if (ops.length && built && f && (!f.status || f.status === 'concept')) ops.push({ t: 'put', e: { ...f, status: 'building' } });
  d.commit(ops);
}
