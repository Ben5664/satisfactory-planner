import solver from 'javascript-lp-solver';
import { GAME, ITEMS, RECIPES, RESOURCES, MAM_RECIPE, recipeUnlocked, buildingUnlocked, itemName, type RecipeDef } from './data';
import { isPowerItem, genRecipe, genRecipeFor, parsePowerItem } from './power';

export interface PlanRequest {
  targets: { item: string; rate: number }[];
  /** Bereits verfügbare Items (z. B. von anderen Linien) */
  inputs: { item: string; rate: number }[];
  /** Erlaubte Alternativrezepte */
  alts: Set<string>;
  /** Ausgeschlossene Rezepte */
  blocked?: Set<string>;
  /** Optimierungsziel */
  objective: 'resources' | 'power' | 'buildings';
  /** Rohstoffe, die nicht abgebaut werden dürfen (nur über inputs) */
  noMining?: Set<string>;
  /** Höchste freigeschaltete Meilensteinstufe (Gebäude und Standardrezepte darüber sind gesperrt) */
  tier?: number;
}

export interface PlanResult {
  ok: boolean;
  message?: string;
  recipes: { recipe: string; machines: number }[];
  mined: Record<string, number>;
  inputsUsed: Record<string, number>;
  surplus: Record<string, number>;
}

export function solvePlan(req: PlanRequest): PlanResult {
  const variables: Record<string, Record<string, number>> = {};
  const constraints: Record<string, { min?: number; max?: number }> = {};
  const targetMap: Record<string, number> = {};
  for (const t of req.targets) if (t.item && t.rate > 0) targetMap[t.item] = (targetMap[t.item] || 0) + t.rate;
  if (!Object.keys(targetMap).length) return { ok: false, message: 'Kein Ziel angegeben', recipes: [], mined: {}, inputsUsed: {}, surplus: {} };

  const items = new Set<string>(Object.keys(targetMap));
  const addRecipe = (id: string, r: RecipeDef) => {
    const v: Record<string, number> = {};
    const cpm = 60 / r.t;
    for (const [it, a] of r.in) { v['i_' + it] = (v['i_' + it] || 0) - a * cpm; items.add(it); }
    for (const [it, a] of r.out) { v['i_' + it] = (v['i_' + it] || 0) + a * cpm; items.add(it); }
    const power = r.vp ? (r.vp[0] + r.vp[1]) / 2 : GAME.buildings[r.b]?.p || 1;
    v.cost = req.objective === 'power' ? power * 0.01 : req.objective === 'buildings' ? 1 : 1e-4;
    variables['r_' + id] = v;
  };
  for (const [id, r] of Object.entries(RECIPES)) {
    if (r.alt && !MAM_RECIPE[id] && !req.alts.has(id)) continue;
    if (req.blocked?.has(id)) continue;
    if (req.tier !== undefined && !recipeUnlocked(id, req.tier, req.alts)) continue;
    addRecipe(id, r);
  }
  // Strom als Ziel: der gewählte Generator mit seinem Brennstoff (und Wasser) als Rezept
  for (const it of Object.keys(targetMap)) {
    if (!isPowerItem(it)) continue;
    const id = genRecipeFor(it);
    const r = genRecipe(id);
    if (!r) return { ok: false, message: 'Unbekannter Generator oder Brennstoff', recipes: [], mined: {}, inputsUsed: {}, surplus: {} };
    if (req.tier !== undefined && !buildingUnlocked(r.b, req.tier)) return { ok: false, message: 'Dieser Generator ist auf der gewählten Meilensteinstufe noch nicht freigeschaltet.', recipes: [], mined: {}, inputsUsed: {}, surplus: {} };
    addRecipe(id, r);
  }
  for (const res of RESOURCES) {
    if (req.noMining?.has(res)) continue;
    const lim = GAME.limits[res] || 1000;
    const weight = res === 'Desc_Water_C' ? 1e-4 : 100 / lim;
    variables['m_' + res] = {
      ['i_' + res]: 1,
      ['cap_m_' + res]: 1,
      cost: req.objective === 'resources' ? weight : weight * 0.01,
    };
    if (res !== 'Desc_Water_C') constraints['cap_m_' + res] = { max: lim };
    items.add(res);
  }
  for (const inp of req.inputs) {
    if (!inp.item || !(inp.rate > 0)) continue;
    const k = 'x_' + inp.item;
    variables[k] = { ['i_' + inp.item]: 1, ['cap_' + k]: 1, cost: -1e-6 };
    constraints['cap_' + k] = { max: inp.rate };
    items.add(inp.item);
  }
  for (const it of items) constraints['i_' + it] = { min: targetMap[it] || 0 };

  const model = { optimize: 'cost', opType: 'min', constraints, variables };
  const sol = solver.Solve(model) as Record<string, number> & { feasible: boolean; result: number };
  if (!sol.feasible) {
    // Häufigster Grund: für ein Ziel (bzw. den Brennstoff eines Generators) ist gar kein Rezept freigeschaltet
    const missing = Object.keys(targetMap).map((it) => (isPowerItem(it) ? parsePowerItem(it).fuel : it))
      .filter((it) => !RESOURCES.includes(it) && !req.inputs.some((x) => x.item === it && x.rate > 0) && !Object.keys(variables).some((k) => k.startsWith('r_') && (variables[k]['i_' + it] || 0) > 0));
    const hint = missing.length ? ` Kein freigeschaltetes Rezept für: ${missing.map(itemName).join(', ')} (evtl. Alternativrezept nötig).` : '';
    return { ok: false, message: 'Mit den freigeschalteten Rezepten und Eingängen nicht herstellbar.' + hint, recipes: [], mined: {}, inputsUsed: {}, surplus: {} };
  }
  const out: PlanResult = { ok: true, recipes: [], mined: {}, inputsUsed: {}, surplus: {} };
  const net: Record<string, number> = {};
  for (const [k, val] of Object.entries(sol)) {
    if (typeof val !== 'number' || val < 1e-7) continue;
    const vars = variables[k];
    if (!vars) continue;
    for (const [c, coef] of Object.entries(vars)) if (c.startsWith('i_')) net[c.slice(2)] = (net[c.slice(2)] || 0) + coef * val;
    if (k.startsWith('r_')) out.recipes.push({ recipe: k.slice(2), machines: val });
    else if (k.startsWith('m_')) out.mined[k.slice(2)] = val;
    else if (k.startsWith('x_')) out.inputsUsed[k.slice(2)] = val;
  }
  for (const [it, v] of Object.entries(net)) {
    const s = v - (targetMap[it] || 0);
    if (s > 1e-4 && ITEMS[it]) out.surplus[it] = s;
  }
  return out;
}
