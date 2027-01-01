import type { PlanRequest, PlanResult, Suggestion } from '../game/solver';
import type { NodeOptions, ResourceNodes } from '../game/nodes';
import type { Purity } from '../game/data';

export interface Row {
  item: string; rate: number; max?: boolean; own?: boolean;
  /** Zulieferung aus dieser Fabrik (factoryId); bei der eigenen Fabrik die vorhandene Zulieferung (node) */
  from?: string; node?: string;
}

/** Platzsparend bauen: höchstens so viele Fundamente (8 m) breit und lang, höchstens so viele Etagen */
export interface PackInput { on: boolean; w: number; l: number; floors: number }

/** Eingaben im automatischen Planer */
export interface DraftInput {
  targets: Row[]; inputs: Row[]; objective: 'resources' | 'power' | 'buildings'; maxClock: number; purity: Purity; miner: string;
  nodes: ResourceNodes[]; nodeClock: number; mineOthers: boolean; asLine: boolean; lineName: string; chosen: Record<string, string>; pack: PackInput;
}
/** Was damit gerechnet wurde; sig = Freischaltungen, mit denen das Ergebnis gilt */
export interface DraftResult {
  sig: string; res: PlanResult | null; ideas: Suggestion[] | null; mineSet: { nodes: ResourceNodes[]; o: NodeOptions } | null;
  maxReq: PlanRequest | null; adjRate: number | null; adj: PlanResult | null;
}

/**
 * Entwurf des Planers je Fabrik: Schließen (am Handy reicht ein Tippen daneben) wirft nichts weg. Die Eingaben überstehen
 * auch ein Neuladen des Tabs, das Ergebnis gilt nur, solange die Seite offen ist.
 */
const KEY = 'sp.draft.';
const results = new Map<string, DraftResult>();

export function loadDraft(key: string, has: (id: string) => boolean): { input: DraftInput; result?: DraftResult } | null {
  try {
    const input = JSON.parse(sessionStorage.getItem(KEY + key) || 'null') as DraftInput | null;
    if (!input?.targets?.length) return null;
    // Zulieferungen, deren Fabrik oder Gebäude es nicht mehr gibt, bleiben als gewöhnlicher Input stehen
    const inputs = input.inputs.map((r) => ((r.from && !has(r.from)) || (r.node && !has(r.node)) ? { ...r, from: undefined, node: undefined } : r));
    return { input: { ...input, inputs }, result: results.get(key) };
  } catch { return null; }
}
export function saveDraft(key: string, input: DraftInput, result: DraftResult) {
  results.set(key, result);
  try { sessionStorage.setItem(KEY + key, JSON.stringify(input)); } catch { /* voll oder gesperrt: dann eben ohne */ }
}
export function dropDraft(key: string) {
  results.delete(key);
  sessionStorage.removeItem(KEY + key);
}
