import type { EdgeEntity, NodeEntity, TemplateEntity } from '../model/types';
import { uid } from '../model/types';
import { footprint, nodeBuilding, rotateGroup } from './geometry';
import { RECIPES } from './data';

export interface Pack { nodes: NodeEntity[]; edges: EdgeEntity[] }

/** Umriss in Metern */
export function packBox(nodes: Iterable<NodeEntity>) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) { const [w, h] = footprint(n); x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + w); y1 = Math.max(y1, n.y + h); }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

/** Auswahl als Vorlage: links oben bei 0/0, ohne Linie und Baufortschritt */
export function makeTemplate(name: string, p: Pack): TemplateEntity {
  const b = packBox(p.nodes), ground = Math.min(...p.nodes.map((n) => n.h || 0));
  const nodes = p.nodes.map((n): NodeEntity => ({ ...n, v: 0, by: undefined, factoryId: '', x: n.x - b.x0, y: n.y - b.y0, h: (n.h || 0) - ground || undefined, lineId: undefined, built: undefined }));
  const edges = p.edges.map((e): EdgeEntity => ({ ...e, v: 0, by: undefined, factoryId: '', built: undefined }));
  // Symbol: das Produkt der letzten Fertigung, sonst das häufigste Gebäude
  const made = nodes.filter((n) => n.recipe).sort((a, c) => a.x - c.x).pop();
  return { id: uid(), type: 'template', v: 0, name, icon: (made && RECIPES[made.recipe!]?.out[0][0]) || nodeBuilding(nodes[0]), nodes, edges };
}

/** Vorlage gedreht, links oben wieder bei 0/0 */
export function turned(t: Pack, rot: number, grid = 1): Pack {
  if (!rot) return t;
  const r = rotateGroup(t.nodes, t.edges, rot, grid), b = packBox(r.nodes);
  const changed = new Map(r.edges.map((e) => [e.id, e]));
  return { nodes: r.nodes.map((n) => ({ ...n, x: n.x - b.x0, y: n.y - b.y0 })), edges: t.edges.map((e) => changed.get(e.id) || e) };
}

/** Kopie mit neuen IDs für eine Fabrik; Plattformen zeigen auf den mitkopierten Bahnhof. Kopien sind noch nicht gebaut. */
export function copyInto(p: Pack, factoryId: string, dx: number, dy: number, dh = 0, lineId?: (n: NodeEntity) => string | null | undefined): Pack {
  const map = new Map(p.nodes.map((n) => [n.id, uid()]));
  return {
    nodes: p.nodes.map((n) => ({
      ...n, id: map.get(n.id)!, factoryId, x: n.x + dx, y: n.y + dy, h: (n.h || 0) + dh || undefined, built: undefined,
      lineId: lineId ? lineId(n) : n.lineId, ...(n.station ? { station: map.get(n.station) ?? (n.factoryId === factoryId ? n.station : undefined) } : {}),
    })),
    edges: p.edges.map((e) => ({ ...e, id: uid(), factoryId, from: map.get(e.from)!, to: map.get(e.to)!, built: undefined })),
  };
}
