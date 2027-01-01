import { footprint, nodeBuilding } from './geometry';
import type { EdgeEntity, NodeEntity } from '../model/types';

/**
 * Platzsparendes Bauen: Die fertige Anlage aus layout.ts wird in starre Blöcke zerlegt (Maschinenreihe samt ihren
 * Verteilern, Stücke der Sammelbänder) und diese werden auf einer vorgegebenen Fläche über mehrere Etagen dicht gepackt.
 * Verbindungen und Mengen bleiben dabei unverändert, nur die Lage der Gebäude ändert sich.
 */

/** Vorgabe in Metern; floors = höchstens so viele Etagen */
export interface PackArea { w: number; l: number; floors: number }
export interface PackInfo {
  /** Benötigte Etagen; mehr als erlaubt = passt nicht. Infinity: ein Gebäude ist größer als die Fläche */
  floors: number;
  fits: boolean;
  /** Höhe je benutzter Etage (Oberkante Boden, m) und Gesamthöhe */
  levels: number[]; height: number;
  /** Belegter Anteil der nutzbaren Fläche 0..1 */
  used: number;
  /** Lage der Fläche im Plan */
  x: number; y: number;
  /** Zu groß für die Fläche: dieses Gebäude samt Verteilern, mit dem Platz, den es braucht */
  tooBig?: { building: string; w: number; l: number };
}

/** Zugehörigkeit eines Gebäudes beim Bauen: Reihe, Sammelband, Zulauf von außen oder Ausgang */
export interface Block { kind: 'row' | 'bus' | 'src' | 'sink'; depth: number; building?: string; nodes: NodeEntity[] }

/** Gebäudehöhen in Metern (Wiki, 1.2), aufgerundet */
const HEIGHT: Record<string, number> = {
  Desc_SmelterMk1_C: 9, Desc_FoundryMk1_C: 9, Desc_ConstructorMk1_C: 9, Desc_AssemblerMk1_C: 11, Desc_ManufacturerMk1_C: 12, Desc_Packager_C: 12,
  Desc_Blender_C: 15, Desc_Converter_C: 18, Desc_QuantumEncoder_C: 18, Desc_OilRefinery_C: 30, Desc_HadronCollider_C: 32,
  Desc_GeneratorBiomass_Automated_C: 10, Desc_GeneratorFuel_C: 27, Desc_GeneratorCoal_C: 36, Desc_GeneratorNuclear_C: 39,
};
const WALL = 4; // Wandhöhe: Etagen liegen im Raster der Wände
/** Gang zwischen zwei Blöcken */
const GAP = 2;
/** So lange Stücke eines Sammelbands bleiben zusammen */
const BUS_PART = 4;

interface Rect { x: number; y: number; w: number; h: number }

/** Freie Flächen einer Etage als größte Rechtecke (MaxRects) */
class Floor {
  free: Rect[]; area = 0; top = 0;
  constructor(w: number, h: number) { this.free = [{ x: 0, y: 0, w, h }]; }
  /** Beste Stelle nach `cost` (klein = gut) */
  find(w: number, h: number, cost: (x: number, y: number) => number): { x: number; y: number; c: number } | null {
    let best: { x: number; y: number; c: number } | null = null;
    for (const r of this.free) if (r.w >= w && r.h >= h) { const c = cost(r.x, r.y); if (!best || c < best.c) best = { x: r.x, y: r.y, c }; }
    return best;
  }
  take(p: Rect) {
    const next: Rect[] = [];
    for (const r of this.free) {
      if (p.x >= r.x + r.w || p.x + p.w <= r.x || p.y >= r.y + r.h || p.y + p.h <= r.y) { next.push(r); continue; }
      if (p.x > r.x) next.push({ ...r, w: p.x - r.x });
      if (p.x + p.w < r.x + r.w) next.push({ ...r, x: p.x + p.w, w: r.x + r.w - p.x - p.w });
      if (p.y > r.y) next.push({ ...r, h: p.y - r.y });
      if (p.y + p.h < r.y + r.h) next.push({ ...r, y: p.y + p.h, h: r.y + r.h - p.y - p.h });
    }
    this.free = next.filter((a, i) => !next.some((b, j) => j !== i && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h && (j < i || a.w !== b.w || a.h !== b.h || a.x !== b.x || a.y !== b.y)));
  }
}

const bounds = (nodes: NodeEntity[]) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) { const [w, l] = footprint(n); x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + w); y1 = Math.max(y1, n.y + l); }
  const x = Math.floor(x0 + 1e-6), y = Math.floor(y0 + 1e-6);
  return { x, y, w: Math.ceil(x1 - 1e-6) - x, h: Math.ceil(y1 - 1e-6) - y };
};

/** Blöcke packen und die Gebäude dorthin verschieben. `tall`: hohe Reihen zuerst statt streng nach Produktionsstufe. */
export function packBlocks(blocks: Block[], edges: EdgeEntity[], o: PackArea & { x: number; y: number }, tall: boolean): PackInfo {
  const W = o.w + GAP, L = o.l + GAP;
  // Zulauf links und Ausgänge rechts neben der Fläche, in Spalten höchstens so lang wie sie
  const aside = (kind: 'src' | 'sink'): { place(x: number): void; w: number } => {
    const cols: { w: number; h: number; at: { n: NodeEntity; y: number; w: number }[] }[] = [];
    for (const n of blocks.filter((b) => b.kind === kind).flatMap((b) => b.nodes)) {
      const [w, h] = footprint(n);
      let c = cols[cols.length - 1];
      if (!c || (c.h > 0 && c.h + h > Math.max(o.l, 40))) cols.push((c = { w: 0, h: 0, at: [] }));
      c.at.push({ n, y: c.h, w }); c.h += h + (kind === 'sink' ? 4 : GAP); c.w = Math.max(c.w, w);
    }
    const w = cols.reduce((s, c) => s + c.w + 4, 0);
    return { w, place(x) { for (const c of kind === 'src' ? [...cols].reverse() : cols) { for (const a of c.at) { a.n.x = kind === 'src' ? x + c.w - a.w : x; a.n.y = o.y + a.y; } x += c.w + 4; } } };
  };
  const src = aside('src'), sink = aside('sink');
  const ax = o.x + (src.w ? Math.ceil((src.w + 4) / 8) * 8 : 0);
  src.place(ax - src.w - 4); sink.place(ax + o.w + 8);

  const info: PackInfo = { floors: 0, fits: false, levels: [], height: 0, used: 0, x: ax, y: o.y };
  const floors: Floor[] = [];
  const at = new Map<string, number>();
  const put = (b: NodeEntity[], box: ReturnType<typeof bounds>, f: number, x: number, y: number) => {
    for (const n of b) { n.x += ax + x - box.x; n.y += o.y + y - box.y; at.set(n.id, f); }
    floors[f].take({ x, y, w: box.w + GAP, h: box.h + GAP });
    floors[f].area += (box.w + GAP) * (box.h + GAP);
    for (const n of b) floors[f].top = Math.max(floors[f].top, HEIGHT[nodeBuilding(n) || ''] ?? 2);
  };
  const rows = blocks.filter((b) => b.kind === 'row').map((b) => ({ b, box: bounds(b.nodes) }));
  for (const { b, box } of rows) if (box.w > o.w || box.h > o.l) {
    if (!info.tooBig || box.w * box.h > info.tooBig.w * info.tooBig.l) info.tooBig = { building: b.building || '', w: box.w, l: box.h };
  }
  if (info.tooBig) { info.floors = Infinity; return info; }
  // Von links nach rechts in der Reihenfolge der Produktion, damit der Materialfluss ablesbar bleibt
  rows.sort((p, q) => (tall ? q.box.h - p.box.h || q.box.w - p.box.w : p.b.depth - q.b.depth));
  for (const { b, box } of rows) {
    let f = 0, p: { x: number; y: number } | null = null;
    for (; !p; f++) {
      if (f === floors.length) floors.push(new Floor(W, L));
      p = floors[f].find(box.w + GAP, box.h + GAP, (x, y) => x * 1e4 + y);
    }
    put(b.nodes, box, f - 1, p.x, p.y);
  }
  // Sammelbänder in die Lücken, möglichst nah an dem, was sie verbinden
  const byId = new Map(blocks.flatMap((b) => b.nodes).map((n) => [n.id, n]));
  const near = new Map<string, string[]>();
  for (const e of edges) for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) (near.get(a) || near.set(a, []).get(a)!).push(b);
  const parts = blocks.filter((b) => b.kind === 'bus').sort((p, q) => p.depth - q.depth)
    .flatMap((b) => Array.from({ length: Math.ceil(b.nodes.length / BUS_PART) }, (_, i) => b.nodes.slice(i * BUS_PART, (i + 1) * BUS_PART)));
  for (const queue = [...parts]; queue.length;) {
    const part = queue.shift()!;
    const box = bounds(part), own = new Set(part.map((n) => n.id));
    const ends = part.flatMap((n) => near.get(n.id) || []).filter((id) => !own.has(id) && at.has(id)).map((id) => ({ n: byId.get(id)!, f: at.get(id)! }));
    let best: { f: number; x: number; y: number; c: number } | null = null;
    for (let f = 0; f < floors.length; f++) {
      const p = floors[f].find(box.w + GAP, box.h + GAP, (x, y) => ends.reduce((s, e) => s + Math.abs(e.n.x - ax - x) + Math.abs(e.n.y - o.y - y) + Math.abs(e.f - f) * 30, 0));
      if (p && (!best || p.c < best.c)) best = { ...p, f };
    }
    // Keine Lücke für das ganze Stück: einzeln versuchen, erst dann eine weitere Etage
    if (!best && part.length > 1) { queue.unshift(...part.map((n) => [n])); continue; }
    if (!best) { floors.push(new Floor(W, L)); best = { f: floors.length - 1, x: 0, y: 0, c: 0 }; }
    put(part, box, best.f, best.x, best.y);
  }
  for (const f of floors) { info.levels.push(info.height); info.height += Math.ceil((f.top + 1) / WALL) * WALL; }
  for (const [id, f] of at) if (info.levels[f]) byId.get(id)!.h = info.levels[f];
  info.floors = floors.length;
  info.fits = info.floors <= o.floors;
  info.used = floors.length ? floors.reduce((s, f) => s + f.area, 0) / (floors.length * W * L) : 0;
  return info;
}
