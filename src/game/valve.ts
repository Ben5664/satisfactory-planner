import { PIPES } from './data';
import { portPos, ports, route } from './geometry';
import type { EdgeEntity, NodeEntity } from '../model/types';

/** Ventil: Regelbereich wie im Spiel, 0 (zu) bis 600 m³/min (ganz offen) */
export const VALVE_MAX = PIPES[PIPES.length - 1];
export const valveLimit = (n: NodeEntity): number =>
  n.kind === 'valve' ? Math.min(VALVE_MAX, Math.max(0, n.limit ?? VALVE_MAX)) : Number.POSITIVE_INFINITY;

const HALF = 1; // halbe Kantenlänge (2 × 2 m)

/**
 * Lage eines Ventils auf einem Rohrverlauf: Mitte auf dem nächstgelegenen geraden Stück, gedreht in
 * Fließrichtung (rev = das Rohr fließt entgegen der gezeichneten Richtung). Position in ganzen Metern entlang des Rohrs.
 */
export function valveOnRoute(pts: number[], wx: number, wy: number, rev = false): { x: number; y: number; rot: number } | null {
  // Aufeinanderfolgende Stücke gleicher Richtung zusammenfassen (die Anschlussstummel sind eigene Punkte)
  const p = [pts[0], pts[1]];
  for (let i = 2; i < pts.length; i += 2) {
    const k = p.length;
    if (k >= 4) {
      const ax = p[k - 2] - p[k - 4], ay = p[k - 1] - p[k - 3], bx = pts[i] - p[k - 2], by = pts[i + 1] - p[k - 1];
      if (Math.abs(ax * by - ay * bx) < 1e-6 && ax * bx + ay * by > 0) { p[k - 2] = pts[i]; p[k - 1] = pts[i + 1]; continue; }
    }
    p.push(pts[i], pts[i + 1]);
  }
  let best: { x: number; y: number; rot: number } | null = null, bd = Infinity;
  for (let i = 2; i < p.length; i += 2) {
    const ax = p[i - 2], ay = p[i - 1], dx = p[i] - ax, dy = p[i + 1] - ay;
    const len = Math.abs(dx) + Math.abs(dy);
    if (len < 1e-6) continue;
    const ux = Math.sign(dx), uy = Math.sign(dy);
    // Auf dem Stück bleiben; ist es kürzer als das Ventil, in dessen Mitte
    const along = Math.max(0, Math.min(len, (wx - ax) * ux + (wy - ay) * uy));
    const d = Math.hypot(wx - (ax + ux * along), wy - (ay + uy * along));
    // Zu kurze Stücke nur nehmen, wenn es nichts Besseres gibt
    const cost = d + (len < 2 * HALF ? 1e3 : 0);
    if (cost >= bd) continue;
    let s = len / 2;
    if (len > 2 * HALF) {
      const start = ux ? ax : ay, u = ux || uy;
      const c = Math.max(HALF, Math.min(len - HALF, along));
      const r = (Math.round(start + u * c) - start) * u;
      s = r >= HALF - 1e-6 && r <= len - HALF + 1e-6 ? r : c;
    }
    bd = cost;
    const f = rev ? -1 : 1;
    best = { x: ax + ux * s - HALF, y: ay + uy * s - HALF, rot: ux * f > 0 ? 0 : uy * f > 0 ? 1 : ux * f < 0 ? 2 : 3 };
  }
  return best;
}

/**
 * Rohr am Ventil auftrennen: Zulauf → Ventil → Ablauf. Die ursprüngliche Verbindung bleibt als Zulauf bestehen,
 * die zweite Hälfte bekommt newId. Beide Hälften folgen dem bisherigen Verlauf.
 */
export function splitPipe(e: EdgeEntity, a: NodeEntity, b: NodeEntity, valve: NodeEntity, newId: string, rev = false): [EdgeEntity, EdgeEntity] {
  const fp = e.fp ?? 0, tp = e.tp ?? 0;
  const old = route(portPos(a, fp), portPos(b, tp), e.mid || 0);
  const up = rev ? { n: b, p: tp } : { n: a, p: fp }, down = rev ? { n: a, p: fp } : { n: b, p: tp };
  // Mittelabschnitt dort lassen, wo er vorher lag
  const keepMid = (r: ReturnType<typeof route>): number | undefined => {
    if (!r.axis || r.axis !== old.axis) return undefined;
    const m = r.axis === 'x' ? old.hx - r.hx : old.hy - r.hy;
    return Math.abs(m) > 1e-6 ? Math.round(m * 1e6) / 1e6 : undefined;
  };
  // Liegt eine Hälfte ganz gerade, braucht sie keine Verschiebung
  const straight = (r: ReturnType<typeof route>) =>
    [0, 1].some((o) => r.pts.every((v, i) => i % 2 !== o || Math.abs(v - r.pts[o]) < 1e-6));
  const half = (from: { n: NodeEntity; p: number }, to: { n: NodeEntity; p: number }) => {
    const r = route(portPos(from.n, from.p), portPos(to.n, to.p));
    return { from: from.n.id, fp: from.p, to: to.n.id, tp: to.p, mid: straight(r) ? undefined : keepMid(r) };
  };
  return [{ ...e, ...half(up, { n: valve, p: 0 }) }, { ...e, id: newId, v: 0, ...half({ n: valve, p: 1 }, down) }];
}

/**
 * Fließrichtung eines Ventils umdrehen: Ventil um 180° drehen und Zu- und Ablauf tauschen. Geht nur, wenn die
 * Gegenstellen beide Richtungen können (Pipeline-Kreuzungen) – sonst null.
 */
export function flipValve(v: NodeEntity, edges: Iterable<EdgeEntity>, get: (id: string) => NodeEntity | undefined): { node: NodeEntity; edges: EdgeEntity[] } | null {
  const out: EdgeEntity[] = [];
  for (const e of edges) {
    if (e.from !== v.id && e.to !== v.id) continue;
    const other = get(e.from === v.id ? e.to : e.from);
    const op = e.from === v.id ? e.tp : e.fp;
    if (!other || op === undefined || !ports(other)[op]?.bi) return null;
    out.push(e.to === v.id
      ? { ...e, from: v.id, fp: 1, to: e.from, tp: e.fp }
      : { ...e, from: e.to, fp: e.tp, to: v.id, tp: 0 });
  }
  return { node: { ...v, rot: ((v.rot ?? 0) + 2) % 4 }, edges: out };
}
