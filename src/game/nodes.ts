import { BELTS, PIPES, extractorFor, extractRate, isFluid, type Milestones, type Purity } from './data';

/** Vorhandene Vorkommen: `count` Stück eines Rohstoffs mit gleicher Reinheit */
export interface ResourceNodes { item: string; purity: Purity; count: number }

export interface NodeOptions {
  /** Erledigte Meilensteine; fehlt = alle */
  ms?: Milestones;
  /** Bevorzugter Miner für feste Rohstoffe */
  miner?: string;
  /** Höchste Taktrate der Abbaugebäude (1 .. 2.5) */
  clock: number;
  beltMax: number;
  pipeMax: number;
}

/** Ein Abbaugebäude auf einem Vorkommen. extra: Dieses Vorkommen fehlt noch (Bedarf über dem Angegebenen). */
export interface NodeUse { building: string; purity: Purity; clock: number; rate: number; extra?: boolean }

const EPS = 1e-6;

/** Höchste Förderrate eines Vorkommens: Miner × Reinheit × Taktrate, höchstens ein volles Band bzw. Rohr. */
export function nodeYield(item: string, purity: Purity, o: NodeOptions): { building?: string; rate: number; full: number } {
  const building = extractorFor(item, o.ms, o.miner);
  if (!building) return { rate: 0, full: 0 };
  const full = extractRate(building, purity, o.clock);
  return { building, full, rate: Math.min(full, isFluid(item) ? PIPES[o.pipeMax - 1] : BELTS[o.beltMax - 1]) };
}

/** Fördermenge aller angegebenen Vorkommen je Rohstoff (pro Minute). */
export function nodeSupply(nodes: ResourceNodes[], o: NodeOptions): Record<string, number> {
  const res: Record<string, number> = {};
  for (const n of nodes) if (n.item && n.count > 0) res[n.item] = (res[n.item] || 0) + nodeYield(n.item, n.purity, o).rate * n.count;
  return res;
}

/**
 * Verteilt eine Fördermenge auf die Vorkommen eines Rohstoffs. Übertaktet wird nur so weit wie nötig
 * (in 50-%-Schritten, je Schritt ein Power Shard); dann so wenige Vorkommen wie möglich, die besten zuerst.
 * Reichen sie nicht, kommen Abbaugebäude mit Reinheit „Variabel“ dazu.
 */
export function assignNodes(item: string, amount: number, nodes: ResourceNodes[], o: NodeOptions): NodeUse[] {
  const mine = nodes.filter((n) => n.item === item && n.count > 0);
  let step = Math.min(1, o.clock);
  while (step < o.clock - EPS && (nodeSupply(mine, { ...o, clock: step })[item] || 0) < amount - EPS) step = Math.min(o.clock, step + 0.5);
  const res: NodeUse[] = [];
  let left = amount;
  const add = (purity: Purity, clockMax: number, extra?: boolean) => {
    const y = nodeYield(item, purity, { ...o, clock: clockMax });
    if (!y.building || !(y.rate > 0)) return false;
    const rate = Math.min(left, y.rate);
    // Taktrate ungerundet: siehe Hinweis zu Wasserkreisläufen in layout.ts
    res.push({ building: y.building, purity, clock: Math.max(0.01, rate / extractRate(y.building, purity)), rate, ...(extra ? { extra } : {}) });
    left -= rate;
    return true;
  };
  const list = mine.flatMap((n) => Array.from({ length: Math.floor(n.count) }, () => n.purity))
    .sort((a, b) => nodeYield(item, b, o).full - nodeYield(item, a, o).full);
  for (const p of list) if (left > 1e-3) add(p, step);
  while (left > 1e-3 && add('variable', o.clock, true));
  return res;
}
