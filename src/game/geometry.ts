import { BUILDINGS, RECIPES, isFluid } from './data';
import type { EdgeEntity, NodeEntity, NodeKind, SplitRule } from '../model/types';

/** Maße in Metern. Alle Positionen im Plan sind echte Spielmeter (1 Fundament = 8 m). */
export const SPLITTER = 'Desc_ConveyorAttachmentSplitter_C';
export const SMART_SPLITTER = 'Desc_ConveyorAttachmentSplitterSmart_C';
export const PROG_SPLITTER = 'Desc_ConveyorAttachmentSplitterProgrammable_C';
export const PRIO_MERGER = 'Desc_ConveyorAttachmentMergerPriority_C';
export const MERGER = 'Desc_ConveyorAttachmentMerger_C';
export const JUNCTION = 'Desc_PipelineJunction_Cross_C';
export const JUNCTION_T = 'Desc_PipelineJunction_T_C';
export const VALVE = 'Desc_Valve_C';
export const STORAGE = 'Desc_StorageContainerMk1_C';
export const TANK = 'Desc_PipeStorageTank_C';
export const AWESOME = 'Desc_ResourceSink_C';
export const DEPOT = 'Desc_CentralStorage_C';
export const PRESSURIZER = 'Desc_FrackingSmasher_C';

export const KIND_BUILDING: Partial<Record<NodeKind, string>> = {
  splitter: SPLITTER, merger: MERGER, pjunc: JUNCTION, psplit: JUNCTION, pmerge: JUNCTION, valve: VALVE,
  storage: STORAGE, tank: TANK, awesome: AWESOME, pressurizer: PRESSURIZER, depot: DEPOT,
};

export const IO_SIZE: [number, number] = [4, 4];
export const NOTE_SIZE: [number, number] = [16, 10];

export function nodeBuilding(n: NodeEntity): string | undefined {
  if (n.kind === 'machine' && n.recipe) return RECIPES[n.recipe]?.b ?? n.building;
  return n.building ?? KIND_BUILDING[n.kind];
}

/** Splitter, deren Ausgänge Regeln haben */
export const hasRules = (building?: string) => building === SMART_SPLITTER || building === PROG_SPLITTER;
/** Regeln eines Splitter-Ausgangs (Anschluss 1 = vorne, 2 = links, 3 = rechts); normaler Splitter: immer Beliebig */
export function splitRules(n: NodeEntity, port: number): SplitRule[] {
  if (n.kind !== 'splitter' || !hasRules(n.building)) return ['any'];
  const r = n.rules?.[port - 1] ?? 'any';
  // Mehrere Regeln kann nur der Programmierbare; nach dem Zurücktauschen gilt die erste
  return !Array.isArray(r) ? [r] : n.building === PROG_SPLITTER ? (r.length ? r : ['none']) : [r[0] ?? 'none'];
}
/** Regel ist ein bestimmtes Item */
export const isItemRule = (r: SplitRule) => r !== 'any' && r !== 'overflow' && r !== 'none' && r !== 'rest';

/** Anschlüsse eines Splitters für ein Item: zuerst `main` (reihum), was dort nicht passt nach `over` */
export interface SplitWay { main: number[]; over: number[] }
/** Regeln eines Splitters auswerten; filter = es gibt Regeln, die nach Item unterscheiden */
export function splitWays(n: NodeEntity): { filter: boolean; way(item: string): SplitWay } {
  const rules = [1, 2, 3].map((p) => splitRules(n, p)), flat = rules.flat();
  const defined = new Set(flat.filter(isItemRule)), cache = new Map<string, SplitWay>();
  return {
    filter: defined.size > 0 || flat.includes('rest'),
    way(item) {
      let w = cache.get(item);
      if (!w) {
        const main = [1, 2, 3].filter((p) => rules[p - 1].some((r) => r === 'any' || r === item || (r === 'rest' && !defined.has(item))));
        cache.set(item, (w = { main, over: [1, 2, 3].filter((p) => !main.includes(p) && rules[p - 1].includes('overflow')) }));
      }
      return w;
    },
  };
}

/** Priorität eines Eingangs an der Prioritätsfusion (Anschluss 0 = hinten, 1 = links, 2 = rechts): 1 niedrig bis 3 hoch */
export const mergePrio = (n: NodeEntity, port: number): number => (n.building === PRIO_MERGER ? n.prios?.[port] ?? 1 : 1);

export const isVirtual = (n: NodeEntity) => n.kind === 'source' || n.kind === 'sink' || n.kind === 'note';
/**
 * Pipeline-Kreuzung: wie im Spiel kann jeder Anschluss Ein- oder Ausgang sein. 'psplit'/'pmerge' sind
 * ältere Daten (feste Richtung) und verhalten sich inzwischen genauso, nur mit ihrer alten Anschlussreihenfolge.
 */
export const isJunction = (n: { kind: NodeKind }) => n.kind === 'pjunc' || n.kind === 'psplit' || n.kind === 'pmerge';
export const isLogistic = (n: NodeEntity) =>
  n.kind === 'splitter' || n.kind === 'merger' || isJunction(n) || n.kind === 'valve' || n.kind === 'storage' || n.kind === 'tank';

/** Drehung 0..3 (alte Daten speichern 90). */
export const rotOf = (n: { rot?: number }) => { const r = n.rot ?? 0; return r === 90 ? 1 : ((r % 4) + 4) % 4; };

/** Länge (entlang des Durchflusses, x bei Drehung 0) und Breite (y bei Drehung 0). */
export function baseSize(n: NodeEntity): [number, number] {
  if (n.kind === 'note') return NOTE_SIZE;
  if (n.kind === 'source' || n.kind === 'sink') return IO_SIZE;
  const b = BUILDINGS[nodeBuilding(n) || ''];
  return b ? [b.l, b.w] : [8, 8];
}

/** Grundfläche nach Drehung: [Breite x, Höhe y]. */
export function footprint(n: NodeEntity): [number, number] {
  const [l, w] = baseSize(n);
  return rotOf(n) % 2 ? [w, l] : [l, w];
}

/** Seite: 0 hinten (Eingänge), 1 vorne (Ausgänge), 2 links, 3 rechts – jeweils bei Drehung 0. */
export type Side = 0 | 1 | 2 | 3;
/** bi: Anschluss kann Ein- oder Ausgang sein (Pipeline-Kreuzung); out gibt dann nur die übliche Richtung an. */
export interface PortDef { out: boolean; fluid: boolean; side: Side; t: number; bi?: boolean; /** Treibstoff-Eingang (Drohnenlandeplatz, Lkw-Station) */ fuel?: boolean }

const portCache = new Map<string, PortDef[]>();
/**
 * Abweichende Lage der Anschlüsse wie im Spiel: Platz je Anschluss (Reihenfolge der Anschluss-Indizes
 * bleibt gleich, damit bestehende Verbindungen erhalten bleiben).
 */
const PORT_ORDER: Record<string, { in?: number[]; out?: number[] }> = {
  // Kohlegenerator: Band- und Wasseranschluss liegen im Spiel andersherum (Hinweis von Ben)
  Desc_GeneratorCoal_C: { in: [1, 0] },
  // Raffinerie: in Flussrichtung gesehen liegen die Rohre links und die Bänder rechts, vorne wie hinten
  Desc_OilRefinery_C: { in: [1, 0], out: [1, 0] },
  // Quantenkodierer: ebenso, das Rohr liegt links von allen Bändern
  Desc_QuantumEncoder_C: { in: [1, 2, 3, 0], out: [1, 0] },
};
const spread = (n: number, i: number) => (i + 0.5) / n;

export function ports(n: NodeEntity): PortDef[] {
  const b = nodeBuilding(n) || '';
  const fluidItem = (n.kind === 'source' || n.kind === 'sink') && isFluid(n.item);
  const key = `${n.kind}|${b}|${fluidItem ? 1 : 0}`;
  let p = portCache.get(key);
  if (p) return p;
  p = [];
  switch (n.kind) {
    case 'splitter': case 'psplit': {
      const f = n.kind === 'psplit';
      p.push({ out: false, fluid: f, side: 0, t: 0.5 }, { out: true, fluid: f, side: 1, t: 0.5 }, { out: true, fluid: f, side: 2, t: 0.5 }, { out: true, fluid: f, side: 3, t: 0.5 });
      if (f) for (const q of p) q.bi = true;
      break;
    }
    case 'merger': case 'pmerge': {
      const f = n.kind === 'pmerge';
      p.push({ out: false, fluid: f, side: 0, t: 0.5 }, { out: false, fluid: f, side: 2, t: 0.5 }, { out: false, fluid: f, side: 3, t: 0.5 }, { out: true, fluid: f, side: 1, t: 0.5 });
      if (f) for (const q of p) q.bi = true;
      break;
    }
    case 'pjunc': {
      // Kreuz: hinten, vorne, links, rechts · T: hinten, vorne, links (Abzweig)
      const sides: Side[] = b === JUNCTION_T ? [0, 1, 2] : [0, 1, 2, 3];
      for (const side of sides) p.push({ out: side !== 0, fluid: true, side, t: 0.5, bi: true });
      break;
    }
    case 'source': p.push({ out: true, fluid: fluidItem, side: 1, t: 0.5 }); break;
    case 'sink': p.push({ out: false, fluid: fluidItem, side: 0, t: 0.5 }); break;
    case 'note': case 'pressurizer': break;
    case 'station': {
      // Wie im Spiel: Plattformen haben alle Anschlüsse auf der Seite weg vom Gleis (Gleis läuft entlang x)
      if (b === 'Desc_TrainDockingStation_C' || b === 'Desc_TrainDockingStationLiquid_C') {
        const f = b === 'Desc_TrainDockingStationLiquid_C';
        p.push({ out: false, fluid: f, side: 3, t: 0.15 }, { out: false, fluid: f, side: 3, t: 0.38 },
          { out: true, fluid: f, side: 3, t: 0.62 }, { out: true, fluid: f, side: 3, t: 0.85 });
      } else if (b === 'Desc_DroneStation_C') {
        p.push({ out: false, fluid: false, side: 0, t: 0.35 }, { out: false, fluid: false, side: 0, t: 0.65, fuel: true }, { out: true, fluid: false, side: 1, t: 0.5 });
      } else if (b === 'Desc_TruckStation_C' || b === 'Desc_FluidTruckStation_C') {
        // Von links: Treibstoff, 2 Ladung rein, 2 Ladung raus – alles auf einer Seite
        const f = b === 'Desc_FluidTruckStation_C';
        p.push({ out: false, fluid: false, side: 0, t: 0.1, fuel: true }, { out: false, fluid: f, side: 0, t: 0.3 }, { out: false, fluid: f, side: 0, t: 0.5 },
          { out: true, fluid: f, side: 0, t: 0.7 }, { out: true, fluid: f, side: 0, t: 0.9 });
      }
      break;
    }
    default: {
      const io = BUILDINGS[b]?.io || [0, 0, 0, 0];
      const nin = io[0] + io[1], nout = io[2] + io[3];
      const ord = PORT_ORDER[b];
      for (let i = 0; i < nin; i++) p.push({ out: false, fluid: i >= io[0], side: 0, t: spread(nin, ord?.in?.[i] ?? i) });
      for (let i = 0; i < nout; i++) p.push({ out: true, fluid: i >= io[2], side: 1, t: spread(nout, ord?.out?.[i] ?? i) });
    }
  }
  portCache.set(key, p);
  return p;
}

/**
 * Richtung einer neuen Verbindung zwischen Anschluss a (Start beim Ziehen) und b:
 * 1 = a → b, -1 = b → a, 0 = passt nicht. Freie Anschlüsse (Kreuzung) richten sich nach dem Gegenüber.
 */
export function connectDir(pa: PortDef | undefined, pb: PortDef | undefined): 1 | -1 | 0 {
  if (!pa || !pb || pa.fluid !== pb.fluid) return 0;
  if (!pa.bi) return pa.out ? (!pb.out || pb.bi ? 1 : 0) : (pb.out || pb.bi ? -1 : 0);
  if (!pb.bi) return pb.out ? -1 : 1;
  return 1;
}

export interface PortPos { x: number; y: number; dx: number; dy: number }

/** Weltposition eines Anschlusses und seine Richtung nach außen. */
export function portPos(n: NodeEntity, i: number): PortPos {
  const p = ports(n)[i];
  const [l, w] = baseSize(n);
  let lx = 0, ly = 0, dx = 0, dy = 0;
  if (p) {
    if (p.side === 0) { lx = 0; ly = p.t * w; dx = -1; }
    else if (p.side === 1) { lx = l; ly = p.t * w; dx = 1; }
    else if (p.side === 2) { lx = p.t * l; ly = 0; dy = -1; }
    else { lx = p.t * l; ly = w; dy = 1; }
  }
  let ox = lx - l / 2, oy = ly - w / 2;
  const r = rotOf(n);
  for (let k = 0; k < r; k++) { [ox, oy] = [-oy, ox]; [dx, dy] = [-dy, dx]; }
  const [fx, fy] = footprint(n);
  return { x: n.x + fx / 2 + ox, y: n.y + fy / 2 + oy, dx, dy };
}

/** Richtung (dx,dy) der Vorderseite eines Gebäudes. */
export function frontDir(n: NodeEntity): [number, number] {
  let dx = 1, dy = 0;
  for (let k = 0; k < rotOf(n); k++) [dx, dy] = [-dy, dx];
  return [dx, dy];
}

export interface Route { pts: number[]; axis: 'x' | 'y' | null; hx: number; hy: number }

const STUB = 1;

/**
 * Stehen sich zwei Anschlüsse gegenüber? axis: Richtung des Bands, gap: Abstand entlang des Bands,
 * off: Versatz von b quer dazu (0 = das Band verläuft gerade).
 */
export function facing(a: PortPos, b: PortPos): { axis: 'x' | 'y'; gap: number; off: number } | null {
  if (a.dx !== -b.dx || a.dy !== -b.dy) return null;
  const gap = (b.x - a.x) * a.dx + (b.y - a.y) * a.dy;
  if (gap < 0) return null;
  return a.dx ? { axis: 'x', gap, off: b.y - a.y } : { axis: 'y', gap, off: b.x - a.x };
}

/**
 * Rechtwinklige Bandführung von Anschluss a zu Anschluss b.
 * mid verschiebt den mittleren Abschnitt (Griff zum Ziehen).
 */
export function route(a: PortPos, b: PortPos, mid = 0): Route {
  // Genau gegenüber: eine gerade Linie, da gibt es nichts zu verschieben
  const f = facing(a, b);
  if (f && f.gap > 0.01 && Math.abs(f.off) < 1e-6) return { pts: [a.x, a.y, b.x, b.y], axis: null, hx: (a.x + b.x) / 2, hy: (a.y + b.y) / 2 };
  const p1x = a.x + a.dx * STUB, p1y = a.y + a.dy * STUB;
  const q1x = b.x + b.dx * STUB, q1y = b.y + b.dy * STUB;
  const pts = [a.x, a.y, p1x, p1y];
  let axis: 'x' | 'y' | null = null, hx = (p1x + q1x) / 2, hy = (p1y + q1y) / 2;
  const ah = a.dx !== 0, bh = b.dx !== 0;
  if (ah && bh) {
    const forward = (q1x - p1x) * a.dx >= 0;
    if (a.dx === -b.dx && forward) {
      const mx = (p1x + q1x) / 2 + mid;
      pts.push(mx, p1y, mx, q1y); axis = 'x'; hx = mx; hy = (p1y + q1y) / 2;
    } else if (a.dx === b.dx) {
      const mx = (a.dx > 0 ? Math.max(p1x, q1x) : Math.min(p1x, q1x)) + mid;
      pts.push(mx, p1y, mx, q1y); axis = 'x'; hx = mx; hy = (p1y + q1y) / 2;
    } else {
      const my = (p1y + q1y) / 2 + mid;
      pts.push(p1x, my, q1x, my); axis = 'y'; hy = my; hx = (p1x + q1x) / 2;
    }
  } else if (!ah && !bh) {
    const forward = (q1y - p1y) * a.dy >= 0;
    if (a.dy === -b.dy && forward) {
      const my = (p1y + q1y) / 2 + mid;
      pts.push(p1x, my, q1x, my); axis = 'y'; hy = my; hx = (p1x + q1x) / 2;
    } else if (a.dy === b.dy) {
      const my = (a.dy > 0 ? Math.max(p1y, q1y) : Math.min(p1y, q1y)) + mid;
      pts.push(p1x, my, q1x, my); axis = 'y'; hy = my; hx = (p1x + q1x) / 2;
    } else {
      const mx = (p1x + q1x) / 2 + mid;
      pts.push(mx, p1y, mx, q1y); axis = 'x'; hx = mx; hy = (p1y + q1y) / 2;
    }
  } else if (ah) {
    if ((q1x - p1x) * a.dx >= 0) { pts.push(q1x, p1y); hx = q1x; hy = p1y; }
    else { pts.push(p1x, q1y); hx = p1x; hy = q1y; }
  } else {
    if ((q1y - p1y) * a.dy >= 0) { pts.push(p1x, q1y); hx = p1x; hy = q1y; }
    else { pts.push(q1x, p1y); hx = q1x; hy = p1y; }
  }
  pts.push(q1x, q1y, b.x, b.y);
  // doppelte Punkte entfernen
  const out: number[] = [pts[0], pts[1]];
  for (let i = 2; i < pts.length; i += 2) {
    const x = pts[i], y = pts[i + 1];
    if (Math.abs(x - out[out.length - 2]) > 1e-6 || Math.abs(y - out[out.length - 1]) > 1e-6) out.push(x, y);
  }
  return { pts: out, axis, hx, hy };
}

export function polyLength(pts: number[]): number {
  let s = 0;
  for (let i = 2; i < pts.length; i += 2) s += Math.abs(pts[i] - pts[i - 2]) + Math.abs(pts[i + 1] - pts[i - 1]);
  return s;
}

export const snap = (v: number, step: number) => Math.round(v / step) * step;

/** Item, das an einem Anschluss ankommt bzw. herauskommt (Maschinen: k-ter Anschluss = k-tes Rezept-Item dieser Art). */
export function portItem(n: NodeEntity, port: number, out: boolean): string | undefined {
  if (n.kind === 'extractor' && out) return n.item;
  if (n.kind === 'generator' && !out) return n.item;
  if (n.kind !== 'machine' || !n.recipe) return undefined;
  const r = RECIPES[n.recipe];
  if (!r) return undefined;
  const ps = ports(n);
  const p = ps[port];
  if (!p) return undefined;
  // k-ter Anschluss dieser Art (Band/Rohr) entspricht dem k-ten Item dieser Art im Rezept
  let k = 0;
  for (let i = 0; i < port; i++) if (ps[i].out === out && ps[i].fluid === p.fluid) k++;
  const list = (out ? r.out : r.in).filter(([it]) => isFluid(it) === p.fluid);
  return list[k]?.[0];
}

/**
 * Mehrere Gebäude als Ganzes drehen (wie einen Bauplan im Spiel): Jede Position wird um die gemeinsame
 * Mitte gedreht und jedes Gebäude zusätzlich in sich. Bänder zwischen den Gebäuden drehen dadurch mit.
 * steps: 90°-Schritte im Uhrzeigersinn (3 = gegen den Uhrzeigersinn). grid: Raster der Drehmitte, damit
 * Gebäude auf ganzen Metern bzw. auf dem Fundament-Raster bleiben.
 */
export function rotateGroup(nodes: NodeEntity[], edges: EdgeEntity[], steps: number, grid = 1): { nodes: NodeEntity[]; edges: EdgeEntity[] } {
  const k = ((steps % 4) + 4) % 4;
  if (!k || !nodes.length) return { nodes: [], edges: [] };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) {
    const [w, h] = footprint(n);
    x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + w); y1 = Math.max(y1, n.y + h);
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  // Drehmitte so wählen, dass ganzzahlige (bzw. Raster-)Positionen ganzzahlig bleiben: x' = S − y − h, y' = D + x
  const S = Math.round((cx + cy) / grid) * grid, D = Math.round((cy - cx) / grid) * grid;
  const px = (S - D) / 2, py = (S + D) / 2;
  const clean = (v: number) => Math.round(v * 1e6) / 1e6;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // Verschiebung des Mittelabschnitts: bleibt bei senkrechtem, kehrt sich bei waagerechtem Abschnitt um
  const outE: EdgeEntity[] = [];
  for (const e of edges) {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b || !e.mid || e.fp === undefined || e.tp === undefined) continue;
    let axis = route(portPos(a, e.fp), portPos(b, e.tp), e.mid).axis;
    let mid = e.mid;
    for (let i = 0; i < k; i++) { if (axis === 'y') mid = -mid; axis = axis === 'x' ? 'y' : axis === 'y' ? 'x' : null; }
    if (mid !== e.mid) outE.push({ ...e, mid });
  }
  const outN = nodes.map((n) => {
    const [w, h] = footprint(n);
    let ox = n.x + w / 2 - px, oy = n.y + h / 2 - py;
    for (let i = 0; i < k; i++) [ox, oy] = [-oy, ox];
    const m: NodeEntity = n.kind === 'note' ? { ...n } : { ...n, rot: (rotOf(n) + k) % 4 };
    const [w2, h2] = footprint(m);
    m.x = clean(px + ox - w2 / 2); m.y = clean(py + oy - h2 / 2);
    return m;
  });
  return { nodes: outN, edges: outE };
}
