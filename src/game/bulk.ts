import { nodeBuilding, splitRule, SMART_SPLITTER } from './geometry';
import { hasMode } from './transport';
import { BUILDINGS } from './data';
import type { Doc } from '../model/doc';
import type { NodeEntity, SplitRule } from '../model/types';

/** Gleiche Gebäude einer Auswahl, die sich gemeinsam bearbeiten lassen */
export interface NodeGroup {
  key: string;
  kind: NodeEntity['kind'];
  building?: string;
  nodes: NodeEntity[];
  /** Hat Einstellungen, die über Linie und Höhe hinausgehen */
  editable: boolean;
}

const groupKey = (kind: string, building?: string) => `${kind}:${building || ''}`;
export const extractorKey = (building: string) => groupKey('extractor', building);

function editable(n: NodeEntity, building?: string): boolean {
  switch (n.kind) {
    case 'machine': case 'extractor': case 'generator': case 'pressurizer':
    case 'source': case 'sink': case 'valve': case 'storage': case 'tank': return true;
    case 'splitter': return building === SMART_SPLITTER;
    case 'station': return hasMode(n);
    default: return false;
  }
}

/** Auswahl nach Gebäudeart zusammenfassen, häufigste zuerst (Maschinen unabhängig vom Rezept) */
export function groupNodes(nodes: Iterable<NodeEntity>): NodeGroup[] {
  const m = new Map<string, NodeGroup>();
  for (const n of nodes) {
    const building = nodeBuilding(n);
    const key = groupKey(n.kind, building);
    const g = m.get(key);
    if (g) g.nodes.push(n); else m.set(key, { key, kind: n.kind, building, nodes: [n], editable: editable(n, building) });
  }
  return [...m.values()].sort((a, b) => b.nodes.length - a.nodes.length || a.key.localeCompare(b.key));
}

/** Gemeinsamer Wert aller Gebäude; mixed = die Werte unterscheiden sich */
export function common<T>(nodes: NodeEntity[], get: (n: NodeEntity) => T): { mixed: boolean; value: T | undefined } {
  const value = get(nodes[0]);
  return nodes.every((n) => get(n) === value) ? { mixed: false, value } : { mixed: true, value: undefined };
}

/** Wie oft jeder Wert vorkommt, häufigster zuerst */
export function tally<T>(nodes: NodeEntity[], get: (n: NodeEntity) => T): [T, number][] {
  const m = new Map<T, number>();
  for (const n of nodes) { const v = get(n); m.set(v, (m.get(v) || 0) + 1); }
  return [...m].sort((a, b) => b[1] - a[1]);
}

export type NodePatch = Partial<NodeEntity> | ((n: NodeEntity) => Partial<NodeEntity>);

/**
 * Änderung auf mehrere Gebäude anwenden, als ein Schritt für Rückgängig. Geht vom aktuellen Stand im Dokument aus,
 * damit gleichzeitige Änderungen anderer (z. B. Verschieben) erhalten bleiben.
 */
export function patchNodes(doc: Doc, nodes: NodeEntity[], patch: NodePatch) {
  doc.commit(nodes.map((n) => doc.get<NodeEntity>(n.id)).filter((n): n is NodeEntity => !!n)
    .map((n) => ({ t: 'put' as const, e: { ...n, ...(typeof patch === 'function' ? patch(n) : patch) } })));
}

/** Regel eines Ausgangs am Intelligenten Splitter setzen; die anderen Ausgänge bleiben, wie sie sind */
export const withRule = (port: 1 | 2 | 3, rule: SplitRule) => (n: NodeEntity): Partial<NodeEntity> =>
  ({ rules: ([1, 2, 3] as const).map((q) => (q === port ? rule : splitRule(n, q))) });

/** Abbaugebäude wechseln; der Rohstoff bleibt, wenn das neue Gebäude ihn fördern kann */
export const withExtractor = (building: string) => (n: NodeEntity): Partial<NodeEntity> =>
  ({ building, item: BUILDINGS[building].res?.includes(n.item!) ? n.item : BUILDINGS[building].res?.[0] });
