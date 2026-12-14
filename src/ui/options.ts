import { CRAFTABLE_ITEMS, ITEMS, RECIPES, BUILDINGS, itemName, recipeName, buildingName, itemColor, GENERATORS, EXTRACTORS, getLang } from '../game/data';
import type { Option } from './Picker';

const cache = new Map<string, Option[]>();
const key = (k: string) => k + getLang();

export function itemOptions(all = false): Option[] {
  const k = key('items' + all);
  if (!cache.has(k)) {
    const ids = all ? Object.keys(ITEMS).sort((a, b) => itemName(a).localeCompare(itemName(b))) : CRAFTABLE_ITEMS;
    cache.set(k, ids.map((id) => ({ value: id, label: itemName(id), sub: getLang() === 'de' && ITEMS[id].n !== ITEMS[id].de ? ITEMS[id].n : undefined, color: itemColor(id) })));
  }
  return cache.get(k)!;
}

export function recipeOptions(alts: Set<string>, current?: string): Option[] {
  return Object.entries(RECIPES)
    .filter(([id, r]) => !r.alt || alts.has(id) || id === current)
    .map(([id, r]) => ({ value: id, label: recipeName(id), sub: buildingName(r.b) + (r.alt && !alts.has(id) ? ' 🔒' : '') }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function generatorOptions(): Option[] {
  return GENERATORS.map((id) => ({ value: id, label: buildingName(id) }));
}
export function extractorOptions(): Option[] {
  return EXTRACTORS.map((id) => ({ value: id, label: buildingName(id) }));
}
export function resourceOptions(building: string): Option[] {
  return (BUILDINGS[building]?.res || []).map((id) => ({ value: id, label: itemName(id), color: itemColor(id) }));
}
export function fuelOptions(building: string): Option[] {
  return (BUILDINGS[building]?.fuel || []).map((id) => ({ value: id, label: itemName(id), color: itemColor(id) }));
}
