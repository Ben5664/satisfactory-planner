/**
 * „Perfekte Verhältnisse“: Bei welchen Zielmengen laufen alle Maschinen eines Plans auf voller Taktrate?
 * Ein Plan skaliert linear mit der Zielmenge; Maschine i braucht a_i Maschinen je 1/min Ziel.
 * Bei Menge R sind es a_i·R Maschinen, gebaut werden ceil(a_i·R / Takt). Auslastung = Summe Bedarf / Summe gebaut.
 */

export interface RatioPoint { rate: number; util: number; machines: number }

/** Auslastung aller Maschinen bei Menge R (Takt c = höchste Taktrate, 1 = 100 %) */
export function utilAt(a: number[], R: number, c = 1): RatioPoint {
  let need = 0, built = 0;
  for (const x of a) {
    const m = (x * R) / c;
    need += m;
    built += Math.max(1, Math.ceil(m - 1e-6));
  }
  return { rate: R, util: built ? need / built : 1, machines: built };
}

/** Bruch p/q nahe x (Kettenbruch), Nenner höchstens maxQ */
export function toFraction(x: number, maxQ = 100000): [number, number] {
  let h0 = 0, h1 = 1, k0 = 1, k1 = 0, v = x;
  for (let i = 0; i < 40; i++) {
    const a = Math.floor(v);
    const h2 = a * h1 + h0, k2 = a * k1 + k0;
    if (k2 > maxQ) break;
    h0 = h1; h1 = h2; k0 = k1; k1 = k2;
    if (Math.abs(x - h1 / k1) <= Math.abs(x) * 1e-7 + 1e-12) break;
    const f = v - a;
    if (f < 1e-12) break;
    v = 1 / f;
  }
  return [h1, k1];
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));
const lcm = (a: number, b: number) => (a / gcd(a, b)) * b;

/**
 * Kleinste Menge, bei der jede Maschine genau voll läuft (alle Vielfachen davon auch).
 * undefined, wenn sie unrealistisch groß ist.
 */
export function perfectRate(a: number[], c = 1): number | undefined {
  // R·a_i/c ganzzahlig ⇔ R Vielfaches von c/a_i = (cn·q)/(cd·p) mit a_i = p/q, c = cn/cd
  const [cn, cd] = toFraction(c, 1000);
  let num = 1, den = 0;
  for (const x of a) {
    if (!(x > 1e-12)) continue;
    const [p, q] = toFraction(x);
    if (!p) continue;
    const n = cn * q, d = cd * p;
    const g = gcd(n, d);
    num = lcm(num, n / g);
    den = gcd(den, d / g);
    if (!isFinite(num) || num > 1e12) return undefined;
  }
  return den ? num / den : undefined;
}

/**
 * Gute Mengen bis Rmax: an jeder Stelle, an der eine Maschinengruppe gerade voll wird.
 * Liefert die Mengen mit hoher Auslastung, von groß nach klein, ohne schlechtere kleinere.
 */
export function ratioSuggestions(a: number[], Rmax: number, c = 1, minUtil = 0, n = 4): RatioPoint[] {
  const cands = new Set<number>();
  for (const x of a) {
    if (!(x > 1e-12)) continue;
    const step = c / x;
    const k = Math.floor((Rmax + 1e-9) / step);
    // alle Stellen nur, wenn es nicht zu viele sind
    for (let i = Math.max(1, k - 400); i <= k; i++) cands.add(+(i * step).toFixed(9));
  }
  const pts = [...cands].filter((r) => r > 1e-9 && r <= Rmax * (1 + 1e-9)).map((r) => utilAt(a, r, c));
  pts.sort((p, q) => q.rate - p.rate);
  const out: RatioPoint[] = [];
  let best = 0;
  for (const p of pts) {
    if (p.util < minUtil - 1e-9 || p.util <= best + 1e-6) continue;
    out.push(p);
    best = p.util;
    if (out.length >= n || p.util > 1 - 1e-6) break;
  }
  return out;
}

/** Beste Auslastung zwischen lo (exklusiv) und hi; bei Gleichstand die kleinere Menge */
export function bestIn(a: number[], lo: number, hi: number, c = 1): RatioPoint | undefined {
  let best: RatioPoint | undefined;
  for (const x of a) {
    if (!(x > 1e-12)) continue;
    const step = c / x;
    for (let i = Math.floor(lo / step) + 1, k = 0; i * step <= hi * (1 + 1e-9) && k < 400; i++, k++) {
      const p = utilAt(a, i * step, c);
      if (!best || p.util > best.util + 1e-6 || (Math.abs(p.util - best.util) <= 1e-6 && p.rate < best.rate)) best = p;
    }
  }
  return best;
}
