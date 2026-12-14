import { simulate, type SimResult, type Rates, type SimOptions } from './sim';
import { nodeBuilding, isVirtual } from './geometry';
import type { NodeEntity } from '../model/types';
import type { Doc } from '../model/doc';

export type { Rates, SimResult };

export function simOptions(d: Doc): SimOptions {
  const s = d.settings();
  return { blockOut: s.blockOut !== false, extIn: !!s.extIn };
}

const cache = new Map<string, { rev: number; sv: number; res: SimResult }>();
/** Simulationsergebnis einer Fabrik (zwischengespeichert, bis sich etwas ändert). */
export function factoryResult(d: Doc, factoryId: string): SimResult {
  const rev = d.factoryRev.get(factoryId) || 0;
  const sv = d.settings().v;
  const c = cache.get(factoryId);
  if (c && c.rev === rev && c.sv === sv) return c.res;
  const res = simulate(d.nodes(factoryId), d.edges(factoryId), simOptions(d));
  cache.set(factoryId, { rev, sv, res });
  return res;
}

export interface GroupStats {
  /** Von außen: Quellen, Bänder von außerhalb, extern versorgte Eingänge */
  inputs: Rates;
  /** Selbst abgebaut */
  raw: Rates;
  /** Nach außen: Ausgänge, Senken, Bänder nach außerhalb, frei laufende Ausgänge */
  outputs: Rates;
  produced: Rates;
  consumed: Rates;
  /** Leistungsaufnahme bei Volllast (MW) */
  power: number;
  /** Aktuelle Leistungsaufnahme (MW) */
  powerNow: number;
  gen: number;
  machines: Record<string, number>;
  shards: number;
  sloops: number;
  /** Gebäude mit Problemen */
  bottleneck: number;
  issues: number;
  nodeCount: number;
}

const add = (r: Rates, it: string | undefined, v: number) => { if (it && v > 1e-9) r[it] = (r[it] || 0) + v; };

/** Kennzahlen einer Menge von Gebäuden (Produktionslinie oder ganze Fabrik). */
export function groupStats(d: Doc, factoryId: string, filter: (n: NodeEntity) => boolean): GroupStats {
  const fr = factoryResult(d, factoryId);
  const nodes = d.nodes(factoryId);
  const s: GroupStats = { inputs: {}, raw: {}, outputs: {}, produced: {}, consumed: {}, power: 0, powerNow: 0, gen: 0, machines: {}, shards: 0, sloops: 0, bottleneck: 0, issues: 0, nodeCount: 0 };
  const inSet = new Set<string>();
  for (const n of nodes.values()) if (n.kind !== 'note' && filter(n)) inSet.add(n.id);
  const sentOut = new Map<string, Rates>();
  for (const e of d.edges(factoryId).values()) {
    const r = fr.edges.get(e.id);
    if (!r) continue;
    const a = inSet.has(e.from), b = inSet.has(e.to);
    let so = sentOut.get(e.from); if (!so) sentOut.set(e.from, (so = {}));
    for (const it in r.items) {
      so[it] = (so[it] || 0) + r.items[it];
      if (a && !b) add(s.outputs, it, r.items[it]);
      if (!a && b) add(s.inputs, it, r.items[it]);
    }
  }
  for (const id of inSet) {
    const n = nodes.get(id)!;
    const r = fr.nodes.get(id);
    if (!r) continue;
    s.nodeCount++;
    s.power += r.powerMax; s.powerNow += r.power; s.gen += r.gen; s.shards += r.shards; s.sloops += r.sloops;
    if (!isVirtual(n)) {
      const b = nodeBuilding(n);
      if (b) s.machines[b] = (s.machines[b] || 0) + Math.max(1, n.count || 1);
    }
    if (r.issues.length) { s.issues += r.issues.length; if (n.kind === 'machine' || n.kind === 'generator' || n.kind === 'extractor') s.bottleneck++; }
    switch (n.kind) {
      case 'source': for (const it in r.out) add(n.label === 'raw' ? s.raw : s.inputs, it, r.out[it]); break;
      case 'extractor': for (const it in r.out) { add(s.raw, it, r.out[it]); add(s.produced, it, r.out[it]); } break;
      case 'sink': case 'awesome': for (const it in r.in) add(s.outputs, it, r.in[it]); break;
      case 'storage': case 'tank': {
        let hasOut = false;
        for (const e of d.edges(factoryId).values()) if (e.from === id) { hasOut = true; break; }
        if (!hasOut) for (const it in r.in) add(s.outputs, it, r.in[it]);
        break;
      }
      case 'machine': case 'generator': {
        for (const it in r.in) add(s.consumed, it, r.in[it]);
        for (const it in r.out) add(s.produced, it, r.out[it]);
        for (const it in r.ext || {}) add(s.inputs, it, r.ext![it]);
        // Frei laufende (unverbundene) Ausgänge zählen als Ausgang
        const so = sentOut.get(id) || {};
        for (const it in r.out) add(s.outputs, it, r.out[it] - (so[it] || 0));
        break;
      }
    }
  }
  return s;
}

export function mergeRates(a: Rates, b: Rates) { for (const k in b) a[k] = (a[k] || 0) + b[k]; return a; }
