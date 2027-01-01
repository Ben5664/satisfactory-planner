import { ITEMS, RECIPES } from './data';
import { containerCap, CONTAINER_SLOTS } from './hub';
import { isJunction, polyLength, portPos, mergePrio, route } from './geometry';
import { stackOf } from './transport';
import { DEPOT_BASE, depotCap, type DepotSpec } from './depot';
import {
  buildNetwork, T_AWESOME, T_DEPOT, T_EXTRACT, T_GEN, T_MACHINE, T_MERGE, T_SINK, T_SOURCE, T_SPLIT, T_STATION, T_STORE,
  type EdgeSim, type Info, type Issue, type Network, type NodeSim, type Rates, type SimResult, type StationParam,
} from './sim';
import type { EdgeEntity, NodeEntity } from '../model/types';

/**
 * Zeitablauf einer Fabrik ab leerem Zustand („Simulieren“): Miner geben Stück für Stück aus, Teile wandern über die
 * Bänder, Maschinen füllen ihre Puffer und arbeiten Zyklen ab. Was nicht abgenommen wird, staut sich zurück, bis auch
 * der Miner steht – wie im Spiel. Der eingeschwungene Zustand (sim.ts) ist das, worauf dieser Ablauf zuläuft.
 *
 * Bänder tragen einzelne Teile im Abstand SPACING. Rohre sind Behälter mit Füllstand und einer festen Richtung
 * (dieselbe wie in sim.ts); Druck und Pumphöhe werden nicht nachgebildet.
 */

/** Abstand zweier Teile auf einem vollen Band in m: 60/min bei 1,2 m/s (Mk.1) bis 1200/min bei 24 m/s (Mk.6) */
export const SPACING = 1.2;
/** Inhalt eines Rohrs je Meter in m³ */
export const PIPE_VOLUME = 1.327;
/** Größter Zeitschritt in Sekunden */
export const MAX_STEP = 0.05;
/** Flüssigkeitspuffer je Maschinenanschluss und Inhalt eines Flüssigkeitsspeichers in m³ */
const FLUID_BUFFER = 50;
const TANK_VOLUME = 400;
/** Ab diesem Füllstand fließt ein Rohr mit voller Kapazität ab, darunter entsprechend langsamer */
const FULL_FLOW_AT = 0.25;
/** Ein volles Band bzw. Rohr gilt als gestaut, wenn so viele Sekunden nichts mehr abgeflossen ist */
const STALL_AFTER = 30;
/** Durchsatz und Auslastung werden über die letzten HIST × HIST_STEP Sekunden gemittelt */
const HIST = 12, HIST_STEP = 5;
/** Teile, die je Eingang in einem Splitter oder Fusionator liegen können */
const HOLD = 2;
const EPS = 1e-6;

const liquid = (item: string) => !!ITEMS[item]?.liq;

/** Band mit einzelnen Teilen (Ringpuffer, vorderstes Teil zuerst). */
export class Belt {
  readonly len: number;
  readonly speed: number;
  count = 0;
  /** Zeit in diesem Schritt, die das vorderste Teil schon am Ende wartet */
  idle = 0;
  /** Lücke zum Vordermann über den Mindestabstand hinaus (vorderstes Teil: Weg bis zum Ende) */
  private gaps: Float64Array;
  private items: string[];
  private head = 0;
  private size: number;
  /** Position des hintersten Teils */
  private tail = 0;
  /** Erstes Teil hinter dem vordersten, das noch nicht aufgerückt ist (count = alle aufgerückt) */
  private loose = 1;

  constructor(len: number, perMin: number) {
    this.speed = (perMin / 60) * SPACING;
    // Sehr kurze Bänder dürfen in einem Zeitschritt nicht leerlaufen
    this.len = Math.max(len, SPACING, 2 * this.speed * MAX_STEP);
    this.size = Math.floor(this.len / SPACING + EPS) + 2;
    this.gaps = new Float64Array(this.size);
    this.items = new Array(this.size).fill('');
  }

  private at(i: number) { return (this.head + i) % this.size; }
  private skipClosed() { while (this.loose < this.count && this.gaps[this.at(this.loose)] <= EPS) this.loose++; }

  /** Teil am Bandende, das auf Abnahme wartet */
  get front(): string | null { return this.count && this.gaps[this.head] <= EPS ? this.items[this.head] : null; }
  /** Zuletzt aufgelegtes Teil */
  get last(): string | undefined { return this.count ? this.items[this.at(this.count - 1)] : undefined; }
  /** Freier Weg hinter dem hintersten Teil, auf dem noch ein Teil Platz hat (< 0 = voll) */
  get space(): number { return this.speed <= 0 ? -1 : this.count ? this.tail - SPACING : this.len; }
  get accepts(): boolean { return this.space >= -EPS; }
  /** Bis hinten aufgerückt */
  get full(): boolean { return this.count > 0 && this.loose >= this.count && this.front !== null && !this.accepts; }

  advance(dt: number) {
    this.idle = 0;
    if (!this.count) return;
    if (this.loose >= this.count && this.gaps[this.head] <= EPS) { this.idle = dt; return; } // steht komplett
    let rest = this.speed * dt;
    const h = this.head, g = Math.min(this.gaps[h], rest);
    this.gaps[h] -= g; rest -= g;
    if (this.gaps[h] <= EPS) this.idle = this.speed > 0 ? rest / this.speed : 0;
    // Vorne blockiert: Teile dahinter rücken auf
    while (rest > 0 && this.loose < this.count) {
      const i = this.at(this.loose), m = Math.min(this.gaps[i], rest);
      this.gaps[i] -= m; rest -= m;
      this.skipClosed();
    }
    this.tail += this.speed * dt - rest;
  }

  /** Neues Teil auflegen, das im laufenden Schritt schon `ahead` Sekunden unterwegs sein könnte. */
  push(item: string, ahead: number) { this.place(item, Math.max(0, Math.min(this.space, ahead * this.speed))); }

  /** Teil an Position pos hinter alle anderen setzen. */
  place(item: string, pos: number) {
    const i = this.at(this.count);
    const gap = Math.max(0, this.count ? this.tail - SPACING - pos : this.len - pos);
    this.items[i] = item; this.gaps[i] = gap; this.tail = pos;
    this.count++;
    if (this.count === 1) this.loose = 1; else this.skipClosed();
  }

  /** Vorderstes Teil abnehmen; aufgerückte Teile dahinter nutzen die im Schritt verbliebene Zeit. */
  pop(): string {
    const item = this.items[this.head];
    const closed = this.loose > 1;
    this.head = (this.head + 1) % this.size;
    this.count--;
    const idle = this.idle;
    this.idle = 0;
    if (!this.count) { this.loose = 1; return item; }
    this.gaps[this.head] += SPACING;
    this.loose = Math.max(1, this.loose - 1);
    this.skipClosed();
    if (closed) {
      const m = Math.min(this.gaps[this.head], idle * this.speed);
      this.gaps[this.head] -= m;
      if (this.loose < this.count) this.gaps[this.at(this.loose)] += m; else this.tail += m;
      if (this.gaps[this.head] <= EPS) this.idle = idle - m / this.speed;
    }
    return item;
  }

  /** Alle Teile von vorne nach hinten, pos = Anteil der Bandlänge (0 = Anfang, 1 = Ende). */
  each(fn: (item: string, pos: number) => void) {
    let back = 0;
    for (let i = 0; i < this.count; i++) {
      const j = this.at(i);
      back += this.gaps[j] + (i ? SPACING : 0);
      fn(this.items[j], Math.max(0, 1 - back / this.len));
    }
  }
}

/** Rohr: Behälter mit Füllstand, höchstens perMin rein und raus. */
export class Pipe {
  readonly vol: number;
  item: string | null = null;
  amount = 0;
  private perSec: number;
  constructor(len: number, perMin: number) {
    this.perSec = perMin / 60;
    this.vol = Math.max(len * PIPE_VOLUME, 2);
  }
  get fill() { return this.amount / this.vol; }
  get full() { return this.perSec > 0 && this.fill > 0.98; }
  avail(dt: number) { return Math.min(this.amount, this.perSec * dt * Math.min(1, this.fill / FULL_FLOW_AT)); }
  room(item: string, dt: number) { return this.amount > EPS && this.item !== item ? 0 : Math.min(this.vol - this.amount, this.perSec * dt); }
  add(item: string, v: number) { if (v > 0) { this.item = item; this.amount += v; } }
  take(v: number) { this.amount = Math.max(0, this.amount - v); }
}

/** run = arbeitet · wait = wartet auf Material · full = Ausgang voll, wird nicht abgenommen · off = nichts eingestellt */
export type LiveState = 'run' | 'wait' | 'full' | 'off';
export interface Buffer { item: string; amount: number; cap: number }

/** Splitter mit Item-Regeln: Ausgänge für ein Item, zuerst die passenden, dann der Überlauf */
interface Sorted { tiers: number[][]; rrOut: number }

interface LiveNode {
  sort?(item: string): Sorted;
  /** Prioritätsfusion: Eingänge nach Priorität, hohe zuerst */
  prio?: { ins: number[]; next: number }[];
  I: Info;
  /** Stelle in list und hist */
  idx: number;
  /** Dauer eines Zyklus in s und Mengen je Zyklus (Maschine, Generator) */
  cycle: number;
  need: Rates;
  make: { item: string; amount: number; outs: number[] }[];
  inBuf: Rates; inCap: Rates;
  outBuf: Rates; outCap: Rates;
  /** Vergangene Zeit im laufenden Zyklus, -1 = steht */
  prog: number;
  /** Reihum-Zähler für Ein- und Ausgänge */
  rrIn: number; rrOut: number;
  /** Lager und Speicher; Hochlader: der eine Stapel, der aufs Hochladen wartet */
  store: Rates;
  /** Hochlader: zuletzt angenommenes Item */
  last?: string;
  /** Guthaben für mengenbegrenzte Abnahme bzw. Ausgabe */
  credit: number;
  /** Ausgabe gemischter Waren: Anteil, der je Item noch aussteht */
  owed: Rates;
  /** Aufsummierte Sekunden: gearbeitet, auf Material gewartet, Ausgang voll */
  busy: number; tWait: number; tFull: number;
  state: LiveState;
  /** Zustand für die Anzeige: was seit dem letzten Bild überwog (sonst flackert es bei hoher Geschwindigkeit) */
  shown: LiveState;
  /** Item, auf das zuletzt gewartet wurde bzw. das sich zuletzt staute */
  lack?: string; jam?: string;
  /** Seit Start angekommen (Ausgang, Schredder, Station, Dimensionales Depot) */
  got: number;
  /** Splitter/Fusionator: Teile, die je Eingang im Gebäude liegen (ahead = Zeit, die sie im Schritt schon warten) */
  hold: { item: string; ahead: number }[][];
  /**
   * Ausgänge in der Reihenfolge, in der sie bedient werden. Kreuzung: erst Maschinen direkt an der Kreuzung (auch
   * hinter Ventilen), dann der Rest. Intelligenter Splitter: erst „Beliebig“, dann „Überlauf“.
   */
  tiers: number[][];
  /** Station: Ladung und Treibstoff */
  cargo: number[]; fuel: number[];
}

export interface LiveOptions { blockOut: boolean; extIn: boolean; stations?: Map<string, StationParam>; depot?: DepotSpec }

/** Zustand eines Gebäudes für die Anzeige */
export interface NodeLive {
  state: LiveState; why?: string;
  /** Fortschritt des laufenden Zyklus 0..1 */
  progress: number;
  in: Buffer[]; out: Buffer[]; store: Buffer[];
  /** Füllstand von Lager und Speicher 0..1; Hochlader: Füllstand des Depots für sein Item */
  fill?: number;
  /** Lager und Speicher: nimmt nichts mehr an (auch: gemischtes Lager ohne freien Platz für das wartende Teil) */
  full?: boolean;
  /** Stunden Spielzeit, bis das Lager beim aktuellen Zufluss voll ist (fehlt, wenn es sich gerade nicht füllt) */
  fullIn?: number;
  got: number;
}

/** Zufluss total auf Aufnahmen verteilen: gleichmäßig, was einer nicht nimmt, geht an die anderen. */
function spread(total: number, caps: number[]): number[] {
  if (caps.length === 1) return [Math.max(0, Math.min(total, caps[0]))];
  const out = caps.map(() => 0);
  const order = caps.map((_, i) => i).sort((a, b) => caps[a] - caps[b]);
  let rest = total;
  order.forEach((i, j) => { const v = Math.max(0, Math.min(caps[i], rest / (order.length - j))); out[i] = v; rest -= v; });
  return out;
}

export class LiveSim {
  /** Simulierte Sekunden seit dem Start */
  time = 0;
  readonly nodes = new Map<string, LiveNode>();
  private net: Network;
  private lanes: (Belt | Pipe)[] = [];
  private index = new Map<string, number>();
  private list: LiveNode[] = [];
  /** Von den Abnehmern zu den Minern, damit Platz im selben Schritt nach hinten durchgereicht wird */
  private order: LiveNode[] = [];
  /** Aufsummierte Menge je Verbindung und Zeitpunkt des letzten Abflusses */
  private passed: Float64Array;
  private lastOut: Float64Array;
  private lastItem: string[];
  private hist: { t: number; passed: Float64Array; busy: Float64Array; fill: Float64Array }[] = [];
  private seen: { busy: number; tWait: number; tFull: number }[] = [];
  private blockOut: boolean;
  private extIn: boolean;
  private depotSpec: DepotSpec;
  /** Inhalt des Dimensionalen Depots, gemeinsam für alle Hochlader der Fabrik */
  readonly depot: Rates = {};

  /** prev: vorheriger Stand derselben Fabrik; Teile und Puffer bleiben nach einer Änderung am Plan erhalten. */
  constructor(nodeMap: Map<string, NodeEntity>, edgeMap: Map<string, EdgeEntity>, opt: LiveOptions, prev?: LiveSim) {
    const net = (this.net = buildNetwork(nodeMap, edgeMap, opt.stations, opt.depot));
    this.blockOut = opt.blockOut; this.extIn = opt.extIn; this.depotSpec = opt.depot ?? DEPOT_BASE;
    const { infos, E, from, to, cap, fluidA } = net;
    E.forEach((e, k) => {
      const a = infos[from[k]].n, b = infos[to[k]].n;
      const len = cap[k] > 0 ? polyLength(route(portPos(a, net.fpA[k]), portPos(b, net.tpA[k]), e.mid || 0).pts) + Math.abs((a.h || 0) - (b.h || 0)) : 1;
      this.lanes.push(fluidA[k] ? new Pipe(len, cap[k]) : new Belt(len, cap[k]));
      this.index.set(e.id, k);
    });
    this.passed = new Float64Array(E.length);
    this.lastOut = new Float64Array(E.length);
    this.lastItem = new Array(E.length).fill('');
    for (const I of infos) { const L = this.makeNode(I); this.list.push(L); this.nodes.set(I.n.id, L); }
    this.order = this.sortNodes();
    if (prev) this.adopt(prev);
    this.lastOut.fill(this.time);
    this.mark();
    this.seen = this.list.map((L) => ({ busy: L.busy, tWait: L.tWait, tFull: L.tFull }));
  }

  private makeNode(I: Info): LiveNode {
    const n = I.n, count = Math.max(1, n.count || 1);
    const L: LiveNode = {
      I, idx: this.list.length, cycle: 0, need: {}, make: [], inBuf: {}, inCap: {}, outBuf: {}, outCap: {}, prog: -1, rrIn: 0, rrOut: 0, store: {}, credit: 0, owed: {},
      busy: 0, tWait: 0, tFull: 0, state: 'off', shown: 'off', got: 0, hold: I.ins.map(() => []), tiers: [I.outs],
      cargo: I.ins.filter((k) => !I.ports[this.net.tpA[k]]?.fuel), fuel: I.ins.filter((k) => I.ports[this.net.tpA[k]]?.fuel),
    };
    const buffer = (item: string, amount: number) => Math.max((liquid(item) ? FLUID_BUFFER : stackOf(item)) * count, 2 * amount);
    if (I.t === T_MACHINE || I.t === T_GEN) {
      if (I.t === T_MACHINE) L.cycle = n.recipe && RECIPES[n.recipe] ? RECIPES[n.recipe].t / (n.clock || 1) : 0;
      // Generator: ein Brennstoffteil je Zyklus, flüssiger Brennstoff läuft sekundenweise durch
      else if (n.item && I.need[n.item]) L.cycle = liquid(n.item) ? 1 : 60 / I.need[n.item];
      for (const it of I.needKeys) { L.need[it] = (I.need[it] * L.cycle) / 60; L.inBuf[it] = 0; L.inCap[it] = buffer(it, L.need[it]); }
      for (const p of I.prod) {
        const amount = (p.rate * L.cycle) / 60;
        L.make.push({ item: p.item, amount, outs: I.outByPort.get(p.port) || [] });
        L.outBuf[p.item] = 0; L.outCap[p.item] = buffer(p.item, amount);
      }
    } else if (I.t === T_EXTRACT && I.item) { L.outBuf[I.item] = 0; L.outCap[I.item] = buffer(I.item, 1); }
    if (isJunction(n) || I.limit !== undefined) {
      const outs = I.outs.filter((k) => this.lanes[k] instanceof Pipe);
      const direct = outs.filter((k) => {
        let i = this.net.to[k];
        for (let g = 0; g < 20 && this.net.infos[i].limit !== undefined && this.net.infos[i].outs.length === 1; g++) i = this.net.to[this.net.infos[i].outs[0]];
        return this.net.infos[i].t === T_MACHINE || this.net.infos[i].t === T_GEN;
      });
      L.tiers = [direct, outs.filter((k) => !direct.includes(k))];
    } else if (I.ways) {
      const pick = (it: string) => { const w = I.ways!.way(it); return [w.main, w.over].map((ps) => I.outs.filter((k) => ps.includes(this.net.fpA[k]))); };
      if (!I.ways.filter) L.tiers = pick('');
      else {
        const known = new Map<string, Sorted>();
        L.sort = (it) => { let s = known.get(it); if (!s) known.set(it, (s = { tiers: pick(it), rrOut: 0 })); return s; };
      }
    }
    if (I.prio && I.ins.length > 1) {
      const level = I.ins.map((k) => mergePrio(n, this.net.tpA[k]));
      if (new Set(level).size > 1) L.prio = [3, 2, 1].map((p) => ({ ins: level.flatMap((x, i) => (x === p ? [i] : [])), next: 0 })).filter((g) => g.ins.length);
    }
    return L;
  }

  private sortNodes(): LiveNode[] {
    const { infos, to } = this.net, N = infos.length;
    const open = new Int32Array(N), done = new Uint8Array(N);
    for (const k of to) open[k]++;
    const q: number[] = [], res: LiveNode[] = [];
    for (let i = 0; i < N; i++) if (!open[i]) q.push(i);
    // Kreisläufe haben keinen Anfang: dann mit dem nächsten offenen Gebäude weitermachen
    for (let h = 0, scan = 0; res.length < N;) {
      if (h >= q.length) { while (done[scan]) scan++; q.push(scan); }
      const i = q[h++];
      if (done[i]) continue;
      done[i] = 1; res.push(this.list[i]);
      for (const k of infos[i].outs) if (--open[to[k]] <= 0 && !done[to[k]]) q.push(to[k]);
    }
    return res.reverse();
  }

  /** Teile, Füllstände und Puffer aus dem vorherigen Stand übernehmen, soweit sie noch passen. */
  private adopt(prev: LiveSim) {
    this.time = prev.time;
    for (const it in prev.depot) this.depot[it] = Math.min(prev.depot[it], depotCap(this.depotSpec, it));
    for (const [id, k] of this.index) {
      const j = prev.index.get(id);
      if (j === undefined) continue;
      const a = prev.lanes[j], b = this.lanes[k], e = this.net.E[k], o = prev.net.E[j];
      if (e.from !== o.from || e.to !== o.to) continue;
      if (a instanceof Belt && b instanceof Belt) {
        // Abstand vom Bandende beibehalten; was auf ein kürzeres Band nicht mehr passt, entfällt
        if (b.speed > 0) a.each((item, pos) => { const p = b.len - (1 - pos) * a.len; if (p >= 0) b.place(item, p); });
      } else if (a instanceof Pipe && b instanceof Pipe) { b.item = a.item; b.amount = Math.min(a.amount, b.vol); }
    }
    for (const L of this.list) {
      const o = prev.nodes.get(L.I.n.id);
      if (!o || o.I.n.kind !== L.I.n.kind) continue;
      for (const it in L.inBuf) L.inBuf[it] = Math.min(o.inBuf[it] || 0, L.inCap[it]);
      for (const it in L.outBuf) L.outBuf[it] = Math.min(o.outBuf[it] || 0, L.outCap[it]);
      if (o.prog >= 0 && L.cycle > 0 && o.cycle > 0 && o.I.n.recipe === L.I.n.recipe && o.I.n.item === L.I.n.item) L.prog = Math.min(L.cycle, (o.prog / o.cycle) * L.cycle);
      if (L.I.t === T_DEPOT) L.last = o.last;
      if ((L.I.t === T_STORE || L.I.t === T_DEPOT) && o.I.n.building === L.I.n.building) L.store = { ...o.store };
      if (L.I.t === T_SPLIT || L.I.t === T_MERGE) L.I.ins.forEach((k, i) => {
        const j = o.I.ins.findIndex((q) => prev.net.E[q].id === this.net.E[k].id);
        if (j >= 0) L.hold[i] = o.hold[j].map((x) => ({ ...x }));
      });
      L.got = o.got; L.shown = o.shown; L.lack = o.lack; L.jam = o.jam;
    }
  }

  // ---------- Zeitschritt ----------

  /** Um `seconds` weiterrechnen; bricht nach maxMs Rechenzeit ab und gibt die geschafften Sekunden zurück. */
  run(seconds: number, maxMs = Infinity): number {
    const t0 = maxMs < Infinity ? performance.now() : 0;
    let left = seconds;
    for (let i = 0; left > 1e-9; i++) {
      const dt = Math.min(MAX_STEP, left);
      this.step(dt);
      left -= dt;
      if (maxMs < Infinity && i % 4 === 3 && performance.now() - t0 > maxMs) break;
    }
    return seconds - Math.max(0, left);
  }

  private step(dt: number) {
    for (const l of this.lanes) if (l instanceof Belt) l.advance(dt);
    for (const L of this.order) this.stepNode(L, dt);
    this.time += dt;
    if (this.time - this.hist[this.hist.length - 1].t >= HIST_STEP) this.mark();
  }

  private mark() {
    this.hist.push({ t: this.time, passed: this.passed.slice(), busy: Float64Array.from(this.list, (L) => L.busy), fill: Float64Array.from(this.list, (L) => this.fillOf(L)) });
    if (this.hist.length > HIST + 1) this.hist.shift();
  }

  private popFrom(k: number): string { this.passed[k]++; this.lastOut[k] = this.time; return (this.lastItem[k] = (this.lanes[k] as Belt).pop()); }
  private drain(k: number, v: number) {
    if (v <= 0) return;
    (this.lanes[k] as Pipe).take(v);
    this.passed[k] += v; this.lastOut[k] = this.time;
  }

  private stepNode(L: LiveNode, dt: number) {
    const I = L.I;
    switch (I.t) {
      case T_MACHINE: case T_GEN: this.stepMachine(L, dt); break;
      case T_EXTRACT: {
        const it = I.item;
        if (!it || !(I.rate > 0)) { L.state = 'off'; break; }
        const add = (I.rate * dt) / 60, open = !I.outs.length && !this.blockOut;
        const got = open ? add : Math.max(0, Math.min(add, L.outCap[it] - L.outBuf[it]));
        if (!open) { L.outBuf[it] += got; this.unload(L, it, I.outs, dt); }
        const f = got / add;
        L.busy += dt * f; L.tFull += dt * (1 - f);
        L.state = f > 0.5 ? 'run' : 'full'; L.jam = it;
        break;
      }
      case T_SOURCE: if (I.item) this.emit(L, { [I.item]: 1 }, I.rate > 0 ? I.rate : Infinity, dt); break;
      case T_STATION: {
        const st = I.st;
        if (st?.mix && (st.rate ?? 0) > 0) this.emit(L, st.mix, st.rate!, dt);
        this.receive(L, L.cargo, st?.accept, dt);
        this.receive(L, L.fuel, undefined, dt);
        break;
      }
      case T_SINK: this.receive(L, I.ins, I.st?.accept, dt); break;
      case T_AWESOME:
        for (const k of I.ins) {
          const b = this.lanes[k];
          if (b instanceof Belt) while (b.front && ITEMS[b.front]?.sink > 0) { this.popFrom(k); L.got++; }
        }
        break;
      case T_DEPOT: this.stepDepot(L, dt); break;
      case T_STORE: this.stepStore(L, dt); break;
      case T_SPLIT: case T_MERGE:
        if (I.junc || I.limit !== undefined) this.stepJunction(L, dt); else this.stepRouter(L, dt);
        break;
    }
  }

  private stepMachine(L: LiveNode, dt: number) {
    const I = L.I;
    if (!(L.cycle > 0)) {
      // Ohne Rezept bzw. Brennstoff passiert nichts; Geothermie läuft einfach
      if (I.t === T_GEN && I.genMax > 0 && !I.needKeys.length) { L.busy += dt; L.state = 'run'; } else L.state = 'off';
      return;
    }
    for (const k of I.ins) {
      const l = this.lanes[k];
      if (l instanceof Belt) {
        if (l.count) for (let it = l.front; it && it in L.inBuf && L.inBuf[it] + 1 <= L.inCap[it] + EPS; it = l.front) { this.popFrom(k); L.inBuf[it]++; }
      } else if (l.item && l.item in L.inBuf) {
        const v = Math.max(0, Math.min(l.avail(dt), L.inCap[l.item] - L.inBuf[l.item]));
        L.inBuf[l.item] += v; this.drain(k, v);
      }
    }
    if (this.extIn && !I.ins.length) for (const it in L.inBuf) L.inBuf[it] = L.inCap[it];
    let left = dt;
    while (left > 1e-12) {
      if (L.prog < 0) {
        const lack = I.needKeys.find((it) => L.inBuf[it] < L.need[it] - EPS);
        const jam = L.make.find((m) => L.outBuf[m.item] + m.amount > L.outCap[m.item] + EPS);
        if (jam) { L.state = 'full'; L.jam = jam.item; L.tFull += left; break; }
        if (lack) { L.state = 'wait'; L.lack = lack; L.tWait += left; break; }
        for (const it of I.needKeys) L.inBuf[it] = Math.max(0, L.inBuf[it] - L.need[it]);
        L.prog = 0;
      }
      const s = Math.min(left, L.cycle - L.prog);
      L.prog += s; left -= s; L.busy += s; L.state = 'run';
      if (L.prog >= L.cycle - 1e-9) {
        for (const m of L.make) L.outBuf[m.item] += m.amount;
        L.prog = -1;
      }
    }
    for (const m of L.make) {
      if (m.outs.length) this.unload(L, m.item, m.outs, dt);
      else if (!this.blockOut) L.outBuf[m.item] = 0;
    }
  }

  /** Ausgangspuffer auf die angeschlossenen Bänder bzw. Rohre geben, reihum. */
  private unload(L: LiveNode, item: string, outs: number[], dt: number) {
    if (!(L.outBuf[item] >= 1 - EPS) && !(this.lanes[outs[0]] instanceof Pipe)) return;
    if (liquid(item)) {
      const pipes = outs.filter((k) => this.lanes[k] instanceof Pipe);
      const v = spread(L.outBuf[item], pipes.map((k) => (this.lanes[k] as Pipe).room(item, dt)));
      pipes.forEach((k, j) => { (this.lanes[k] as Pipe).add(item, v[j]); L.outBuf[item] -= v[j]; });
      return;
    }
    while (L.outBuf[item] >= 1 - EPS) {
      const k = this.nextOut(L, outs);
      if (k < 0) break;
      (this.lanes[k] as Belt).push(item, dt);
      L.outBuf[item] = Math.max(0, L.outBuf[item] - 1);
    }
  }

  /** Nächster Ausgang reihum, auf dem ein Teil Platz hat (-1 = alle voll). */
  private nextOut(L: { rrOut: number }, outs: number[]): number {
    for (let j = 0; j < outs.length; j++) {
      const i = (L.rrOut + j) % outs.length, l = this.lanes[outs[i]];
      if (l instanceof Belt && l.accepts) { L.rrOut = i + 1; return outs[i]; }
    }
    return -1;
  }

  /** Zulieferung bzw. entladende Station: rate je Minute in der Mischung mix ausgeben (Infinity = so viel wie passt). */
  private emit(L: LiveNode, mix: Rates, rate: number, dt: number) {
    const outs = L.I.outs;
    const items = Object.keys(mix).filter((it) => mix[it] > 0);
    if (!outs.length || !items.length) return;
    const total = items.reduce((s, it) => s + mix[it], 0);
    const pipes = outs.map((k) => this.lanes[k]).filter((l) => l instanceof Pipe);
    if (pipes.length) {
      const room = pipes.map((l) => l.room(items[0], dt));
      spread(rate === Infinity ? Infinity : (rate * dt) / 60, room).forEach((v, j) => pipes[j].add(items[0], v));
      return;
    }
    L.credit = rate === Infinity ? Infinity : Math.min(4, L.credit + (rate * dt) / 60);
    while (L.credit >= 1 - EPS) {
      const k = this.nextOut(L, outs);
      if (k < 0) break;
      // Item, das gemessen an seinem Anteil am weitesten zurückliegt
      let best = items[0];
      for (const it of items) { L.owed[it] = (L.owed[it] || 0) + mix[it] / total; if (L.owed[it] > (L.owed[best] || 0)) best = it; }
      L.owed[best]--;
      (this.lanes[k] as Belt).push(best, dt);
      L.credit--;
    }
  }

  /** Ausgang bzw. beladende Station: höchstens limit je Minute annehmen (undefined = alles). */
  private receive(L: LiveNode, ins: number[], limit: number | undefined, dt: number) {
    if (!ins.length) return;
    const pipes = ins.filter((k) => this.lanes[k] instanceof Pipe);
    if (pipes.length) {
      const av = pipes.map((k) => (this.lanes[k] as Pipe).avail(dt));
      spread(limit === undefined ? Infinity : (limit * dt) / 60, av).forEach((v, j) => { this.drain(pipes[j], v); L.got += v; });
    }
    if (limit !== undefined) L.credit = Math.min(4, L.credit + (limit * dt) / 60);
    for (;;) {
      if (limit !== undefined && L.credit < 1 - EPS) break;
      const k = this.nextIn(L, ins);
      if (k < 0) break;
      this.popFrom(k); L.got++;
      if (limit !== undefined) L.credit--;
    }
  }

  /** Nächster Eingang reihum, an dem ein Teil wartet (-1 = keiner). */
  private nextIn(L: LiveNode, ins: number[], ok?: (item: string) => boolean): number {
    for (let j = 0; j < ins.length; j++) {
      const i = (L.rrIn + j) % ins.length, l = this.lanes[ins[i]];
      if (l instanceof Belt && l.front && (!ok || ok(l.front))) { L.rrIn = i + 1; return ins[i]; }
    }
    return -1;
  }

  /**
   * Splitter und Fusionator: reihum von den Eingängen auf die Ausgänge; volle Ausgänge werden übersprungen. Je Eingang
   * liegen bis zu HOLD Teile im Gebäude, damit ein volles Band nicht an der Zeitschritt-Rasterung Durchsatz verliert.
   */
  private stepRouter(L: LiveNode, dt: number) {
    const ins = L.I.ins, hold = L.hold;
    // Meistens wartet nichts: dann sofort weiter (große Fabriken haben tausende Splitter)
    let any = false;
    for (let i = 0; i < ins.length; i++) {
      for (const x of hold[i]) x.ahead = dt;
      this.refill(L, i);
      if (hold[i].length) any = true;
    }
    if (!any || !L.I.outs.length) return;
    while (any) {
      any = false;
      for (let j = 0; j < ins.length; j++) {
        let i = (L.rrIn + j) % ins.length, grp: { ins: number[]; next: number } | undefined, at = j;
        if (L.prio) {
          // Prioritätsfusion: hohe Priorität zuerst, gleich hohe reihum
          let g = 0;
          while (at >= L.prio[g].ins.length) at -= L.prio[g++].ins.length;
          grp = L.prio[g]; at = (grp.next + at) % grp.ins.length; i = grp.ins[at];
        }
        const h = hold[i];
        if (!h.length) continue;
        const way: Sorted = L.sort ? L.sort(h[0].item) : L, [main, over] = way.tiers;
        let o = this.nextOut(way, main);
        // Überlauf erst, wenn es vorne wirklich staut; was nur dorthin darf, geht sofort
        if (o < 0 && over && (h.length >= HOLD || (L.sort && !main.length))) o = this.nextOut(way, over);
        if (o < 0) continue;
        const x = h.shift()!;
        (this.lanes[o] as Belt).push(x.item, x.ahead);
        this.refill(L, i);
        if (grp) grp.next = at + 1; else L.rrIn = i + 1;
        any = true;
        break;
      }
    }
  }

  private refill(L: LiveNode, i: number) {
    const k = L.I.ins[i], b = this.lanes[k], h = L.hold[i];
    if (!(b instanceof Belt)) return;
    while (h.length < HOLD && b.front) { const ahead = b.idle; h.push({ item: this.popFrom(k), ahead }); }
  }

  /** Pipeline-Kreuzung und Ventil: Maschinen direkt an der Kreuzung zuerst, der Rest fließt gleichmäßig weiter. */
  private stepJunction(L: LiveNode, dt: number) {
    const { ins, limit } = L.I;
    const pipe = (k: number) => this.lanes[k] as Pipe;
    const pin = ins.filter((k) => this.lanes[k] instanceof Pipe && pipe(k).amount > 0);
    // Verschiedene Flüssigkeiten an einer Kreuzung getrennt behandeln
    const fluids = pin.map((k) => pipe(k).item!);
    for (const item of fluids.length > 1 ? new Set(fluids) : fluids) {
      const src = pin.filter((k) => pipe(k).item === item);
      const av = src.map((k) => pipe(k).avail(dt));
      let rest = av.reduce((a, b) => a + b, 0);
      if (limit !== undefined) rest = Math.min(rest, (limit * dt) / 60);
      let moved = 0;
      for (const grp of L.tiers) {
        if (!grp.length) continue;
        const v = spread(rest, grp.map((k) => pipe(k).room(item, dt)));
        grp.forEach((k, j) => { pipe(k).add(item, v[j]); moved += v[j]; rest -= v[j]; });
      }
      spread(moved, av).forEach((v, j) => this.drain(src[j], v));
    }
  }

  private stepStore(L: LiveNode, dt: number) {
    const n = L.I.n;
    let { ins, outs } = L.I;
    if (n.kind === 'tank') {
      ins = ins.filter((k) => this.lanes[k] instanceof Pipe); outs = outs.filter((k) => this.lanes[k] instanceof Pipe);
      const cur = Object.keys(L.store)[0] ?? (ins.map((k) => (this.lanes[k] as Pipe).item).find((x) => x) || undefined);
      if (!cur) return;
      const src = ins.filter((k) => (this.lanes[k] as Pipe).item === cur);
      const got = spread(TANK_VOLUME - (L.store[cur] || 0), src.map((k) => (this.lanes[k] as Pipe).avail(dt)));
      got.forEach((v, j) => { this.drain(src[j], v); L.store[cur] = (L.store[cur] || 0) + v; });
      const v = spread(L.store[cur] || 0, outs.map((k) => (this.lanes[k] as Pipe).room(cur, dt)));
      v.forEach((x, j) => { (this.lanes[outs[j]] as Pipe).add(cur, x); L.store[cur] -= x; });
      if (!(L.store[cur] > EPS)) delete L.store[cur];
      return;
    }
    const fits = (it: string) => this.fits(L, it);
    for (let k = this.nextIn(L, ins, fits); k >= 0; k = this.nextIn(L, ins, fits)) { const it = this.popFrom(k); L.store[it] = (L.store[it] || 0) + 1; }
    for (;;) {
      const it = Object.keys(L.store)[0];
      const k = it ? this.nextOut(L, outs) : -1;
      if (k < 0) break;
      (this.lanes[k] as Belt).push(it, dt);
      // Gemischtes Lager: Sorten abwechselnd ausgeben
      const left = L.store[it] - 1;
      delete L.store[it];
      if (left > 0) L.store[it] = left;
    }
  }

  /** Hochlader: ein Stapel Puffer, daraus Stück für Stück ins Depot, bis dort der Platz für das Item voll ist. */
  private stepDepot(L: LiveNode, dt: number) {
    const fits = (it: string) => { const cur = Object.keys(L.store)[0]; return !cur || (cur === it && L.store[it] < stackOf(it)); };
    for (let k = this.nextIn(L, L.I.ins, fits); k >= 0; k = this.nextIn(L, L.I.ins, fits)) { const it = this.popFrom(k); L.store[it] = (L.store[it] || 0) + 1; L.last = it; }
    const it = Object.keys(L.store)[0];
    L.credit = Math.min(2, L.credit + (L.I.rate * dt) / 60);
    if (!it) { L.credit = Math.min(1, L.credit); L.state = 'wait'; L.tWait += dt; return; }
    const cap = depotCap(this.depotSpec, it);
    while (L.credit >= 1 - EPS && L.store[it] > 0 && (this.depot[it] || 0) < cap) {
      this.depot[it] = (this.depot[it] || 0) + 1;
      L.store[it]--; L.credit--; L.got++;
    }
    if (!(L.store[it] > 0)) delete L.store[it];
    if (this.depot[it] >= cap) { L.state = 'full'; L.jam = it; L.tFull += dt; } else { L.state = 'run'; L.busy += dt; }
  }

  /** Lagercontainer: Platz für ein weiteres Teil auf einem angefangenen Stapel oder einem freien Platz? */
  private fits(L: LiveNode, it: string): boolean {
    if ((L.store[it] || 0) % stackOf(it)) return true;
    let used = 0;
    for (const k in L.store) used += Math.ceil(L.store[k] / stackOf(k));
    return used < (CONTAINER_SLOTS[L.I.n.building || ''] ?? 24);
  }

  private storeCap(L: LiveNode, item: string) { return L.I.n.kind === 'tank' ? TANK_VOLUME : containerCap(L.I.n.building || '', item); }

  /** Füllstand von Lager, Speicher und Depot 0..1 (alle anderen Gebäude: 0) */
  private fillOf(L: LiveNode): number {
    if (L.I.t === T_DEPOT) return L.last ? Math.min(1, (this.depot[L.last] || 0) / depotCap(this.depotSpec, L.last)) : 0;
    let f = 0;
    for (const it in L.store) f += L.store[it] / this.storeCap(L, it);
    return Math.min(1, f);
  }

  private storeFull(L: LiveNode): boolean {
    if (this.fillOf(L) > 0.999) return true;
    if (L.I.t === T_DEPOT) return false;
    return L.I.n.kind !== 'tank' && L.I.ins.some((k) => { const l = this.lanes[k]; return l instanceof Belt && !!l.front && !this.fits(L, l.front); });
  }

  // ---------- Anzeige ----------

  lane(edgeId: string): Belt | Pipe | undefined { const k = this.index.get(edgeId); return k === undefined ? undefined : this.lanes[k]; }

  /** Voll und seit einer Weile ohne Abfluss */
  stalled(edgeId: string): boolean {
    const k = this.index.get(edgeId);
    return k !== undefined && this.lanes[k].full && this.time - this.lastOut[k] > STALL_AFTER;
  }

  nodeLive(id: string): NodeLive | undefined {
    const L = this.nodes.get(id);
    if (!L) return undefined;
    const list = (b: Rates, cap: (it: string) => number): Buffer[] => Object.keys(b).map((item) => ({ item, amount: b[item], cap: cap(item) }));
    const res: NodeLive = {
      state: L.shown, why: L.shown === 'wait' ? L.lack : L.shown === 'full' ? L.jam : undefined, progress: L.cycle > 0 && L.prog >= 0 ? L.prog / L.cycle : 0,
      in: list(L.inBuf, (it) => L.inCap[it]), out: list(L.outBuf, (it) => L.outCap[it]), store: [], got: L.got,
    };
    if (L.I.t === T_STORE || L.I.t === T_DEPOT) {
      if (L.I.t === T_DEPOT) {
        res.in = list(L.store, stackOf);
        res.store = L.last ? [{ item: L.last, amount: this.depot[L.last] || 0, cap: depotCap(this.depotSpec, L.last) }] : [];
      } else res.store = list(L.store, (it) => this.storeCap(L, it));
      res.fill = this.fillOf(L);
      res.full = this.storeFull(L);
      const h = this.hist[0], gain = res.fill - h.fill[L.idx];
      if (!res.full && gain > EPS) res.fullIn = ((1 - res.fill) / gain) * (this.time - h.t) / 3600;
    }
    return res;
  }

  private settleStates() {
    this.list.forEach((L, i) => {
      const s = this.seen[i], b = L.busy - s.busy, w = L.tWait - s.tWait, f = L.tFull - s.tFull;
      if (b + w + f > 0) L.shown = b >= w && b >= f ? 'run' : w >= f ? 'wait' : 'full';
      else if (L.state === 'off' || L.shown === 'off') L.shown = L.state;
      this.seen[i] = { busy: L.busy, tWait: L.tWait, tFull: L.tFull };
    });
  }

  /** Aktueller Stand im selben Format wie simulate(), Mengen gemittelt über die letzte Minute. */
  snapshot(): SimResult {
    this.settleStates();
    const { infos, E, cap, fluidA, tierA, fpA, tpA, revSet, edgeIssues } = this.net;
    const h = this.hist[0], span = Math.max(1e-9, this.time - h.t);
    const edges = new Map<string, EdgeSim>(), nodes = new Map<string, NodeSim>();
    const issues: Issue[] = [];
    let power = 0, powerMax = 0, gen = 0;
    E.forEach((e, k) => {
      const l = this.lanes[k], flow = Math.min(cap[k], ((this.passed[k] - h.passed[k]) * 60) / span);
      const share: Rates = {};
      if (l instanceof Pipe) { if (l.item && (l.amount > EPS || flow > 0)) share[l.item] = 1; }
      else if (l.count) l.each((it) => { share[it] = (share[it] || 0) + 1 / l.count; });
      // Band gerade leer, obwohl etwas durchläuft: das zuletzt abgenommene Teil zählt
      if (flow > 0 && this.lastItem[k] && l instanceof Belt && !l.count) share[this.lastItem[k]] = 1;
      const items: Rates = {};
      for (const it in share) if (flow > 0) items[it] = share[it] * flow;
      const B = infos[this.net.to[k]];
      const front = l instanceof Belt ? l.front : l.amount > EPS ? l.item : null;
      const bad = front && ((B.t === T_MACHINE || B.t === T_GEN) && B.needKeys.length > 0 && !B.need[front] || B.t === T_AWESOME && !(ITEMS[front]?.sink > 0)) ? front : undefined;
      const rv = revSet.has(e.id);
      edges.set(e.id, { flow, cap: cap[k], offer: flow, acc: flow, items, fluid: fluidA[k], tier: tierA[k], limit: false, bad, fp: rv ? tpA[k] : fpA[k], tp: rv ? fpA[k] : tpA[k], rev: rv || undefined });
      if (bad) issues.push({ kind: 'wrongItem', edge: e.id, node: B.n.id, item: bad });
    });
    issues.push(...edgeIssues);
    this.list.forEach((L, i) => {
      const I = L.I, eff = Math.max(0, Math.min(1, (L.busy - h.busy[i]) / span));
      const r: NodeSim = { eff, nomIn: { ...I.need }, nomOut: {}, in: {}, out: {}, power: 0, powerMax: I.powerMax, gen: 0, genMax: I.genMax, shards: 0, sloops: 0, issues: [] };
      if (I.t === T_MACHINE || I.t === T_GEN) {
        for (const it of I.needKeys) r.in[it] = I.need[it] * eff;
        for (const p of I.prod) { r.nomOut[p.item] = p.rate; r.out[p.item] = p.rate * eff; }
        r.power = I.powerMax * eff; r.gen = I.genMax * eff;
        if (L.shown === 'off') r.issues.push({ kind: I.t === T_GEN ? 'noFuel' : 'noRecipe', node: I.n.id });
      } else if (I.t === T_EXTRACT) {
        if (I.item) { r.nomOut[I.item] = I.rate; r.out[I.item] = I.rate * eff; } else r.issues.push({ kind: 'noRecipe', node: I.n.id });
        r.power = I.powerMax * eff;
      } else {
        for (const k of I.ins) { const m = edges.get(E[k].id)!.items; for (const it in m) r.in[it] = (r.in[it] || 0) + m[it]; }
        for (const k of I.outs) { const m = edges.get(E[k].id)!.items; for (const it in m) r.out[it] = (r.out[it] || 0) + m[it]; }
        r.eff = 1; r.power = I.powerMax;
      }
      power += r.power; powerMax += r.powerMax; gen += r.gen;
      nodes.set(I.n.id, r);
    });
    for (const is of issues) if (is.node) nodes.get(is.node)?.issues.push(is);
    return { nodes, edges, power, powerMax, gen, issues, iterations: 0 };
  }

  /** Wie viele Miner, Maschinen und Generatoren gerade arbeiten, warten oder voll sind */
  counts(): Record<LiveState, string[]> {
    const c: Record<LiveState, string[]> = { run: [], wait: [], full: [], off: [] };
    for (const L of this.list) if (L.I.t === T_MACHINE || L.I.t === T_GEN || L.I.t === T_EXTRACT) c[L.shown].push(L.I.n.id);
    return c;
  }

  /** Lagercontainer, Flüssigkeitsspeicher und Depot-Hochlader: alle und die vollen */
  stores(): { all: string[]; full: string[] } {
    const all: string[] = [], full: string[] = [];
    for (const L of this.list) if (L.I.t === T_STORE || L.I.t === T_DEPOT) { all.push(L.I.n.id); if (this.storeFull(L)) full.push(L.I.n.id); }
    return { all, full };
  }
}

