import type { RouteEntity, RouteGood } from '../../model/types';
import type { RouteFlow } from '../calc';
import { CAR_FLUID, CAR_SLOTS, isLiquid, stackOf } from '../transport';
import { trainLength, type RailNet, type RouteRun, type Step } from './net';
import type { Pose } from './geo';

/**
 * Zugsimulation im Streckenplan: Züge fahren ihre Halte nach den Signalregeln des Spiels ab, laden und entladen.
 * Fahrwerte laut Wiki: Lok 300 t, Zugkraft 2.000 kN (über 60 km/h abnehmend), Wagen 30–100 t, höchstens 120 km/h.
 */
export const VMAX = 120 / 3.6;
/** So lange dauert Be- und Entladen an der Plattform */
export const DOCK_SEC = 27;
const DT = 0.1;
/** Abstand der Zugspitze zum roten Signal */
const STOP_GAP = 2;

interface Sig { pos: number; kind: 'block' | 'path'; step: number }
/** Rundfahrt einer Route als eine Strecke mit Positionen in Metern */
export interface Loop {
  run: RouteRun;
  steps: Step[];
  start: number[];
  len: number;
  sigs: Sig[];
  stops: { pos: number; step: number; idx: number }[];
}

export function makeLoop(net: RailNet, run: RouteRun): Loop | null {
  if (!run.ok) return null;
  const steps: Step[] = [], start: number[] = [], sigs: Sig[] = [], stops: Loop['stops'] = [];
  let pos = 0;
  run.legs.forEach((leg, i) => leg!.forEach((st, k) => {
    const back = net.exit({ rail: st.rail, dir: -st.dir as 1 | -1 }), sig = net.joints[back.j].sig[-back.m as 1 | -1];
    if (sig) sigs.push({ pos, kind: sig.kind, step: steps.length });
    steps.push(st); start.push(pos);
    pos += net.rails[st.rail].len;
    if (k === leg!.length - 1) stops.push({ pos, step: steps.length - 1, idx: (i + 1) % run.stops.length });
  }));
  return { run, steps, start, len: pos, sigs, stops };
}

/** Güter einer Route je Halt (Index in run.stops), pro Minute: aus den Fabriken plus von Hand eingetragene */
export function routeCargo(route: RouteEntity, run: RouteRun, rf?: RouteFlow): { load: Record<string, number>; unload: Record<string, number> }[] {
  const out = run.stops.map(() => ({ load: {} as Record<string, number>, unload: {} as Record<string, number> }));
  const add = (o: Record<string, number>, it: string, v: number) => { if (v > 1e-6) o[it] = (o[it] || 0) + v; };
  if (rf) for (const s of rf.stops) {
    const i = run.stops.indexOf(s.stop.node);
    if (i < 0) continue;
    for (const it in s.load) add(out[i].load, it, s.load[it]);
    for (const it in s.unload) add(out[i].unload, it, s.unload[it]);
  }
  for (const g of route.goods || []) {
    const a = run.stopIdx.indexOf(g.from), b = run.stopIdx.indexOf(g.to);
    if (a < 0 || b < 0 || a === b) continue;
    add(out[a].load, g.item, g.rate); add(out[b].unload, g.item, g.rate);
  }
  return out;
}
export const goodsValid = (g: RouteGood, route: RouteEntity) => g.from !== g.to && !!route.stops[g.from] && !!route.stops[g.to];

const units = (it: string, n: number) => (isLiquid(it) ? n / CAR_FLUID : n / stackOf(it) / CAR_SLOTS);

export type TrainState = 'run' | 'dock' | 'signal' | 'enter' | 'crash';
export interface SimTrain {
  id: string;
  loop: Loop;
  route: RouteEntity;
  no: number;
  len: number;
  /** Position der Zugspitze, läuft über Runden weiter */
  x: number;
  v: number;
  state: TrainState;
  /** Verbleibende Haltezeit */
  dock: number;
  next: number;
  /** Bis hierhin ist der Weg freigegeben (Index in Schritten, über Runden hinweg); Infinity ohne Signale */
  granted: number;
  cargo: Record<string, number>;
  /** Wartezeit an Signalen insgesamt und am Stück */
  waited: number; stuck: number;
  lapStart: number; lap?: number; laps: number;
  /** Letzte Rundenzeit gilt nur, wenn die Runde am ersten Halt begann */
  whole: boolean;
}

export class RailSim {
  time = 0;
  trains: SimTrain[] = [];
  /** Lager an den Halten: Route|Halt|Item */
  private stock = new Map<string, number>();
  delivered = new Map<string, Record<string, number>>();
  crashes: { x: number; y: number; a: string; b: string }[] = [];
  private rest = 0;
  private owner = new Map<number, Set<SimTrain>>();
  private blockOwner = new Map<number, Set<SimTrain>>();
  private cargoOf = new Map<string, ReturnType<typeof routeCargo>>();
  private pathStation = new Set<number>();
  readonly net: RailNet;

  constructor(net: RailNet, runs: RouteRun[], flows?: Map<string, RouteFlow>) {
    this.net = net;
    for (const r of net.rails) if (r.station) this.pathStation.add(r.block);
    for (const run of runs) {
      const loop = makeLoop(net, run);
      if (!loop) continue;
      this.cargoOf.set(run.route.id, routeCargo(run.route, run, flows?.get(run.route.id)));
      this.delivered.set(run.route.id, {});
      const n = Math.max(0, Math.min(60, Math.round(run.route.count)));
      for (let k = 0; k < n; k++) {
        const st = loop.stops[(loop.stops.length - 1 + Math.floor((k * loop.stops.length) / n)) % loop.stops.length];
        this.trains.push({
          id: `${run.route.id}#${k}`, loop, route: run.route, no: k + 1, len: trainLength(run.route), x: st.pos, v: 0, state: 'enter', dock: 0,
          next: st.idx, granted: loop.sigs.length ? st.step + 1 : Infinity, cargo: {}, waited: 0, stuck: 0, lapStart: 0, laps: 0, whole: st === loop.stops[loop.stops.length - 1],
        });
      }
    }
    this.enter();
  }

  /* ── Weg eines Zugs in fortlaufenden Schritten ── */
  private stepAt(l: Loop, x: number): number {
    const lap = Math.floor(x / l.len + 1e-12), r = x - lap * l.len;
    let lo = 0, hi = l.start.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (l.start[m] <= r + 1e-9) lo = m; else hi = m - 1; }
    return lap * l.steps.length + lo;
  }
  private rail(l: Loop, i: number) { const n = l.steps.length; return l.steps[((i % n) + n) % n].rail; }
  private startOf(l: Loop, i: number) { const n = l.steps.length, lap = Math.floor(i / n); return lap * l.len + l.start[i - lap * n]; }

  /** Position der Zugspitze oder eines Punkts dahinter */
  pose(t: SimTrain, back = 0): Pose {
    const l = t.loop, i = this.stepAt(l, t.x - back - 1e-6), n = l.steps.length;
    return this.net.stepPose(l.steps[((i % n) + n) % n], Math.max(0, t.x - back - this.startOf(l, i)));
  }

  /** Belegte Schritte: vom letzten Wagen bis zur Spitze und weiter bis zum freigegebenen Signal */
  private held(t: SimTrain): [number, number] {
    const a = this.stepAt(t.loop, t.x - t.len + 0.01), b = this.stepAt(t.loop, t.x - 0.01);
    return [a, isFinite(t.granted) ? Math.max(b, t.granted - 1) : b];
  }
  private claim(t: SimTrain, a: number, b: number) {
    for (let i = a; i <= b; i++) {
      const r = this.rail(t.loop, i), bl = this.net.rails[r].block;
      (this.owner.get(r) || this.owner.set(r, new Set()).get(r)!).add(t);
      (this.blockOwner.get(bl) || this.blockOwner.set(bl, new Set()).get(bl)!).add(t);
    }
  }
  private occupy() {
    this.owner.clear(); this.blockOwner.clear();
    for (const t of this.trains) if (t.state !== 'enter') this.claim(t, ...this.held(t));
  }
  private others(m: Map<number, Set<SimTrain>>, k: number, t: SimTrain) { const s = m.get(k); return !!s && (s.size > 1 || !s.has(t)); }
  private railFree(t: SimTrain, r: number) {
    if (this.others(this.owner, r, t)) return false;
    for (const o of this.net.conflicts[r]) if (this.others(this.owner, o, t)) return false;
    return true;
  }

  /** Züge am Start aufs Gleis setzen, sobald ihr Bahnhof frei ist */
  private enter() {
    this.occupy();
    for (const t of this.trains) {
      if (t.state !== 'enter') continue;
      const [a, b] = this.held(t);
      let free = true;
      for (let i = a; i <= b && free; i++) { const r = this.rail(t.loop, i); free = this.railFree(t, r) && !(t.loop.sigs.length && this.others(this.blockOwner, this.net.rails[r].block, t)); }
      if (!free) continue;
      t.state = 'dock'; t.dock = DOCK_SEC; t.lapStart = this.time;
      this.claim(t, a, b);
      // Das freigegebene Stück reicht bis zum nächsten Signal hinter dem Bahnhof
      if (isFinite(t.granted)) t.granted = this.nextSig(t.loop, t.granted - 1).i;
      this.load(t);
    }
  }

  /** Nächstes Signal nach Schritt i */
  private nextSig(l: Loop, i: number): { i: number; s: Sig } {
    const n = l.steps.length, lap = Math.floor(i / n), r = i - lap * n;
    const s = l.sigs.find((q) => q.step > r);
    return s ? { i: lap * n + s.step, s } : { i: (lap + 1) * n + l.sigs[0].step, s: l.sigs[0] };
  }

  /** Weg, auf den ein Zug schon lange an einem Pfadsignal wartet */
  private wish: { t: SimTrain; rails: Set<number>; blocks: Set<number> } | null = null;
  /**
   * Fahren an einer dichten Weiche ständig andere Züge durch, käme ein wartender nie an die Reihe. Wer am längsten
   * wartet, hat deshalb zeitweise Vorrang (nicht dauerhaft, sonst könnten sich Züge gegenseitig aufhalten).
   */
  private findWish() {
    this.wish = null;
    let t: SimTrain | undefined;
    for (const q of this.trains) if (q.state === 'signal' && q.stuck > 45 && q.stuck % 150 < 90 && (!t || q.stuck > t.stuck)) t = q;
    if (!t) return;
    const l = t.loop, n = l.steps.length, rails = new Set<number>(), blocks = new Set<number>();
    let i = t.granted, s: Sig = l.sigs.find((q) => q.step === ((i % n) + n) % n)!;
    if (s.kind !== 'path') return;
    for (let k = 0; k <= l.sigs.length; k++) {
      const nx = this.nextSig(l, i);
      if (s.kind === 'block') { blocks.add(this.net.rails[this.rail(l, i)].block); break; }
      for (let q = i; q < nx.i; q++) { const r = this.rail(l, q); rails.add(r); for (const o of this.net.conflicts[r]) rails.add(o); }
      i = nx.i; s = nx.s;
    }
    this.wish = { t, rails, blocks };
  }
  private yields(t: SimTrain, a: number, b: number) {
    const w = this.wish;
    if (!w || w.t === t) return false;
    for (let i = a; i < b; i++) { const r = this.rail(t.loop, i); if (w.rails.has(r) || w.blocks.has(this.net.rails[r].block)) return true; }
    return false;
  }

  /** Signal freigeben, wenn die Regeln es erlauben */
  private grant(t: SimTrain): boolean {
    const l = t.loop, n = l.steps.length;
    const at = t.granted, sig = l.sigs.find((s) => s.step === ((at % n) + n) % n)!;
    const b0 = this.net.rails[this.rail(l, at)].block;
    if (sig.kind === 'block') {
      if (this.others(this.blockOwner, b0, t)) return false;
      const end = this.nextSig(l, at).i;
      if (this.yields(t, at, end)) return false;
      this.claim(t, at, end - 1); t.granted = end;
      return true;
    }
    // Pfadsignal: Weg durch alle Pfad-Blöcke bis zum nächsten Blocksignal, dessen Block muss frei sein
    let i = at, s: Sig = sig;
    for (let k = 0; k <= l.sigs.length; k++) {
      const nx = this.nextSig(l, i), bl = this.net.rails[this.rail(l, i)].block;
      if (s.kind === 'path') {
        if (this.pathStation.has(bl)) return false;
        for (let q = i; q < nx.i; q++) if (!this.railFree(t, this.rail(l, q))) return false;
      } else if (this.others(this.blockOwner, bl, t)) return false;
      i = nx.i;
      if (s.kind === 'block') break;
      s = nx.s;
    }
    if (this.yields(t, at, i)) return false;
    this.claim(t, at, i - 1); t.granted = i;
    return true;
  }

  /** Farbe eines Signals: frei, wenn sein Block leer ist; Pfadsignale zeigen nur für den Zug grün, der reserviert hat */
  signalGreen(joint: number, dir: 1 | -1): boolean {
    const J = this.net.joints[joint], into = (dir > 0 ? J.plus : J.minus)[0], sig = J.sig[dir];
    if (into === undefined || !sig) return false;
    if (sig.kind === 'block') return !this.blockOwner.get(this.net.rails[into].block)?.size;
    const s = this.owner.get(into);
    if (!s) return false;
    // Reserviert, aber noch nicht erreicht
    for (const t of s) { const b = this.stepAt(t.loop, t.x - 0.01); for (let i = b + 1; i < Math.min(t.granted, b + 200); i++) if (this.rail(t.loop, i) === into) return true; }
    return false;
  }

  /* ── Laden und Entladen ── */
  private load(t: SimTrain) {
    const c = this.cargoOf.get(t.route.id)!, here = c[t.next], N = c.length;
    const got = this.delivered.get(t.route.id)!;
    for (const it in here.unload) {
      const have = t.cargo[it] || 0;
      if (have <= 0) continue;
      // Rest bis zum nächsten Beladen anteilig auf die folgenden Abladestellen verteilen
      let later = 0;
      for (let k = 1; k < N; k++) { const s = c[(t.next + k) % N]; if (s.load[it]) break; later += s.unload[it] || 0; }
      const out = later > 0 ? (have * here.unload[it]) / (here.unload[it] + later) : have;
      t.cargo[it] = have - out;
      got[it] = (got[it] || 0) + out;
    }
    const solid = Math.max(0, t.route.cars ?? 1), fluid = Math.max(0, t.route.fluidCars ?? 0);
    for (const liq of [false, true]) {
      const items = Object.keys(here.load).filter((it) => isLiquid(it) === liq);
      let free = (liq ? fluid : solid) - Object.keys(t.cargo).filter((it) => isLiquid(it) === liq).reduce((s, it) => s + units(it, t.cargo[it]), 0);
      const want = items.map((it) => units(it, this.stock.get(`${t.route.id}|${t.next}|${it}`) || 0)), sum = want.reduce((a, b) => a + b, 0);
      if (sum <= 0 || free <= 0) continue;
      const f = Math.min(1, free / sum);
      items.forEach((it) => {
        const key = `${t.route.id}|${t.next}|${it}`, st = this.stock.get(key) || 0, n = st * f;
        this.stock.set(key, st - n); t.cargo[it] = (t.cargo[it] || 0) + n; free -= units(it, n);
      });
    }
  }
  /** Was an einem Halt auf Abholung wartet */
  waiting(route: string, stop: number): Record<string, number> {
    const out: Record<string, number> = {}, p = `${route}|${stop}|`;
    for (const [k, v] of this.stock) if (k.startsWith(p) && v >= 1) out[k.slice(p.length)] = v;
    return out;
  }

  private mass(t: SimTrain) {
    const cars = Math.max(0, t.route.cars ?? 1) + Math.max(0, t.route.fluidCars ?? 0);
    let full = 0;
    for (const it in t.cargo) full += units(it, t.cargo[it]);
    return 300 * Math.max(1, t.route.locos ?? 1) + 30 * cars + 70 * Math.min(cars, full);
  }

  private tick() {
    this.time += DT;
    for (const [rid, c] of this.cargoOf) c.forEach((s, i) => { for (const it in s.load) { const k = `${rid}|${i}|${it}`; this.stock.set(k, (this.stock.get(k) || 0) + (s.load[it] * DT) / 60); } });
    this.enter();
    if (Math.round(this.time / DT) % 10 === 0) this.findWish();
    for (const t of this.trains) {
      if (t.state === 'enter' || t.state === 'crash') continue;
      if (t.state === 'dock') {
        t.dock -= DT;
        if (t.dock > 0) continue;
        t.next = (t.next + 1) % t.loop.stops.length; t.state = 'run';
      }
      const l = t.loop, locos = Math.max(1, t.route.locos ?? 1), m = this.mass(t);
      const acc = Math.min(3, ((2000 * locos) / m) * Math.min(1, 60 / 3.6 / Math.max(1, t.v)));
      const brake = Math.min(3, (900 * locos + 200 * Math.max(0, t.route.cars ?? 1)) / m) * 0.8;
      // Nächster Halt
      const lap = Math.floor((t.x + 1e-6) / l.len), sp = l.stops.find((s) => s.idx === t.next)!.pos;
      let goal = lap * l.len + sp;
      if (goal < t.x + 1e-3) goal += l.len;
      // Freigabe anfordern, solange das nächste Signal im Bremsweg (plus Reserve) liegt
      let limit = goal, red = false;
      if (isFinite(t.granted)) {
        const look = (t.v * t.v) / (2 * brake) + 30 + t.v * 2;
        for (let k = 0; k < 12; k++) {
          const p = this.startOf(l, t.granted);
          if (p > goal || p - t.x > look) break;
          if (!this.grant(t)) { red = true; break; }
        }
        const p = this.startOf(l, t.granted) - STOP_GAP;
        if (p < goal) limit = Math.min(limit, p);
      }
      const dist = limit - t.x;
      const vt = Math.min(VMAX, Math.sqrt(Math.max(0, 2 * brake * dist)));
      t.v = vt > t.v ? Math.min(vt, t.v + acc * DT) : Math.max(vt, t.v - brake * 1.6 * DT);
      t.x += Math.min(Math.max(0, dist), t.v * DT);
      if (goal - t.x < 0.15) {
        t.x = goal; t.v = 0; t.state = 'dock'; t.dock = DOCK_SEC; t.stuck = 0;
        if (t.next === l.stops[l.stops.length - 1].idx) { if (t.whole) t.lap = this.time - t.lapStart; t.whole = true; t.lapStart = this.time; t.laps++; }
        this.load(t);
      } else if (red && t.v < 0.3) { t.state = 'signal'; t.waited += DT; t.stuck += DT; } else { t.state = 'run'; t.stuck = 0; }
    }
    if (Math.round(this.time / DT) % 5 === 0) this.collide();
  }

  /** Ohne Signale (oder mit falschen) können sich Züge treffen */
  private collide() {
    const pts = new Map<string, { t: SimTrain; x: number; y: number }[]>(), C = 8;
    for (const t of this.trains) {
      if (t.state === 'enter') continue;
      for (let b = 2; b < t.len; b += 4) {
        const p = this.pose(t, b), cx = Math.floor(p.x / C), cy = Math.floor(p.y / C);
        for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const q of pts.get(`${cx + u},${cy + v}`) || []) {
          if (q.t === t || Math.hypot(q.x - p.x, q.y - p.y) > 4.5 || (q.t.state === 'crash' && t.state === 'crash')) continue;
          this.crashes.push({ x: p.x, y: p.y, a: t.id, b: q.t.id });
          for (const c of [t, q.t]) { c.state = 'crash'; c.v = 0; }
        }
        const k = `${cx},${cy}`; (pts.get(k) || pts.set(k, []).get(k)!).push({ t, x: p.x, y: p.y });
      }
    }
  }

  /** Alle wartenden Züge blockieren sich gegenseitig */
  get deadlock() {
    const on = this.trains.filter((t) => t.state !== 'enter');
    return on.length > 1 && on.every((t) => (t.state === 'signal' && t.stuck > 60) || t.state === 'crash') && on.some((t) => t.state === 'signal');
  }

  /** sec Spielzeit weiterrechnen, höchstens budget ms; gibt die geschaffte Zeit zurück */
  run(sec: number, budget = 12): number {
    this.rest = Math.min(this.rest + sec, 60);
    const t0 = performance.now();
    let done = 0;
    while (this.rest >= DT) {
      this.tick(); this.rest -= DT; done += DT;
      if (performance.now() - t0 > budget) { this.rest = 0; break; }
    }
    return done;
  }
}

/** Geschätzte Rundfahrtzeit eines Zugs auf freier Strecke, in Sekunden */
export function estimateTrip(net: RailNet, run: RouteRun): number | null {
  if (!run.ok) return null;
  const sim = new RailSim(net, [{ ...run, route: { ...run.route, count: 1 } }]);
  const t = sim.trains[0];
  for (let i = 0; i < 40 && t.laps < 1; i++) { sim.run(60, 200); if (t.state === 'signal' && t.stuck > 120) return null; }
  return t.lap ? Math.round(t.lap) : null;
}

/** Größte Ladung unterwegs je Minute, in Wagenladungen (fest und flüssig), wenn alles befördert wird */
export function peakLoad(route: RouteEntity, run: RouteRun, rf?: RouteFlow): { solid: number; fluid: number } {
  const c = routeCargo(route, run, rf), carry: Record<string, number> = {};
  let solid = 0, fluid = 0;
  // Zwei Runden, damit auch Ladung zählt, die über den ersten Halt hinweg mitfährt
  for (let k = 0; k < 2 * c.length; k++) {
    const s = c[k % c.length];
    for (const it in s.unload) carry[it] = Math.max(0, (carry[it] || 0) - s.unload[it]);
    for (const it in s.load) carry[it] = Math.min((carry[it] || 0) + s.load[it], c.reduce((a, x) => a + (x.load[it] || 0), 0));
    let a = 0, b = 0;
    for (const it in carry) if (isLiquid(it)) b += units(it, carry[it]); else a += units(it, carry[it]);
    solid = Math.max(solid, a); fluid = Math.max(fluid, b);
  }
  return { solid, fluid };
}

/** Wie viele Züge die Route für alle Güter braucht und wie stark sie jetzt ausgelastet ist */
export function trainNeed(route: RouteEntity, run: RouteRun, tripSec: number, rf?: RouteFlow): { util: number; trains: number } {
  const p = peakLoad(route, run, rf), per = tripSec / 60;
  const cars = Math.max(0, route.cars ?? 1), tanks = Math.max(0, route.fluidCars ?? 0), n = Math.max(0, route.count);
  const need = (load: number, c: number) => (load <= 1e-9 ? 0 : c ? (load * per) / c : Infinity);
  const t = Math.max(need(p.solid, cars), need(p.fluid, tanks));
  return { util: n ? t / n : t ? Infinity : 0, trains: Math.ceil(t - 1e-6) };
}
