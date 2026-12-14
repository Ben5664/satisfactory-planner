import { BUILDINGS, ITEMS, PURITY, RECIPES, machinePower, shardsFor } from './data';
import type { EdgeEntity, NodeEntity } from '../model/types';
import type { Doc } from '../model/doc';

export type Rates = Record<string, number>;

export interface NodeResult {
  /** Nominelle Ein- und Ausgänge pro Minute bei voller Versorgung */
  nomIn: Rates;
  nomOut: Rates;
  /** Erhaltene Eingänge / tatsächlich produzierte Ausgänge */
  got: Rates;
  out: Rates;
  sent: Rates;
  /** Nicht verbundene Eingänge: gelten als von außen versorgt */
  ext: Rates;
  eff: number;
  power: number; // Verbrauch MW
  gen: number; // Erzeugung MW
  shards: number;
  sloops: number;
}

export interface FactoryResult {
  nodes: Map<string, NodeResult>;
  edges: Map<string, number>;
  power: number;
  gen: number;
}

const unlimited = (n: NodeEntity) => n.kind === 'sink' && !(n.rate! > 0);

/** Nominelle Raten eines Knotens. */
export function nominal(n: NodeEntity): { nomIn: Rates; nomOut: Rates; power: number; gen: number } {
  const nomIn: Rates = {}, nomOut: Rates = {};
  let power = 0, gen = 0;
  const count = Math.max(0, n.count || 0);
  const clock = n.clock ?? 1;
  if (n.kind === 'machine' && n.recipe) {
    const r = RECIPES[n.recipe];
    if (r) {
      const b = BUILDINGS[r.b];
      const amp = b && b.sl > 0 ? 1 + Math.min(n.sloops || 0, b.sl) / b.sl : 1;
      const cpm = (60 / r.t) * clock * count;
      for (const [it, a] of r.in) nomIn[it] = (nomIn[it] || 0) + a * cpm;
      for (const [it, a] of r.out) nomOut[it] = (nomOut[it] || 0) + a * cpm * amp;
      power = machinePower(r.b, clock, n.sloops || 0, n.recipe) * count;
    }
  } else if (n.kind === 'extractor' && n.building && n.item) {
    const b = BUILDINGS[n.building];
    if (b) {
      const pur = b.noPurity ? 1 : PURITY[n.purity || 'normal'];
      nomOut[n.item] = (b.rate || 0) * pur * clock * count;
      power = b.well ? machinePower(n.building, clock, 0) : machinePower(n.building, clock, 0) * count;
    }
  } else if (n.kind === 'generator' && n.building) {
    const b = BUILDINGS[n.building];
    if (b?.gen) {
      if (!b.fuel?.length) {
        gen = b.gen * clock * count * PURITY[n.purity || 'normal'];
      } else if (n.item && ITEMS[n.item]) {
        gen = b.gen * clock * count;
        const e = ITEMS[n.item].e || 1;
        nomIn[n.item] = (b.gen * clock * 60 * count) / e;
        if (b.water) nomIn['Desc_Water_C'] = (b.gen * clock * count * b.water * 60) / 1000;
        const waste = b.waste?.[n.item];
        if (waste) nomOut[waste[0]] = nomIn[n.item] * waste[1];
      }
    }
  } else if (n.kind === 'source' && n.item) {
    nomOut[n.item] = n.rate || 0;
  } else if (n.kind === 'sink' && n.item) {
    nomIn[n.item] = n.rate! > 0 ? n.rate! : 0;
  }
  return { nomIn, nomOut, power, gen };
}

/** Berechnet Flüsse einer Fabrik inkl. Engpässen (iterativ). */
export function computeFactory(nodes: Map<string, NodeEntity>, edges: Map<string, EdgeEntity>): FactoryResult {
  const res = new Map<string, NodeResult>();
  const inEdges = new Map<string, EdgeEntity[]>();
  const outEdges = new Map<string, EdgeEntity[]>();
  for (const e of edges.values()) {
    if (!nodes.has(e.from) || !nodes.has(e.to)) continue;
    (inEdges.get(e.to) || inEdges.set(e.to, []).get(e.to)!).push(e);
    (outEdges.get(e.from) || outEdges.set(e.from, []).get(e.from)!).push(e);
  }
  let power = 0, gen = 0;
  for (const n of nodes.values()) {
    const nm = nominal(n);
    power += nm.power; gen += nm.gen;
    res.set(n.id, {
      nomIn: nm.nomIn, nomOut: nm.nomOut, got: {}, out: { ...nm.nomOut }, sent: {}, ext: {}, eff: 1,
      power: nm.power, gen: nm.gen,
      shards: n.kind === 'machine' || n.kind === 'extractor' || n.kind === 'generator' ? shardsFor(n.clock) * (n.count || 0) : 0,
      sloops: n.kind === 'machine' ? (n.sloops || 0) * (n.count || 0) : 0,
    });
  }
  const flow = new Map<string, number>();

  for (let iter = 0; iter < 40; iter++) {
    flow.clear();
    // Angebot je Erzeuger und Item
    const supply = new Map<string, number>();
    for (const [id, r] of res) for (const it in r.out) supply.set(id + '|' + it, r.out[it]);
    const remaining = new Map<string, number>(); // Restbedarf je Verbraucher|Item
    for (const [id, r] of res) {
      const n = nodes.get(id)!;
      if (unlimited(n)) continue;
      for (const it in r.nomIn) remaining.set(id + '|' + it, r.nomIn[it]);
    }
    // Mehrere Runden: Verbraucher ziehen anteilig nach verfügbarem Angebot
    for (let round = 0; round < 4; round++) {
      const want = new Map<string, number>();
      const pull: [EdgeEntity, number][] = [];
      for (const [key, rem] of remaining) {
        if (rem <= 1e-9) continue;
        const [cid, it] = key.split('|');
        const ins = (inEdges.get(cid) || []).filter((e) => e.item === it);
        let tot = 0;
        for (const e of ins) tot += supply.get(e.from + '|' + it) || 0;
        if (tot <= 1e-9) continue;
        for (const e of ins) {
          const s = supply.get(e.from + '|' + it) || 0;
          const w = (rem * s) / tot;
          if (w > 0) { pull.push([e, w]); want.set(e.from + '|' + it, (want.get(e.from + '|' + it) || 0) + w); }
        }
      }
      if (!pull.length) break;
      for (const [e, w] of pull) {
        const k = e.from + '|' + e.item;
        const s = supply.get(k) || 0, wt = want.get(k) || 1;
        const f = wt > s ? (w * s) / wt : w;
        flow.set(e.id, (flow.get(e.id) || 0) + f);
        const rk = e.to + '|' + e.item;
        remaining.set(rk, (remaining.get(rk) || 0) - f);
      }
      for (const [k, wt] of want) supply.set(k, Math.max(0, (supply.get(k) || 0) - wt));
    }
    // Restangebot an unbegrenzte Senken
    for (const [key, s] of supply) {
      if (s <= 1e-9) continue;
      const [pid, it] = key.split('|');
      const outs = (outEdges.get(pid) || []).filter((e) => e.item === it && unlimited(nodes.get(e.to)!));
      for (const e of outs) flow.set(e.id, (flow.get(e.id) || 0) + s / outs.length);
    }
    // Effizienzen neu bestimmen
    let delta = 0;
    for (const [id, r] of res) {
      r.got = {}; r.sent = {};
      for (const e of inEdges.get(id) || []) r.got[e.item] = (r.got[e.item] || 0) + (flow.get(e.id) || 0);
      for (const e of outEdges.get(id) || []) r.sent[e.item] = (r.sent[e.item] || 0) + (flow.get(e.id) || 0);
      const n = nodes.get(id)!;
      let eff = 1;
      if (n.kind === 'machine' || n.kind === 'generator') {
        const ins = inEdges.get(id) || [];
        for (const it in r.nomIn) {
          if (r.nomIn[it] <= 1e-9) continue;
          if (!ins.some((e) => e.item === it)) { r.ext[it] = r.nomIn[it] * r.eff; r.got[it] = r.ext[it]; continue; }
          eff = Math.min(eff, (r.got[it] || 0) / r.nomIn[it]);
        }
      }
      eff = Math.max(0, Math.min(1, eff));
      delta = Math.max(delta, Math.abs(eff - r.eff));
      r.eff = eff;
      for (const it in r.nomOut) r.out[it] = r.nomOut[it] * eff;
    }
    if (delta < 1e-6 && iter > 0) break;
  }
  gen = 0;
  for (const r of res.values()) { r.gen *= r.eff; gen += r.gen; }
  return { nodes: res, edges: flow, power, gen };
}

const cache = new Map<string, { rev: number; res: FactoryResult }>();
export function factoryResult(d: Doc, factoryId: string): FactoryResult {
  const rev = d.factoryRev.get(factoryId) || 0;
  const c = cache.get(factoryId);
  if (c && c.rev === rev) return c.res;
  const res = computeFactory(d.nodes(factoryId), d.edges(factoryId));
  cache.set(factoryId, { rev, res });
  return res;
}

export interface GroupStats {
  inputs: Rates; // von außen / Quellen
  raw: Rates; // selbst abgebaut
  outputs: Rates;
  power: number;
  gen: number;
  machines: Record<string, number>;
  shards: number;
  sloops: number;
  bottleneck: number; // Anzahl Knoten mit Unterversorgung
  nodeCount: number;
}

/** Kennzahlen einer Menge von Knoten (Produktionslinie oder ganze Fabrik). */
export function groupStats(d: Doc, factoryId: string, filter: (n: NodeEntity) => boolean): GroupStats {
  const fr = factoryResult(d, factoryId);
  const nodes = d.nodes(factoryId);
  const s: GroupStats = { inputs: {}, raw: {}, outputs: {}, power: 0, gen: 0, machines: {}, shards: 0, sloops: 0, bottleneck: 0, nodeCount: 0 };
  const inSet = new Set<string>();
  for (const n of nodes.values()) if (filter(n)) inSet.add(n.id);
  const add = (r: Rates, it: string, v: number) => { if (v > 1e-9) r[it] = (r[it] || 0) + v; };
  for (const id of inSet) {
    const n = nodes.get(id)!;
    const r = fr.nodes.get(id);
    if (!r) continue;
    s.nodeCount++;
    s.power += r.power; s.gen += r.gen; s.shards += r.shards; s.sloops += r.sloops;
    if (n.kind !== 'source' && n.kind !== 'sink' && n.kind !== 'note') {
      const b = n.kind === 'machine' ? RECIPES[n.recipe || '']?.b : n.building;
      if (b) s.machines[b] = (s.machines[b] || 0) + (n.count || 0);
    }
    if (r.eff < 0.999 && (n.kind === 'machine' || n.kind === 'generator')) s.bottleneck++;
    if (n.kind === 'source') for (const it in r.out) add(n.label === 'raw' ? s.raw : s.inputs, it, r.out[it]);
    else if (n.kind === 'extractor') for (const it in r.out) add(s.raw, it, r.out[it]);
    for (const it in r.ext) add(s.inputs, it, r.ext[it]);
    if (n.kind === 'sink') for (const it in r.got) add(s.outputs, it, r.got[it]);
    else if (n.kind !== 'source' && n.kind !== 'extractor') {
      for (const it in r.out) add(s.outputs, it, r.out[it] - (r.sent[it] || 0));
    }
  }
  for (const e of d.edges(factoryId).values()) {
    const f = fr.edges.get(e.id) || 0;
    const a = inSet.has(e.from), b = inSet.has(e.to);
    if (a && !b && nodes.get(e.from)?.kind !== 'source') add(s.outputs, e.item, f);
    if (!a && b) add(s.inputs, e.item, f);
  }
  return s;
}

export function mergeRates(a: Rates, b: Rates) { for (const k in b) a[k] = (a[k] || 0) + b[k]; return a; }
