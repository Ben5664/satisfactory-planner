import type { FactoryEntity, NodeEntity, RailEntity, RailJointEntity, RailSignalEntity, RouteEntity } from '../../model/types';
import { uid } from '../../model/types';
import type { Doc } from '../../model/doc';
import { footprint } from '../geometry';
import { factoryDocks } from '../calc';
import { BUILDINGS } from '../data';
import { TRAIN_STATION, isTrainPart } from '../transport';
import { arcsAt, arcsLen, biarc, flip, minRadius, singleArc, type Arc, type Pose } from './geo';

/**
 * Gleisnetz des Streckenplans: Lage der Fabriken und Bahnhöfe in der Welt, Gleise mit Verlauf, Blöcke zwischen Signalen,
 * Stellen, an denen sich Züge in die Quere kommen, und Wege von Bahnhof zu Bahnhof.
 */

export type EndRef = string;
export const stationIn = (id: string): EndRef => `s:${id}:i`;
export const stationOut = (id: string): EndRef => `s:${id}:o`;

/* ───────────── Fabriken und Bahnhöfe auf der Karte ───────────── */

export interface Placed { f: FactoryEntity; x: number; y: number; r: number; /** Umriss in Weltkoordinaten */ box: Box; fixed: boolean }
export interface Box { x0: number; y0: number; x1: number; y1: number }

const turn = (x: number, y: number, r: number): [number, number] => { for (let i = 0; i < r; i++) [x, y] = [-y, x]; return [x, y]; };
export const toWorld = (p: { x: number; y: number; r: number }, x: number, y: number): [number, number] => { const [a, b] = turn(x, y, p.r); return [a + p.x, b + p.y]; };
export function boxToWorld(p: { x: number; y: number; r: number }, b: Box): Box {
  const [ax, ay] = toWorld(p, b.x0, b.y0), [bx, by] = toWorld(p, b.x1, b.y1);
  return { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
}
const nodeBox = (n: NodeEntity): Box => { const [w, h] = footprint(n); return { x0: n.x, y0: n.y, x1: n.x + w, y1: n.y + h }; };
export function localBox(nodes: Iterable<NodeEntity>): Box {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const n of nodes) { const q = nodeBox(n); b.x0 = Math.min(b.x0, q.x0); b.y0 = Math.min(b.y0, q.y0); b.x1 = Math.max(b.x1, q.x1); b.y1 = Math.max(b.y1, q.y1); }
  return isFinite(b.x0) ? b : { x0: 0, y0: 0, x1: 32, y1: 32 };
}

/** Meter je Pixel, mit denen der Gesamtplan als erste Anordnung dient, bis Fabriken von Hand liegen */
const GPLAN_SCALE = 1.5;
const GAP = 160;

export const hasTrainStation = (nodes: Iterable<NodeEntity>) => { for (const n of nodes) if (n.kind === 'station' && n.building === TRAIN_STATION) return true; return false; };

/** Fabriken mit Bahnhof und ihre Lage. Noch nicht hingelegte stehen wie im Gesamtplan, ohne sich zu überdecken. */
export function placeFactories(d: Doc): Map<string, Placed> {
  const out = new Map<string, Placed>();
  const fs = d.factories().filter((f) => hasTrainStation(d.nodes(f.id).values()));
  const put = (f: FactoryEntity, x: number, y: number, fixed: boolean) => {
    const p = { x, y, r: (((f.mr ?? 0) % 4) + 4) % 4 };
    out.set(f.id, { f, ...p, box: boxToWorld(p, localBox(d.nodes(f.id).values())), fixed });
  };
  for (const f of fs) if (f.mx !== undefined && f.my !== undefined) put(f, f.mx, f.my, true);
  fs.forEach((f, i) => {
    if (out.has(f.id)) return;
    const r = (((f.mr ?? 0) % 4) + 4) % 4, lb = boxToWorld({ x: 0, y: 0, r }, localBox(d.nodes(f.id).values()));
    let x = Math.round(((f.gx ?? i * 420) * GPLAN_SCALE) / 8) * 8 - lb.x0;
    const y = Math.round(((f.gy ?? 60) * GPLAN_SCALE) / 8) * 8 - lb.y0;
    for (let k = 0; k < 200; k++) {
      const hit = [...out.values()].find((p) => x + lb.x0 < p.box.x1 + GAP && x + lb.x1 > p.box.x0 - GAP && y + lb.y0 < p.box.y1 + GAP && y + lb.y1 > p.box.y0 - GAP);
      if (!hit) break;
      x = Math.ceil((hit.box.x1 + GAP - lb.x0) / 8) * 8;
    }
    put(f, x, y, false);
  });
  return out;
}

export interface Halt {
  id: string;
  factoryId: string;
  node: NodeEntity;
  /** Hinteres Ende (Einfahrt) und vorderes Ende (Ausfahrt), jeweils in Fahrtrichtung */
  inP: Pose;
  outP: Pose;
  len: number;
  /** Teile entlang des Gleises: Bahnhof und Plattformen als Rechtecke */
  parts: { node: NodeEntity; box: Box; idx: number }[];
}

/** Zughalte in Weltkoordinaten. Züge fahren in Richtung der lokalen x-Achse ein, die Lok hält am Bahnhof ganz vorne. */
export function worldHalts(d: Doc, placed = placeFactories(d)): Map<string, Halt> {
  const out = new Map<string, Halt>();
  for (const [fid, p] of placed) {
    const { halts, docks } = factoryDocks(d, fid);
    for (const h of halts.values()) {
      const nodes = [h.station, ...h.platforms];
      const rot = ((((h.station.rot ?? 0) === 90 ? 1 : h.station.rot ?? 0) % 4) + 4) % 4;
      const [dx, dy] = turn(1, 0, (rot + p.r) % 4);
      let lo = Infinity, hi = -Infinity, cx = 0, cy = 0;
      const parts = nodes.map((n) => {
        const box = boxToWorld(p, nodeBox(n)), mx = (box.x0 + box.x1) / 2, my = (box.y0 + box.y1) / 2;
        const half = (BUILDINGS[n.building || '']?.l || 16) / 2, s = mx * dx + my * dy;
        if (n === h.station) { cx = mx; cy = my; }
        lo = Math.min(lo, s - half); hi = Math.max(hi, s + half);
        return { node: n, box, idx: docks.get(n.id)?.idx ?? 0 };
      });
      const s0 = cx * dx + cy * dy, a = Math.atan2(dy, dx);
      out.set(h.station.id, {
        id: h.station.id, factoryId: fid, node: h.station, parts, len: hi - lo,
        inP: { x: cx + dx * (lo - s0), y: cy + dy * (lo - s0), a }, outP: { x: cx + dx * (hi - s0), y: cy + dy * (hi - s0), a },
      });
    }
  }
  return out;
}

/** Rechtecke, durch die kein Gleis laufen soll: Gebäude und Bahnhöfe, dazu je Fabrik der Umriss ohne Bahnhöfe */
export function obstacles(d: Doc, placed: Map<string, Placed>): { hard: Box[]; soft: Box[] } {
  const hard: Box[] = [], soft: Box[] = [];
  for (const [fid, p] of placed) {
    const rest: NodeEntity[] = [];
    for (const n of d.nodes(fid).values()) { if (n.kind === 'note') continue; hard.push(boxToWorld(p, nodeBox(n))); if (!isTrainPart(n)) rest.push(n); }
    if (rest.length) soft.push(boxToWorld(p, localBox(rest)));
  }
  return { hard, soft };
}

/* ───────────── Entwurf: Gleise, Stöße, Signale (veränderbar) ───────────── */

export class RailDraft {
  joints: Map<string, RailJointEntity>;
  rails: Map<string, RailEntity>;
  signals: Map<string, RailSignalEntity>;
  readonly halts: Map<string, Halt>;
  constructor(halts: Map<string, Halt>, src?: { rjoints: Map<string, RailJointEntity>; rails: Map<string, RailEntity>; rsignals: Map<string, RailSignalEntity> }) {
    this.halts = halts;
    this.joints = new Map(src?.rjoints); this.rails = new Map(src?.rails); this.signals = new Map(src?.rsignals);
  }

  pose(ref: EndRef): Pose | undefined {
    const j = this.joints.get(ref);
    if (j) return j;
    if (!ref.startsWith('s:')) return undefined;
    const h = this.halts.get(ref.slice(2, -2));
    return h && (ref.endsWith(':i') ? h.inP : h.outP);
  }
  /** Verlauf eines Gleises von a nach b; undefined, wenn ein Ende fehlt (z. B. Bahnhof gelöscht) */
  arcs(r: RailEntity): Arc[] | undefined {
    const p = this.pose(r.a), q = this.pose(r.b);
    if (!p || !q) return undefined;
    return biarc(r.sa > 0 ? p : flip(p), r.sb > 0 ? flip(q) : q);
  }
  joint(p: Pose, cut?: boolean): string {
    const j: RailJointEntity = { id: uid(), type: 'rjoint', v: 0, x: p.x, y: p.y, a: p.a, ...(cut ? { cut } : {}) };
    this.joints.set(j.id, j);
    return j.id;
  }
  rail(a: EndRef, sa: 1 | -1, b: EndRef, sb: 1 | -1): RailEntity {
    const r: RailEntity = { id: uid(), type: 'rail', v: 0, a, b, sa, sb };
    this.rails.set(r.id, r);
    return r;
  }
  /** Weg aus Bögen als Gleise anlegen; er beginnt an from (Seite sf) und endet an to (Seite st) bzw. an einem neuen Stoß */
  lay(from: EndRef, sf: 1 | -1, arcs: Arc[], to?: EndRef, st: 1 | -1 = -1): EndRef {
    let cur = from, side = sf;
    arcs.forEach((c, i) => {
      const last = i === arcs.length - 1;
      const next = last && to !== undefined ? to : this.joint(arcsAt([c], c.len));
      this.rail(cur, side, next, last && to !== undefined ? st : -1);
      cur = next; side = 1;
    });
    return cur;
  }
  /** Gleise an einem Ende, je Seite */
  at(ref: EndRef): { plus: RailEntity[]; minus: RailEntity[] } {
    const plus: RailEntity[] = [], minus: RailEntity[] = [];
    for (const r of this.rails.values()) {
      if (r.a === ref) (r.sa > 0 ? plus : minus).push(r);
      if (r.b === ref) (r.sb > 0 ? plus : minus).push(r);
    }
    return { plus, minus };
  }
  /** Gleis nach s Metern (ab a) teilen; Verlauf bleibt gleich. Neuer Stoß zeigt von a nach b. */
  split(id: string, s: number, cut = false): { joint: string; first: string; second: string } | null {
    const r = this.rails.get(id), arcs = r && this.arcs(r);
    if (!r || !arcs) return null;
    // Doppelbogen zuerst am Übergang teilen, dann ist jedes Stück ein einzelner Bogen und lässt sich exakt teilen
    if (arcs.length === 2 && Math.abs(s - arcs[0].len) > 0.5) {
      const m = this.cutAt(r, arcsAt(arcs, arcs[0].len), false);
      const inFirst = s < arcs[0].len;
      const sub = this.split(inFirst ? m.first : m.second, inFirst ? s : s - arcs[0].len, cut);
      return sub;
    }
    return this.cutAt(r, arcsAt(arcs, s), cut);
  }
  private cutAt(r: RailEntity, p: Pose, cut: boolean) {
    const j = this.joint(p, cut);
    this.rails.delete(r.id);
    const first = this.rail(r.a, r.sa, j, -1), second = this.rail(j, 1, r.b, r.sb);
    return { joint: j, first: first.id, second: second.id };
  }
  /** Für Signale eingefügte Stöße ohne Signal wieder entfernen, wenn der Verlauf dabei gleich bleibt */
  mergeCuts() {
    const used = new Set([...this.signals.values()].map((s) => s.at));
    for (const j of [...this.joints.values()]) {
      if (!j.cut || used.has(j.id)) continue;
      const { plus, minus } = this.at(j.id);
      if (plus.length !== 1 || minus.length !== 1 || plus[0] === minus[0]) continue;
      const A = minus[0], B = plus[0], ca = this.arcs(A), cb = this.arcs(B);
      if (!ca || !cb || ca.length > 1 || cb.length > 1) continue;
      const [ea, sa] = A.a === j.id ? [A.b, A.sb] : [A.a, A.sa];
      const [eb, sb] = B.a === j.id ? [B.b, B.sb] : [B.a, B.sa];
      const p = this.pose(ea)!, q = this.pose(eb)!;
      const one = singleArc(sa > 0 ? p : flip(p), q.x, q.y);
      if (Math.abs(one.len - ca[0].len - cb[0].len) > 0.05) continue;
      this.rails.delete(A.id); this.rails.delete(B.id); this.joints.delete(j.id);
      this.rail(ea, sa, eb, sb);
    }
  }
  /** Gleis samt Signalen und dann freistehenden Stößen entfernen */
  removeRail(id: string) {
    const r = this.rails.get(id);
    if (!r) return;
    this.rails.delete(id);
    for (const ref of [r.a, r.b]) {
      const { plus, minus } = this.at(ref);
      if (plus.length && minus.length) continue;
      if (!this.halts.has(ref.slice(2, -2)) || !(plus.length + minus.length)) for (const s of [...this.signals.values()]) if (s.at === ref) this.signals.delete(s.id);
      if (!plus.length && !minus.length) this.joints.delete(ref);
    }
  }
  /** Gleise mit fehlendem Ende (Bahnhof gelöscht) und verwaiste Stöße/Signale entfernen */
  clean() {
    for (const r of [...this.rails.values()]) if (!this.arcs(r)) this.rails.delete(r.id);
    const ends = new Set<string>();
    for (const r of this.rails.values()) { ends.add(r.a); ends.add(r.b); }
    for (const j of [...this.joints.keys()]) if (!ends.has(j)) this.joints.delete(j);
    for (const s of [...this.signals.values()]) if (!ends.has(s.at)) this.signals.delete(s.id);
  }
}

/* ───────────── Netz: ausgewertet, unveränderlich ───────────── */

export interface NetRail {
  id: string; a: number; b: number; sa: 1 | -1; sb: 1 | -1;
  arcs: Arc[]; len: number; r: number;
  /** Gleis im Bahnhof (Zughalt) */
  station?: string;
  /** Zusammenhängender Abschnitt zwischen Signalen */
  block: number;
}
export interface NetJoint { ref: EndRef; p: Pose; plus: number[]; minus: number[]; sig: { 1?: RailSignalEntity; [-1]?: RailSignalEntity } }
/** Stelle auf einem Gleis, an der ein anderes Gleis zu nah liegt (Weiche, Kreuzung) */
export interface Near { s: number; other: number }
/** Ein Stück Weg: Gleis und Richtung (1 = von a nach b) */
export interface Step { rail: number; dir: 1 | -1 }

/** So nah (Gleismitte zu Gleismitte) stoßen Züge zusammen: Zugbreite 6 m und etwas Luft */
export const FOUL = 6.5;
/** So nah überlappen die Gleise selbst und zählen als ein Block */
const TOUCH = 4;
const SAMPLE = 2;
/** Zuschlag der Wegsuche im Spiel je durchfahrenem Bahnhof */
const STATION_PENALTY = 100;

export class RailNet {
  joints: NetJoint[] = [];
  rails: NetRail[] = [];
  jointOf = new Map<EndRef, number>();
  railOf = new Map<string, number>();
  stationRail = new Map<string, number>();
  near: Near[][] = [];
  /** Gleise, die nicht gleichzeitig belegt sein dürfen */
  conflicts: Set<number>[] = [];
  blocks = 0;
  /** Gleise, denen ein Ende fehlt */
  broken = 0;
  readonly src: RailDraft;

  constructor(src: RailDraft) {
    this.src = src;
    const joint = (ref: EndRef) => {
      let i = this.jointOf.get(ref);
      if (i === undefined) { i = this.joints.length; this.jointOf.set(ref, i); this.joints.push({ ref, p: src.pose(ref)!, plus: [], minus: [], sig: {} }); }
      return i;
    };
    const add = (id: string, a: EndRef, sa: 1 | -1, b: EndRef, sb: 1 | -1, arcs: Arc[], station?: string) => {
      const i = this.rails.length, ja = joint(a), jb = joint(b);
      this.rails.push({ id, a: ja, b: jb, sa, sb, arcs, len: arcsLen(arcs), r: minRadius(arcs), station, block: -1 });
      this.railOf.set(id, i);
      (sa > 0 ? this.joints[ja].plus : this.joints[ja].minus).push(i);
      (sb > 0 ? this.joints[jb].plus : this.joints[jb].minus).push(i);
      return i;
    };
    for (const h of src.halts.values()) this.stationRail.set(h.id, add('t:' + h.id, stationIn(h.id), 1, stationOut(h.id), -1, [{ ...h.inP, k: 0, len: h.len }], h.id));
    for (const r of src.rails.values()) { const arcs = src.arcs(r); if (arcs) add(r.id, r.a, r.sa, r.b, r.sb, arcs); else this.broken++; }
    for (const s of src.signals.values()) { const j = this.jointOf.get(s.at); if (j !== undefined) this.joints[j].sig[s.dir] = s; }
    this.findNear();
    this.findBlocks();
  }

  poseAt(rail: number, s: number): Pose { return arcsAt(this.rails[rail].arcs, s); }
  /** Pose in Fahrtrichtung, s ab Beginn des Wegstücks */
  stepPose(st: Step, s: number): Pose { const r = this.rails[st.rail]; return st.dir > 0 ? arcsAt(r.arcs, s) : flip(arcsAt(r.arcs, r.len - s)); }
  /** Stoß am Ende eines Wegstücks und Bewegungsrichtung darüber (1 = in Richtung des Stoßes) */
  exit(st: Step): { j: number; m: 1 | -1 } { const r = this.rails[st.rail]; return st.dir > 0 ? { j: r.b, m: r.sb > 0 ? -1 : 1 } : { j: r.a, m: r.sa > 0 ? -1 : 1 }; }
  next(st: Step): Step[] {
    const { j, m } = this.exit(st), J = this.joints[j];
    return (m > 0 ? J.plus : J.minus).map((i) => {
      const r = this.rails[i];
      // Wendeschleife auf denselben Stoß: das passende Ende nehmen
      return { rail: i, dir: r.a === j && r.sa === m ? 1 : -1 } as Step;
    });
  }

  private samples(i: number): { s: number; x: number; y: number }[] {
    const r = this.rails[i], n = Math.max(1, Math.ceil(r.len / SAMPLE));
    return Array.from({ length: n + 1 }, (_, k) => { const s = (r.len * k) / n, p = arcsAt(r.arcs, s); return { s, x: p.x, y: p.y }; });
  }
  /** Gleise, die ein Zug von hier aus geradewegs (vor oder zurück) innerhalb von d Metern erreicht */
  private reach(i: number, s: number, d: number): Set<number> {
    const out = new Set([i]);
    const walk = (st: Step, left: number) => { if (left <= 0) return; for (const n of this.next(st)) { out.add(n.rail); walk(n, left - this.rails[n.rail].len); } };
    walk({ rail: i, dir: 1 }, d - (this.rails[i].len - s));
    walk({ rail: i, dir: -1 }, d - s);
    return out;
  }
  private findNear() {
    const cell = 8, grid = new Map<number, { r: number; s: number; x: number; y: number }[]>();
    const key = (x: number, y: number) => (Math.floor(x / cell) + 50000) * 100000 + Math.floor(y / cell) + 50000;
    const all = this.rails.map((_, i) => this.samples(i));
    all.forEach((ps, r) => { for (const p of ps) { const k = key(p.x, p.y); let c = grid.get(k); if (!c) grid.set(k, (c = [])); c.push({ r, ...p }); } });
    const parent = this.rails.map((_, i) => i);
    this.near = all.map((ps, i) => {
      const out: Near[] = [], set = new Set<number>();
      for (const p of ps) {
        const close = new Map<number, number>();
        for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const q of grid.get(key(p.x + u * cell, p.y + v * cell)) || []) {
          if (q.r === i) continue;
          const d = Math.hypot(q.x - p.x, q.y - p.y);
          if (d < FOUL && d < (close.get(q.r) ?? Infinity)) close.set(q.r, d);
        }
        if (!close.size) continue;
        const own = this.reach(i, p.s, FOUL * 2 + SAMPLE);
        for (const [o, d] of close) if (!own.has(o)) { out.push({ s: p.s, other: o }); set.add(o); if (d < TOUCH) unite(parent, i, o); }
      }
      this.conflicts[i] = set;
      return out;
    });
    this.touching = parent;
  }
  private touching: number[] = [];

  private findBlocks() {
    const p = [...this.touching];
    for (const j of this.joints) {
      for (const side of [j.plus, j.minus]) for (let k = 1; k < side.length; k++) unite(p, side[0], side[k]);
      if (!j.sig[1] && !j.sig[-1] && j.plus.length && j.minus.length) unite(p, j.plus[0], j.minus[0]);
    }
    const num = new Map<number, number>();
    this.rails.forEach((r, i) => { const root = find(p, i); let n = num.get(root); if (n === undefined) num.set(root, (n = num.size)); r.block = n; });
    this.blocks = num.size;
  }

  /**
   * Kürzester Weg von der Ausfahrt eines Bahnhofs bis einschließlich Zielbahnhof (wie im Spiel: nur vorwärts, nicht von
   * hinten an Signalen vorbei, 100 m Zuschlag je durchfahrenem Bahnhof).
   */
  path(from: string, to: string, ignoreSignals = false): Step[] | null {
    const s0 = this.stationRail.get(from), goal = this.stationRail.get(to);
    if (s0 === undefined || goal === undefined) return null;
    const id = (s: Step) => s.rail * 2 + (s.dir > 0 ? 0 : 1);
    const dist = new Map<number, number>([[id({ rail: s0, dir: 1 }), 0]]), prev = new Map<number, Step>();
    const heap = new Heap<Step>();
    heap.push(0, { rail: s0, dir: 1 });
    let first = true;
    while (heap.size) {
      const { k: d, v: cur } = heap.pop()!;
      if (!first && cur.rail === goal) {
        const out: Step[] = [cur];
        for (let p = prev.get(-1 - id(cur)) ?? prev.get(id(cur)); p; p = p.rail === s0 && p.dir > 0 ? undefined : prev.get(id(p))) out.push(p);
        return out.reverse().slice(1);
      }
      if (d > (dist.get(id(cur)) ?? Infinity) + 1e-9 && !(cur.rail === goal)) continue;
      first = false;
      const { j, m } = this.exit(cur), sig = this.joints[j].sig;
      if (!ignoreSignals && !sig[m] && sig[-m as 1 | -1]) continue;
      for (const n of this.next(cur)) {
        const r = this.rails[n.rail];
        if (r.station && n.dir < 0) continue;
        const nd = d + r.len + (r.station && n.rail !== goal ? STATION_PENALTY : 0);
        // Ziel gleich Start (Rundfahrt mit einem Halt): eigener Eintrag, damit der Startbahnhof wieder erreichbar ist
        const key = n.rail === goal ? -1 - id(n) : id(n);
        if (nd < (dist.get(key) ?? Infinity)) { dist.set(key, nd); prev.set(key, cur); heap.push(nd, n); }
      }
    }
    return null;
  }

  /** Kürzester Weg ab einem Wegstück bis zu irgendeinem Bahnhof, der in Richtung dir durchfahren wird (ohne Signale) */
  toStation(from: Step, dir: 1 | -1): Step[] | null {
    const id = (s: Step) => s.rail * 2 + (s.dir > 0 ? 0 : 1), prev = new Map<number, Step | null>([[id(from), null]]), heap = new Heap<Step>();
    heap.push(0, from);
    while (heap.size) {
      const { k, v: cur } = heap.pop()!;
      if (this.rails[cur.rail].station) {
        if (cur.dir !== dir) continue;
        const out: Step[] = [];
        for (let p: Step | null | undefined = cur; p; p = prev.get(id(p))) out.push(p);
        return out.reverse();
      }
      for (const n of this.next(cur)) if (!prev.has(id(n))) { prev.set(id(n), cur); heap.push(k + this.rails[n.rail].len, n); }
    }
    return null;
  }

  length(steps: Step[]) { return steps.reduce((l, s) => l + this.rails[s.rail].len, 0); }
}

function find(p: number[], i: number): number { while (p[i] !== i) { p[i] = p[p[i]]; i = p[i]; } return i; }
function unite(p: number[], a: number, b: number) { const x = find(p, a), y = find(p, b); if (x !== y) p[Math.max(x, y)] = Math.min(x, y); }

/** Einfache Vorrangwarteschlange */
export class Heap<T> {
  private a: { k: number; v: T }[] = [];
  get size() { return this.a.length; }
  push(k: number, v: T) {
    const a = this.a; let i = a.length; a.push({ k, v });
    while (i) { const p = (i - 1) >> 1; if (a[p].k <= a[i].k) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop()!;
    if (a.length) {
      a[0] = last;
      for (let i = 0; ;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l].k < a[m].k) m = l; if (r < a.length && a[r].k < a[m].k) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; }
    }
    return top;
  }
}

/* ───────────── Zugrouten im Netz ───────────── */

/** Länge von Lok und Wagen in Metern (eine Plattform je Fahrzeug) */
export const VEHICLE_LEN = 16;
export const trainLength = (r: RouteEntity) => VEHICLE_LEN * (Math.max(1, r.locos ?? 1) + Math.max(0, r.cars ?? 1) + Math.max(0, r.fluidCars ?? 0));

export interface RouteRun {
  route: RouteEntity;
  /** Gültige Halte (Bahnhof liegt im Plan) */
  stops: string[];
  /** Index jedes gültigen Halts in route.stops */
  stopIdx: number[];
  /** Weg von Halt i zu Halt i+1 (im Kreis), jeweils bis einschließlich Zielbahnhof; null = kein Weg */
  legs: (Step[] | null)[];
  ok: boolean;
}

export function runRoutes(net: RailNet, routes: RouteEntity[], ignoreSignals = false): RouteRun[] {
  return routes.filter((r) => r.vehicle === 'train').map((route) => {
    const stops: string[] = [], stopIdx: number[] = [];
    route.stops.forEach((s, i) => { if (net.stationRail.has(s.node) && stops[stops.length - 1] !== s.node) { stops.push(s.node); stopIdx.push(i); } });
    if (stops.length > 1 && stops[0] === stops[stops.length - 1]) { stops.pop(); stopIdx.pop(); }
    const legs = stops.length < 2 ? [] : stops.map((s, i) => net.path(s, stops[(i + 1) % stops.length], ignoreSignals));
    return { route, stops, stopIdx, legs, ok: legs.length > 0 && legs.every(Boolean) };
  });
}

/** Ausgewertetes Netz des Dokuments (gecacht je Stand) */
let cache: { d: Doc; rev: number; w: RailWorld } | null = null;
export interface RailWorld { placed: Map<string, Placed>; halts: Map<string, Halt>; net: RailNet; runs: RouteRun[] }
export function railWorld(d: Doc): RailWorld {
  if (cache && cache.d === d && cache.rev === d.rev) return cache.w;
  const placed = placeFactories(d), halts = worldHalts(d, placed);
  const net = new RailNet(new RailDraft(halts, d));
  const w = { placed, halts, net, runs: runRoutes(net, d.routes()) };
  cache = { d, rev: d.rev, w };
  return w;
}
