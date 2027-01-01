import { ITEMS, isFluid, itemName, maxBelt, buildingUnlocked, FOUNDATION, type Milestones } from './data';
import { footprint, SMART_SPLITTER, AWESOME, MERGER } from './geometry';
import { uid, type EdgeEntity, type FactoryEntity, type FactoryLinkEntity, type NodeEntity } from '../model/types';
import type { SimResult } from './sim';
import type { Doc } from '../model/doc';

/**
 * Zentrallager, zwei Designs (FactoryEntity.hubMode):
 *
 * Endlager ('store', Standard): je Item eine Reihe, die Waren bleiben liegen und werden von Hand entnommen.
 *
 *   Zulieferung → [Intelligenter Splitter] → Lagercontainer → Lagercontainer → …   (Kette, letzter ohne Ausgang)
 *                          └ rechts (Überlauf, optional) → Sammelband → AWESOME-Schredder
 *
 * In der Simulation nimmt ein Container ohne Ausgang alles auf (er füllt sich); storageFill() sagt, wann er voll ist.
 * Der Überlauf springt im Spiel erst an, wenn die Kette voll ist und das Band davor staut.
 *
 * Verteilungslager ('dist'): je Item eine Reihe auf einem Fundament (8 m):
 *
 *   Zulieferung → Lagercontainer → Intelligenter Splitter ─ vorne (Beliebig) → Ausgang an die Fabriken
 *                                                        └ rechts (Überlauf) → Sammelband → AWESOME-Schredder
 *
 * Der Ausgang nimmt nur, was die angeschlossenen Fabriken im Gesamtplan abholen (pull). Was übrig bleibt,
 * läuft über den Überlauf in den AWESOME-Schredder – so staut nie etwas zurück zu den Lieferanten.
 */

/** Reihen je Sammelband/AWESOME-Schredder (mehr passt selten auf ein Band) */
export const HUB_BLOCK = 12;
const ROW = FOUNDATION;

export type HubMode = 'store' | 'dist';
/** Design eines Zentrallagers; alte Lager ohne Angabe sind Verteilungslager */
export const hubMode = (f?: { hub?: boolean; hubMode?: HubMode }): HubMode => f?.hubMode ?? 'dist';

/** Plätze je Lagercontainer */
export const CONTAINER_SLOTS: Record<string, number> = { Desc_StorageContainerMk1_C: 24, Desc_StorageContainerMk2_C: 48 };
/** Höchstens so viele Container in einer Reihe */
export const MAX_CHAIN = 20;
export const hubContainer = (ms: Milestones) => (buildingUnlocked('Desc_StorageContainerMk2_C', ms) ? 'Desc_StorageContainerMk2_C' : 'Desc_StorageContainerMk1_C');
/** Fassungsvermögen eines Containers in Stück für ein Item */
export const containerCap = (building: string, item: string) => (CONTAINER_SLOTS[building] ?? 24) * (ITEMS[item]?.st || 100);
/** Container für eine gewünschte Laufzeit (Stunden) bei rate/min, mindestens 1, höchstens MAX_CHAIN */
export function containersFor(item: string, rate: number, hours: number, ms: Milestones): number {
  if (!(rate > 0) || !(hours > 0)) return 1;
  return Math.max(1, Math.min(MAX_CHAIN, Math.ceil((rate * 60 * hours) / containerCap(hubContainer(ms), item) - 1e-9)));
}

export interface HubOptions {
  factoryId: string;
  /** Endlager (Standard) oder Verteilungslager */
  mode?: HubMode;
  /** Endlager: Container je Item (fehlt = 1) */
  boxes?: Record<string, number>;
  items: string[];
  /** Erledigte Meilensteine der Welt */
  ms: Milestones;
  /** Überschuss in den AWESOME-Schredder (braucht dessen Meilenstein und den Intelligenten Splitter) */
  overflow: boolean;
  /** Intelligenter Splitter erforscht (M.A.M.); ohne ihn gibt es keinen Überlauf, das Lager puffert nur */
  smart?: boolean;
  originX?: number;
  originY?: number;
}

/** Kann ein Item im Lager stehen (Band, kein Fluid) bzw. in den AWESOME-Schredder? */
export const hubItemOk = (it: string) => !!ITEMS[it] && !isFluid(it);
export const sinkable = (it: string) => (ITEMS[it]?.sink ?? 0) > 0;

export function buildHub(o: HubOptions): { nodes: NodeEntity[]; edges: EdgeEntity[] } {
  const nodes: NodeEntity[] = [];
  const edges: EdgeEntity[] = [];
  const tier = Math.max(1, maxBelt(o.ms));
  const x0 = o.originX ?? 0;
  let y = o.originY ?? 0;
  const container = hubContainer(o.ms);
  const store = (o.mode ?? 'store') === 'store';
  const overflowOk = o.overflow && buildingUnlocked(AWESOME, o.ms) && o.smart !== false;
  const mk = (q: Partial<NodeEntity> & Pick<NodeEntity, 'kind'>): NodeEntity => {
    const n: NodeEntity = { id: uid(), type: 'node', factoryId: o.factoryId, v: 0, clock: 1, sloops: 0, x: 0, y: 0, ...q };
    nodes.push(n);
    return n;
  };
  const link = (a: NodeEntity, fp: number, b: NodeEntity, tp: number) =>
    edges.push({ id: uid(), type: 'edge', factoryId: o.factoryId, v: 0, from: a.id, fp, to: b.id, tp, tier });

  const items = [...new Set(o.items)].filter(hubItemOk).sort((a, b) => itemName(a).localeCompare(itemName(b)));
  let block: NodeEntity[] = [];
  let last: NodeEntity | null = null;
  let rowsInBlock = 0;
  // Sammelband: Verteilungslager rechts neben den Reihen, Endlager zwischen Splitter und Containern
  const mx = store ? x0 + 10 : x0 + 38;
  const closeBlock = () => {
    if (last) {
      // AWESOME-Schredder unter dem letzten Zusammenführer, Eingang nach oben (mittig unter dem Sammelband)
      const sink = mk({ kind: 'awesome', building: AWESOME, rot: 1, x: mx - 7, y: last.y + 5 });
      link(last, 3, sink, 0);
      y = sink.y + footprint(sink)[1] + ROW;
    }
    block = []; last = null; rowsInBlock = 0;
  };

  const boxOut = container === 'Desc_StorageContainerMk2_C' ? 2 : 1;
  const collect = (sp: NodeEntity, cy: number) => {
    const m = mk({ kind: 'merger', building: MERGER, rot: 1, x: mx, y: cy + 3 });
    link(sp, 3, m, 2);
    if (last) link(last, 3, m, 0);
    last = m; block.push(m); rowsInBlock++;
  };

  for (const it of items) {
    const cy = y + ROW / 2;
    const src = mk({ kind: 'source', item: it, rate: 0, take: true, x: x0, y: cy - 2 });
    if (store) {
      // Endlager: [Splitter mit Überlauf] → Container-Kette, letzter Container ohne Ausgang
      let prev: NodeEntity = src, prevPort = 0, bx = x0 + 8;
      if (overflowOk && sinkable(it)) {
        const sp = mk({ kind: 'splitter', building: SMART_SPLITTER, x: x0 + 7, y: cy - 1, rules: ['any', 'none', 'overflow'] });
        link(src, 0, sp, 0);
        collect(sp, cy);
        prev = sp; prevPort = 1; bx = x0 + 14;
      }
      const n = Math.max(1, Math.min(MAX_CHAIN, Math.round(o.boxes?.[it] ?? 1)));
      for (let i = 0; i < n; i++) {
        const box = mk({ kind: 'storage', building: container, x: bx + i * 12, y: cy - 2.5, label: itemName(it) });
        link(prev, prevPort, box, 0);
        prev = box; prevPort = boxOut;
      }
      y += ROW;
      if (rowsInBlock >= HUB_BLOCK) closeBlock();
      continue;
    }
    const box = mk({ kind: 'storage', building: container, x: x0 + 8, y: cy - 2.5, label: itemName(it) });
    const out = mk({ kind: 'sink', item: it, rate: 0, pull: true, x: x0 + 30, y: cy - 2 });
    link(src, 0, box, 0);
    if (overflowOk && sinkable(it)) {
      // vorne: Beliebig → Ausgang · links: Nichts · rechts: Überlauf → Sammelband
      const sp = mk({ kind: 'splitter', building: SMART_SPLITTER, x: x0 + 22, y: cy - 1, rules: ['any', 'none', 'overflow'] });
      link(box, boxOut, sp, 0);
      link(sp, 1, out, 0);
      collect(sp, cy);
    } else {
      link(box, boxOut, out, 0);
    }
    y += ROW;
    if (rowsInBlock >= HUB_BLOCK) closeBlock();
  }
  closeBlock();
  return { nodes, edges };
}

/** Freier Platz unter dem Bestehenden einer Fabrik (auf dem Fundament-Raster) */
export function belowExisting(d: Doc, factoryId: string): { x: number; y: number } {
  let maxY = -Infinity, minX = Infinity;
  for (const n of d.nodes(factoryId).values()) { maxY = Math.max(maxY, n.y + footprint(n)[1]); minX = Math.min(minX, n.x); }
  if (!isFinite(maxY)) return { x: 0, y: 0 };
  return { x: Math.floor(minX / ROW) * ROW, y: Math.ceil((maxY + ROW) / ROW) * ROW };
}

export interface HubCandidate {
  item: string;
  /** Fabriken mit einem noch nicht verbundenen Ausgang dieses Items */
  producers: string[];
  /** Fabriken mit einer noch nicht verbundenen Zulieferung dieses Items */
  consumers: string[];
}

/**
 * Was ein Zentrallager aufnehmen könnte: Items, die Fabriken ausgeben oder brauchen und die im
 * Gesamtplan noch nicht verbunden sind. Rohstoffe aus dem Planer (Zulieferung „raw“) zählen nicht.
 */
export function hubCandidates(d: Doc, hubId?: string): HubCandidate[] {
  const linkedOut = new Set<string>(), linkedIn = new Set<string>();
  for (const l of d.flinks()) { linkedOut.add(l.from + '|' + l.item); linkedIn.add(l.to + '|' + l.item); }
  const m = new Map<string, HubCandidate>();
  const get = (it: string) => m.get(it) || m.set(it, { item: it, producers: [], consumers: [] }).get(it)!;
  for (const f of d.factories()) {
    if (f.id === hubId || f.hub) continue;
    for (const n of d.nodes(f.id).values()) {
      if (!n.item || !hubItemOk(n.item)) continue;
      if (n.kind === 'sink' && !linkedOut.has(f.id + '|' + n.item)) { const c = get(n.item); if (!c.producers.includes(f.id)) c.producers.push(f.id); }
      if (n.kind === 'source' && n.label !== 'raw' && !linkedIn.has(f.id + '|' + n.item)) { const c = get(n.item); if (!c.consumers.includes(f.id)) c.consumers.push(f.id); }
    }
  }
  return [...m.values()].sort((a, b) => (b.producers.length ? 1 : 0) - (a.producers.length ? 1 : 0) || itemName(a.item).localeCompare(itemName(b.item)));
}

/** Verbindungen im Gesamtplan: noch freie Ausgänge → Zentrallager → noch freie Zulieferungen (gleiches Item). */
export function hubLinks(d: Doc, hubId: string, items: string[], mode: HubMode = hubMode(d.get<FactoryEntity>(hubId))): FactoryLinkEntity[] {
  const want = new Set(items);
  const out: FactoryLinkEntity[] = [];
  for (const c of hubCandidates(d, hubId)) {
    if (!want.has(c.item)) continue;
    for (const f of c.producers) out.push({ id: uid(), type: 'flink', from: f, to: hubId, item: c.item, v: 0 });
    // Endlager gibt nichts an Fabriken ab (Entnahme von Hand)
    if (mode === 'dist') for (const f of c.consumers) out.push({ id: uid(), type: 'flink', from: hubId, to: f, item: c.item, v: 0 });
  }
  return out;
}

/** Items, für die ein Zentrallager schon eine Reihe hat */
export function hubItems(d: Doc, hubId: string): Set<string> {
  const s = new Set<string>();
  for (const n of d.nodes(hubId).values()) if (n.kind === 'source' && n.item) s.add(n.item);
  return s;
}

/** Rate, die die Fabriken mit noch freiem Ausgang heute liefern (Schätzung fürs Endlager) */
export function producerRate(c: HubCandidate, io: (factoryId: string) => Record<string, number>): number {
  let r = 0;
  for (const f of c.producers) r += io(f)[c.item] || 0;
  return r;
}

export interface StorageFill {
  item?: string;
  /** Container in der Kette (über Bänder direkt verbunden) */
  boxes: number;
  /** Fassungsvermögen der Kette in Stück */
  cap: number;
  /** Netto-Zufluss in die Kette pro Minute */
  net: number;
  /** Stunden bis voll (Infinity, wenn nichts dazukommt) */
  hours: number;
}

/**
 * Füllstand einer Lagercontainer-Kette (direkt mit Bändern verbundene Container): Zufluss von außen minus
 * Abfluss nach außen, geteilt durch das Fassungsvermögen fürs Haupt-Item.
 */
export function storageFill(d: Doc, factoryId: string, nodeId: string, res: SimResult): StorageFill | null {
  const nodes = d.nodes(factoryId);
  const start = nodes.get(nodeId);
  if (!start || start.kind !== 'storage') return null;
  const edges = [...d.edges(factoryId).values()];
  const isBox = (id: string) => nodes.get(id)?.kind === 'storage';
  const group = new Set([nodeId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const e of edges) {
      if (!isBox(e.from) || !isBox(e.to)) continue;
      if (group.has(e.from) !== group.has(e.to)) { group.add(e.from); group.add(e.to); grew = true; }
    }
  }
  const inItems: Record<string, number> = {};
  let net = 0;
  for (const e of edges) {
    const a = group.has(e.from), b = group.has(e.to);
    if (a === b) continue;
    const es = res.edges.get(e.id);
    if (!es) continue;
    if (b) { net += es.flow; for (const k in es.items) inItems[k] = (inItems[k] || 0) + es.items[k]; }
    else net -= es.flow;
  }
  const item = Object.entries(inItems).sort((x, y) => y[1] - x[1])[0]?.[0];
  let cap = 0;
  for (const id of group) cap += containerCap(nodes.get(id)!.building || 'Desc_StorageContainerMk1_C', item || '');
  return { item, boxes: group.size, cap, net, hours: net > 1e-6 ? cap / net / 60 : Infinity };
}
