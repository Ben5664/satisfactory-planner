/**
 * Gleisgeometrie des Streckenplans. Ein Gleis besteht aus Geraden und Kreisbögen (Krümmung k, k > 0 = Winkel nimmt zu).
 * Koordinaten in Metern, Winkel im Bogenmaß; Richtung (cos a, sin a).
 */
export interface Pose { x: number; y: number; a: number }
export interface Arc extends Pose { k: number; len: number }

/** Kleinster Kurvenradius, den das Spiel zulässt (Gleismitte) */
export const MIN_RADIUS = 17;
/** Längstes Gleisstück im Spiel */
export const MAX_PIECE = 100;

export const norm = (a: number) => { a %= 2 * Math.PI; return a > Math.PI ? a - 2 * Math.PI : a <= -Math.PI ? a + 2 * Math.PI : a; };
export const flip = (p: Pose): Pose => ({ x: p.x, y: p.y, a: norm(p.a + Math.PI) });
export const ahead = (p: Pose, d: number, side = 0): Pose => ({ x: p.x + Math.cos(p.a) * d - Math.sin(p.a) * side, y: p.y + Math.sin(p.a) * d + Math.cos(p.a) * side, a: p.a });

/** Punkt und Richtung nach s Metern auf einem Bogen */
export function arcAt(c: Arc, s: number): Pose {
  if (Math.abs(c.k) < 1e-7) return { x: c.x + Math.cos(c.a) * s, y: c.y + Math.sin(c.a) * s, a: c.a };
  const b = c.a + c.k * s;
  return { x: c.x + (Math.sin(b) - Math.sin(c.a)) / c.k, y: c.y + (Math.cos(c.a) - Math.cos(b)) / c.k, a: norm(b) };
}
export const arcsLen = (cs: Arc[]) => cs.reduce((l, c) => l + c.len, 0);
export function arcsAt(cs: Arc[], s: number): Pose {
  for (const c of cs) { if (s <= c.len || c === cs[cs.length - 1]) return arcAt(c, s); s -= c.len; }
  return cs[0];
}
export const minRadius = (cs: Arc[]) => Math.min(...cs.map((c) => (Math.abs(c.k) < 1e-7 ? Infinity : 1 / Math.abs(c.k))));

/** Der eine Kreisbogen (oder die Gerade), der in p beginnt und durch (x, y) geht */
export function singleArc(p: Pose, x: number, y: number): Arc {
  const c = Math.hypot(x - p.x, y - p.y);
  if (c < 1e-9) return { ...p, k: 0, len: 0 };
  const al = norm(Math.atan2(y - p.y, x - p.x) - p.a);
  if (Math.abs(al) < 1e-6) return { ...p, k: 0, len: c };
  const s = Math.sin(al);
  // Ziel genau hinter dem Start: kein endlicher Bogen
  if (Math.abs(s) < 1e-6) return { ...p, k: 2 / c * 1e-3, len: c };
  return { ...p, k: (2 * s) / c, len: (c * al) / s };
}

/** Glatter Verlauf von p nach q: ein Bogen, wenn er passt, sonst zwei */
export function biarc(p: Pose, q: Pose): Arc[] {
  const one = singleArc(p, q.x, q.y);
  if (Math.abs(norm(p.a + one.k * one.len - q.a)) < 1e-3) return [one];
  const vx = q.x - p.x, vy = q.y - p.y, v2 = vx * vx + vy * vy;
  const t0 = [Math.cos(p.a), Math.sin(p.a)], t1 = [Math.cos(q.a), Math.sin(q.a)];
  const vt = vx * (t0[0] + t1[0]) + vy * (t0[1] + t1[1]), e = 2 * (1 - (t0[0] * t1[0] + t0[1] * t1[1]));
  let d: number;
  if (e < 1e-6) { const w = vx * t1[0] + vy * t1[1]; d = Math.abs(w) < 1e-6 ? Math.sqrt(v2) / 2 : v2 / (4 * w); } else d = (-vt + Math.sqrt(vt * vt + e * v2)) / e;
  const a = singleArc(p, (p.x + q.x + d * (t0[0] - t1[0])) / 2, (p.y + q.y + d * (t0[1] - t1[1])) / 2);
  const m = arcAt(a, a.len);
  return [a, singleArc(m, q.x, q.y)];
}

/** Dubins-Wege: Kurve–Gerade–Kurve bzw. drei Kurven mit Radius R, die p glatt mit q verbinden; kürzester zuerst */
export function dubins(p: Pose, q: Pose, R: number): Arc[][] {
  const dx = q.x - p.x, dy = q.y - p.y, D = Math.hypot(dx, dy) / R, th = Math.atan2(dy, dx);
  const TAU = 2 * Math.PI, mod = (a: number) => { a %= TAU; if (a < 0) a += TAU; return TAU - a < 1e-7 ? 0 : a; };
  const a = mod(p.a - th), b = mod(q.a - th);
  const sa = Math.sin(a), sb = Math.sin(b), ca = Math.cos(a), cb = Math.cos(b), cab = Math.cos(a - b);
  const out: { l: number; w: Arc[] }[] = [];
  const add = (kinds: number[], t: number, m: number, u: number) => {
    let cur: Pose = p;
    const w: Arc[] = [];
    [t, m, u].forEach((v, i) => {
      const len = v * R;
      if (len < 1e-4) return;
      const c: Arc = { ...cur, k: kinds[i] / R, len };
      w.push(c); cur = arcAt(c, len);
    });
    if (Math.hypot(cur.x - q.x, cur.y - q.y) < 0.05 && w.length) out.push({ l: t + m + u, w });
  };
  let s = 2 + D * D - 2 * cab + 2 * D * (sa - sb);
  if (s >= 0) { const x = Math.atan2(cb - ca, D + sa - sb); add([1, 0, 1], mod(x - a), Math.sqrt(s), mod(b - x)); }
  s = 2 + D * D - 2 * cab + 2 * D * (sb - sa);
  if (s >= 0) { const x = Math.atan2(ca - cb, D - sa + sb); add([-1, 0, -1], mod(a - x), Math.sqrt(s), mod(x - b)); }
  s = -2 + D * D + 2 * cab + 2 * D * (sa + sb);
  if (s >= 0) { const m = Math.sqrt(s), x = Math.atan2(-ca - cb, D + sa + sb) - Math.atan2(-2, m); add([1, 0, -1], mod(x - a), m, mod(x - b)); }
  s = -2 + D * D + 2 * cab - 2 * D * (sa + sb);
  if (s >= 0) { const m = Math.sqrt(s), x = Math.atan2(ca + cb, D - sa - sb) - Math.atan2(2, m); add([-1, 0, 1], mod(a - x), m, mod(b - x)); }
  s = (6 - D * D + 2 * cab + 2 * D * (sa - sb)) / 8;
  if (Math.abs(s) <= 1) { const m = mod(TAU - Math.acos(s)), t = mod(a - Math.atan2(ca - cb, D - sa + sb) + m / 2); add([-1, 1, -1], t, m, mod(a - b - t + m)); }
  s = (6 - D * D + 2 * cab + 2 * D * (sb - sa)) / 8;
  if (Math.abs(s) <= 1) { const m = mod(TAU - Math.acos(s)), t = mod(-a - Math.atan2(ca - cb, D + sa - sb) + m / 2); add([1, -1, 1], t, m, mod(b - a - t + m)); }
  return out.sort((x, y) => x.l - y.l).map((x) => x.w);
}

/**
 * Verlauf von p zum Punkt (x, y) mit freier Endrichtung: ein Bogen, wenn er weit genug ist, sonst eine Kurve mit
 * Radius R und danach gerade auf den Punkt zu.
 */
export function toPoint(p: Pose, x: number, y: number, R: number): Arc[] {
  const one = singleArc(p, x, y);
  if (one.len < 0.5) return [];
  if (Math.abs(one.k) <= 1 / R + 1e-9 && Math.abs(one.k * one.len) <= Math.PI * 0.75) return [one];
  const side = norm(Math.atan2(y - p.y, x - p.x) - p.a) >= 0 ? 1 : -1;
  const c = ahead(p, 0, side * R), d = Math.hypot(x - c.x, y - c.y);
  if (d <= R + 0.01) return [];
  // Tangente vom Kreis durch den Punkt
  const base = Math.atan2(y - c.y, x - c.x), off = Math.acos(R / d);
  const at = base - side * off, start = Math.atan2(p.y - c.y, p.x - c.x);
  let turn = side * (at - start);
  turn = ((turn % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const arc: Arc = { ...p, k: side / R, len: turn * R }, m = arcAt(arc, arc.len);
  const line: Arc = { ...m, k: 0, len: Math.hypot(x - m.x, y - m.y) };
  return arc.len < 0.1 ? [line] : [arc, line];
}

/** Bögen in Stücke mit höchstens 90° teilen (längere gibt es im Spiel nicht am Stück) */
export function chop(cs: Arc[]): Arc[] {
  return cs.filter((c) => c.len > 0.01).flatMap((c) => {
    const n = Math.max(1, Math.ceil(Math.abs(c.k * c.len) / (Math.PI / 2) - 1e-6));
    return Array.from({ length: n }, (_, i) => ({ ...arcAt(c, (c.len / n) * i), k: c.k, len: c.len / n }));
  });
}
