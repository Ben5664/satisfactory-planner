import { simulate, type SimResult, type Rates, type SimOptions, type Issue } from './sim';
import { nodeBuilding, isVirtual } from './geometry';
import type { NodeEntity } from '../model/types';
import type { Doc } from '../model/doc';

export type { Rates, SimResult };

export function simOptions(d: Doc): SimOptions {
  const s = d.settings();
  return { blockOut: s.blockOut !== false, extIn: !!s.extIn };
}

interface DocCache {
  base: Map<string, { rev: number; sv: number; res: SimResult }>;
  lim: Map<string, { key: string; res: SimResult }>;
  wf: { rev: number; wf: WorldFlow } | null;
}
const docCaches = new WeakMap<Doc, DocCache>();
const cachesOf = (d: Doc): DocCache => {
  let c = docCaches.get(d);
  if (!c) docCaches.set(d, (c = { base: new Map(), lim: new Map(), wf: null }));
  return c;
};
/** Simulation einer Fabrik für sich allein (Zulieferungen so, wie sie eingetragen sind). */
export function baseResult(d: Doc, factoryId: string): SimResult {
  const rev = d.factoryRev.get(factoryId) || 0;
  const sv = d.settings().v;
  const cache = cachesOf(d).base;
  const c = cache.get(factoryId);
  if (c && c.rev === rev && c.sv === sv) return c.res;
  const res = simulate(d.nodes(factoryId), d.edges(factoryId), simOptions(d));
  cache.set(factoryId, { rev, sv, res });
  return res;
}

/** Simulationsergebnis einer Fabrik – mit den Lieferungen aus anderen Fabriken (Gesamtplan). */
export function factoryResult(d: Doc, factoryId: string): SimResult {
  if (!d.flinkMap.size) return baseResult(d, factoryId);
  return worldFlow(d).results.get(factoryId) || baseResult(d, factoryId);
}

// ---------- Gesamtplan: Lieferungen zwischen Fabriken ----------

export interface FactoryIO {
  /** Zulieferungen (Quellen) je Item: was die Fabrik ungebremst abnimmt */
  dem: Rates;
  /** Ausgänge (Senken) je Item: was tatsächlich ankommt */
  sup: Rates;
}
const ioCache = new WeakMap<SimResult, FactoryIO>();
/** Ein- und Ausgänge einer Fabrik aus einem Simulationsergebnis. */
export function factoryIO(d: Doc, factoryId: string, res: SimResult = baseResult(d, factoryId)): FactoryIO {
  const c = ioCache.get(res);
  if (c) return c;
  const io: FactoryIO = { dem: {}, sup: {} };
  for (const n of d.nodes(factoryId).values()) {
    if (n.kind !== 'source' && n.kind !== 'sink') continue;
    const r = res.nodes.get(n.id);
    if (!r || !n.item) continue;
    if (n.kind === 'source') io.dem[n.item] = (io.dem[n.item] || 0) + (r.out[n.item] || 0);
    else io.sup[n.item] = (io.sup[n.item] || 0) + (r.in[n.item] || 0);
  }
  ioCache.set(res, io);
  return io;
}

/** Fabrik simulieren, wenn ihre Zulieferungen nur `avail` je Item bekommen. */
function limitedResult(d: Doc, factoryId: string, avail: Rates): SimResult {
  const base = baseResult(d, factoryId);
  const dem = factoryIO(d, factoryId, base).dem;
  const scale: Rates = {};
  for (const it in avail) {
    const want = dem[it] || 0;
    if (want > 1e-9 && avail[it] < want * (1 - 1e-6)) scale[it] = Math.max(0, avail[it] / want);
  }
  const items = Object.keys(scale).sort();
  if (!items.length) return base;
  const key = `${d.factoryRev.get(factoryId) || 0}|${d.settings().v}|` + items.map((it) => `${it}:${scale[it].toFixed(7)}`).join(',');
  const limCache = cachesOf(d).lim;
  const c = limCache.get(factoryId);
  if (c && c.key === key) return c.res;
  const nodes = new Map(d.nodes(factoryId));
  const limited: { id: string; item: string; want: number }[] = [];
  for (const n of nodes.values()) {
    if (n.kind !== 'source' || !n.item || !(n.item in scale)) continue;
    const flow = base.nodes.get(n.id)?.out[n.item] || 0;
    if (flow <= 1e-9) continue;
    // Rate 0 hieße „unbegrenzt“ – daher nie ganz 0
    nodes.set(n.id, { ...n, rate: Math.max(1e-9, flow * scale[n.item]) });
    limited.push({ id: n.id, item: n.item, want: flow });
  }
  const res = simulate(nodes, d.edges(factoryId), simOptions(d));
  for (const l of limited) {
    const got = res.nodes.get(l.id)?.out[l.item] || 0;
    const is: Issue = { kind: 'supplyShort', node: l.id, item: l.item, a: got, b: l.want };
    res.issues.unshift(is);
    res.nodes.get(l.id)?.issues.unshift(is);
  }
  limCache.set(factoryId, { key, res });
  return res;
}

export interface LinkFlow { flow: number; want: number }
export interface WorldFlow {
  results: Map<string, SimResult>;
  links: Map<string, LinkFlow>;
  /** Je Fabrik und Item: was die Zulieferungen bräuchten und was über Verbindungen ankommt */
  ins: Map<string, Record<string, { want: number; got: number }>>;
}

/**
 * Lieferungen zwischen Fabriken mitsimulieren: Liefert A zu wenig, bekommen die verbundenen
 * Zulieferungen von B nur den Anteil, und B läuft entsprechend langsamer – bis zum Fixpunkt
 * (auch bei Kreisläufen zwischen Fabriken).
 */
export function worldFlow(d: Doc): WorldFlow {
  const dc = cachesOf(d);
  if (dc.wf && dc.wf.rev === d.rev) return dc.wf.wf;
  const exists = new Set(d.factories().map((f) => f.id));
  const links = d.flinks().filter((l) => exists.has(l.from) && exists.has(l.to) && l.from !== l.to);
  const wf: WorldFlow = { results: new Map(), links: new Map(), ins: new Map() };
  const fids = new Set<string>();
  for (const l of links) { fids.add(l.from); fids.add(l.to); }
  const dem = new Map<string, Rates>(), sup = new Map<string, Rates>();
  for (const f of fids) {
    const r = baseResult(d, f);
    wf.results.set(f, r);
    const io = factoryIO(d, f, r);
    dem.set(f, io.dem); sup.set(f, { ...io.sup });
  }
  const consumers = [...new Set(links.map((l) => l.to))];
  const req = new Map<string, number>(), alloc = new Map<string, number>();
  for (let pass = 0; pass < 40; pass++) {
    // Anfragen: Bedarf eines Abnehmers, auf seine Lieferanten nach deren Menge verteilt
    req.clear(); alloc.clear();
    const byTo = new Map<string, typeof links>();
    for (const l of links) { const k = l.to + '|' + l.item; (byTo.get(k) || byTo.set(k, []).get(k)!).push(l); }
    for (const ls of byTo.values()) {
      const want = dem.get(ls[0].to)![ls[0].item] || 0;
      const caps = ls.map((l) => sup.get(l.from)![l.item] || 0);
      const tot = caps.reduce((a, b) => a + b, 0);
      ls.forEach((l, i) => req.set(l.id, tot > 1e-9 ? want * caps[i] / tot : want / ls.length));
    }
    // Zuteilung: reicht die Menge des Lieferanten nicht, bekommt jeder anteilig
    const byFrom = new Map<string, typeof links>();
    for (const l of links) { const k = l.from + '|' + l.item; (byFrom.get(k) || byFrom.set(k, []).get(k)!).push(l); }
    for (const ls of byFrom.values()) {
      const have = sup.get(ls[0].from)![ls[0].item] || 0;
      const tot = ls.reduce((a, l) => a + req.get(l.id)!, 0);
      for (const l of ls) alloc.set(l.id, tot <= have + 1e-9 ? req.get(l.id)! : req.get(l.id)! * have / tot);
    }
    let changed = false;
    for (const f of consumers) {
      const avail: Rates = {};
      for (const l of links) if (l.to === f) avail[l.item] = (avail[l.item] || 0) + alloc.get(l.id)!;
      const r = limitedResult(d, f, avail);
      if (r === wf.results.get(f)) continue;
      wf.results.set(f, r);
      const s = factoryIO(d, f, r).sup, old = sup.get(f)!;
      for (const it of new Set([...Object.keys(s), ...Object.keys(old)])) if (Math.abs((s[it] || 0) - (old[it] || 0)) > 1e-6 * (1 + Math.abs(old[it] || 0))) changed = true;
      sup.set(f, { ...s });
    }
    if (!changed) break;
  }
  for (const l of links) wf.links.set(l.id, { flow: alloc.get(l.id) || 0, want: req.get(l.id) || 0 });
  for (const l of links) {
    const m = wf.ins.get(l.to) || (wf.ins.set(l.to, {}), wf.ins.get(l.to)!);
    const e = m[l.item] || (m[l.item] = { want: dem.get(l.to)![l.item] || 0, got: 0 });
    e.got += alloc.get(l.id) || 0;
  }
  dc.wf = { rev: d.rev, wf };
  return wf;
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
