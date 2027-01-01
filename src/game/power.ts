import { BUILDINGS, ITEMS, RECIPES, GENERATORS, CRAFTABLE_ITEMS, buildingName, itemName, recipeName, buildingUnlocked, getLang, ALL_MILESTONES, type Milestones, type RecipeDef } from './data';

/**
 * Strom als Planungsziel: Jede Kombination aus Generator und Brennstoff wird für den Planer zu einem
 * Pseudo-Rezept, das Brennstoff (und Wasser) verbraucht und „Strom“ in MW herstellt – so kann die
 * Optimierung Generatoren samt Brennstoff- und Wasserversorgung planen, wie jede andere Produktion.
 */
export const POWER_PREFIX = '__power:';
export const GEN_PREFIX = 'gen:';
export const WATER = 'Desc_Water_C';
export const POWER_COLOR = '#ffd35c';

export const isPowerItem = (id?: string): boolean => !!id && id.startsWith(POWER_PREFIX);
export const isGenRecipe = (id?: string): boolean => !!id && id.startsWith(GEN_PREFIX);
export const powerItem = (building: string, fuel: string) => `${POWER_PREFIX}${building}:${fuel}`;
export const genRecipeId = (building: string, fuel: string) => `${GEN_PREFIX}${building}:${fuel}`;

function parse(id: string, prefix: string): { building: string; fuel: string } {
  const [building, fuel] = id.slice(prefix.length).split(':');
  return { building, fuel };
}
export const parsePowerItem = (id: string) => parse(id, POWER_PREFIX);
export const parseGenRecipe = (id: string) => parse(id, GEN_PREFIX);
/** Pseudo-Rezept, das ein Strom-Ziel herstellt. */
export const genRecipeFor = (power: string) => { const p = parsePowerItem(power); return genRecipeId(p.building, p.fuel); };

const cache = new Map<string, RecipeDef | null>();
/** Generator als Rezept: Mengen pro Minute bei 100 %, Ausgang 0 ist der Strom in MW. */
export function genRecipe(id: string): RecipeDef | undefined {
  if (!isGenRecipe(id)) return undefined;
  if (cache.has(id)) return cache.get(id) ?? undefined;
  const { building, fuel } = parseGenRecipe(id);
  const b = BUILDINGS[building];
  const e = ITEMS[fuel]?.e;
  let r: RecipeDef | null = null;
  if (b?.gen && b.fuel?.includes(fuel) && e) {
    const fuelPm = (b.gen * 60) / e;
    const ins: [string, number][] = [[fuel, fuelPm]];
    if (b.water) ins.push([WATER, (b.gen * b.water * 60) / 1000]);
    const outs: [string, number][] = [[powerItem(building, fuel), b.gen]];
    const waste = b.waste?.[fuel];
    if (waste) outs.push([waste[0], fuelPm * waste[1]]);
    r = { n: `Power (${ITEMS[fuel].n})`, de: `Strom (${ITEMS[fuel].de})`, alt: false, t: 60, in: ins, out: outs, b: building, u: b.u };
  }
  cache.set(id, r);
  return r ?? undefined;
}

/** Rezept oder Generator-Pseudo-Rezept. */
export const recipeDef = (id: string): RecipeDef | undefined => RECIPES[id] ?? genRecipe(id);
export const planRecipeName = (id: string) => {
  const g = genRecipe(id);
  return g ? (getLang() === 'de' ? g.de : g.n) : recipeName(id);
};

/** Anzeigename eines Ziels: Item oder „Strom · Generator (Brennstoff)“. */
export function targetName(id: string): string {
  if (!isPowerItem(id)) return itemName(id);
  const { building, fuel } = parsePowerItem(id);
  return `${getLang() === 'de' ? 'Strom' : 'Power'} · ${buildingName(building)} (${itemName(fuel)})`;
}

/** Alle Generator/Brennstoff-Kombinationen, die mit diesen Meilensteinen gebaut werden können. */
export function powerTargets(ms: Milestones = ALL_MILESTONES): { id: string; building: string; fuel: string; recipe: RecipeDef }[] {
  const res: { id: string; building: string; fuel: string; recipe: RecipeDef }[] = [];
  for (const b of GENERATORS) {
    if (!buildingUnlocked(b, ms)) continue;
    for (const fuel of BUILDINGS[b].fuel || []) {
      if (!CRAFTABLE_ITEMS.includes(fuel)) continue; // z. B. Blätter und Holz: nur von Hand sammelbar
      const recipe = genRecipe(genRecipeId(b, fuel));
      if (recipe) res.push({ id: powerItem(b, fuel), building: b, fuel, recipe });
    }
  }
  return res;
}
