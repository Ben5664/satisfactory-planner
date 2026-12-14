import { doc } from '../model/doc';
import { useUI } from '../state/ui';
import { LINE_COLORS, newLine } from '../game/layout';
import { RECIPES, itemName } from '../game/data';
import { t } from '../i18n';

/** Legt eine neue Produktionslinie aus den ausgewählten Knoten an. */
export function createLineFromSelection(factoryId: string, name?: string) {
  const sel = [...useUI.getState().selection];
  const nodes = doc.nodes(factoryId);
  const used = new Set(doc.lines().map((l) => l.color));
  const color = LINE_COLORS.find((c) => !used.has(c)) || LINE_COLORS[doc.lines().length % LINE_COLORS.length];
  // Name aus dem Endprodukt ableiten
  let guess = name;
  if (!guess) {
    for (const id of sel) {
      const n = nodes.get(id);
      if (n?.kind === 'sink' && n.item && n.label !== 'surplus') { guess = itemName(n.item); break; }
    }
    if (!guess) {
      const m = sel.map((id) => nodes.get(id)).find((n) => n?.kind === 'machine' && n.recipe);
      if (m) guess = itemName(RECIPES[m.recipe!].out[0][0]);
    }
  }
  const line = newLine(factoryId, guess || t('newLine'), color);
  doc.batch(() => {
    doc.put(line);
    doc.commit(sel.map((id) => nodes.get(id)).filter(Boolean).map((n) => ({ t: 'put' as const, e: { ...n!, lineId: line.id } })));
  });
  return line;
}
