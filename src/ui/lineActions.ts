import { doc } from '../model/doc';
import { useUI } from '../state/ui';
import { LINE_COLORS, newLine } from '../game/layout';
import { RECIPES, itemName } from '../game/data';
import { t } from '../i18n';
import type { LineEntity } from '../model/types';

/** Ausgewählte Gebäude (keine Bänder) der Fabrik. */
export function selectedNodeIds(factoryId: string): string[] {
  const nodes = doc.nodes(factoryId);
  return [...useUI.getState().selection].filter((id) => nodes.has(id));
}

function freeColor() {
  const used = new Set(doc.lines().map((l) => l.color));
  return LINE_COLORS.find((c) => !used.has(c)) || LINE_COLORS[doc.lines().length % LINE_COLORS.length];
}

function guessName(factoryId: string, ids: string[]) {
  const nodes = doc.nodes(factoryId);
  for (const id of ids) {
    const n = nodes.get(id);
    if (n?.kind === 'sink' && n.item && n.label !== 'surplus') return itemName(n.item);
  }
  const m = ids.map((id) => nodes.get(id)).find((n) => n?.kind === 'machine' && n.recipe && RECIPES[n.recipe]);
  if (m) return itemName(RECIPES[m.recipe!].out[0][0]);
  // „Neue Linie 2“ usw., damit leere Linien unterscheidbar bleiben
  const names = new Set(doc.lines(factoryId).map((l) => l.name));
  let i = 1, name = t('newLine');
  while (names.has(name)) name = `${t('newLine')} ${++i}`;
  return name;
}

/** Neue Produktionslinie anlegen; die übergebenen Gebäude kommen hinein (darf leer sein). */
export function createLine(factoryId: string, ids: string[], name?: string): LineEntity {
  const nodes = doc.nodes(factoryId);
  const line = newLine(factoryId, name || guessName(factoryId, ids), freeColor());
  doc.batch(() => {
    doc.put(line);
    doc.commit(ids.map((id) => nodes.get(id)).filter(Boolean).map((n) => ({ t: 'put' as const, e: { ...n!, lineId: line.id } })));
  });
  return line;
}

/** Legt eine neue Produktionslinie aus den ausgewählten Gebäuden an. */
export function createLineFromSelection(factoryId: string, name?: string) {
  return createLine(factoryId, selectedNodeIds(factoryId), name);
}

/** Gebäude einer Linie zuordnen (lineId null = aus der Linie nehmen). */
export function assignLine(factoryId: string, ids: string[], lineId: string | null) {
  const nodes = doc.nodes(factoryId);
  doc.commit(ids.map((id) => nodes.get(id)).filter((n) => n && (n.lineId ?? null) !== lineId).map((n) => ({ t: 'put' as const, e: { ...n!, lineId } })));
}

/** Linie auflösen: die Gebäude bleiben stehen, gehören dann zu keiner Linie. */
export function dissolveLine(factoryId: string, lineId: string) {
  doc.batch(() => {
    const ids = [...doc.nodes(factoryId).values()].filter((n) => n.lineId === lineId).map((n) => n.id);
    assignLine(factoryId, ids, null);
    doc.del([lineId]);
  });
  if (useUI.getState().focusLine === lineId) useUI.getState().set({ focusLine: null });
}
