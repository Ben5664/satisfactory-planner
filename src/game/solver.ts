import solver from 'javascript-lp-solver';
import { GAME, ITEMS, RECIPES, PRODUCERS, RESOURCES, MAM_RECIPE, recipeUnlocked, buildingUnlocked, itemName, fmt, type RecipeDef } from './data';
import { isPowerItem, genRecipe, genRecipeFor, parsePowerItem, targetName, WATER } from './power';

export interface PlanTarget {
  item: string;
  /** Feste Menge pro Minute – oder bei max das Verhältnis (Gewicht) zu anderen Maximierungszielen */
  rate: number;
  /** So viel wie möglich herstellen (begrenzt durch die Inputs) */
  max?: boolean;
}

export interface PlanInput {
  item: string;
  rate: number;
  /** Darf zusätzlich in der Fabrik hergestellt bzw. abgebaut werden. Standard: ja, außer beim Maximieren. */
  own?: boolean;
}

export interface PlanRequest {
  targets: PlanTarget[];
  /** Bereits verfügbare Items (z. B. von anderen Linien) */
  inputs: PlanInput[];
  /** Erlaubte Alternativrezepte */
  alts: Set<string>;
  /** Ausgeschlossene Rezepte */
  blocked?: Set<string>;
  /**
   * Von Hand gewähltes Rezept je Hauptprodukt: andere Rezepte mit diesem Hauptprodukt entfallen (Nebenprodukte bleiben).
   * Der übrige Plan behält möglichst seine Rezepte.
   */
  chosen?: Record<string, string>;
  /** Optimierungsziel */
  objective: 'resources' | 'power' | 'buildings';
  /** Rohstoffe, die nicht abgebaut werden dürfen (nur über inputs) */
  noMining?: Set<string>;
  /** Höchste freigeschaltete Meilensteinstufe (Gebäude und Standardrezepte darüber sind gesperrt) */
  tier?: number;
  /**
   * Inputs sind knapp: möglichst wenig davon verbrauchen (statt sie bevorzugt zu nutzen).
   * Mit soft darf die angegebene Menge überschritten werden; das Zuviel steht in inputsExtra.
   */
  scarce?: boolean;
  soft?: boolean;
  /**
   * Fördermenge der vorhandenen Vorkommen je Rohstoff (pro Minute). Ist sie angegeben, wird nur daraus
   * abgebaut – außer Wasser, das es überall gibt, und mit mineOthers auch Rohstoffen ohne Angabe.
   */
  nodes?: Record<string, number>;
  mineOthers?: boolean;
}

export interface PlanResult {
  ok: boolean;
  message?: string;
  recipes: { recipe: string; machines: number }[];
  mined: Record<string, number>;
  inputsUsed: Record<string, number>;
  surplus: Record<string, number>;
  /** Nur bei soft: so viel mehr als angegeben wäre nötig */
  inputsExtra?: Record<string, number>;
  /** Nur bei soft: so viel mehr als die Vorkommen hergeben wäre nötig (in mined enthalten) */
  minedExtra?: Record<string, number>;
  /** Tatsächlich geplante Zielmengen (bei Maximieren das Ergebnis) */
  targets?: { item: string; rate: number }[];
  /** Maximieren: Faktor T (Zielmenge = Gewicht × T) und was die Menge begrenzt */
  maxT?: number;
  limitedBy?: { item: string; kind: 'input' | 'world' | 'node' }[];
}

const fail = (message: string): PlanResult => ({ ok: false, message, recipes: [], mined: {}, inputsUsed: {}, surplus: {} });

/** Darf ein Input zusätzlich selbst hergestellt werden? */
const ownOf = (req: PlanRequest, inp: PlanInput) => inp.own ?? !req.targets.some((t) => t.max);

/** Ziele mit fester Menge (Maximierungsziele mit Gewicht × T) */
function fixedTargets(req: PlanRequest, T = 0): Record<string, number> {
  const m: Record<string, number> = {};
  for (const t of req.targets) {
    if (!t.item) continue;
    const v = t.max ? Math.max(0, t.rate || 1) * T : t.rate;
    if (v > 0) m[t.item] = (m[t.item] || 0) + v;
  }
  return m;
}

/** Darf der Planer dieses Rezept nutzen (freigeschaltet, nicht ausgeschlossen)? Ohne Rücksicht auf chosen. */
function recipeAllowed(req: PlanRequest, id: string): boolean {
  const r = RECIPES[id];
  if (!r || (r.alt && !MAM_RECIPE[id] && !req.alts.has(id))) return false;
  if (req.blocked?.has(id)) return false;
  if (req.tier !== undefined && !recipeUnlocked(id, req.tier, req.alts)) return false;
  // Angegebene Vorkommen sind die Grenze: nicht über den Konverter aus beliebig viel anderem Rohstoff umgehen
  return !(req.nodes && req.mineOthers && req.nodes[r.out[0][0]]);
}

/** Rezepte, zwischen denen man im Plan für ein Produkt wählen kann: Standardrezepte zuerst */
export function recipeChoices(req: PlanRequest, item: string): string[] {
  // Rohstoffe werden abgebaut; der Konverter springt nur ein, wo das nicht reicht
  if (RESOURCES.includes(item)) return [];
  return (PRODUCERS[item] || []).filter((id) => RECIPES[id].out[0][0] === item && recipeAllowed(req, id))
    .sort((a, b) => +RECIPES[a].alt - +RECIPES[b].alt);
}

/** Anfrage für einen Rechenschritt. keep: für diese Hauptprodukte nur die genannten Rezepte */
interface Step extends PlanRequest { keep?: Record<string, Set<string>> }

/** Gewählte Rezepte, die es in dieser Welt (noch) gibt */
const validPicks = (req: PlanRequest) => Object.entries(req.chosen || {}).filter(([item, id]) => RECIPES[id]?.out[0][0] === item && recipeAllowed(req, id));

/** Rezepte eines Plans je Hauptprodukt */
function recipesOf(plan: PlanResult): Record<string, Set<string>> {
  const keep: Record<string, Set<string>> = {};
  for (const { recipe } of plan.recipes) if (RECIPES[recipe]) (keep[RECIPES[recipe].out[0][0]] ||= new Set()).add(recipe);
  return keep;
}

interface Model {
  variables: Record<string, Record<string, number>>;
  constraints: Record<string, { min?: number; max?: number }>;
  items: Set<string>;
}

function buildModel(req: Step, targetMap: Record<string, number>): Model | PlanResult {
  const variables: Record<string, Record<string, number>> = {};
  const constraints: Record<string, { min?: number; max?: number }> = {};
  const items = new Set<string>([...Object.keys(targetMap), ...req.targets.filter((t) => t.item).map((t) => t.item)]);
  // Inputs, die nicht selbst hergestellt werden dürfen: keine Rezepte, die sie erzeugen, kein Abbau
  const noOwn = new Set(req.inputs.filter((i) => i.item && i.rate > 0 && !ownOf(req, i)).map((i) => i.item));
  for (const t of req.targets) noOwn.delete(t.item);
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
    if (!recipeAllowed(req, id)) continue;
    const pick = req.chosen?.[r.out[0][0]];
    if (pick ? pick !== id : req.keep?.[r.out[0][0]]?.has(id) === false) continue;
    if (r.out.some(([it]) => noOwn.has(it))) continue;
    addRecipe(id, r);
  }
  // Strom als Ziel: der gewählte Generator mit seinem Brennstoff (und Wasser) als Rezept
  for (const it of items) {
    if (!isPowerItem(it)) continue;
    const id = genRecipeFor(it);
    const r = genRecipe(id);
    if (!r) return fail('Unbekannter Generator oder Brennstoff');
    if (req.tier !== undefined && !buildingUnlocked(r.b, req.tier)) return fail('Dieser Generator ist auf der gewählten Meilensteinstufe noch nicht freigeschaltet.');
    addRecipe(id, r);
  }
  for (const res of RESOURCES) {
    const node = req.nodes?.[res];
    if (req.noMining?.has(res) || (noOwn.has(res) && !node)) continue;
    if (req.nodes && !node && !req.mineOthers && res !== WATER) continue;
    const lim = GAME.limits[res] || 1000;
    const weight = res === WATER ? 1e-4 : 100 / lim;
    variables['m_' + res] = {
      ['i_' + res]: 1,
      ['cap_m_' + res]: 1,
      cost: req.objective === 'resources' ? weight : weight * 0.01,
    };
    if (res !== WATER) constraints['cap_m_' + res] = { max: node ?? lim };
    // Mehr als die Vorkommen hergeben nur mit hohem Aufpreis (zeigt, wie viel fehlt)
    if (node && req.soft) variables['z_' + res] = { ['i_' + res]: 1, cost: 1000 };
    items.add(res);
  }
  for (const inp of req.inputs) {
    if (!inp.item || !(inp.rate > 0)) continue;
    const k = 'x_' + inp.item;
    // Knappe Inputs kosten deutlich mehr als Abbau: so wenig wie möglich davon verbrauchen
    variables[k] = { ['i_' + inp.item]: 1, ['cap_' + k]: 1, cost: req.scarce ? 1 : -1e-6 };
    constraints['cap_' + k] = { max: (constraints['cap_' + k]?.max || 0) + inp.rate };
    // Mehr als vorhanden nur mit hohem Aufpreis (zeigt, wie viel fehlt)
    if (req.soft) variables['y_' + inp.item] = { ['i_' + inp.item]: 1, cost: 1000 };
    items.add(inp.item);
  }
  for (const it of items) constraints['i_' + it] = { min: targetMap[it] || 0 };
  return { variables, constraints, items };
}

const CHOSEN_FAILS = 'Mit den geänderten Rezepten nicht herstellbar. Nimm eine der Änderungen zurück oder wähle ein anderes Rezept.';

/** Vorkommen angegeben, aber es fehlen Rohstoffe oder Menge: sagen, welche */
function missingNodes(req: Step): string | undefined {
  if (!req.nodes) return undefined;
  const all = solveStep({ ...req, keep: undefined, nodes: undefined, targets: req.targets.map((t) => (t.max ? { item: t.item, rate: Math.max(0, t.rate || 1) } : t)), scarce: true });
  if (!all.ok) return undefined;
  const none = Object.keys(all.mined).filter((it) => it !== WATER && !req.nodes![it] && !req.mineOthers);
  const goal = req.targets.filter((t) => t.item).map((t) => targetName(t.item)).join(', ');
  if (none.length) return `Für ${goal} fehlen Vorkommen: ${none.map(itemName).join(', ')}. Trage sie ein oder erlaube, fehlende Rohstoffe zusätzlich abzubauen.`;
  const less = Object.entries(all.mined).filter(([it, v]) => req.nodes![it] && v > req.nodes![it] + 1e-6);
  if (less.length) return `Die Vorkommen reichen für diese Menge nicht. Zum Beispiel nötig: ${less.map(([it, v]) => `${fmt(v)}/min ${itemName(it)} (vorhanden ${fmt(req.nodes![it])})`).join(', ')}. Mit „Maximieren“ rechnet der Planer die größte mögliche Menge aus.`;
  return undefined;
}

/** Häufigster Grund für „nicht lösbar“: für ein Ziel ist gar kein Rezept freigeschaltet */
function infeasible(req: Step, variables: Model['variables'], targetMap: Record<string, number>): PlanResult {
  const raw = missingNodes(req);
  if (raw) return fail(raw);
  // Ohne die gewählten Rezepte ging es (siehe solvePlan)
  if (Object.keys(req.chosen || {}).length) return fail(CHOSEN_FAILS);
  const missing = [...new Set([...Object.keys(targetMap), ...req.targets.filter((t) => t.max).map((t) => t.item)])].map((it) => (isPowerItem(it) ? parsePowerItem(it).fuel : it))
    .filter((it) => it && !RESOURCES.includes(it) && !req.inputs.some((x) => x.item === it && x.rate > 0) && !Object.keys(variables).some((k) => k.startsWith('r_') && (variables[k]['i_' + it] || 0) > 0));
  const hint = missing.length ? ` Kein freigeschaltetes Rezept für: ${missing.map(itemName).join(', ')} (evtl. Alternativrezept nötig).` : '';
  return fail('Mit den freigeschalteten Rezepten und Eingängen nicht herstellbar.' + hint);
}

/** Größter Faktor T, sodass Gewicht × T jedes Maximierungsziels herstellbar ist */
function maximize(req: PlanRequest, m: Model): { feasible: boolean; bounded: boolean; T: number } {
  const T: Record<string, number> = { T: 1 };
  for (const t of req.targets) if (t.max && t.item) T['i_' + t.item] = (T['i_' + t.item] || 0) - Math.max(0, t.rate || 1);
  const vars: Model['variables'] = {};
  for (const [k, v] of Object.entries(m.variables)) { const { cost: _c, ...rest } = v; void _c; vars[k] = rest; }
  vars.T = T;
  const sol = solver.Solve({ optimize: 'T', opType: 'max', constraints: m.constraints, variables: vars }) as Record<string, number> & { feasible: boolean; bounded?: boolean };
  const t = sol.T || 0;
  return { feasible: sol.feasible, bounded: sol.bounded !== false && isFinite(t) && t <= 1e6, T: t };
}

export interface Suggestion { item: string; rate: number; /** AWESOME-Punkte pro Minute */ points: number }

/**
 * Welche Produkte lohnen sich aus den angegebenen Vorkommen und Inputs? Rechnet für jedes herstellbare
 * Item die größtmögliche Menge und sortiert nach AWESOME-Punkten pro Minute – dem Wert im Spiel.
 */
export function suggestProducts(req: PlanRequest): Suggestion[] {
  const base: PlanRequest = { ...req, chosen: Object.fromEntries(validPicks(req)), scarce: true, targets: [] };
  const m = buildModel(base, {});
  if ('ok' in m) return [];
  // Nur Rezepte, deren Zutaten sich aus dem Vorhandenen überhaupt herstellen lassen
  const have = new Set(Object.keys(m.variables).filter((k) => !k.startsWith('r_')).map((k) => k.slice(2)));
  const usable = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const [k, v] of Object.entries(m.variables)) {
      if (!k.startsWith('r_') || usable.has(k)) continue;
      const io = Object.entries(v).filter(([c]) => c.startsWith('i_'));
      if (!io.every(([c, a]) => a >= 0 || have.has(c.slice(2)))) continue;
      usable.add(k); grew = true;
      for (const [c, a] of io) if (a > 0) have.add(c.slice(2));
    }
  }
  const variables = Object.fromEntries(Object.entries(m.variables).filter(([k]) => !k.startsWith('r_') || usable.has(k)));
  const given = new Set(req.inputs.map((i) => i.item));
  const out: Suggestion[] = [];
  for (const item of have) {
    const sink = ITEMS[item]?.sink || 0;
    // Flüssigkeiten nimmt der AWESOME-Schredder nicht an
    if (!sink || ITEMS[item].liq || RESOURCES.includes(item) || given.has(item)) continue;
    const r = maximize({ ...base, targets: [{ item, rate: 1, max: true }] }, { ...m, variables });
    if (r.feasible && r.bounded && r.T > 1e-3) out.push({ item, rate: r.T, points: r.T * sink });
  }
  return out.sort((a, b) => b.points - a.points);
}

/**
 * Plant eine Fabrik. Von Hand gewählte Rezepte werden nacheinander in den besten Plan eingesetzt: Alles andere
 * behält seine Rezepte, sonst würde der Planer das gewählte Rezept oft über andere Vorprodukte umgehen.
 * Geht das nicht auf, darf er den Rest frei wählen.
 */
export function solvePlan(req: PlanRequest): PlanResult {
  let plan = solveStep({ ...req, chosen: undefined });
  const chosen: Record<string, string> = {};
  for (const [item, id] of validPicks(req)) {
    if (!plan.ok) break;
    chosen[item] = id;
    const step: Step = { ...req, chosen: { ...chosen } };
    const same = solveStep({ ...step, keep: recipesOf(plan) });
    plan = same.ok ? same : solveStep(step);
  }
  return plan;
}

/**
 * Ein Rechenschritt. Ziele mit max: zuerst die größtmögliche Menge bestimmen (begrenzt durch die
 * Inputs), dann für genau diese Menge den sparsamsten Plan rechnen.
 */
function solveStep(req: Step): PlanResult {
  if (!req.targets.some((t) => t.max && t.item)) return solveFixed(req, fixedTargets(req));
  const scarce = { ...req, scarce: true };
  const base = fixedTargets(req);
  const m = buildModel(scarce, base);
  if ('ok' in m) return m;
  const sol = maximize(req, m);
  if (!sol.feasible) return infeasible(req, m.variables, base);
  const t = sol.T;
  if (!sol.bounded) return fail('Nichts begrenzt die Menge: Trage ein Vorkommen oder einen festen Input ein, der nicht selbst hergestellt werden darf.');
  if (t < 1e-6) return { ...infeasible(req, m.variables, base), message: missingNodes(req) ?? (Object.keys(req.chosen || {}).length ? CHOSEN_FAILS : 'Mit diesen Inputs lässt sich nichts davon herstellen. Prüfe, ob alle nötigen Vorprodukte als Input oder per Abbau verfügbar sind.') };
  // Stufe 2: für (knapp unter) dem Maximum den sparsamsten Plan
  const res = solveFixed(scarce, fixedTargets(req, t * (1 - 1e-7)));
  if (!res.ok) return res;
  res.maxT = t;
  // Was begrenzt? Inputs und Vorkommen, die (fast) ganz verbraucht werden, sonst Rohstoffe am Weltlimit
  const lim: { item: string; kind: 'input' | 'world' | 'node' }[] = [];
  for (const inp of req.inputs) if (inp.item && inp.rate > 0 && (res.inputsUsed[inp.item] || 0) >= inp.rate * 0.999) lim.push({ item: inp.item, kind: 'input' });
  for (const [it, v] of Object.entries(res.mined)) if (req.nodes?.[it]) { if (v >= req.nodes[it] * 0.999) lim.push({ item: it, kind: 'node' }); } else if (GAME.limits[it] && v >= GAME.limits[it] * 0.999) lim.push({ item: it, kind: 'world' });
  res.limitedBy = lim;
  return res;
}

/** Plan mit festen Zielmengen; Maximierungsziele mit festem Faktor T (zum Nachjustieren) */
export function solveScaled(req: PlanRequest, T: number): PlanResult {
  const fixed = {
    ...req, scarce: true, soft: true,
    targets: req.targets.map((x) => (x.max ? { item: x.item, rate: Math.max(0, x.rate || 1) * T } : x)),
    inputs: req.inputs.map((i) => ({ ...i, own: ownOf(req, i) })),
  };
  const step: Step = { ...fixed, chosen: Object.fromEntries(validPicks(req)) };
  if (Object.keys(step.chosen!).length) {
    // Gleiche Rezepte wie im Plan mit den gewählten Rezepten
    const plan = solvePlan(req);
    const same = plan.ok ? solveFixed({ ...step, keep: recipesOf(plan) }, fixedTargets(fixed)) : plan;
    if (same.ok) return same;
  }
  return solveFixed(step, fixedTargets(fixed));
}

function solveFixed(req: Step, targetMap: Record<string, number>): PlanResult {
  if (!Object.keys(targetMap).length) return fail('Kein Ziel angegeben');
  const m = buildModel(req, targetMap);
  if ('ok' in m) return m;
  const { variables, constraints } = m;
  const model = { optimize: 'cost', opType: 'min', constraints, variables };
  const sol = solver.Solve(model) as Record<string, number> & { feasible: boolean; result: number };
  if (!sol.feasible) return infeasible(req, variables, targetMap);
  const out: PlanResult = { ok: true, recipes: [], mined: {}, inputsUsed: {}, surplus: {}, targets: Object.entries(targetMap).map(([item, rate]) => ({ item, rate })) };
  const net: Record<string, number> = {};
  for (const [k, val] of Object.entries(sol)) {
    if (typeof val !== 'number' || val < 1e-7) continue;
    const vars = variables[k];
    if (!vars) continue;
    for (const [c, coef] of Object.entries(vars)) if (c.startsWith('i_')) net[c.slice(2)] = (net[c.slice(2)] || 0) + coef * val;
    if (k.startsWith('r_')) out.recipes.push({ recipe: k.slice(2), machines: val });
    else if (k.startsWith('m_')) out.mined[k.slice(2)] = (out.mined[k.slice(2)] || 0) + val;
    else if (k.startsWith('z_')) { out.mined[k.slice(2)] = (out.mined[k.slice(2)] || 0) + val; (out.minedExtra ||= {})[k.slice(2)] = val; }
    else if (k.startsWith('x_')) out.inputsUsed[k.slice(2)] = (out.inputsUsed[k.slice(2)] || 0) + val;
    else if (k.startsWith('y_')) { out.inputsUsed[k.slice(2)] = (out.inputsUsed[k.slice(2)] || 0) + val; (out.inputsExtra ||= {})[k.slice(2)] = val; }
  }
  for (const [it, v] of Object.entries(net)) {
    const s = v - (targetMap[it] || 0);
    if (s > 1e-4 && ITEMS[it]) out.surplus[it] = s;
  }
  return out;
}
