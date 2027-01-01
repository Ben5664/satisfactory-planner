import type { EdgeEntity, NodeEntity } from '../model/types';
import type { Doc } from '../model/doc';
import type { Rates, SimResult } from './sim';
import { nodeBuilding } from './geometry';
import { fmt, getLang, itemName } from './data';
import { isPowerItem } from './power';

/**
 * Kompaktansicht einer Fabrik: gleiche Maschinen (Rezept + Gebäude) werden zu einem Kasten
 * zusammengefasst, Abbaugebäude je Rohstoff, Zulieferungen/Ausgänge je Item, Lager je Inhalt.
 * Splitter, Merger und Rohrkreuzungen sind nur Durchgang – die Flüsse dazwischen werden anteilig
 * bis zum nächsten echten Gebäude verfolgt und je Item summiert.
 */

export type GroupKind = 'machine' | 'extractor' | 'generator' | 'source' | 'sink' | 'byproduct' | 'awesome' | 'depot' | 'storage' | 'station' | 'other';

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

export interface CLink {
  from: string; to: string; item: string; rate: number;
  /** Geometrie: Anschluss am Quell-/Zielkasten, Wegpunkte [x rein, x raus, y], Beschriftung */
  y1: number; y2: number; way: [number, number, number][];
  label: { x: number; y: number; w: number };
  /** Rücklauf (Kreislauf): unten entlang geführt */
  back?: boolean;
}
export interface CGraph { groups: CGroup[]; links: CLink[]; w: number; h: number }

const PASS = new Set(['splitter', 'merger', 'pjunc', 'psplit', 'pmerge', 'valve']);
const isStore = (n: NodeEntity) => n.kind === 'storage' || n.kind === 'tank';

/** Lager, aus denen es noch weitergeht (auch über eine Kette von Lagern); die übrigen sind Endlager */
function throughStores(nodes: ReadonlyMap<string, NodeEntity>, edges: EdgeEntity[]): Set<string> {
  const through = new Set<string>(), before = new Map<string, string[]>(), todo: string[] = [];
  for (const e of edges) {
    const a = nodes.get(e.from), b = nodes.get(e.to);
    if (!a || !b) continue;
    if (isStore(b)) (before.get(b.id) || before.set(b.id, []).get(b.id)!).push(a.id);
    if (isStore(a) && !isStore(b)) todo.push(a.id);
  }
  while (todo.length) {
    const id = todo.pop()!;
    if (through.has(id)) continue;
    through.add(id);
    for (const p of before.get(id) || []) if (isStore(nodes.get(p)!)) todo.push(p);
  }
  return through;
}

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
    case 'depot': return { key: 'depot', kind: 'depot' };
    case 'station': return { key: `st:${n.id}`, kind: 'station' };
    default: return { key: `o:${n.id}`, kind: 'other' };
  }
}

const add = (r: Rates, k: string, v: number) => { if (v > 1e-9) r[k] = (r[k] || 0) + v; };

export const BOX_W = 250;
/** Höhe eines Kastens: Kopfzeile + Symbol/Gebäudezeile + bis zu drei Taktzeilen */
export const boxHeight = (g: Pick<CGroup, 'clocks' | 'kind'>) =>
  22 + (g.kind === 'machine' || g.kind === 'generator' || g.kind === 'extractor' ? Math.max(48, 30 + Math.min(3, g.clocks.length) * 14) : 48);

export function compactGraph(d: Doc, factoryId: string, res: SimResult, filter?: (n: NodeEntity) => boolean): CGraph {
  const nodes = d.nodes(factoryId);
  const edges = [...d.edges(factoryId).values()];
  const through = throughStores(nodes, edges);
  const groups = new Map<string, CGroup>();
  const gOf = new Map<string, string>();
  const clockMaps = new Map<string, Map<number, number>>();
  for (const n of nodes.values()) {
    if (n.kind === 'note' || PASS.has(n.kind) || (filter && !filter(n))) continue;
    const r = res.nodes.get(n.id);
    let { key, kind } = groupKey(n);
    let item = n.item;
    if (isStore(n)) {
      // Lager mit gleichem Inhalt und gleichem Schild zusammenfassen, Zwischen- und Endlager getrennt
      const items = Object.keys(r?.in || {}).filter((k) => r!.in[k] > 1e-6).sort();
      key = `c:${nodeBuilding(n) || ''}:${through.has(n.id) ? 1 : 0}:${items.join(',')}:${n.label || ''}`;
      kind = 'storage';
      item = items.length === 1 ? items[0] : undefined;
    }
    let g = groups.get(key);
    if (!g) {
      g = { key, kind, nodes: [], recipe: n.recipe, building: nodeBuilding(n), item, label: n.label, clocks: [], count: 0, eff: 0, issues: 0, in: {}, out: {}, col: 0, x: 0, y: 0, h: 50 };
      groups.set(key, g);
      clockMaps.set(key, new Map());
    }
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
    if (v <= 1e-9) return;
    if (from === to) {
      // Lager hintereinander: was im Kasten bleibt, nicht doppelt zählen
      const g = groups.get(from)!;
      if (g.kind === 'storage') for (const r of [g.in, g.out]) { r[item] = (r[item] || 0) - v; if (r[item] < 1e-6) delete r[item]; }
      return;
    }
    const k = `${from}|${to}|${item}`;
    const l = linkMap.get(k);
    if (l) l.rate += v; else linkMap.set(k, { from, to, item, rate: v, y1: 0, y2: 0, way: [], label: { x: 0, y: 0, w: 0 } });
  };
  const follow = (src: string, at: string, item: string, v: number, depth: number) => {
    const g = gOf.get(at);
    if (g) { push(src, g, item, v); return; }
    const n = nodes.get(at);
    if (!n || !(PASS.has(n.kind) || isStore(n)) || depth > 80) return;
    const os = (outs.get(at) || []).filter((o) => (o.items[item] || 0) > 1e-9);
    const tot = os.reduce((s, o) => s + o.items[item], 0);
    for (const o of os) follow(src, o.to, item, (v * o.items[item]) / tot, depth + 1);
  };
  for (const [id, key] of gOf) for (const o of outs.get(id) || []) for (const it in o.items) follow(key, o.to, it, o.items[it], 0);
  const links = [...linkMap.values()];
  const gs = [...groups.values()];
  const { w, h } = layout(gs, links);
  return { groups: gs, links, w, h };
}

/** Text einer Pfeilbeschriftung (Name gekürzt, Menge) */
export function labelText(item: string, rate: number) {
  const name = isPowerItem(item) ? (getLang() === 'de' ? 'Strom' : 'Power') : itemName(item);
  return { name: name.length > 18 ? name.slice(0, 17) + '…' : name, rate: `${fmt(rate)} /min` };
}
const labelW = (l: CLink) => { const t = labelText(l.item, l.rate); return 36 + Math.max(t.name.length, t.rate.length) * 6.2; };

/** Knoten im Ebenen-Layout: Kasten oder Hilfspunkt eines Pfeils (Beschriftung bzw. Durchgang) */
interface LNode {
  id: string; layer: number; h: number; w: number; y: number; ord: number;
  g?: CGroup; label?: boolean;
  up: { n: LNode; w: number }[]; down: { n: LNode; w: number }[];
}

/**
 * Ebenen-Layout (Sugiyama): Spalten nach Fluss, zwischen zwei Spalten eine Zwischenebene für die
 * Beschriftungen. Lange Pfeile bekommen in jeder Ebene einen Hilfspunkt, der wie ein Kasten
 * einsortiert wird – so laufen Pfeile zwischen den Kästen hindurch statt durch sie.
 */
function layout(groups: CGroup[], links: CLink[]): { w: number; h: number } {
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
      if (back.has(l.from + '>' + l.to)) continue;
      const c = col.get(l.from)! + 1;
      if (c > col.get(l.to)!) { col.set(l.to, c); changed = true; }
    }
    if (!changed) break;
  }
  // Ausgänge ganz nach rechts, Quellen direkt vor ihren ersten Abnehmer
  const maxC = Math.max(0, ...col.values());
  for (const g of groups) if ((g.kind === 'sink' || g.kind === 'byproduct' || g.kind === 'awesome' || g.kind === 'depot' || g.kind === 'storage') && !(succ.get(g.key) || []).length) col.set(g.key, maxC);
  for (const g of groups) {
    if ((pred.get(g.key) || []).length) continue;
    const ss = (succ.get(g.key) || []).map((s) => col.get(s)!);
    if (ss.length) col.set(g.key, Math.max(0, Math.min(...ss) - 1));
  }
  for (const g of groups) g.col = col.get(g.key)!;

  // Ebenen: Kästen in geraden, Beschriftungen in ungeraden Ebenen
  const L = 2 * maxC + 1;
  const layers: LNode[][] = Array.from({ length: L }, () => []);
  const nodeOf = new Map<string, LNode>();
  for (const g of order) {
    const n: LNode = { id: g.key, layer: 2 * g.col, h: g.h, w: BOX_W, y: 0, ord: 0, g, up: [], down: [] };
    layers[n.layer].push(n);
    nodeOf.set(g.key, n);
  }
  const connect = (a: LNode, b: LNode, w: number) => { a.down.push({ n: b, w }); b.up.push({ n: a, w }); };
  const chains = new Map<CLink, LNode[]>();
  const backs: CLink[] = [];
  for (const l of [...links].sort((a, b) => b.rate - a.rate)) {
    const a = col.get(l.from)!, b = col.get(l.to)!;
    if (b <= a) { l.back = true; backs.push(l); continue; }
    let prev = nodeOf.get(l.from)!;
    const chain: LNode[] = [];
    for (let k = 2 * a + 1; k <= 2 * b - 1; k++) {
      const isLabel = k === 2 * b - 1;
      const n: LNode = { id: `${l.from}|${l.to}|${l.item}|${k}`, layer: k, h: isLabel ? 30 : 4, w: k % 2 === 0 ? BOX_W : isLabel ? labelW(l) : 0, y: 0, ord: 0, label: isLabel, up: [], down: [] };
      layers[k].push(n);
      chain.push(n);
      connect(prev, n, prev.g ? 1 : 4);
      prev = n;
    }
    connect(prev, nodeOf.get(l.to)!, 1);
    chains.set(l, chain);
  }

  // Reihenfolge je Ebene: Schwerpunkt der Nachbarn, abwechselnd von links und rechts
  const setOrd = (ns: LNode[]) => ns.forEach((n, i) => { n.ord = i; });
  layers.forEach(setOrd);
  const bc = (n: LNode, nb: { n: LNode; w: number }[]) => {
    if (!nb.length) return n.ord;
    let s = 0, w = 0;
    for (const e of nb) { s += e.n.ord * e.w; w += e.w; }
    return s / w;
  };
  for (let pass = 0; pass < 12; pass++) {
    const downward = pass % 2 === 0;
    const ks = [...Array(L).keys()];
    if (!downward) ks.reverse();
    for (const k of ks) {
      const ns = layers[k];
      const v = new Map(ns.map((n) => [n, bc(n, downward ? n.up : n.down)]));
      ns.sort((a, b) => v.get(a)! - v.get(b)!);
      setOrd(ns);
    }
  }

  // Höhe: jeder Knoten möglichst auf Höhe seiner Nachbarn, Reihenfolge und Abstände bleiben (PAV)
  const gap = (a: LNode, b: LNode) => (a.g && b.g ? 28 : a.g || b.g ? 14 : a.label && b.label ? 6 : 4);
  const cy = (n: LNode) => n.y + n.h / 2;
  for (const ns of layers) { let y = 0; ns.forEach((n, i) => { if (i) y += gap(ns[i - 1], n); n.y = y; y += n.h; }); }
  const place = (ns: LNode[], want: number[]) => {
    const off: number[] = [];
    let o = 0;
    ns.forEach((n, i) => { if (i) o += ns[i - 1].h + gap(ns[i - 1], n); off.push(o); });
    const blocks: { v: number; w: number; n: number }[] = [];
    ns.forEach((n, i) => {
      blocks.push({ v: want[i] - n.h / 2 - off[i], w: n.g ? 2 : 1, n: 1 });
      while (blocks.length > 1 && blocks[blocks.length - 2].v > blocks[blocks.length - 1].v) {
        const b = blocks.pop()!, a = blocks.pop()!;
        blocks.push({ v: (a.v * a.w + b.v * b.w) / (a.w + b.w), w: a.w + b.w, n: a.n + b.n });
      }
    });
    let i = 0;
    for (const b of blocks) for (let k = 0; k < b.n; k++, i++) ns[i].y = b.v + off[i];
  };
  for (let it = 0; it < 24; it++) {
    const ks = [...Array(L).keys()];
    if (it % 2) ks.reverse();
    for (const k of ks) {
      const ns = layers[k];
      if (!ns.length) continue;
      place(ns, ns.map((n) => {
        const nb = [...n.up, ...n.down];
        if (!nb.length) return cy(n);
        let s = 0, w = 0;
        for (const e of nb) { s += cy(e.n) * e.w; w += e.w; }
        return s / w;
      }));
    }
  }
  const all = layers.flat();
  const minY = Math.min(0, ...all.map((n) => n.y));
  for (const n of all) n.y -= minY;

  // Spaltenbreite nach der breitesten Beschriftung
  const gapW = Math.max(180, Math.max(0, ...all.filter((n) => n.label).map((n) => n.w)) + 90);
  const colX = (c: number) => c * (BOX_W + gapW);
  const xr = (n: LNode): [number, number] => {
    if (n.layer % 2 === 0) { const x = colX(n.layer / 2); return [x, x + BOX_W]; }
    const c = colX((n.layer - 1) / 2) + BOX_W + gapW / 2;
    return [c - n.w / 2, c + n.w / 2];
  };
  for (const g of groups) { const n = nodeOf.get(g.key)!; g.x = colX(g.col); g.y = n.y; }
  let H = Math.max(0, ...all.map((n) => n.y + n.h));

  // Wegpunkte und Beschriftung je Pfeil
  for (const [l, chain] of chains) {
    l.way = chain.map((n) => { const [a, b] = xr(n); return [a, b, cy(n)]; });
    const lab = chain[chain.length - 1];
    const [a, b] = xr(lab);
    l.label = { x: (a + b) / 2, y: cy(lab), w: lab.w };
  }
  // Rückläufe unten entlang, jeder auf eigener Spur
  backs.forEach((l, i) => {
    const y = H + 34 + i * 40;
    const a = groups.find((g) => g.key === l.from)!, b = groups.find((g) => g.key === l.to)!;
    l.way = [];
    l.label = { x: (a.x + BOX_W + b.x) / 2, y, w: labelW(l) };
  });
  if (backs.length) H += 34 + backs.length * 40;

  // Anschlusspunkte am Kasten, nach Lage des nächsten Wegpunkts sortiert (Rückläufe unten)
  const yNext = (l: CLink, out: boolean) => (l.back ? 1e9 : out ? l.way[0][2] : l.way[l.way.length - 1][2]);
  for (const g of groups) {
    const top = g.y + 28, span = g.h - 34;
    const outs = links.filter((l) => l.from === g.key).sort((a, b) => yNext(a, true) - yNext(b, true));
    const ins = links.filter((l) => l.to === g.key).sort((a, b) => yNext(a, false) - yNext(b, false));
    outs.forEach((l, i) => { l.y1 = top + (span * (i + 1)) / (outs.length + 1); });
    ins.forEach((l, i) => { l.y2 = top + (span * (i + 1)) / (ins.length + 1); });
  }
  return { w: colX(maxC) + BOX_W, h: H };
}

const rank = (g: CGroup) => ({ source: 0, extractor: 1, station: 2, other: 3, generator: 4, machine: 5, awesome: 6, storage: 7, depot: 8, byproduct: 9, sink: 10 } as Record<GroupKind, number>)[g.kind];
