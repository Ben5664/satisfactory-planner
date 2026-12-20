import type { NodeEntity } from '../model/types';
import type { Doc } from '../model/doc';
import type { Rates, SimResult } from './sim';
import { nodeBuilding } from './geometry';

/**
 * Kompaktansicht einer Fabrik: gleiche Maschinen (Rezept + Gebäude) werden zu einem Kasten
 * zusammengefasst, Abbaugebäude je Rohstoff, Zulieferungen/Ausgänge je Item. Splitter, Merger,
 * Rohrkreuzungen und Lager sind nur Durchgang – die Flüsse dazwischen werden anteilig
 * bis zur nächsten echten Maschine verfolgt und je Item summiert.
 */

export type GroupKind = 'machine' | 'extractor' | 'generator' | 'source' | 'sink' | 'byproduct' | 'awesome' | 'station' | 'other';

export interface CGroup {
  key: string;
  kind: GroupKind;
  nodes: string[];
  /** Rezept, Gebäude oder Item, je nach Art */
  recipe?: string;
  building?: string;
  item?: string;
  label?: string;
  /** Taktraten (1 = 100 %) mit Anzahl, absteigend */
  clocks: [number, number][];
  count: number;
  eff: number;
  issues: number;
  in: Rates;
  out: Rates;
  /** Layout: Spalte, Zeile, Position */
  col: number; x: number; y: number; h: number;
}

export interface CLink { from: string; to: string; item: string; rate: number }

const PASS = new Set(['splitter', 'merger', 'pjunc', 'psplit', 'pmerge', 'storage', 'tank']);

export function groupKey(n: NodeEntity): { key: string; kind: GroupKind } {
  const b = nodeBuilding(n) || '';
  switch (n.kind) {
    case 'machine': return { key: `m:${n.recipe || ''}:${b}`, kind: 'machine' };
    case 'extractor': return { key: `x:${n.item || ''}:${b}`, kind: 'extractor' };
    case 'pressurizer': return { key: `p:${b}`, kind: 'other' };
    case 'generator': return { key: `g:${b}:${n.item || ''}`, kind: 'generator' };
    case 'source': return { key: `s:${n.item || ''}`, kind: 'source' };
    case 'sink': return n.label === 'surplus' ? { key: `b:${n.item || ''}`, kind: 'byproduct' } : { key: `k:${n.item || ''}`, kind: 'sink' };
    case 'awesome': return { key: 'awesome', kind: 'awesome' };
    case 'station': return { key: `st:${n.id}`, kind: 'station' };
    default: return { key: `o:${n.id}`, kind: 'other' };
  }
}

const add = (r: Rates, k: string, v: number) => { if (v > 1e-9) r[k] = (r[k] || 0) + v; };

export const COL_W = 400, BOX_W = 224, ROW_GAP = 30;
export const boxHeight = (g: Pick<CGroup, 'clocks' | 'kind'>) => (g.kind === 'machine' || g.kind === 'generator' || g.kind === 'extractor' ? 46 + Math.min(3, g.clocks.length) * 14 : 50);

export function compactGraph(d: Doc, factoryId: string, res: SimResult, filter?: (n: NodeEntity) => boolean): { groups: CGroup[]; links: CLink[] } {
  const nodes = d.nodes(factoryId);
  const edges = [...d.edges(factoryId).values()];
  const inSel = (n: NodeEntity | undefined) => !!n && n.kind !== 'note' && (!filter || filter(n) || PASS.has(n.kind));
  const groups = new Map<string, CGroup>();
  const gOf = new Map<string, string>();
  const clockMaps = new Map<string, Map<number, number>>();
  for (const n of nodes.values()) {
    if (!inSel(n) || PASS.has(n.kind)) continue;
    const { key, kind } = groupKey(n);
    let g = groups.get(key);
    if (!g) {
      g = { key, kind, nodes: [], recipe: n.recipe, building: nodeBuilding(n), item: n.item, label: n.label, clocks: [], count: 0, eff: 0, issues: 0, in: {}, out: {}, col: 0, x: 0, y: 0, h: 50 };
      groups.set(key, g);
      clockMaps.set(key, new Map());
    }
    const r = res.nodes.get(n.id);
    const cnt = Math.max(1, n.count || 1);
    g.nodes.push(n.id);
    g.count += cnt;
    const c = Math.round((n.clock ?? 1) * 1e4) / 1e4;
    const cm = clockMaps.get(key)!;
    cm.set(c, (cm.get(c) || 0) + cnt);
    if (r) {
      g.eff += r.eff * cnt;
      g.issues += r.issues.length;
      for (const k in r.in) add(g.in, k, r.in[k]);
      for (const k in r.out) add(g.out, k, r.out[k]);
    }
    gOf.set(n.id, key);
  }
  for (const g of groups.values()) {
    g.eff = g.count ? g.eff / g.count : 1;
    g.clocks = [...clockMaps.get(g.key)!.entries()].sort((a, b) => b[0] - a[0]);
    g.h = boxHeight(g);
  }

  // Gerichtete Kanten (Rohre ggf. umgedreht) mit Item-Mengen
  const outs = new Map<string, { to: string; items: Rates }[]>();
  for (const e of edges) {
    const s = res.edges.get(e.id);
    if (!s || s.flow <= 1e-9) continue;
    const [a, b] = s.rev ? [e.to, e.from] : [e.from, e.to];
    (outs.get(a) || outs.set(a, []).get(a)!).push({ to: b, items: s.items });
  }
  const linkMap = new Map<string, CLink>();
  const push = (from: string, to: string, item: string, v: number) => {
    if (from === to || v <= 1e-9) return;
    const k = `${from}|${to}|${item}`;
    const l = linkMap.get(k);
    if (l) l.rate += v; else linkMap.set(k, { from, to, item, rate: v });
  };
  const follow = (src: string, at: string, item: string, v: number, depth: number) => {
    const g = gOf.get(at);
    if (g) { push(src, g, item, v); return; }
    const n = nodes.get(at);
    if (!n || !PASS.has(n.kind) || depth > 80) return;
    const os = (outs.get(at) || []).filter((o) => (o.items[item] || 0) > 1e-9);
    const tot = os.reduce((s, o) => s + o.items[item], 0);
    for (const o of os) follow(src, o.to, item, (v * o.items[item]) / tot, depth + 1);
  };
  for (const [id, key] of gOf) for (const o of outs.get(id) || []) for (const it in o.items) follow(key, o.to, it, o.items[it], 0);
  const links = [...linkMap.values()];
  layout([...groups.values()], links);
  return { groups: [...groups.values()], links };
}

/** Spalten nach Fluss (längster Weg, Kreise aufgebrochen), Zeilen nach Schwerpunkt der Nachbarn */
function layout(groups: CGroup[], links: CLink[]) {
  const succ = new Map<string, string[]>(), pred = new Map<string, string[]>();
  for (const l of links) {
    (succ.get(l.from) || succ.set(l.from, []).get(l.from)!).push(l.to);
    (pred.get(l.to) || pred.set(l.to, []).get(l.to)!).push(l.from);
  }
  // Rückwärtskanten per DFS finden (Kreisläufe wie Wasser-Recycling)
  const state = new Map<string, number>(), back = new Set<string>();
  const order = [...groups].sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key));
  const dfs = (k: string) => {
    state.set(k, 1);
    for (const s of succ.get(k) || []) {
      if (state.get(s) === 1) back.add(k + '>' + s);
      else if (!state.has(s)) dfs(s);
    }
    state.set(k, 2);
  };
  for (const g of order) if (!state.has(g.key)) dfs(g.key);
  // Längster Weg auf dem kreisfreien Rest
  const col = new Map(groups.map((g) => [g.key, 0]));
  for (let it = 0; it < groups.length + 1; it++) {
    let changed = false;
    for (const l of links) {
      if (back.has(l.from + '>' + l.to) || l.from === l.to) continue;
      const c = col.get(l.from)! + 1;
      if (c > col.get(l.to)!) { col.set(l.to, c); changed = true; }
    }
    if (!changed) break;
  }
  // Ausgänge ganz nach rechts, Rohstoffe/Zulieferungen ganz links bleiben bei 0
  const maxC = Math.max(0, ...col.values());
  for (const g of groups) if ((g.kind === 'sink' || g.kind === 'byproduct' || g.kind === 'awesome') && !(succ.get(g.key) || []).length) col.set(g.key, maxC);
  // Quellen direkt vor ihren Abnehmer ziehen (kurze Wege)
  for (const g of groups) {
    if ((pred.get(g.key) || []).length) continue;
    const ss = (succ.get(g.key) || []).map((s) => col.get(s)!);
    if (ss.length) col.set(g.key, Math.max(0, Math.min(...ss) - 1));
  }
  const cols = new Map<number, CGroup[]>();
  for (const g of groups) { g.col = col.get(g.key)!; (cols.get(g.col) || cols.set(g.col, []).get(g.col)!).push(g); }
  const idx = new Map<string, number>();
  const place = () => { for (const list of cols.values()) list.forEach((g, i) => idx.set(g.key, i)); };
  for (const list of cols.values()) list.sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key));
  place();
  const bary = (k: string, nb: Map<string, string[]>) => {
    const ns = nb.get(k) || [];
    return ns.length ? ns.reduce((s, n) => s + idx.get(n)!, 0) / ns.length : idx.get(k)!;
  };
  const colKeys = [...cols.keys()].sort((a, b) => a - b);
  for (let pass = 0; pass < 6; pass++) {
    const seq = pass % 2 ? [...colKeys].reverse() : colKeys;
    for (const c of seq) {
      const list = cols.get(c)!;
      const nb = pass % 2 ? succ : pred;
      const v = new Map(list.map((g) => [g.key, bary(g.key, nb)]));
      list.sort((a, b) => v.get(a.key)! - v.get(b.key)!);
      list.forEach((g, i) => idx.set(g.key, i));
    }
  }
  // Positionen: Spalten nebeneinander, Kästen untereinander, jede Spalte mittig
  const heights = colKeys.map((c) => cols.get(c)!.reduce((s, g) => s + g.h + ROW_GAP, -ROW_GAP));
  const H = Math.max(0, ...heights);
  colKeys.forEach((c, i) => {
    let y = (H - heights[i]) / 2;
    for (const g of cols.get(c)!) { g.x = c * COL_W; g.y = y; y += g.h + ROW_GAP; }
  });
}

const rank = (g: CGroup) => ({ source: 0, extractor: 1, station: 2, other: 3, generator: 4, machine: 5, awesome: 6, byproduct: 7, sink: 8 } as Record<GroupKind, number>)[g.kind];
