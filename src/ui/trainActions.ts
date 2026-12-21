import { doc } from '../model/doc';
import type { FactoryEntity, NodeEntity, RouteEntity } from '../model/types';
import { factoryDocks, platformStation } from '../game/calc';
import { TRAIN_STATION, EMPTY_PLATFORM, dockSnap, isPlatform } from '../game/transport';

/** Bahnhof, an den eine lose Plattform gehört: bisherige Zuordnung, sonst der nächstgelegene */
export function targetStation(n: NodeEntity): NodeEntity | undefined {
  const nodes = doc.nodes(n.factoryId);
  const st = platformStation(doc, n).station;
  if (st) return nodes.get(st);
  let best: NodeEntity | undefined, bd = Infinity;
  for (const m of nodes.values()) {
    if (m.kind !== 'station' || m.building !== TRAIN_STATION) continue;
    const d = Math.hypot(m.x - n.x, m.y - n.y);
    if (d < bd) { bd = d; best = m; }
  }
  return best;
}

/** Position, an der die Plattform am Ende ihres Zughalts andockt (gleiche Drehung/Höhe wie der Bahnhof) */
export function dockPosition(n: NodeEntity): Partial<NodeEntity> | null {
  const st = targetStation(n);
  if (!st) return null;
  const halt = factoryDocks(doc, n.factoryId).halts.get(st.id);
  const parts = [st, ...(halt?.platforms || [])];
  const probe: NodeEntity = { ...n, rot: st.rot, h: st.h };
  // nächste freie Stelle am Zughalt, egal wie weit weg
  const p = dockSnap(probe, parts, Infinity);
  return p ? { x: p.x, y: p.y, rot: st.rot, h: st.h } : null;
}

export function dockPlatform(n: NodeEntity) {
  const p = dockPosition(n);
  if (p) doc.patch<NodeEntity>(n.id, p);
  return !!p;
}

export interface StopInfo {
  route: RouteEntity;
  /** 1-basiert */
  idx: number;
  total: number;
  /** vorheriger / nächster Halt (Fabrikname) – die Route fährt im Kreis */
  prev?: string;
  next?: string;
}

/** Halteort einer Station: Plattformen halten über ihren Bahnhof */
export function haltNode(n: NodeEntity): NodeEntity | undefined {
  if (isPlatform(n)) { const st = platformStation(doc, n).station; return st ? doc.nodes(n.factoryId).get(st) : undefined; }
  return n.kind === 'station' && n.building !== EMPTY_PLATFORM ? n : undefined;
}

/** Routen, die an dieser Station (bzw. ihrem Bahnhof) halten, mit Haltnummer und Richtung */
export function stopsAt(n: NodeEntity): StopInfo[] {
  const h = haltNode(n);
  if (!h) return [];
  const out: StopInfo[] = [];
  const fname = (id: string) => doc.get<FactoryEntity>(id)?.name || '?';
  for (const r of doc.routes()) {
    r.stops.forEach((s, i) => {
      if (s.factoryId !== h.factoryId || s.node !== h.id) return;
      const N = r.stops.length;
      out.push({
        route: r, idx: i + 1, total: N,
        prev: N > 1 ? fname(r.stops[(i - 1 + N) % N].factoryId) : undefined,
        next: N > 1 ? fname(r.stops[(i + 1) % N].factoryId) : undefined,
      });
    });
  }
  return out;
}
