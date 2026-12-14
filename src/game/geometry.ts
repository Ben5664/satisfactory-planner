import { BUILDINGS, RECIPES } from './data';
import type { NodeEntity } from '../model/types';

/** Abstand zwischen Maschinen innerhalb einer Gruppe (m) */
export const MACHINE_GAP = 2;
/** Größe virtueller Knoten (Quelle, Senke, Notiz) in m */
export const VIRTUAL_SIZE = 8;

export function nodeBuilding(n: NodeEntity): string | undefined {
  if (n.kind === 'machine') return n.recipe ? RECIPES[n.recipe]?.b : undefined;
  return n.building;
}

/** Grundfläche einer Maschine (Breite x Länge in m), berücksichtigt Drehung */
export function footprint(n: NodeEntity): [number, number] {
  const b = nodeBuilding(n);
  const def = b ? BUILDINGS[b] : undefined;
  if (!def || n.kind === 'source' || n.kind === 'sink' || n.kind === 'note') return [VIRTUAL_SIZE, VIRTUAL_SIZE];
  return n.rot === 90 ? [def.l, def.w] : [def.w, def.l];
}

export function machineSlots(n: NodeEntity) {
  if (n.kind === 'source' || n.kind === 'sink' || n.kind === 'note') return 1;
  return Math.max(1, Math.ceil(n.count || 1));
}

/** Größe der ganzen Gruppe in m */
export function nodeSize(n: NodeEntity): [number, number] {
  const [w, l] = footprint(n);
  const count = machineSlots(n);
  const cols = Math.max(1, Math.min(count, n.cols || count));
  const rows = Math.ceil(count / cols);
  return [cols * w + (cols - 1) * MACHINE_GAP, rows * l + (rows - 1) * MACHINE_GAP];
}

export const snap = (v: number, step: number) => Math.round(v / step) * step;
