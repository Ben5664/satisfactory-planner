import type { Doc } from './doc';
import type { FactoryEntity } from './types';

/** Platz im Gesamtplan für Fabriken, die dort noch nie verschoben wurden (Raster nach Listenplatz). */
export const defaultBoxPos = (i: number) => ({ x: 40 + (i % 4) * 360, y: 40 + Math.floor(i / 4) * 260 });

/**
 * Setzt eine Fabrik in der Liste an Platz `to` (gezählt ohne sie selbst), als ein Rückgängig-Schritt.
 * Normalerweise ändert sich nur `order` dieser Fabrik (Wert zwischen den neuen Nachbarn), damit gleichzeitige
 * Änderungen anderer nicht überschrieben werden. Kästen ohne feste Position bleiben im Gesamtplan, wo sie sind.
 */
export function moveFactory(doc: Doc, id: string, to: number) {
  const all = doc.factories();
  const from = all.findIndex((f) => f.id === id);
  if (from < 0 || doc.readOnly) return;
  const next = all.filter((f) => f.id !== id);
  to = Math.max(0, Math.min(next.length, to));
  if (to === from) return;
  const prevO = next[to - 1]?.order ?? 0, nextO = next[to]?.order ?? 0;
  next.splice(to, 0, all[from]);

  const changed = new Map<string, Partial<FactoryEntity>>();
  const order = to === 0 ? nextO - 1000 : to === next.length - 1 ? prevO + 1000 : (prevO + nextO) / 2;
  if (to === 0 || to === next.length - 1 || (order > prevO && order < nextO)) changed.set(id, { order });
  // Kein Platz zwischen den Nachbarn (gleiche oder fehlende Werte): alle neu nummerieren, neue Fabriken landen weiter hinten
  else next.forEach((f, i) => changed.set(f.id, { order: i + 1 }));

  all.forEach((f, i) => {
    if (f.gx !== undefined && f.gy !== undefined) return;
    const p = defaultBoxPos(i);
    changed.set(f.id, { ...changed.get(f.id), gx: f.gx ?? p.x, gy: f.gy ?? p.y });
  });
  doc.commit(all.filter((f) => changed.has(f.id)).map((f) => ({ t: 'put', e: { ...f, ...changed.get(f.id) } })));
}
