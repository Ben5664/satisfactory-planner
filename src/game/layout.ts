import { RECIPES, FOUNDATION } from './data';
import { nominal } from './calc';
import { nodeSize } from './geometry';
import type { PlanResult } from './solver';
import type { EdgeEntity, LineEntity, NodeEntity } from '../model/types';
import { uid } from '../model/types';

export interface BuildOptions {
  factoryId: string;
  lineId: string | null;
  maxClock: number; // 1 .. 2.5
  originX: number;
  originY: number;
  targets: { item: string; rate: number }[];
  mineAsSource: boolean;
}

/** Maschinen pro Reihe: bei großen Gruppen eher quadratisch */
export const autoCols = (count: number) => Math.min(count, Math.max(8, Math.ceil(Math.sqrt(count * 1.4))));

/** Wandelt ein Optimierungsergebnis in Knoten und Verbindungen um. */
export function buildFromPlan(plan: PlanResult, o: BuildOptions): { nodes: NodeEntity[]; edges: EdgeEntity[] } {
  const nodes: NodeEntity[] = [];
  const base = { type: 'node' as const, factoryId: o.factoryId, v: 0, x: 0, y: 0, lineId: o.lineId, sloops: 0 };
  for (const r of plan.recipes) {
    const machines = Math.max(1, Math.ceil(r.machines / o.maxClock - 1e-6));
    const clock = Math.round((r.machines / machines) * 1e6) / 1e6;
    nodes.push({ ...base, id: uid(), kind: 'machine', recipe: r.recipe, count: machines, clock, cols: autoCols(machines) });
  }
  for (const [item, rate] of Object.entries(plan.mined)) {
    nodes.push({ ...base, id: uid(), kind: 'source', item, rate: round(rate), count: 1, clock: 1, cols: 1, label: 'raw' });
  }
  for (const [item, rate] of Object.entries(plan.inputsUsed)) {
    nodes.push({ ...base, id: uid(), kind: 'source', item, rate: round(rate), count: 1, clock: 1, cols: 1, label: 'input' });
  }
  for (const t of o.targets) {
    if (t.item && t.rate > 0) nodes.push({ ...base, id: uid(), kind: 'sink', item: t.item, rate: t.rate, count: 1, clock: 1, cols: 1, label: 'target' });
  }
  for (const item of Object.keys(plan.surplus)) {
    nodes.push({ ...base, id: uid(), kind: 'sink', item, rate: 0, count: 1, clock: 1, cols: 1, label: 'surplus' });
  }
  const edges = connectAll(nodes, o.factoryId);
  layoutColumns(nodes, edges, o.originX, o.originY);
  return { nodes, edges };
}

const round = (v: number) => Math.round(v * 1e4) / 1e4;

/** Verbindet jeden Erzeuger eines Items mit jedem Verbraucher. */
export function connectAll(nodes: NodeEntity[], factoryId: string): EdgeEntity[] {
  const prod = new Map<string, NodeEntity[]>(), cons = new Map<string, NodeEntity[]>();
  for (const n of nodes) {
    const nm = nominal(n);
    for (const it in nm.nomOut) (prod.get(it) || prod.set(it, []).get(it)!).push(n);
    const ins = n.kind === 'sink' && n.item ? { [n.item]: 1 } : nm.nomIn;
    for (const it in ins) (cons.get(it) || cons.set(it, []).get(it)!).push(n);
  }
  const edges: EdgeEntity[] = [];
  for (const [it, ps] of prod) {
    const cs = cons.get(it) || [];
    // Zielsenken vor Überschuss-Senken bevorzugt: Überschuss nur bekommen, was übrig ist (rate 0 = Rest)
    for (const p of ps) for (const c of cs) if (p !== c) edges.push({ id: uid(), type: 'edge', factoryId, from: p.id, to: c.id, item: it, v: 0 });
  }
  return edges;
}

/** Spaltenlayout: Rohstoffe links, Ziele rechts. */
export function layoutColumns(nodes: NodeEntity[], edges: EdgeEntity[], ox: number, oy: number) {
  const outs = new Map<string, string[]>();
  for (const e of edges) (outs.get(e.from) || outs.set(e.from, []).get(e.from)!).push(e.to);
  const depth = new Map<string, number>();
  for (const n of nodes) depth.set(n.id, 0);
  // Längster Weg zu einer Senke (rückwärts), mit Begrenzung gegen Zyklen
  for (let i = 0; i < nodes.length; i++) {
    let changed = false;
    for (const n of nodes) {
      let d = 0;
      for (const t of outs.get(n.id) || []) d = Math.max(d, (depth.get(t) || 0) + 1);
      if (n.kind === 'sink') d = 0;
      if (d !== depth.get(n.id) && d <= nodes.length) { depth.set(n.id, d); changed = true; }
    }
    if (!changed) break;
  }
  // Quellen ganz nach links
  let maxD = 0;
  for (const d of depth.values()) maxD = Math.max(maxD, d);
  for (const n of nodes) if (n.kind === 'source') depth.set(n.id, maxD);

  const cols = new Map<number, NodeEntity[]>();
  for (const n of nodes) { const d = depth.get(n.id)!; (cols.get(d) || cols.set(d, []).get(d)!).push(n); }
  const order = [...cols.keys()].sort((a, b) => b - a);
  let x = ox;
  const GAP_X = FOUNDATION * 4, GAP_Y = FOUNDATION * 3;
  for (const d of order) {
    const list = cols.get(d)!.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    let y = oy, maxW = 0;
    for (const n of list) {
      const [w, h] = nodeSize(n);
      n.x = x; n.y = y;
      y += Math.ceil((h + GAP_Y) / FOUNDATION) * FOUNDATION;
      maxW = Math.max(maxW, w);
    }
    x += Math.ceil((maxW + GAP_X) / FOUNDATION) * FOUNDATION;
  }
}

const sortKey = (n: NodeEntity) =>
  n.kind + (n.recipe ? RECIPES[n.recipe]?.b + RECIPES[n.recipe]?.n : n.item || '');

export function newLine(factoryId: string, name: string, color: string): LineEntity {
  return { id: uid(), type: 'line', factoryId, name, color, v: 0 };
}

export const LINE_COLORS = ['#fa9549', '#5fb0ff', '#7ad37a', '#e66a9a', '#c79bff', '#ffd35c', '#4fd1c5', '#ff7b6b', '#9aa7ff', '#b5e35c'];
