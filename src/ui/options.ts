import { CRAFTABLE_ITEMS, ITEMS, RECIPES, BUILDINGS, itemName, recipeName, buildingName, itemColor, EXTRACTORS, getLang, recipeUnlocked, buildingUnlocked, RESOURCES, ALL_MILESTONES, MILESTONE, milestoneName, GENERATORS, type Milestones, type RecipeDef } from '../game/data';
import type { Option } from './Picker';
import { powerTargets, POWER_COLOR, WATER } from '../game/power';
import { t } from '../i18n';

/** „Meilenstein Ölaufbereitung (Stufe 5)“ */
export const needText = (id: string) => `${t('milestone')} ${milestoneName(id)} (${t('tier')} ${MILESTONE[id].tier})`;

const cache = new Map<string, Option[]>();
const key = (k: string) => k + getLang();

export function itemOptions(all = false): Option[] {
  const k = key('items' + all);
  if (!cache.has(k)) {
    const ids = all ? Object.keys(ITEMS).sort((a, b) => itemName(a).localeCompare(itemName(b))) : CRAFTABLE_ITEMS;
    cache.set(k, ids.map((id) => ({ value: id, label: itemName(id), sub: getLang() === 'de' && ITEMS[id].n !== ITEMS[id].de ? ITEMS[id].n : undefined, color: itemColor(id), icon: id })));
  }
  return cache.get(k)!;
}

/** Ziele im Planer: zuerst Strom (je Generator und Brennstoff), dann alle herstellbaren Items. */
export function targetOptions(ms: Milestones = ALL_MILESTONES): Option[] {
  const k = key('targets' + GENERATORS.filter((b) => buildingUnlocked(b, ms)).join());
  if (!cache.has(k)) {
    // kurz, damit die Liste in die Spalte passt; Suche nach „Strom“ trifft die Unterzeile
    const power: Option[] = powerTargets(ms).map((p) => ({
      value: p.id, label: `⚡ ${buildingName(p.building)} (${itemName(p.fuel)})`, color: POWER_COLOR, icon: p.building,
      sub: `${t('power')} · ${p.recipe.out[0][1]} MW`,
    }));
    cache.set(k, [...power, ...itemOptions()]);
  }
  return cache.get(k)!;
}

/** Alle Rezepte (für das Kontextmenü), gesperrte ausgeblendet. */
export function recipeOptions(alts: Set<string>, ms: Milestones, current?: string): Option[] {
  return Object.entries(RECIPES)
    .filter(([id]) => recipeUnlocked(id, ms, alts) || id === current)
    .map(([id, r]) => ({ value: id, label: recipeName(id), sub: buildingName(r.b) + (r.alt ? ' · Alt' : ''), color: itemColor(r.out[0][0]), icon: r.out[0][0] }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

const recipeOption = (id: string, r: RecipeDef): Option => ({
  value: id, label: recipeName(id), color: itemColor(r.out[0][0]), icon: r.out[0][0],
  sub: (r.alt ? 'Alt · ' : '') + r.in.map(([it, a]) => `${+(a * 60 / r.t).toFixed(2)} ${itemName(it)}`).join(' + ') + ' → ' + r.out.map(([it, a]) => `${+(a * 60 / r.t).toFixed(2)} ${itemName(it)}`).join(' + '),
});

/** Auswahl aus bestimmten Rezepten in der übergebenen Reihenfolge */
export const recipeListOptions = (ids: string[]): Option[] => ids.map((id) => recipeOption(id, RECIPES[id]));

/** Rezepte, die ein bestimmtes Gebäude verarbeiten kann – wie die Rezeptauswahl im Spiel. */
export function buildingRecipeOptions(building: string, alts: Set<string>, ms: Milestones, current?: string): Option[] {
  return Object.entries(RECIPES)
    .filter(([id, r]) => (!building || r.b === building) && (recipeUnlocked(id, ms, alts) || id === current))
    .map(([id, r]) => recipeOption(id, r))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function extractorOptions(ms: Milestones): Option[] {
  return EXTRACTORS.filter((id) => buildingUnlocked(id, ms)).map((id) => ({ value: id, label: buildingName(id), icon: id }));
}
export function resourceOptions(building: string): Option[] {
  return (BUILDINGS[building]?.res || []).map((id) => ({ value: id, label: itemName(id), color: itemColor(id), icon: id }));
}
/** Rohstoffe, für die man im Planer Vorkommen angeben kann (Wasser gibt es überall) */
export function nodeOptions(ms: Milestones = ALL_MILESTONES): Option[] {
  return RESOURCES.filter((id) => id !== WATER && EXTRACTORS.some((b) => BUILDINGS[b].res?.includes(id) && buildingUnlocked(b, ms)))
    .map((id) => ({ value: id, label: itemName(id), color: itemColor(id), icon: id }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
export function fuelOptions(building: string): Option[] {
  return (BUILDINGS[building]?.fuel || []).map((id) => ({ value: id, label: itemName(id), color: itemColor(id), icon: id }));
}
