import { MAM } from './data';
import { stackOf } from './transport';

/**
 * Dimensionales Depot: Hochlader schicken Teile vom Band ins Depot, aus dem man überall baut. Tempo (je Hochlader) und
 * Platz (Stapel je Item, für alle Hochlader zusammen) hängen an der M.A.M.-Forschung. Ist ein Item voll, nimmt der
 * Hochlader davon nichts mehr an und das Band staut. Der Dauerzustand (sim.ts) rechnet mit dem Hochladen, solange noch
 * Platz ist; volllaufen kann das Depot im Zeitablauf (live.ts).
 */
export interface DepotSpec {
  /** Hochladen je Hochlader und Minute */
  rate: number;
  /** Stapel je Item */
  stacks: number;
}

/** Ohne Ausbau-Forschung */
export const DEPOT_BASE: DepotSpec = { rate: 15, stacks: 1 };

export function depotSpec(research: string[] | undefined): DepotSpec {
  const s = { ...DEPOT_BASE }, on = new Set(research);
  for (const m of MAM) if (m.depot && on.has(m.id)) {
    s.rate = Math.max(s.rate, m.depot.rate ?? 0);
    s.stacks = Math.max(s.stacks, m.depot.stacks ?? 0);
  }
  return s;
}

/** Platz im Depot für ein Item in Stück */
export const depotCap = (spec: DepotSpec, item: string) => spec.stacks * stackOf(item);
