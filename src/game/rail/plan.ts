import type { RouteEntity } from '../../model/types';
import { Heap, RailDraft, RailNet, runRoutes, type Box, type Halt } from './net';
import { ahead, arcAt, arcsLen, biarc, chop, dubins, flip, norm, type Arc, type Pose } from './geo';
import { longestTrain } from './signals';

/**
 * Strecke automatisch planen: verbindet die Bahnhöfe mit Gleisen, umfährt Gebäude und fremde Bahnhöfe und hält den
 * gewünschten Kurvenradius ein. Alle Strecken sind Einbahn (die Lok fährt immer vorwärts durch den Bahnhof).
 * - ring: eine gemeinsame Strecke im Kreis durch alle Bahnhöfe, auf Wunsch mit Umfahrung an jedem Bahnhof
 * - direct: jede Route bekommt ihre eigenen Verbindungen, vorhandene kurze Wege werden mitbenutzt
 */
export interface TrackOptions {
  mode: 'ring' | 'direct';
  radius: number;
  /** Umfahrungsgleis an jedem Bahnhof, damit haltende Züge die Strecke nicht sperren; fehlt = wenn Züge vorbeifahren */
  bypass?: boolean;
  /** Vorhandene Gleise behalten und nur Fehlendes ergänzen */
  keep?: boolean;
}
export interface TrackResult { stations: number; length: number; /** Gleise laufen durch Gebäude, weil kein freier Weg da war */ blocked: number; bypass: boolean }

const STUB = 40;
/** Seitlicher Abstand der Umfahrung zum Bahnhofsgleis (Bahnhof 34 m breit) */
const SIDE = 24;

/* ───────────── Hindernisse ───────────── */

const CELL = 4;
class Ground {
  private cost = new Map<number, number>();
  private rail = new Map<number, { a: number; hard: boolean }[]>();
  private readonly soft: Box[];
  private key(x: number, y: number) { return (Math.floor(x / CELL) + 100000) * 262144 + Math.floor(y / CELL) + 100000; }
  constructor(hard: Box[], soft: Box[]) {
    this.soft = soft;
    for (const b of hard) for (let x = b.x0 - 3; x < b.x1 + 3 + CELL; x += CELL) for (let y = b.y0 - 3; y < b.y1 + 3 + CELL; y += CELL) this.cost.set(this.key(x, y), 25);
  }
  /** hard: Bahnhofszufahrten und Ausweichgleise, die niemand kreuzen soll */
  addRail(cs: Arc[], hard = false) {
    for (const c of cs) for (let s = 0; s < c.len; s += CELL / 2) {
      const p = arcAt(c, s), k = this.key(p.x, p.y);
      const l = this.rail.get(k); if (l) l.push({ a: p.a, hard }); else this.rail.set(k, [{ a: p.a, hard }]);
    }
  }
  /** Zusatzkosten je Meter an dieser Stelle; ab 20 gilt sie als verbaut */
  at(p: Pose, ends: Pose[] = []): number {
    let c = this.cost.get(this.key(p.x, p.y)) || 0;
    if (!c) for (const b of this.soft) if (p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1) { c = 3; break; }
    // Am Anfang und Ende liegt das Gleis, an das angeschlossen wird
    for (const e of ends) if (Math.abs(e.x - p.x) + Math.abs(e.y - p.y) < 24) return c;
    // Kreuzen ist erlaubt, auf oder dicht neben einem anderen Gleis entlangfahren nicht
    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const r of this.rail.get(this.key(p.x + u * CELL, p.y + v * CELL)) || []) {
      c = Math.max(c, r.hard ? 22 : Math.abs(Math.sin(r.a - p.a)) > 0.5 ? 10 : 15);
    }
    return c;
  }
  /** Zusatzkosten entlang eines Wegs; bricht ab, sobald sie über max liegen */
  penalty(cs: Arc[], ends: Pose[] = [], max = Infinity): { pen: number; hard: boolean } {
    let pen = 0, hard = false;
    for (const c of cs) for (let s = CELL / 2; s < c.len; s += CELL) {
      const v = this.at(arcAt(c, s), ends);
      pen += v * CELL; if (v >= 20) hard = true;
      if (pen > max) return { pen, hard };
    }
    return { pen, hard };
  }
}

/* ───────────── Wegsuche ───────────── */

/** Weg von p nach q mit Radius R: erst direkte Kurve–Gerade–Kurve, sonst Suche um die Hindernisse herum */
export function connect(p: Pose, q: Pose, R: number, g: Ground): { arcs: Arc[]; hard: boolean } {
  let best: { arcs: Arc[]; c: number; hard: boolean; pen: number } | null = null;
  const ends = [p, q];
  const shot = (a: Pose, pre: number): typeof best => {
    let b: typeof best = best && { ...best, arcs: [] };
    for (const r of [R, R * 1.5, R * 2.5]) for (const w of dubins(a, q, r)) {
      const l = arcsLen(w);
      if (b && l + pre >= b.c) continue;
      const { pen, hard } = g.penalty(w, ends, b ? b.c - l - pre : Infinity), c = pre + l + pen;
      if (!b || c < b.c) b = { arcs: w, c, hard, pen };
    }
    return b?.arcs.length ? b : null;
  };
  best = shot(p, 0);
  if (best && best.pen < 40) return best;

  // Hybrid-A*: Stücke aus Geraden und 45°-Kurven, zwischendurch immer wieder der direkte Weg zum Ziel
  interface N { p: Pose; c: number; arc?: Arc; from?: N }
  const heap = new Heap<N>(), seen = new Map<string, number>(), cell = 14;
  const key = (a: Pose) => `${Math.round(a.x / cell)},${Math.round(a.y / cell)},${(Math.round(norm(a.a) / (Math.PI / 4)) + 8) % 8}`;
  const h = (a: Pose) => Math.hypot(a.x - q.x, a.y - q.y);
  heap.push(h(p), { p, c: 0 });
  const turnLen = (R * Math.PI) / 4;
  for (let it = 0; heap.size && it < 12000; it++) {
    const { k, v: n } = heap.pop()!;
    if (best && k >= best.c) break;
    const ky = key(n.p);
    if ((seen.get(ky) ?? Infinity) <= n.c) continue;
    seen.set(ky, n.c);
    if (it % 8 === 0 || h(n.p) < R * 6) {
      const s = shot(n.p, n.c);
      if (s && (!best || s.c < best.c - 1e-6)) {
        const pre: Arc[] = [];
        for (let m: N | undefined = n; m?.arc; m = m.from) pre.push(m.arc);
        best = { ...s, arcs: [...pre.reverse(), ...s.arcs], hard: g.penalty([...pre, ...s.arcs], ends).hard };
      }
    }
    for (const kk of [0, 1 / R, -1 / R]) {
      const arc: Arc = { ...n.p, k: kk, len: kk ? turnLen : 24 }, { pen, hard } = g.penalty([arc], ends);
      if (hard) continue;
      const e = arcAt(arc, arc.len), c = n.c + arc.len * (kk ? 1.05 : 1) + pen;
      if ((seen.get(key(e)) ?? Infinity) > c) heap.push(c + h(e), { p: e, c, arc, from: n });
    }
  }
  return { arcs: smooth(joinStraight(best!.arcs), R, g, ends), hard: best!.hard };
}

/** Schlangenlinien der Rastersuche glätten: Teilstücke durch einen direkten Weg ersetzen, wo der nicht teurer ist */
function smooth(cs: Arc[], R: number, g: Ground, ends: Pose[]): Arc[] {
  for (let i = 0; i < cs.length; i++) for (let j = cs.length - 1; j > i + 1; j--) {
    const part = cs.slice(i, j + 1), old = arcsLen(part) + g.penalty(part, ends).pen, last = cs[j];
    for (const r of [R * 2.5, R * 1.5, R]) {
      const w = dubins(cs[i], arcAt(last, last.len), r).find((x) => arcsLen(x) <= old + 1 && arcsLen(x) + g.penalty(x, ends, old).pen <= old + 1);
      if (!w || w.length >= part.length) continue;
      cs = [...cs.slice(0, i), ...w, ...cs.slice(j + 1)];
      j = Math.min(j, cs.length);
      break;
    }
  }
  return joinStraight(cs);
}

/** Aufeinanderfolgende Stücke gleicher Krümmung zu einem verbinden */
function joinStraight(cs: Arc[]): Arc[] {
  const out: Arc[] = [];
  for (const c of cs) {
    const l = out[out.length - 1];
    if (l && Math.abs(l.k - c.k) < 1e-9) l.len += c.len; else out.push({ ...c });
  }
  return out;
}

/* ───────────── Reihenfolge der Bahnhöfe auf dem Ring ───────────── */

export function ringOrder(halts: Halt[], routes: RouteEntity[], R: number): Halt[] {
  const n = halts.length;
  if (n < 3) return halts;
  const D = halts.map((a) => halts.map((b) => (a === b ? 0 : arcsLen(dubins(ahead(a.outP, STUB), ahead(b.inP, -STUB), R)[0]) + 2 * STUB + b.len)));
  const idx = new Map(halts.map((h, i) => [h.id, i]));
  const trips = routes.filter((r) => r.vehicle === 'train').flatMap((r) => {
    const s = r.stops.map((x) => idx.get(x.node)).filter((x): x is number => x !== undefined);
    return s.length < 2 ? [] : s.map((a, i) => ({ a, b: s[(i + 1) % s.length], w: Math.max(1, r.count) }));
  }).filter((x) => x.a !== x.b);
  // Kosten: Bau der Strecke plus Fahrstrecke aller Züge
  const cost = (o: number[]) => {
    const at = new Array<number>(n);
    let total = 0;
    o.forEach((h, i) => { at[h] = total; total += D[h][o[(i + 1) % n]]; });
    return total + trips.reduce((c, t) => c + t.w * ((at[t.b] - at[t.a] + total) % total), 0) * 0.5;
  };
  // Einfügen an der günstigsten Stelle, danach so lange verschieben und umdrehen, wie es besser wird
  let o = [0, 1];
  for (let k = 2; k < n; k++) {
    let bi = 1, bc = Infinity;
    for (let i = 1; i <= o.length; i++) { const t = [...o.slice(0, i), k, ...o.slice(i)]; let c = 0; t.forEach((h, j) => { c += D[h][t[(j + 1) % t.length]]; }); if (c < bc) { bc = c; bi = i; } }
    o.splice(bi, 0, k);
  }
  let bc = cost(o);
  for (let better = true, guard = 0; better && guard < 60; guard++) {
    better = false;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const mv = [...o]; mv.splice(j, 0, mv.splice(i, 1)[0]);
      const rv = i < j ? [...o.slice(0, i), ...o.slice(i, j + 1).reverse(), ...o.slice(j + 1)] : mv;
      for (const t of [mv, rv]) { const c = cost(t); if (c < bc - 1e-6) { bc = c; o = t; better = true; } }
    }
  }
  return o.map((i) => halts[i]);
}

/* ───────────── Strecke bauen ───────────── */

/** Bahnhöfe, die angeschlossen werden: die der Zugrouten, ohne Routen alle */
export function plannedHalts(halts: Map<string, Halt>, routes: RouteEntity[]): Halt[] {
  const ids = new Set(routes.filter((r) => r.vehicle === 'train' && r.stops.filter((s) => halts.has(s.node)).length > 1).flatMap((r) => r.stops.map((s) => s.node)));
  const all = [...halts.values()];
  return ids.size ? all.filter((h) => ids.has(h.id)) : all;
}

export function autoTrack(d: RailDraft, routes: RouteEntity[], obs: { hard: Box[]; soft: Box[] }, opt: TrackOptions): TrackResult {
  if (!opt.keep) { d.signals.clear(); d.rails.clear(); d.joints.clear(); }
  d.clean();
  const g = new Ground(obs.hard, obs.soft), R = opt.radius;
  for (const r of d.rails.values()) g.addRail(d.arcs(r)!);
  const halts = plannedHalts(d.halts, routes);
  const before = new Set(d.rails.keys());
  let blocked = 0, bypass = false;
  const lay = (from: string, sf: 1 | -1, arcs: Arc[], to?: string, st: 1 | -1 = -1, hard = true) => { const c = chop(arcs); g.addRail(c, hard); return d.lay(from, sf, c, to, st); };
  const link = (from: string, to: string) => {
    const w = connect(d.pose(from)!, d.pose(to)!, R, g);
    if (w.hard) blocked++;
    lay(from, 1, w.arcs, to, -1, false);
  };
  /** Gerades Stück vor der Einfahrt bzw. hinter der Ausfahrt; vorhandene Gleise dort werden mitbenutzt */
  const stub = (h: Halt, out: boolean, len = STUB): string => {
    const ref = `s:${h.id}:${out ? 'o' : 'i'}`, have = d.at(ref)[out ? 'plus' : 'minus'];
    if (have.length) {
      // Anschluss an ein vorhandenes gerades Stück: an dessen Ende, sofern dort noch weitergebaut werden kann
      const r = have[0];
      const other = r.a === ref ? r.b : r.a;
      if (d.joints.has(other)) {
        const j = d.joints.get(other)!, fwd = Math.cos(j.a - h.outP.a) > 0.99;
        if (fwd) return other;
      }
      const s = Math.min(STUB, arcsLen(d.arcs(r)!) / 2);
      const cut = d.split(r.id, r.a === ref ? s : arcsLen(d.arcs(r)!) - s);
      if (cut) { const j = d.joints.get(cut.joint)!; if (Math.cos(j.a - (out ? h.outP : h.inP).a) < 0) flipJoint(d, cut.joint); return cut.joint; }
    }
    const p = out ? h.outP : h.inP;
    if (out) return lay(ref, 1, [{ ...p, k: 0, len }]);
    const j = d.joint(ahead(p, -len));
    lay(j, 1, [{ ...ahead(p, -len), k: 0, len }], ref, -1);
    return j;
  };

  if (opt.mode === 'ring' && halts.length > 1) {
    const order = ringOrder(halts, routes, R);
    // Umfahrung lohnt sich nur, wenn Züge an einem Bahnhof vorbeifahren
    const pass = passes(order, routes);
    const need = longestTrain(routes);
    const trains = routes.reduce((n, r) => n + (r.vehicle === 'train' ? r.count : 0), 0);
    const ends = order.map((h) => {
      const by = opt.bypass ?? pass.has(h.id);
      if (!by) return { in: stub(h, false), out: stub(h, true) };
      bypass = true;
      // Weiche – Ausweichgleis mit Bahnhof – Weiche; das Hauptgleis läuft daneben auf der freieren Seite durch
      const wait = trains > 1 ? need + 24 : STUB;
      const lead = Math.sqrt(Math.max(1, 4 * R * SIDE - SIDE * SIDE));
      const L0 = wait + lead, L1 = STUB + lead;
      const side = [1, -1].map((s) => ({ s, c: g.penalty([{ ...ahead(h.inP, -L0 - 60, s * SIDE), k: 0, len: L0 + h.len + L1 + 120 }]).pen })).sort((a, b) => a.c - b.c)[0].s * SIDE;
      const m1 = ahead(h.inP, -L0, side), m2 = ahead(h.outP, L1, side);
      const j1 = d.joint(m1), j2 = d.joint(m2);
      lay(j1, 1, [{ ...m1, k: 0, len: L0 + h.len + L1 }], j2, -1);
      const w = stub(h, false, wait), o = stub(h, true);
      lay(j1, 1, biarc(m1, d.pose(w)!), w, -1);
      lay(o, 1, biarc(d.pose(o)!, m2), j2, -1);
      return { in: j1, out: j2 };
    });
    ends.forEach((e, i) => link(e.out, ends[(i + 1) % ends.length].in));
  } else if (halts.length > 1) {
    // Jede benötigte Verbindung einmal; gibt es schon einen kurzen Weg, wird er benutzt
    const pairs: [Halt, Halt][] = [];
    const byId = new Map(halts.map((h) => [h.id, h]));
    for (const r of routes) {
      if (r.vehicle !== 'train') continue;
      const s = r.stops.map((x) => byId.get(x.node)).filter((x): x is Halt => !!x);
      if (s.length > 1) s.forEach((a, i) => { const b = s[(i + 1) % s.length]; if (a !== b && !pairs.some(([x, y]) => x === a && y === b)) pairs.push([a, b]); });
    }
    if (!pairs.length) { const o = ringOrder(halts, routes, R); o.forEach((a, i) => pairs.push([a, o[(i + 1) % o.length]])); }
    // Zufahrten aller Bahnhöfe zuerst, damit keine Strecke quer darüber geplant wird
    for (const h of new Set(pairs.flat())) for (const out of [true, false]) if (!d.at(`s:${h.id}:${out ? 'o' : 'i'}`)[out ? 'plus' : 'minus'].length) stub(h, out);
    for (const [a, b] of pairs) {
      const direct = arcsLen(dubins(ahead(a.outP, STUB), ahead(b.inP, -STUB), R)[0]) + 2 * STUB + b.len;
      const net = new RailNet(d), have = net.path(a.id, b.id, true);
      if (have && net.length(have) <= direct * 1.35 + 50) continue;
      link(stub(a, true), stub(b, false));
    }
  }
  const net = new RailNet(d);
  return { stations: halts.length, length: net.rails.filter((r) => !r.station && !before.has(r.id)).reduce((l, r) => l + r.len, 0), blocked, bypass };
}

/** Stoß umdrehen, ohne den Verlauf zu ändern */
function flipJoint(d: RailDraft, id: string) {
  const j = d.joints.get(id)!;
  d.joints.set(id, { ...j, a: flip(j).a });
  for (const r of [...d.rails.values()]) if (r.a === id || r.b === id) d.rails.set(r.id, { ...r, sa: r.a === id ? (-r.sa as 1 | -1) : r.sa, sb: r.b === id ? (-r.sb as 1 | -1) : r.sb });
}

/** Bahnhöfe, an denen auf dem Ring ein Zug vorbeifährt, ohne zu halten (ohne Routen: alle ab 3 Bahnhöfen) */
function passes(order: Halt[], routes: RouteEntity[]): Set<string> {
  const pos = new Map(order.map((h, i) => [h.id, i])), n = order.length, out = new Set<string>();
  let any = false;
  for (const r of routes) {
    if (r.vehicle !== 'train') continue;
    const s = r.stops.map((x) => pos.get(x.node)).filter((x): x is number => x !== undefined);
    if (s.length < 2) continue;
    any = true;
    s.forEach((a, i) => { const b = s[(i + 1) % s.length]; for (let k = (a + 1) % n; k !== b && a !== b; k = (k + 1) % n) out.add(order[k].id); });
  }
  if (!any && n > 2) for (const h of order) out.add(h.id);
  return out;
}

/** Alle Routen haben schon einen Weg */
export const allConnected = (net: RailNet, routes: RouteEntity[]) => runRoutes(net, routes, true).every((r) => r.stops.length < 2 || r.ok);
