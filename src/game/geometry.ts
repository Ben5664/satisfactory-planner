import { BUILDINGS, RECIPES } from './data';
import type { NodeEntity } from '../model/types';

/** Abstand zwischen Maschinen innerhalb einer Gruppe (m) */
export const MACHINE_GAP = 2;
/** Innenabstand der Gruppenkarte (m) */
export const CARD_PAD = 1;
/** Größen virtueller Knoten in m */
export const IO_SIZE: [number, number] = [24, 12];
export const NOTE_SIZE: [number, number] = [24, 12];

export function nodeBuilding(n: NodeEntity): string | undefined {
  if (n.kind === 'machine') return n.recipe ? RECIPES[n.recipe]?.b : undefined;
  return n.building;
}

export const isVirtual = (n: NodeEntity) => n.kind === 'source' || n.kind === 'sink' || n.kind === 'note';

/** Grundfläche einer Maschine (Breite x Länge in m), berücksichtigt Drehung */
export function footprint(n: NodeEntity): [number, number] {
  const b = nodeBuilding(n);
  const def = b ? BUILDINGS[b] : undefined;
  if (!def) return [8, 8];
  return n.rot === 90 ? [def.l, def.w] : [def.w, def.l];
}

export function machineSlots(n: NodeEntity) {
  if (isVirtual(n)) return 1;
  return Math.max(1, Math.ceil(n.count || 1));
}

export function gridCols(n: NodeEntity) {
  const count = machineSlots(n);
  return Math.max(1, Math.min(count, n.cols || count));
}

/** Größe der ganzen Gruppe (Karte) in m */
export function nodeSize(n: NodeEntity): [number, number] {
  if (n.kind === 'note') return NOTE_SIZE;
  if (n.kind === 'source' || n.kind === 'sink') return IO_SIZE;
  const [w, l] = footprint(n);
  const count = machineSlots(n);
  const cols = gridCols(n);
  const rows = Math.ceil(count / cols);
  return [cols * w + (cols - 1) * MACHINE_GAP + 2 * CARD_PAD, rows * l + (rows - 1) * MACHINE_GAP + 2 * CARD_PAD];
}

/** Position der i-ten Maschine relativ zur Karte (m) */
export function machineOffset(i: number, fw: number, fl: number, cols: number): [number, number] {
  return [CARD_PAD + (i % cols) * (fw + MACHINE_GAP), CARD_PAD + Math.floor(i / cols) * (fl + MACHINE_GAP)];
}

export const snap = (v: number, step: number) => Math.round(v / step) * step;
