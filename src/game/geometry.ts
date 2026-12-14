import { BUILDINGS, RECIPES, isFluid } from './data';
import type { NodeEntity, NodeKind } from '../model/types';

/** Maße in Metern. Alle Positionen im Plan sind echte Spielmeter (1 Fundament = 8 m). */
export const SPLITTER = 'Desc_ConveyorAttachmentSplitter_C';
export const MERGER = 'Desc_ConveyorAttachmentMerger_C';
export const JUNCTION = 'Desc_PipelineJunction_Cross_C';
export const JUNCTION_T = 'Desc_PipelineJunction_T_C';
export const STORAGE = 'Desc_StorageContainerMk1_C';
export const TANK = 'Desc_PipeStorageTank_C';
export const AWESOME = 'Desc_ResourceSink_C';
export const PRESSURIZER = 'Desc_FrackingSmasher_C';

export const KIND_BUILDING: Partial<Record<NodeKind, string>> = {
  splitter: SPLITTER, merger: MERGER, pjunc: JUNCTION, psplit: JUNCTION, pmerge: JUNCTION,
  storage: STORAGE, tank: TANK, awesome: AWESOME, pressurizer: PRESSURIZER,
};

export const IO_SIZE: [number, number] = [4, 4];
export const NOTE_SIZE: [number, number] = [16, 10];

export function nodeBuilding(n: NodeEntity): string | undefined {
  if (n.kind === 'machine' && n.recipe) return RECIPES[n.recipe]?.b ?? n.building;
  return n.building ?? KIND_BUILDING[n.kind];
}

export const isVirtual = (n: NodeEntity) => n.kind === 'source' || n.kind === 'sink' || n.kind === 'note';
/**
 * Pipeline-Kreuzung: wie im Spiel kann jeder Anschluss Ein- oder Ausgang sein. 'psplit'/'pmerge' sind
 * ältere Daten (feste Richtung) und verhalten sich inzwischen genauso, nur mit ihrer alten Anschlussreihenfolge.
 */
export const isJunction = (n: { kind: NodeKind }) => n.kind === 'pjunc' || n.kind === 'psplit' || n.kind === 'pmerge';
export const isLogistic = (n: NodeEntity) =>
  n.kind === 'splitter' || n.kind === 'merger' || isJunction(n) || n.kind === 'storage' || n.kind === 'tank';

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
export interface PortDef { out: boolean; fluid: boolean; side: Side; t: number; bi?: boolean }

const portCache = new Map<string, PortDef[]>();
/**
 * Abweichende Lage der Anschlüsse wie im Spiel: Platz je Anschluss (Reihenfolge der Anschluss-Indizes
 * bleibt gleich, damit bestehende Verbindungen erhalten bleiben).
 */
const PORT_ORDER: Record<string, { in?: number[]; out?: number[] }> = {
  // Kohlegenerator: Band- und Wasseranschluss liegen im Spiel andersherum (Hinweis von Ben)
  Desc_GeneratorCoal_C: { in: [1, 0] },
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
 * Rechtwinklige Bandführung von Anschluss a zu Anschluss b.
 * mid verschiebt den mittleren Abschnitt (Griff zum Ziehen).
 */
export function route(a: PortPos, b: PortPos, mid = 0): Route {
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
