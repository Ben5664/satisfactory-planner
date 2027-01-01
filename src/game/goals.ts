import { GAME, getLang } from './data';
import { mergeRates, type Rates } from './calc';
import type { WorldOverview } from './overview';
import type { GoalEntity } from '../model/types';

/** Ziel im Spielverlauf: Phase des Weltraumlifts oder Meilenstein mit den Waren, die man abgeben muss */
export interface Goal { id: string; kind: 'phase' | 'milestone'; /** Phase bzw. Meilensteinstufe */ tier: number; cost: [string, number][]; n: string; de: string }

export const PHASE_GOALS: Goal[] = GAME.phases.map((cost, i) => ({ id: `phase${i + 1}`, kind: 'phase', tier: i + 1, cost, n: `Phase ${i + 1}`, de: `Phase ${i + 1}` }));
export const MILESTONE_GOALS: Goal[] = GAME.milestones.map((m) => ({ id: m.id, kind: 'milestone', tier: m.tier, cost: m.c, n: m.n, de: m.de }));
export const goalName = (g: Goal) => (getLang() === 'de' ? g.de : g.n);
export const goalEntityId = (g: Goal) => 'goal:' + g.id;

/**
 * Was die Fabriken je Minute frei abgeben: Ausgänge minus was andere Fabriken davon brauchen. Ein Endlager verbraucht
 * nichts, was dort ankommt, bleibt verfügbar. `planned`: auch Fabriken zählen, die im Spiel noch nicht stehen.
 */
export function freeRates(w: WorldOverview, planned: boolean): Rates {
  const out: Rates = {}, need: Rates = {};
  for (const r of w.factories) {
    if (!r.counts && !planned) continue;
    mergeRates(out, r.s.outputs);
    if (r.f.hub && r.f.hubMode === 'store') for (const it in r.s.inputs) out[it] = (out[it] || 0) - r.s.inputs[it];
    else mergeRates(need, r.s.inputs);
  }
  // Im Endlager kommt an, was die Fabriken schon als Ausgang zählen: oben einmal abgezogen, sonst doppelt
  const free: Rates = {};
  for (const it in out) { const v = out[it] - (need[it] || 0); if (v > 1e-3) free[it] = v; }
  return free;
}

export interface GoalItem { item: string; need: number; have: number; left: number; rate: number; /** Stunden bis fertig, Infinity = wird nicht hergestellt */ hours: number }
export interface GoalState { items: GoalItem[]; done: boolean; /** Anteil 0–1, jede Ware zählt gleich */ part: number; hours: number }

export function goalState(g: Goal, e: GoalEntity | undefined, rates: Rates): GoalState {
  const done = !!e?.done;
  const items = g.cost.map(([item, need]): GoalItem => {
    const have = done ? need : Math.min(need, Math.max(0, e?.have?.[item] || 0)), left = need - have, rate = rates[item] || 0;
    return { item, need, have, left, rate, hours: left <= 0 ? 0 : rate > 0 ? left / rate / 60 : Infinity };
  });
  return { items, done, part: items.reduce((a, i) => a + i.have / i.need, 0) / items.length, hours: Math.max(...items.map((i) => i.hours)) };
}

/** Zusätzliche Mengen je Minute, damit das Ziel in `hours` Stunden fertig ist */
export const goalDemand = (s: GoalState, hours: number) => s.items
  .map((i) => ({ item: i.item, rate: Math.ceil((i.left / (hours * 60) - i.rate) * 100 - 1e-6) / 100 })).filter((x) => x.rate > 0);
