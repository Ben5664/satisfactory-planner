import type { Doc } from '../model/doc';
import { uid, type EdgeEntity, type NodeEntity, type Op, type RouteEntity } from '../model/types';
import { BELTS, PIPES, isFluid } from './data';
import { footprint } from './geometry';
import { factoryResult, factoryDocks } from './calc';
import { TRAIN_STATION, FREIGHT_PLATFORM, FLUID_PLATFORM, CAR_SLOTS, CAR_FLUID, dockSnap, stackOf } from './transport';
import { LINE_COLORS } from './layout';

/**
 * Bahnanbindung automatisch planen: Ausgang (Beladen) oder Zulieferung (Entladen) einer Fabrik bekommt
 * einen Zughalt – Bahnhof plus so viele Plattformen, wie Bänder/Menge brauchen. Die Bänder, die heute in
 * den Ausgang laufen (bzw. aus der Zulieferung kommen), werden an die Plattformen gehängt.
 */
export type TrainDir = 'load' | 'unload';

export interface TrainSideSpec {
  factoryId: string;
  item: string;
  dir: TrainDir;
  /** Band- bzw. Rohrstufe (1-basiert) für die Kapazität je Plattform-Anschluss */
  tier: number;
  /** vorhandener Bahnhof; sonst wird einer gebaut */
  stationId?: string;
}

export interface TrainSidePlan {
  stationId: string;
  newStation: boolean;
  platforms: string[];
  /** umgehängte Bänder */
  moved: number;
  rate: number;
  ops: Op[];
}

const PLATFORM_IN = [0, 1], PLATFORM_OUT = [2, 3];
const snap8 = (v: number) => Math.round(v / 8) * 8;

/** Ausgänge (Beladen) bzw. Zulieferungen (Entladen) eines Items in der Fabrik */
export function trainAnchors(d: Doc, factoryId: string, item: string, dir: TrainDir): NodeEntity[] {
  return [...d.nodes(factoryId).values()].filter((n) => n.item === item && (dir === 'load' ? n.kind === 'sink' : n.kind === 'source' && n.label !== 'raw'));
}

/** Bahnhöfe der Fabrik */
export const trainStations = (d: Doc, factoryId: string) => [...d.nodes(factoryId).values()].filter((n) => n.kind === 'station' && n.building === TRAIN_STATION);

export function planTrainSide(d: Doc, spec: TrainSideSpec): TrainSidePlan | null {
  const { factoryId, item, dir } = spec;
  const nodes = d.nodes(factoryId);
  const fluid = isFluid(item);
  const anchors = trainAnchors(d, factoryId, item, dir);
  const ids = new Set(anchors.map((n) => n.id));
  const fr = factoryResult(d, factoryId);
  const edges = [...d.edges(factoryId).values()].filter((e) => (dir === 'load' ? ids.has(e.to) : ids.has(e.from)));
  const flowOf = (e: EdgeEntity) => fr.edges.get(e.id)?.flow || 0;
  const caps = fluid ? PIPES : BELTS;
  const cap = caps[Math.max(1, Math.min(caps.length, spec.tier)) - 1];
  let rate = edges.reduce((a, e) => a + flowOf(e), 0);
  if (rate <= 1e-9) rate = anchors.reduce((a, n) => a + (dir === 'load' ? fr.nodes.get(n.id)?.in[item] || 0 : n.rate || fr.nodes.get(n.id)?.out[item] || 0), 0);
  const k = Math.max(1, Math.ceil(rate / (2 * cap) - 1e-9), Math.ceil(edges.length / 2));

  const ops: Op[] = [];
  let station = spec.stationId ? nodes.get(spec.stationId) : undefined;
  if (station && station.building !== TRAIN_STATION) station = undefined;
  const newStation = !station;
  if (!station) {
    // Unter die bestehende Fabrik, unter die Ausgänge/Zulieferungen; Anschlüsse zeigen nach oben (Drehung 180°)
    let maxY = 0, minX = Infinity;
    for (const n of nodes.values()) maxY = Math.max(maxY, n.y + footprint(n)[1]);
    for (const n of anchors) minX = Math.min(minX, n.x);
    if (!isFinite(minX)) for (const n of nodes.values()) minX = Math.min(minX, n.x);
    if (!isFinite(minX)) minX = 0;
    station = { id: uid(), type: 'node', factoryId, v: 0, kind: 'station', building: TRAIN_STATION, x: snap8(minX) - 16, y: snap8(maxY + 24), rot: 2, clock: 1, sloops: 0 };
    ops.push({ t: 'put', e: station });
  }
  // Plattformen an das freie Ende des Zughalts hängen
  const halt = newStation ? undefined : factoryDocks(d, factoryId).halts.get(station.id);
  const parts: NodeEntity[] = [station, ...(halt?.platforms || [])];
  const plats: NodeEntity[] = [];
  const building = fluid ? FLUID_PLATFORM : FREIGHT_PLATFORM;
  for (let i = 0; i < k; i++) {
    const last = parts[parts.length - 1];
    const probe: NodeEntity = { id: uid(), type: 'node', factoryId, v: 0, kind: 'station', building, mode: dir, rot: station.rot, h: station.h, clock: 1, sloops: 0, x: last.x + 16, y: last.y };
    const p = dockSnap(probe, parts, Infinity);
    if (p) { probe.x = p.x; probe.y = p.y; }
    parts.push(probe); plats.push(probe);
    ops.push({ t: 'put', e: probe });
  }
  // Bänder verteilen: größte zuerst auf den Anschluss mit der wenigsten Menge, der sie noch schafft
  const load = plats.flatMap(() => [0, 0]);
  let moved = 0;
  for (const e of [...edges].sort((a, b) => flowOf(b) - flowOf(a))) {
    const f = flowOf(e);
    let best = -1;
    for (let j = 0; j < load.length; j++) if (load[j] + f <= cap + 1e-6 && (best < 0 || load[j] < load[best])) best = j;
    if (best < 0) best = load.indexOf(Math.min(...load));
    load[best] += f;
    const pl = plats[Math.floor(best / 2)], port = best % 2;
    const ne: EdgeEntity = dir === 'load' ? { ...e, to: pl.id, tp: PLATFORM_IN[port], mid: undefined } : { ...e, from: pl.id, fp: PLATFORM_OUT[port], mid: undefined };
    ops.push({ t: 'put', e: ne });
    moved++;
  }
  // Ausgänge/Zulieferungen, an denen nichts mehr hängt, fallen weg
  for (const a of anchors) {
    const still = [...d.edges(factoryId).values()].some((e) => (e.from === a.id || e.to === a.id) && !edges.includes(e));
    if (!still) ops.push({ t: 'del', id: a.id, v: 0 });
  }
  return { stationId: station.id, newStation, platforms: plats.map((p) => p.id), moved, rate, ops };
}

export interface TrainLinkSpec extends TrainSideSpec {
  /** Gegenseite (Fabriken, die heute per direkter Verbindung liefern/abnehmen) mitplanen */
  counterpart: boolean;
  routeName?: string;
}

export interface TrainLinkResult {
  sides: { factoryId: string; plan: TrainSidePlan }[];
  routeId?: string;
  newRoute: boolean;
  /** Fabriken, deren Gegenseite übersprungen wurde (Ausgang geht auch an andere Fabriken) */
  skipped: string[];
  removedLinks: number;
}

/** Fabriken, die heute direkt (ohne Fahrzeug) mit dieser Fabrik für das Item verbunden sind */
export function linkedFactories(d: Doc, factoryId: string, item: string, dir: TrainDir): string[] {
  return [...new Set(d.flinks().filter((l) => l.item === item && (dir === 'load' ? l.from === factoryId : l.to === factoryId)).map((l) => (dir === 'load' ? l.to : l.from)))];
}

/**
 * Ganze Bahnanbindung: eigene Seite, auf Wunsch die Gegenseiten (vorhandenen Bahnhof dort weiterverwenden)
 * und eine Route. Eine Route, die schon beide Bahnhöfe anfährt, wird weiterverwendet, sonst eine neue angelegt.
 * Die direkten Verbindungen, die jetzt der Zug übernimmt, werden entfernt.
 */
export function planTrainLink(d: Doc, spec: TrainLinkSpec): TrainLinkResult | null {
  const res: TrainLinkResult = { sides: [], newRoute: false, skipped: [], removedLinks: 0 };
  let ok = true;
  d.batch(() => {
    const mine = planTrainSide(d, spec);
    if (!mine) { ok = false; return; }
    d.commit(mine.ops);
    res.sides.push({ factoryId: spec.factoryId, plan: mine });
    if (!spec.counterpart) return;
    const other: TrainDir = spec.dir === 'load' ? 'unload' : 'load';
    const partners = linkedFactories(d, spec.factoryId, spec.item, spec.dir);
    const done: { factoryId: string; stationId: string }[] = [];
    for (const f of partners) {
      // Liefert die Gegenseite (Beladen) dasselbe Item auch an andere Fabriken, bliebe deren Verbindung ohne Ausgang
      if (other === 'load' && linkedFactories(d, f, spec.item, 'load').some((x) => x !== spec.factoryId)) { res.skipped.push(f); continue; }
      const existing = trainStations(d, f);
      // vorhandenen Bahnhof bevorzugen, der schon mit unserem Bahnhof auf einer Route liegt
      const shared = existing.find((s) => d.routes().some((r) => r.stops.some((x) => x.node === s.id) && r.stops.some((x) => x.node === mine.stationId)));
      const st = shared || existing[0];
      const plan = planTrainSide(d, { factoryId: f, item: spec.item, dir: other, tier: spec.tier, stationId: st?.id });
      if (!plan) continue;
      d.commit(plan.ops);
      res.sides.push({ factoryId: f, plan });
      done.push({ factoryId: f, stationId: plan.stationId });
    }
    if (!done.length) return;
    // Direkte Verbindungen, die jetzt der Zug übernimmt, entfernen
    const gone = d.flinks().filter((l) => l.item === spec.item && done.some((x) => (spec.dir === 'load' ? l.from === spec.factoryId && l.to === x.factoryId : l.to === spec.factoryId && l.from === x.factoryId)));
    if (gone.length) d.commit(gone.map((l) => ({ t: 'del', id: l.id, v: 0 })));
    res.removedLinks = gone.length;
    // Route: Beladen zuerst, dann die Entlade-Halte
    const me = { factoryId: spec.factoryId, node: mine.stationId };
    const stops = spec.dir === 'load' ? [me, ...done.map((x) => ({ factoryId: x.factoryId, node: x.stationId }))] : [...done.map((x) => ({ factoryId: x.factoryId, node: x.stationId })), me];
    const has = (r: RouteEntity, s: { node: string }) => r.stops.some((x) => x.node === s.node);
    let r = d.routes().find((x) => x.vehicle === 'train' && stops.every((s) => has(x, s)))
      || d.routes().find((x) => x.vehicle === 'train' && has(x, me));
    // Wagen: so viele wie Plattformen am größten Halt; Menge pro Zug für 5 min Rundfahrt grob abschätzen
    const plats = Math.max(...res.sides.map((s) => s.plan.platforms.length));
    const rate = mine.rate;
    if (r) {
      const add = stops.filter((s) => !has(r!, s));
      if (add.length) d.commit([{ t: 'put', e: { ...r, stops: [...r.stops, ...add] } }]);
    } else {
      const fluid = isFluid(spec.item);
      const roundTrip = 300;
      const perTrain = fluid ? plats * CAR_FLUID : plats * CAR_SLOTS * stackOf(spec.item);
      const need = rate * (roundTrip / 60);
      r = {
        id: uid(), type: 'route', v: 0, name: spec.routeName || `Route ${d.routes().length + 1}`, vehicle: 'train',
        count: Math.max(1, Math.ceil(need / Math.max(1, perTrain) - 1e-9)),
        cars: fluid ? 0 : plats, fluidCars: fluid ? plats : 0, locos: 1, roundTrip, stops,
        color: LINE_COLORS[d.routes().length % LINE_COLORS.length],
      };
      d.commit([{ t: 'put', e: r }]);
      res.newRoute = true;
    }
    res.routeId = r.id;
  });
  return ok ? res : null;
}
