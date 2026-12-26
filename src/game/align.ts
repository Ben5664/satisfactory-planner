import type { EdgeEntity, NodeEntity } from '../model/types';
import { facing, footprint, isJunction, portPos, snap, type PortPos } from './geometry';
import { isTrainPart } from './transport';

/**
 * Gerade Bänder: Viele Anschlüsse liegen nicht auf ganzen Metern (Gießerei z. B. bei 2,5 und 7,5 m). Auf dem
 * 1-m-Raster allein bliebe dort immer ein Knick. Darum rasten Gebäude auf die Linie des Gegenübers ein.
 */

/** So weit (m) vor einem freien Anschluss wird noch eingerastet */
export const ALIGN_REACH = 24;
/** Knicke bis zu dieser Größe (m) gelten als ungewollt */
export const SMALL_KINK = 1;
const EPS = 1e-6;
const clean = (v: number) => Math.round(v * 1e6) / 1e6;

export interface PortRef { node: string; port: number }
/** a gehört zum bewegten Gebäude (Lage vor dem Verschieben), b steht fest. linked: schon mit einem Band verbunden */
export interface AlignPair { a: PortPos; b: PortPos; linked: boolean; from: PortRef; to: PortRef }
export interface AlignResult { dx: number; dy: number; /** Anschlusspaare, die dadurch gerade verbunden sind */ guides: AlignPair[] }

/**
 * Verschiebung (roh, in m) einrasten: auf jeder Achse zuerst auf ein gerades Band, sonst aufs Raster.
 * Vorhandene Bänder ziehen stärker als freie Anschlüsse in der Nähe.
 */
export function alignMove(pairs: AlignPair[], rawX: number, rawY: number, step: number): AlignResult {
  const res: AlignResult = { dx: snap(rawX, step), dy: snap(rawY, step), guides: [] };
  let bx: { d: number; score: number } | null = null, by: { d: number; score: number } | null = null;
  for (const p of pairs) {
    const f = facing({ ...p.a, x: p.a.x + rawX, y: p.a.y + rawY }, p.b);
    if (!f || (!p.linked && f.gap > ALIGN_REACH)) continue;
    const dist = Math.abs(f.off);
    if (dist > (p.linked ? Math.max(1, step / 2) : step > 1 ? 1 : 0.75) + EPS) continue;
    const score = (p.linked ? 0 : 100) + dist + f.gap / 1000;
    if (f.axis === 'x') { if (!by || score < by.score) by = { d: p.b.y - p.a.y, score }; }
    else if (!bx || score < bx.score) bx = { d: p.b.x - p.a.x, score };
  }
  if (bx) res.dx = clean(bx.d);
  if (by) res.dy = clean(by.d);
  if (bx || by) {
    res.guides = pairs.filter((p) => {
      const f = facing({ ...p.a, x: p.a.x + res.dx, y: p.a.y + res.dy }, p.b);
      return !!f && Math.abs(f.off) < EPS && (p.linked || f.gap <= ALIGN_REACH) && (f.axis === 'x' ? !!by : !!bx);
    });
  }
  return res;
}

const CELL = 32;
const MAX_GROUP = 500;

export interface StraightenResult {
  /** Verschobene Gebäude mit neuer Lage */
  nodes: NodeEntity[];
  /** Bänder, die jetzt gerade sind */
  done: number;
  /** Bänder mit Knick, für die kein Platz war oder die an etwas Festem hängen */
  blocked: number;
}

/**
 * Bänder gerade ziehen, indem ein Ende quer zum Band verschoben wird. Verteiler und Zusammenführer weichen zuerst,
 * Maschinen nur, wenn es nicht anders geht. Was schon gerade verbunden ist, wandert mit und bleibt gerade.
 * limit: größter Versatz (m), der noch begradigt wird.
 */
export function straighten(
  nodes: ReadonlyMap<string, NodeEntity>, edges: Iterable<EdgeEntity>, picked: (e: EdgeEntity) => boolean, limit = SMALL_KINK,
): StraightenResult {
  const moved = new Map<string, NodeEntity>();
  const get = (id: string) => moved.get(id) ?? nodes.get(id);
  const byNode = new Map<string, EdgeEntity[]>();
  const todo: EdgeEntity[] = [];
  const look = (e: EdgeEntity) => {
    const a = get(e.from), b = get(e.to);
    return a && b && e.fp !== undefined && e.tp !== undefined ? facing(portPos(a, e.fp), portPos(b, e.tp)) : null;
  };
  for (const e of edges) {
    for (const id of [e.from, e.to]) { const l = byNode.get(id); if (l) l.push(e); else byNode.set(id, [e]); }
    if (!picked(e)) continue;
    const f = look(e);
    if (f && Math.abs(f.off) > EPS && Math.abs(f.off) <= limit + EPS) todo.push(e);
  }
  if (!todo.length) return { nodes: [], done: 0, blocked: 0 };

  // Raster über die Grundflächen, damit nichts ineinander geschoben wird
  const grid = new Map<string, Set<string>>();
  const cells = (n: NodeEntity) => {
    const [w, h] = footprint(n), keys: string[] = [];
    for (let x = Math.floor(n.x / CELL); x <= Math.floor((n.x + w) / CELL); x++) for (let y = Math.floor(n.y / CELL); y <= Math.floor((n.y + h) / CELL); y++) keys.push(x + ',' + y);
    return keys;
  };
  const enter = (n: NodeEntity) => { for (const k of cells(n)) { const s = grid.get(k); if (s) s.add(n.id); else grid.set(k, new Set([n.id])); } };
  for (const n of nodes.values()) if (n.kind !== 'note') enter(n);
  const area = (a: NodeEntity, b: NodeEntity) => {
    const [aw, ah] = footprint(a), [bw, bh] = footprint(b);
    const x = Math.min(a.x + aw, b.x + bw) - Math.max(a.x, b.x), y = Math.min(a.y + ah, b.y + bh) - Math.max(a.y, b.y);
    return x > 0.01 && y > 0.01 ? x * y : 0;
  };

  const cost = (n: NodeEntity) => (n.kind === 'splitter' || n.kind === 'merger' || n.kind === 'valve' || isJunction(n) ? 1 : n.kind === 'source' || n.kind === 'sink' ? 3 : n.kind === 'extractor' ? 5000 : 100);
  /** Alles, was mitwandern muss, damit gerade Bänder derselben Richtung gerade bleiben; null = geht nicht */
  const group = (start: string, other: string, axis: 'x' | 'y', skip: EdgeEntity): { ids: Set<string>; cost: number } | null => {
    const ids = new Set([start]);
    let sum = 0;
    for (const id of ids) {
      const n = get(id)!;
      if (id === other || isTrainPart(n) || ids.size > MAX_GROUP) return null;
      sum += cost(n);
      for (const e of byNode.get(id) || []) {
        if (e === skip) continue;
        const f = look(e);
        if (f && f.axis === axis && Math.abs(f.off) <= EPS) { ids.add(e.from); ids.add(e.to); }
      }
    }
    return { ids, cost: sum };
  };
  /** Gruppe quer zum Band verschieben, wenn dort Platz ist */
  const shift = (ids: Set<string>, axis: 'x' | 'y', by: number): boolean => {
    const next: NodeEntity[] = [];
    for (const id of ids) {
      const n = get(id)!;
      const m = axis === 'x' ? { ...n, y: clean(n.y + by) } : { ...n, x: clean(n.x + by) };
      for (const k of cells(m)) for (const oid of grid.get(k) || []) {
        if (ids.has(oid)) continue;
        const o = get(oid)!;
        if (Math.abs((o.h || 0) - (n.h || 0)) < 0.01 && area(m, o) > area(n, o) + 0.01) return false;
      }
      next.push(m);
    }
    for (const m of next) { moved.set(m.id, m); enter(m); }
    return true;
  };

  let open = todo;
  // Zweiter Durchgang: ein Nachbar kann inzwischen Platz gemacht haben
  for (let pass = 0; pass < 2 && open.length; pass++) {
    open = open.filter((e) => {
      const f = look(e);
      if (!f) return true;
      if (Math.abs(f.off) <= EPS) return false;
      const opts = [
        { g: group(e.to, e.from, f.axis, e), by: -f.off },
        { g: group(e.from, e.to, f.axis, e), by: f.off },
      ].filter((o) => o.g).sort((a, b) => a.g!.cost - b.g!.cost);
      return !opts.some((o) => shift(o.g!.ids, f.axis, o.by));
    });
  }
  const out = [...moved.values()].filter((n) => { const o = nodes.get(n.id)!; return n.x !== o.x || n.y !== o.y; });
  return { nodes: out, done: todo.length - open.length, blocked: open.length };
}
