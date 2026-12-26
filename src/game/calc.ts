import { simulate, type SimResult, type Rates, type SimOptions, type Issue, type StationParam } from './sim';
import { nodeBuilding, isVirtual } from './geometry';
import type { FactoryEntity, NodeEntity, RouteEntity, RouteStop } from '../model/types';
import { depotSpec } from './depot';
import { TRAIN_STATION, DRONE_PORT, VEHICLES, isPlatform, modeOf, CAR_SLOTS, CAR_FLUID, tripCapacity, isLiquid, stackOf, computeDocks, type TrainDock, type TrainHalt } from './transport';
import type { Doc } from '../model/doc';

export type { Rates, SimResult };

export function simOptions(d: Doc): SimOptions {
  const s = d.settings();
  return { blockOut: s.blockOut !== false, extIn: !!s.extIn, depot: depotSpec(s.research) };
}

interface DocCache {
  base: Map<string, { rev: number; sv: number; ok: string; res: SimResult }>;
  lim: Map<string, Map<string, SimResult>>;
  wf: { rev: number; sv: number; wf: WorldFlow } | null;
  onRoute?: { rev: number; set: Set<string> };
  docks: Map<string, { rev: number; docks: Map<string, TrainDock>; halts: Map<string, TrainHalt> }>;
}
const docCaches = new WeakMap<Doc, DocCache>();
const cachesOf = (d: Doc): DocCache => {
  let c = docCaches.get(d);
  if (!c) docCaches.set(d, (c = { base: new Map(), lim: new Map(), wf: null, docks: new Map() }));
  return c;
};
/** Womit ein Ergebnis gerechnet wurde (Zulieferungen und Stationen nach Gesamtplan) – Grundlage für den Zeitablauf. */
export interface SimInputs { nodes: Map<string, NodeEntity>; stations?: Map<string, StationParam> }
const inputsOf = new WeakMap<SimResult, SimInputs>();
export function factoryInputs(d: Doc, factoryId: string): SimInputs {
  return inputsOf.get(factoryResult(d, factoryId)) || { nodes: d.nodes(factoryId) };
}

/** Simulation einer Fabrik für sich allein (Zulieferungen so, wie sie eingetragen sind). */
export function baseResult(d: Doc, factoryId: string): SimResult {
  const rev = d.factoryRev.get(factoryId) || 0;
  const sv = d.settings().v;
  const cache = cachesOf(d).base;
  const c = cache.get(factoryId);
  // Stationen ohne Route stauen; welche das sind, hängt auch an den Routen (nicht nur an der Fabrik)
  const off = offRouteParams(d, factoryId);
  const ok = paramKey(off);
  if (c && c.rev === rev && c.sv === sv && c.ok === ok) return c.res;
  const res = simulate(d.nodes(factoryId), d.edges(factoryId), { ...simOptions(d), stations: off });
  inputsOf.set(res, { nodes: d.nodes(factoryId), stations: off });
  markNoRoute(d, factoryId, res, off);
  cache.set(factoryId, { rev, sv, ok, res });
  return res;
}

/** Simulationsergebnis einer Fabrik – mit den Lieferungen aus anderen Fabriken (Gesamtplan). */
export function factoryResult(d: Doc, factoryId: string): SimResult {
  if (!d.flinkMap.size && !d.routeMap.size) return hasTake(d, factoryId) ? limitedResult(d, factoryId, {}) : baseResult(d, factoryId);
  return worldFlow(d).results.get(factoryId) || limitedResult(d, factoryId, {});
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

type StationParams = Map<string, StationParam>;

/** Stationen einer Fabrik, die an keiner Route hängen: stauen wie im Spiel (bei „Ausgänge stauen“). */
function offRouteParams(d: Doc, factoryId: string): StationParams | undefined {
  let m: StationParams | undefined;
  const on = onRouteNodes(d);
  for (const n of d.nodes(factoryId).values()) {
    if (n.kind !== 'station' || on.has(n.id)) continue;
    if (d.settings().blockOut === false) continue;
    (m ||= new Map()).set(n.id, { accept: 0 });
  }
  return m;
}

/** Hinweis an Stationen ohne Route (nur Stationen mit Ladung; Bahnhof/leere Plattform zählen nicht) */
function markNoRoute(d: Doc, factoryId: string, res: SimResult, off?: StationParams) {
  const nodes = d.nodes(factoryId);
  // Plattformen, die an keinem Bahnhof andocken
  const { docks } = factoryDocks(d, factoryId);
  for (const n of nodes.values()) {
    if (!isPlatform(n) || docks.has(n.id)) continue;
    const is: Issue = { kind: 'notDocked', node: n.id };
    res.nodes.get(n.id)?.issues.push(is);
    res.issues.push(is);
  }
  if (!off) return;
  for (const id of off.keys()) {
    const n = nodes.get(id);
    if (!n || n.building === TRAIN_STATION || n.building === 'Desc_TrainPlatformEmpty_C') continue;
    const is: Issue = { kind: 'noRoute', node: id };
    res.nodes.get(id)?.issues.push(is);
    res.issues.push(is);
  }
}

const paramKey = (p?: StationParams) => {
  if (!p || !p.size) return '';
  const parts: string[] = [];
  for (const [id, q] of [...p].sort((a, b) => a[0].localeCompare(b[0]))) {
    const mix = q.mix ? Object.keys(q.mix).sort().map((k) => `${k}:${q.mix![k].toFixed(6)}`).join('+') : '';
    parts.push(`${id}=${q.accept === undefined ? '' : q.accept.toFixed(5)}/${q.rate === undefined ? '' : q.rate === Infinity ? 'inf' : q.rate.toFixed(5)}/${mix}`);
  }
  return parts.join(';');
};

/**
 * Fabrik simulieren, wenn ihre Zulieferungen nur `avail` je Item bekommen und ihre Stationen
 * (Bahn, Drohne, Lkw) die Vorgaben `st` haben.
 */
function limitedResult(d: Doc, factoryId: string, avail: Rates, st?: StationParams): SimResult {
  const base = baseResult(d, factoryId);
  const dem = factoryIO(d, factoryId, base).dem;
  const scale: Rates = {};
  // Zulieferungen „nimmt, was kommt“ ohne Lieferung bekommen nichts
  const take = takeItems(d, factoryId);
  for (const it of take) if (!(it in avail) && (dem[it] || 0) > 1e-9) scale[it] = 0;
  for (const it in avail) {
    const want = dem[it] || 0;
    if (want > 1e-9 && avail[it] < want * (1 - 1e-6)) scale[it] = Math.max(0, avail[it] / want);
  }
  const items = Object.keys(scale).sort();
  const off = offRouteParams(d, factoryId);
  const params: StationParams | undefined = off || st ? new Map([...(off || []), ...(st || [])]) : undefined;
  const pk = paramKey(params);
  if (!items.length && !pk) return base;
  const key = `${d.factoryRev.get(factoryId) || 0}|${d.settings().v}|` + items.map((it) => `${it}:${scale[it].toFixed(7)}`).join(',') + '|' + pk;
  const limCache = cachesOf(d).lim;
  let fc = limCache.get(factoryId);
  if (!fc) limCache.set(factoryId, (fc = new Map()));
  const c = fc.get(key);
  if (c) return c;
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
  const res = simulate(nodes, d.edges(factoryId), { ...simOptions(d), stations: params });
  inputsOf.set(res, { nodes, stations: params });
  markNoRoute(d, factoryId, res, off);
  for (const l of limited) {
    if (take.has(l.item)) continue;
    const got = res.nodes.get(l.id)?.out[l.item] || 0;
    const is: Issue = { kind: 'supplyShort', node: l.id, item: l.item, a: got, b: l.want };
    res.issues.unshift(is);
    res.nodes.get(l.id)?.issues.unshift(is);
  }
  // Wenige Varianten je Fabrik behalten (Weltfluss probiert mehrere Zustände durch)
  if (fc.size > 12) fc.delete(fc.keys().next().value!);
  fc.set(key, res);
  return res;
}

export interface LinkFlow { flow: number; want: number }

/** Ergebnis einer Route: was an jedem Halt geladen und entladen wird */
export interface RouteFlow {
  /** Je gültigem Halt (Reihenfolge der Route; ungültige Halte fehlen) */
  stops: { stop: RouteStop; load: Rates; unload: Rates; want: Rates; offer: Rates }[];
  /** Ladung je Abschnitt (Halt k → k+1), pro Minute */
  legs: Rates[];
  /** Höchste Belegung eines Abschnitts pro Rundfahrt (Stapel / m³) und die Kapazität pro Rundfahrt */
  useSlots: number; useFluid: number; capSlots: number; capFluid: number;
  /** Angeboten (an den Ladestationen) und tatsächlich befördert, je Item pro Minute */
  offered: Rates; carried: Rates;
  /** Kann unterwegs nirgends abgeladen werden */
  unwanted: Rates;
  /** Zu volle Fahrzeuge: Ladung wurde gekürzt */
  full: boolean;
}

export interface WorldFlow {
  results: Map<string, SimResult>;
  links: Map<string, LinkFlow>;
  /** Je Fabrik und Item: was die Zulieferungen bräuchten und was über Verbindungen ankommt */
  ins: Map<string, Record<string, { want: number; got: number }>>;
  routes: Map<string, RouteFlow>;
}

/** Stationsknoten, die an einer Route hängen (Halt selbst und beim Zug seine Plattformen) */
function onRouteNodes(d: Doc): Set<string> {
  const dc = cachesOf(d);
  if (dc.onRoute && dc.onRoute.rev === d.rev) return dc.onRoute.set;
  const set = new Set<string>();
  for (const r of d.routes()) for (const st of r.stops) for (const c of stopCargo(d, st)) set.add(c.node.id);
  dc.onRoute = { rev: d.rev, set };
  return set;
}

/** Zughalte einer Fabrik: welche Plattform an welchem Bahnhof angedockt ist (gecacht je Fabrik-Stand) */
export function factoryDocks(d: Doc, factoryId: string): { docks: Map<string, TrainDock>; halts: Map<string, TrainHalt> } {
  const rev = d.factoryRev.get(factoryId) || 0;
  const cache = cachesOf(d).docks;
  const c = cache.get(factoryId);
  if (c && c.rev === rev) return c;
  const r = { rev, ...computeDocks(d.nodes(factoryId).values()) };
  cache.set(factoryId, r);
  return r;
}

/**
 * Bahnhof einer Plattform: angedockt (wie im Spiel) oder – nur für ältere, nicht angedockte Plattformen –
 * die alte Zuordnung „Gehört zu“ bzw. der einzige Bahnhof der Fabrik.
 */
export function platformStation(d: Doc, n: NodeEntity): { station?: string; docked: boolean } {
  const dk = factoryDocks(d, n.factoryId).docks.get(n.id);
  if (dk) return { station: dk.station, docked: true };
  const nodes = d.nodes(n.factoryId);
  if (n.station && nodes.get(n.station)?.building === TRAIN_STATION) return { station: n.station, docked: false };
  const trains = [...nodes.values()].filter((x) => x.kind === 'station' && x.building === TRAIN_STATION);
  return { station: trains.length === 1 ? trains[0].id : undefined, docked: false };
}

export interface CargoNode { node: NodeEntity; load: boolean; unload: boolean }
/** Lade-/Entladestellen eines Halts: beim Bahnhof seine Frachtplattformen, sonst die Station selbst. */
export function stopCargo(d: Doc, stop: RouteStop): CargoNode[] {
  const nodes = d.nodes(stop.factoryId);
  const s = nodes.get(stop.node);
  if (!s || s.kind !== 'station') return [];
  if (s.building === TRAIN_STATION) {
    const out: CargoNode[] = [];
    for (const n of nodes.values()) {
      if (!isPlatform(n) || platformStation(d, n).station !== s.id) continue;
      const m = modeOf(n);
      out.push({ node: n, load: m === 'load', unload: m === 'unload' });
    }
    return out;
  }
  if (s.building === DRONE_PORT) return [{ node: s, load: true, unload: true }];
  const m = modeOf(s);
  return [{ node: s, load: m === 'load', unload: m === 'unload' }];
}

/** Teil eines Zuges, dessen Ladung sich mischt: der ganze Zug oder – bei festen Wagen – ein einzelner Wagen */
interface CargoLane { cargo: CargoNode[][]; slots: number; fluid: number }
/**
 * Bei festen Wagen (RouteEntity.fixedCars) hält Wagen k wie im Spiel an jedem Halt an Plattform k und wird nur
 * dort be- und entladen. Sonst (Standard, ältere Routen) zählt der ganze Zug als ein gemeinsamer Laderaum.
 */
function cargoLanes(d: Doc, r: RouteEntity, cargo: CargoNode[][]): CargoLane[] {
  if (r.vehicle !== 'train' || !r.fixedCars) { const c = tripCapacity(r); return [{ cargo, slots: c.slots, fluid: c.fluid }]; }
  const idxOf = (c: CargoNode) => factoryDocks(d, c.node.factoryId).docks.get(c.node.id)?.idx ?? 0;
  const cars = Math.max(0, r.cars ?? 1) + Math.max(0, r.fluidCars ?? 0);
  const count = Math.max(0, r.count || 0);
  return [...new Set(cargo.flat().map(idxOf))].sort((a, b) => a - b).map((k) => {
    const n = k >= 1 && k <= cars ? count : 0;
    return { cargo: cargo.map((cs) => cs.filter((c) => idxOf(c) === k)), slots: n * CAR_SLOTS, fluid: n * CAR_FLUID };
  });
}

const sumRates = (r: Rates) => { let t = 0; for (const k in r) t += r[k]; return t; };
const addTo = (a: Rates, k: string, v: number) => { if (v > 1e-12) a[k] = (a[k] || 0) + v; };

/**
 * Lieferungen zwischen Fabriken mitsimulieren – direkte Verbindungen und Routen (Zug, Drohne, Lkw).
 * Liefert A zu wenig, laufen die Abnehmer langsamer; ist ein Zug zu voll, staut es an der Ladestation
 * zurück. Iteriert bis zum Fixpunkt (auch bei Kreisläufen zwischen Fabriken).
 */
export function worldFlow(d: Doc): WorldFlow {
  const dc = cachesOf(d);
  if (dc.wf && dc.wf.rev === d.rev && dc.wf.sv === d.settings().v) return dc.wf.wf;
  const exists = new Set(d.factories().map((f) => f.id));
  const links = d.flinks().filter((l) => exists.has(l.from) && exists.has(l.to) && l.from !== l.to);
  // Nur Halte an passenden Stationen (Zug → Bahnhof, Drohne → Landeplatz …)
  const okStop = (r: RouteEntity, s: RouteStop) => exists.has(s.factoryId) && d.nodes(s.factoryId).get(s.node)?.building === VEHICLES[r.vehicle].station;
  const routes = d.routes().map((r) => ({ r, stops: r.stops.filter((s) => okStop(r, s)).map((s) => ({ stop: s, cargo: stopCargo(d, s) })) }))
    .filter((x) => x.stops.length >= 2)
    .map((x) => ({ ...x, lanes: cargoLanes(d, x.r, x.stops.map((s) => s.cargo)) }));
  const wf: WorldFlow = { results: new Map(), links: new Map(), ins: new Map(), routes: new Map() };
  const fids = new Set<string>();
  for (const l of links) { fids.add(l.from); fids.add(l.to); }
  for (const x of routes) for (const s of x.stops) fids.add(s.stop.factoryId);

  const avail = new Map<string, Rates>();
  const params = new Map<string, StationParams>();
  const run = (f: string) => limitedResult(d, f, avail.get(f) || {}, params.get(f));
  const dem = new Map<string, Rates>(), sup = new Map<string, Rates>();
  for (const f of fids) {
    const r = run(f);
    wf.results.set(f, r);
    const io = factoryIO(d, f, baseResult(d, f));
    dem.set(f, io.dem); sup.set(f, { ...factoryIO(d, f, r).sup });
  }
  // Ausgänge mit Abnahme nach Gesamtplan (z. B. Zentrallager): je Fabrik und Item die Ausgangsknoten.
  // pot = was dort ankäme, wenn sie alles nähmen – danach richtet sich die Verteilung auf die Abnehmer.
  const pullF = new Map<string, Map<string, string[]>>();
  for (const f of fids) for (const n of d.nodes(f).values()) {
    if (n.kind !== 'sink' || !n.pull || !n.item) continue;
    let m = pullF.get(f); if (!m) pullF.set(f, (m = new Map()));
    (m.get(n.item) || m.set(n.item, []).get(n.item)!).push(n.id);
  }
  const pot = new Map<string, Rates>();
  // „Nimmt, was kommt“: was die Fabrik tatsächlich aufnimmt, wenn es weniger ist als geliefert wird
  // (z. B. Zentrallager ohne Überlauf, das nur so viel durchlässt, wie abgeholt wird)
  const absorb = new Map<string, number>();
  for (const f of pullF.keys()) pot.set(f, { ...sup.get(f)! });
  const potOf = (f: string) => pot.get(f) || sup.get(f)!;
  const offerAt = new Map<string, Rates>();
  const loadF = new Map<string, Set<string>>();
  for (const x of routes) for (const s of x.stops) for (const c of s.cargo) if (c.load) { let m = loadF.get(s.stop.factoryId); if (!m) loadF.set(s.stop.factoryId, (m = new Set())); m.add(c.node.id); }

  const consumers = [...new Set(links.map((l) => l.to))];
  /** Angebot, auf dem die Drosselung einer Ladestelle beruht */
  const accBase = new Map<string, number>();
  const req = new Map<string, number>(), alloc = new Map<string, number>();
  for (let pass = 0; pass < 40; pass++) {
    // --- Direkte Verbindungen: Bedarf eines Abnehmers, auf seine Lieferanten nach deren Menge verteilt
    req.clear(); alloc.clear();
    const byTo = new Map<string, typeof links>();
    for (const l of links) { const k = l.to + '|' + l.item; (byTo.get(k) || byTo.set(k, []).get(k)!).push(l); }
    for (const ls of byTo.values()) {
      let want = dem.get(ls[0].to)![ls[0].item] || 0;
      const caps = ls.map((l) => potOf(l.from)[l.item] || 0);
      const tot = caps.reduce((a, b) => a + b, 0);
      // „Nimmt, was kommt“ (Zentrallager): Bedarf = was die Lieferanten haben
      if (takeItems(d, ls[0].to).has(ls[0].item)) want = Math.min(want, tot, absorb.get(ls[0].to + '|' + ls[0].item) ?? Infinity);
      ls.forEach((l, i) => req.set(l.id, tot > 1e-9 ? want * caps[i] / tot : want / ls.length));
    }
    // Zuteilung: reicht die Menge des Lieferanten nicht, bekommt jeder anteilig
    const byFrom = new Map<string, typeof links>();
    for (const l of links) { const k = l.from + '|' + l.item; (byFrom.get(k) || byFrom.set(k, []).get(k)!).push(l); }
    for (const ls of byFrom.values()) {
      const have = potOf(ls[0].from)[ls[0].item] || 0;
      const tot = ls.reduce((a, l) => a + req.get(l.id)!, 0);
      for (const l of ls) alloc.set(l.id, tot <= have + 1e-9 ? req.get(l.id)! : req.get(l.id)! * have / tot);
    }
    for (const f of consumers) {
      const a: Rates = {};
      for (const l of links) if (l.to === f) a[l.item] = (a[l.item] || 0) + alloc.get(l.id)!;
      avail.set(f, a);
    }

    // --- Routen
    // Ladeangebot je Ladestelle: was die Fabrik (mit dem, was sie gerade bekommt) ungebremst hineinschicken würde
    for (const [f, ids] of loadF) {
      const pm = new Map(params.get(f) || []);
      for (const id of ids) { const q = pm.get(id); if (q) { const { accept: _a, ...rest } = q; pm.set(id, rest); } }
      const r = limitedResult(d, f, avail.get(f) || {}, pm);
      for (const id of ids) offerAt.set(id, { ...(r.nodes.get(id)?.in || {}) });
    }
    const nextParams = new Map<string, StationParams>();
    const setP = (f: string, id: string, p: StationParam) => { let m = nextParams.get(f); if (!m) nextParams.set(f, (m = new Map())); m.set(id, { ...m.get(id), ...p }); };
    // Was an einem Halt ankommen kann: alles, was an den anderen Halten der Route geladen wird
    const mixAt = new Map<string, Rates>();
    for (const x of routes) for (const lane of x.lanes) {
      lane.cargo.forEach((cs, i) => {
        for (const c of cs) {
          if (!c.unload) continue;
          const m = mixAt.get(c.node.id) || {};
          lane.cargo.forEach((cs2, j) => { if (j !== i) for (const c2 of cs2) if (c2.load) for (const [it, v] of Object.entries(offerAt.get(c2.node.id) || {})) addTo(m, it, v); });
          mixAt.set(c.node.id, m);
        }
      });
    }
    // Bedarf an den Entladestellen: Fabrik so simulieren, als käme dort unbegrenzt an (Mischung wie geladen)
    const wantAt = new Map<string, Rates>();
    const probeF = new Map<string, StationParams>();
    for (const [id, m] of mixAt) {
      const tot = sumRates(m);
      if (tot <= 1e-9) continue;
      const f = findFactory(d, id, fids);
      if (!f) continue;
      let pm = probeF.get(f);
      if (!pm) {
        probeF.set(f, (pm = new Map(params.get(f) || [])));
        // Ladestellen, deren Drosselung auf einem kleineren Angebot beruht (z. B. noch gar keins), nicht
        // drosseln – sonst wartet eine Kette von Routen ewig aufeinander
        for (const lid of loadF.get(f) || []) {
          const q = pm.get(lid);
          if (q?.accept !== undefined && (accBase.get(lid) ?? 0) < sumRates(offerAt.get(lid) || {}) * (1 - 1e-6) - 1e-9) { const { accept: _a, ...rest } = q; pm.set(lid, rest); }
        }
      }
      const mix: Rates = {}; for (const it in m) mix[it] = m[it] / tot;
      pm.set(id, { ...pm.get(id), mix, rate: Infinity });
    }
    for (const [f, pm] of probeF) {
      const r = limitedResult(d, f, avail.get(f) || {}, pm);
      for (const id of pm.keys()) if (mixAt.has(id)) wantAt.set(id, { ...(r.nodes.get(id)?.out || {}) });
    }
    for (const x of routes) {
      const n = x.stops.length;
      const perTrip = x.r.roundTrip > 0 ? x.r.roundTrip / 60 : Infinity;
      const cap = tripCapacity(x.r);
      const stops = x.stops.map((s) => ({ stop: s.stop, load: {} as Rates, unload: {} as Rates, want: {} as Rates, offer: {} as Rates }));
      const legs: Rates[] = x.stops.map(() => ({}));
      const carried: Rates = {}, offered: Rates = {};
      const useS = new Float64Array(n), useF = new Float64Array(n);
      let full = false;
      for (const lane of x.lanes) {
        const loadAt: Rates[] = lane.cargo.map((cs) => { const a: Rates = {}; for (const c of cs) if (c.load) for (const [it, v] of Object.entries(offerAt.get(c.node.id) || {})) addTo(a, it, v); return a; });
        const wantStop: Rates[] = lane.cargo.map((cs) => { const a: Rates = {}; for (const c of cs) if (c.unload) for (const [it, v] of Object.entries(wantAt.get(c.node.id) || {})) addTo(a, it, v); return a; });
        const rem = wantStop.map((w) => ({ ...w }));
        // Sendungen i → j: geladen wird, was ein späterer Halt (in Fahrtrichtung) abnimmt
        const ship: { i: number; j: number; it: string; v: number }[] = [];
        for (let i = 0; i < n; i++) for (const it in loadAt[i]) {
          let q = loadAt[i][it];
          for (let step = 1; step < n && q > 1e-12; step++) {
            const j = (i + step) % n;
            const take = Math.min(q, rem[j][it] || 0);
            if (take > 1e-12) { ship.push({ i, j, it, v: take }); rem[j][it] -= take; q -= take; }
          }
        }
        // Belegung je Abschnitt (pro Minute) → pro Rundfahrt, mit der Kapazität vergleichen
        const legS = new Float64Array(n), legF = new Float64Array(n);
        for (const sh of ship) {
          const u = isLiquid(sh.it) ? sh.v : sh.v / stackOf(sh.it);
          for (let k = sh.i; k !== sh.j; k = (k + 1) % n) (isLiquid(sh.it) ? legF : legS)[k] += u;
        }
        const maxS = Math.max(0, ...legS) * perTrip, maxF = Math.max(0, ...legF) * perTrip;
        const sS = maxS > lane.slots ? lane.slots / maxS : 1;
        const sF = maxF > lane.fluid ? lane.fluid / maxF : 1;
        if (sS < 1 - 1e-9 || sF < 1 - 1e-9) full = true;
        for (let k = 0; k < n; k++) { if (legS[k] > 0) useS[k] += legS[k] * perTrip * sS; if (legF[k] > 0) useF[k] += legF[k] * perTrip * sF; }
        const loadL: Rates[] = x.stops.map(() => ({})), unloadL: Rates[] = x.stops.map(() => ({}));
        for (const sh of ship) {
          const v = sh.v * (isLiquid(sh.it) ? sF : sS);
          addTo(loadL[sh.i], sh.it, v); addTo(unloadL[sh.j], sh.it, v); addTo(carried, sh.it, v);
          for (let k = sh.i; k !== sh.j; k = (k + 1) % n) addTo(legs[k], sh.it, v);
        }
        // Vorgaben für die Stationen: Ladestellen nehmen anteilig auf, Entladestellen bekommen anteilig
        x.stops.forEach((s, i) => {
          for (const it in loadAt[i]) { addTo(stops[i].offer, it, loadAt[i][it]); addTo(offered, it, loadAt[i][it]); }
          for (const it in wantStop[i]) addTo(stops[i].want, it, wantStop[i][it]);
          for (const it in loadL[i]) addTo(stops[i].load, it, loadL[i][it]);
          for (const it in unloadL[i]) addTo(stops[i].unload, it, unloadL[i][it]);
          const f = s.stop.factoryId;
          const loads = lane.cargo[i].filter((c) => c.load), unloads = lane.cargo[i].filter((c) => c.unload);
          const offTot = loads.reduce((a, c) => a + sumRates(offerAt.get(c.node.id) || {}), 0);
          const ld = sumRates(loadL[i]);
          for (const c of loads) {
            const o = sumRates(offerAt.get(c.node.id) || {});
            setP(f, c.node.id, { accept: offTot > 1e-12 ? ld * o / offTot : 0 });
            accBase.set(c.node.id, o);
          }
          for (const c of unloads) {
            const w = wantAt.get(c.node.id) || {};
            const got: Rates = {};
            for (const it in unloadL[i]) {
              const tot = unloads.reduce((a, c2) => a + ((wantAt.get(c2.node.id) || {})[it] || 0), 0);
              if (tot > 1e-12) addTo(got, it, unloadL[i][it] * (w[it] || 0) / tot);
            }
            const g = sumRates(got);
            const mix: Rates = {}; for (const it in got) mix[it] = got[it] / g;
            setP(f, c.node.id, g > 1e-12 ? { mix, rate: g } : { rate: 0 });
          }
        });
      }
      const unwanted: Rates = {};
      for (const it in offered) { const u = offered[it] - (carried[it] || 0); if (u > 1e-6 + offered[it] * 1e-5) unwanted[it] = u; }
      wf.routes.set(x.r.id, { stops, legs, useSlots: Math.min(Math.max(0, ...useS), cap.slots), useFluid: Math.min(Math.max(0, ...useF), cap.fluid), capSlots: cap.slots, capFluid: cap.fluid, offered, carried, unwanted, full });
    }
    // Ausgänge mit Abnahme nach Gesamtplan nehmen nur, was die Abnehmer bekommen (anteilig je Ausgang)
    for (const [f, m] of pullF) for (const [item, ids] of m) {
      let need = 0;
      for (const l of links) if (l.from === f && l.item === item) need += alloc.get(l.id) || 0;
      for (const id of ids) setP(f, id, { accept: need / ids.length });
    }
    let changed = false;
    for (const f of fids) if (paramKey(params.get(f)) !== paramKey(nextParams.get(f))) changed = true;
    params.clear();
    for (const [f, m] of nextParams) params.set(f, m);

    // --- Fabriken neu simulieren
    for (const f of fids) {
      const r = run(f);
      if (r === wf.results.get(f)) continue;
      wf.results.set(f, r);
      changed = true;
      const s = factoryIO(d, f, r).sup, old = sup.get(f)!;
      for (const it of new Set([...Object.keys(s), ...Object.keys(old)])) if (Math.abs((s[it] || 0) - (old[it] || 0)) > 1e-6 * (1 + Math.abs(old[it] || 0))) changed = true;
      sup.set(f, { ...s });
    }
    // Was Lieferanten anbieten könnten: bei „nimmt, was kommt“ rechnen Durchsatz und Aufnahme damit statt mit
    // der (vielleicht schon gedrosselten) Zuteilung – sonst schaukelt sich ein Lager ohne Überlauf auf 0 herunter
    const offered = (f: string): Rates => {
      const a: Rates = { ...(avail.get(f) || {}) };
      const tk = takeItems(d, f);
      if (tk.size) for (const it of tk) { let v = 0; for (const l of links) if (l.to === f && l.item === it) v += potOf(l.from)[it] || 0; a[it] = v; }
      return a;
    };
    for (const f of consumers) {
      const tk = takeItems(d, f);
      if (!tk.size) continue;
      const out = factoryIO(d, f, limitedResult(d, f, offered(f), params.get(f))).dem;
      for (const it of tk) {
        const o = out[it] || 0, key = f + '|' + it;
        if (Math.abs((absorb.get(key) ?? Infinity) - o) > 1e-6 * (1 + o)) { absorb.set(key, o); changed = true; }
      }
    }
    // Möglicher Durchsatz der Ausgänge mit Abnahme nach Gesamtplan (ohne deren Drosselung)
    for (const [f, m] of pullF) {
      const pm = new Map(params.get(f) || []);
      for (const ids of m.values()) for (const id of ids) { const q = pm.get(id); if (q) { const { accept: _a, ...rest } = q; if (Object.keys(rest).length) pm.set(id, rest); else pm.delete(id); } }
      const p = factoryIO(d, f, limitedResult(d, f, offered(f), pm.size ? pm : undefined)).sup;
      const old = pot.get(f)!;
      for (const it of new Set([...Object.keys(p), ...Object.keys(old)])) if (Math.abs((p[it] || 0) - (old[it] || 0)) > 1e-6 * (1 + Math.abs(old[it] || 0))) changed = true;
      pot.set(f, { ...p });
    }
    if (!changed && pass > 0) break;
  }
  for (const l of links) wf.links.set(l.id, { flow: alloc.get(l.id) || 0, want: req.get(l.id) || 0 });
  for (const l of links) {
    const m = wf.ins.get(l.to) || (wf.ins.set(l.to, {}), wf.ins.get(l.to)!);
    const e = m[l.item] || (m[l.item] = { want: dem.get(l.to)![l.item] || 0, got: 0 });
    e.got += alloc.get(l.id) || 0;
  }
  for (const [f, m] of wf.ins) { const tk = takeItems(d, f); for (const it in m) if (tk.has(it)) m[it].want = m[it].got; }
  addRouteIssues(d, wf, routes.map((x) => x.r));
  dc.wf = { rev: d.rev, sv: d.settings().v, wf };
  return wf;
}

const takeCache = new WeakMap<Map<string, NodeEntity>, Set<string>>();
/** Items, deren Zulieferungen in dieser Fabrik alle „nimmt, was kommt“ sind */
export function takeItems(d: Doc, factoryId: string): Set<string> {
  const nodes = d.nodes(factoryId);
  let s = takeCache.get(nodes);
  if (s && (s as Set<string> & { rev?: number }).rev === (d.factoryRev.get(factoryId) || 0)) return s;
  const yes = new Set<string>(), no = new Set<string>();
  for (const n of nodes.values()) if (n.kind === 'source' && n.item) (n.take ? yes : no).add(n.item);
  s = new Set([...yes].filter((it) => !no.has(it)));
  (s as Set<string> & { rev?: number }).rev = d.factoryRev.get(factoryId) || 0;
  takeCache.set(nodes, s);
  return s;
}
const hasTake = (d: Doc, factoryId: string) => takeItems(d, factoryId).size > 0;

function findFactory(d: Doc, nodeId: string, fids: Set<string>) {
  for (const f of fids) if (d.nodes(f).has(nodeId)) return f;
  return undefined;
}

/** Hinweise an den Stationen: Fahrzeuge zu voll, Ladung findet keinen Abnehmer, zu wenig angeliefert. */
function addRouteIssues(d: Doc, wf: WorldFlow, routes: RouteEntity[]) {
  const extra = new Map<string, Map<string, Issue[]>>();
  const push = (f: string, id: string, is: Issue) => {
    let m = extra.get(f); if (!m) extra.set(f, (m = new Map()));
    const l = m.get(id); if (l) l.push(is); else m.set(id, [is]);
  };
  for (const r of routes) {
    const rf = wf.routes.get(r.id);
    if (!rf) continue;
    rf.stops.forEach((st) => {
      const s = st.stop;
      const loadNode = stopCargo(d, s).find((c) => c.load)?.node.id ?? s.node;
      const unloadNode = stopCargo(d, s).find((c) => c.unload)?.node.id ?? s.node;
      for (const it in st.offer) {
        const got = st.load[it] || 0, off = st.offer[it];
        if (got < off * 0.995 - 1e-6) push(s.factoryId, loadNode, { kind: rf.full && (rf.carried[it] || 0) > 1e-6 ? 'routeFull' : 'routeUnwanted', node: loadNode, item: it, a: got, b: off });
      }
      // Ein Endlager nimmt, was kommt – dort fehlt nie etwas
      const f = d.get<FactoryEntity>(s.factoryId);
      if (!(f?.hub && f.hubMode === 'store')) for (const it in st.want) {
        const got = st.unload[it] || 0, want = st.want[it];
        if (got < want * 0.995 - 1e-6) push(s.factoryId, unloadNode, { kind: 'routeShort', node: unloadNode, item: it, a: got, b: want });
      }
    });
  }
  for (const [f, m] of extra) {
    const res = wf.results.get(f);
    if (!res) continue;
    const nodes = new Map(res.nodes);
    const issues = [...res.issues];
    for (const [id, l] of m) {
      const ns = nodes.get(id);
      if (ns) nodes.set(id, { ...ns, issues: [...l, ...ns.issues] });
      issues.unshift(...l);
    }
    const marked = { ...res, nodes, issues };
    const inp = inputsOf.get(res);
    if (inp) inputsOf.set(marked, inp);
    wf.results.set(f, marked);
  }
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
      case 'sink': case 'awesome': case 'depot': for (const it in r.in) add(s.outputs, it, r.in[it]); break;
      // Station: Entladenes kommt von außen, Geladenes geht nach außen
      case 'station': for (const it in r.out) add(s.inputs, it, r.out[it]); for (const it in r.in) add(s.outputs, it, r.in[it]); break;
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
