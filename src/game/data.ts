import raw from '../data/gamedata.json';

export interface ItemDef { n: string; de: string; liq: boolean; sink: number; e: number; c: string | null; /** Stapelgröße */ st?: number }
export interface RecipeDef {
  n: string; de: string; alt: boolean; t: number;
  in: [string, number][]; out: [string, number][]; b: string; vp?: [number, number];
  /** Freischaltstufe bei Standardrezepten und der Meilenstein dazu (fehlt bei Stufe 0) */
  u?: number; m?: string;
}
export interface BuildingDef {
  n: string; de: string; p: number; w: number; l: number;
  k: 'machine' | 'extractor' | 'generator' | 'sink' | 'logistic' | 'pressurizer' | 'transport'; sl: number;
  /** Anschlüsse: Band rein, Rohr rein, Band raus, Rohr raus */
  io: [number, number, number, number];
  /** Freischaltstufe und der Meilenstein dazu (fehlt bei Stufe 0) */
  u: number; m?: string;
  gen?: number; fuel?: string[]; water?: number; rate?: number; res?: string[];
  /** Baukosten je Stück */
  c?: [string, number][];
  noPurity?: boolean; well?: boolean; waste?: Record<string, [string, number]>;
}
interface GameData {
  version: string;
  items: Record<string, ItemDef>;
  recipes: Record<string, RecipeDef>;
  buildings: Record<string, BuildingDef>;
  resources: string[];
  limits: Record<string, number>;
  /** Meilenstein je Band- und Rohrstufe (null = von Anfang an) */
  beltUnlock: (string | null)[];
  pipeUnlock: (string | null)[];
  mam: ResearchDef[];
  /** Kosten je Stufe für Bänder, Förderlifte und Rohre (je Kosteneinheit, siehe build.ts) */
  buildCost: Record<'belt' | 'lift' | 'pipe', [string, number][][]>;
  milestones: { id: string; tier: number; n: string; de: string; c: [string, number][] }[];
  /** Abgaben je Phase des Weltraumlifts */
  phases: [string, number][][];
}
/**
 * M.A.M.-Forschung, die Rezepte oder Gebäude des Planers freischaltet. tree: Forschungsbaum (Caterium, Quartz …),
 * r: Rezepte, b: Gebäude, mt: Rezepte, die zusätzlich dieser Meilenstein freischaltet.
 */
export interface ResearchDef {
  id: string; tree: string; n: string; r: string[]; b: string[]; mt?: Record<string, string>;
  /** Ausbau des Dimensionalen Depots (schaltet nichts frei): Hochladen je Minute bzw. Stapel je Item, mit deutschem Namen */
  depot?: { rate?: number; stacks?: number }; de?: string;
}

export const GAME = raw as unknown as GameData;
export const ITEMS = GAME.items;
export const RECIPES = GAME.recipes;
export const BUILDINGS = GAME.buildings;
export const RESOURCES = GAME.resources;

export type Lang = 'de' | 'en';
let lang: Lang = (typeof localStorage !== 'undefined' && (localStorage.getItem('sp.lang') as Lang)) || 'de';
export const getLang = () => lang;
export const setLang = (l: Lang) => { lang = l; localStorage.setItem('sp.lang', l); };

export const itemName = (id: string) => { const i = ITEMS[id]; return i ? (lang === 'de' ? i.de : i.n) : id; };
export const recipeName = (id: string) => { const r = RECIPES[id]; return r ? (lang === 'de' ? r.de : r.n) : id; };
export const buildingName = (id: string) => { const b = BUILDINGS[id]; return b ? (lang === 'de' ? b.de : b.n) : id; };

/** Rezepte, die ein Item herstellen (Hauptprodukt zuerst). */
export const PRODUCERS: Record<string, string[]> = {};
for (const [id, r] of Object.entries(RECIPES)) {
  r.out.forEach(([item], idx) => {
    (PRODUCERS[item] ||= []);
    if (idx === 0) PRODUCERS[item].unshift(id); else PRODUCERS[item].push(id);
  });
}

/** Alle Items, die überhaupt herstellbar oder abbaubar sind. */
export const CRAFTABLE_ITEMS = Object.keys(ITEMS)
  .filter((id) => PRODUCERS[id] || RESOURCES.includes(id))
  .sort((a, b) => itemName(a).localeCompare(itemName(b)));

export const EXTRACTORS = Object.entries(BUILDINGS).filter(([, b]) => b.k === 'extractor').map(([id]) => id);
export const GENERATORS = Object.entries(BUILDINGS).filter(([, b]) => b.k === 'generator').map(([id]) => id);

/** variable: Vorkommen noch nicht festgelegt – gerechnet wie Normal, später im Inspektor einstellen */
export const PURITY = { impure: 0.5, normal: 1, pure: 2, variable: 1 } as const;
export const PURITY_KEYS = ['impure', 'normal', 'pure', 'variable'] as const;
export type Purity = keyof typeof PURITY;

export const POWER_EXP = 1.321928;
export const FOUNDATION = 8; // Meter

/** Förderband- und Rohrkapazitäten (pro Minute). */
export const BELTS = [60, 120, 270, 480, 780, 1200];
export const PIPES = [300, 600];
export const MAX_TIER = 9;

/** Erledigte Meilensteine (Kennungen). Der Stand einer Welt kommt aus game/progress.ts. */
export type Milestones = ReadonlySet<string>;
export const MILESTONE: Record<string, GameData['milestones'][number]> = Object.fromEntries(GAME.milestones.map((m) => [m.id, m]));
/** Alle Meilensteine bis zu dieser Stufe */
export const milestonesUpTo = (tier: number): Milestones => new Set(GAME.milestones.filter((m) => m.tier <= tier).map((m) => m.id));
export const ALL_MILESTONES = milestonesUpTo(MAX_TIER);
export const milestoneName = (id: string) => { const m = MILESTONE[id]; return m ? (lang === 'de' ? m.de : m.n) : id; };

/** Höchste freigeschaltete Band-/Rohrstufe (1-basiert) */
const highest = (by: (string | null)[], ms: Milestones) => by.reduce((a, m, i) => (!m || ms.has(m) ? i + 1 : a), 1);
export const maxBelt = (ms: Milestones) => highest(GAME.beltUnlock, ms);
export const maxPipe = (ms: Milestones) => highest(GAME.pipeUnlock, ms);
export const buildingUnlocked = (id: string, ms: Milestones) => { const m = BUILDINGS[id]?.m; return !m || ms.has(m); };

/**
 * M.A.M.-Forschung: im Spiel nicht an einen Meilenstein gebunden, sondern einzeln erforscht. Rezepte und Gebäude
 * daraus gelten erst als vorhanden, wenn die Forschung unter Freischaltungen angehakt ist.
 */
export const MAM: ResearchDef[] = GAME.mam || [];
export const MAM_RECIPE: Record<string, string> = {};
export const MAM_BUILDING: Record<string, string> = {};
for (const m of MAM) { for (const r of m.r) MAM_RECIPE[r] = m.id; for (const b of m.b) MAM_BUILDING[b] = m.id; }

/**
 * Was in einer Welt freigeschaltet ist, als eine Menge: Alternativrezepte und erforschte M.A.M.-Forschungen.
 * (Ältere Welten speicherten statt der Forschung das Gebäude, z. B. den Intelligenten Splitter.)
 */
export function unlockSet(s: { alts: string[]; research?: string[] }): Set<string> {
  const set = new Set([...s.alts, ...(s.research || [])]);
  for (const x of s.research || []) if (MAM_BUILDING[x]) set.add(MAM_BUILDING[x]);
  return set;
}
/** Gebäude in dieser Welt baubar? Meilenstein erledigt und – bei M.A.M.-Gebäuden – erforscht. */
export const buildingAvailable = (id: string, ms: Milestones, unlocked: Set<string>) =>
  buildingUnlocked(id, ms) && (!MAM_BUILDING[id] || unlocked.has(MAM_BUILDING[id]));
/** unlocked: Alternativrezepte und Forschungen der Welt (unlockSet) */
export function recipeUnlocked(id: string, ms: Milestones, unlocked: Set<string>): boolean {
  const r = RECIPES[id];
  if (!r) return false;
  if (!buildingUnlocked(r.b, ms)) return false;
  const rid = MAM_RECIPE[id];
  if (rid) {
    const mt = MAM.find((m) => m.id === rid)?.mt?.[id];
    if (mt && ms.has(mt)) return true;
    if (!unlocked.has(rid) && !unlocked.has(id)) return false;
  } else if (r.alt && !unlocked.has(id)) return false;
  return !r.m || ms.has(r.m);
}
export const isFluid = (item?: string) => !!(item && ITEMS[item]?.liq);

/**
 * Bestes Abbaugebäude für einen Rohstoff – so, wie man es im Spiel auf ein Vorkommen setzt.
 * Feste Stoffe: höchster freigeschalteter Miner (oder `prefer`), Wasser: Wasserextraktor,
 * Öl: Ölpumpe, Stickstoff: Quellenextraktor.
 */
export function extractorFor(item: string, ms: Milestones = ALL_MILESTONES, prefer?: string): string | undefined {
  const ok = EXTRACTORS.filter((b) => BUILDINGS[b].res?.includes(item));
  if (!ok.length) return undefined;
  if (prefer && ok.includes(prefer)) return prefer;
  const unlocked = ok.filter((b) => buildingUnlocked(b, ms));
  const pool = unlocked.length ? unlocked : ok;
  const nonWell = pool.filter((b) => !BUILDINGS[b].well);
  const cand = nonWell.length ? nonWell : pool;
  return cand.reduce((a, b) => ((BUILDINGS[b].rate || 0) > (BUILDINGS[a].rate || 0) ? b : a));
}

/** Förderrate eines Abbaugebäudes (pro Minute) je nach Reinheit des Vorkommens und Taktrate. */
export function extractRate(building: string, purity: Purity = 'normal', clock = 1): number {
  const b = BUILDINGS[building];
  if (!b?.rate) return 0;
  return b.rate * (b.noPurity ? 1 : PURITY[purity]) * clock;
}

/** Leistung einer Maschine in MW bei Taktrate (1 = 100 %) und Somersloops. */
export function machinePower(buildingId: string, clock: number, sloops: number, recipeId?: string): number {
  const b = BUILDINGS[buildingId];
  if (!b) return 0;
  let base = b.p;
  const r = recipeId ? RECIPES[recipeId] : undefined;
  if (r?.vp) base = (r.vp[0] + r.vp[1]) / 2;
  const amp = b.sl > 0 ? 1 + Math.min(sloops, b.sl) / b.sl : 1;
  return base * Math.pow(clock, POWER_EXP) * amp * amp;
}

/** Anzahl Power Shards, die eine Taktrate braucht (je +50 % über 100 %). */
export const shardsFor = (clock: number) => (clock <= 1 ? 0 : Math.ceil((clock - 1 - 1e-9) / 0.5));

export function fmt(n: number, digits = 2): string {
  if (!isFinite(n)) return '∞';
  const a = Math.abs(n);
  const d = a >= 1000 ? 0 : a >= 100 ? 1 : digits;
  return n.toLocaleString(lang === 'de' ? 'de-DE' : 'en-US', { maximumFractionDigits: d });
}

export function itemColor(id: string | undefined): string {
  if (!id) return '#9aa4b0';
  const i = ITEMS[id];
  if (i?.c && i.c !== '#ffffff') return i.c;
  let h = 0;
  for (let k = 0; k < id.length; k++) h = (h * 31 + id.charCodeAt(k)) >>> 0;
  return `hsl(${h % 360} 55% 60%)`;
}
