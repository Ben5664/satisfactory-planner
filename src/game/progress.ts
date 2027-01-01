import type { Doc } from '../model/doc';
import { SETTINGS_ID, type Entity, type GoalEntity, type SettingsEntity } from '../model/types';
import { ALL_MILESTONES, GAME, MILESTONE, type Milestones } from './data';

/**
 * Stand der Meilensteine einer Welt. Jeder Haken steht im Ziel-Eintrag des Meilensteins. Meilensteine ohne eigenen Eintrag
 * gelten als erledigt, wenn sie bis zur eingestellten Stufe liegen (`settings.tier`, in älteren Welten der einzige Stand).
 */
type M = (typeof GAME.milestones)[number];
const entityOf = (d: Doc, id: string) => d.get<GoalEntity>('goal:' + id);

/** Ist überhaupt ein Stand eingetragen? Sonst darf der Planer alles benutzen. */
export const hasProgress = (d: Doc) => d.settings().tier !== undefined;

export const milestoneDone = (d: Doc, m: Pick<M, 'id' | 'tier'>) => entityOf(d, m.id)?.done ?? m.tier <= (d.settings().tier ?? -1);

const cache = new WeakMap<Doc, { rev: number; set: Milestones }>();
/** Was der Planer benutzen darf. Bleibt dasselbe Objekt, solange sich am Stand nichts ändert (wichtig für useMemo). */
export function worldMilestones(d: Doc): Milestones {
  const had = cache.get(d);
  if (had?.rev === d.rev) return had.set;
  const now: Milestones = hasProgress(d) ? new Set(GAME.milestones.filter((m) => milestoneDone(d, m)).map((m) => m.id)) : ALL_MILESTONES;
  const set = had && had.set.size === now.size && [...now].every((id) => had.set.has(id)) ? had.set : now;
  cache.set(d, { rev: d.rev, set });
  return set;
}

/** Meilensteine ab- oder wieder aufhaken */
export function setMilestones(d: Doc, ids: string[], done: boolean) {
  const puts = ids.filter((id) => milestoneDone(d, MILESTONE[id]) !== done)
    .map((id): Entity => ({ ...(entityOf(d, id) || { id: 'goal:' + id, type: 'goal', goal: id, v: 0 }), done }));
  d.commit(puts.map((e) => ({ t: 'put', e })));
}

/** Ab jetzt zählt nur, was abgehakt ist */
export const startProgress = (d: Doc) => d.put({ ...d.settings(), id: SETTINGS_ID, type: 'settings', tier: 0 } as SettingsEntity);

/**
 * „Wir haben alles bis Stufe n“: hakt alles bis dahin ab. Einzelne Haken darüber bleiben stehen. War schon alles bis dahin
 * erledigt, geht es zurück: Dann werden vollständig abgehakte Stufen darüber wieder geöffnet (z. B. nach einem Fehlklick).
 */
export function setTier(d: Doc, tier: number) {
  const upTo = GAME.milestones.filter((m) => m.tier <= tier), above = GAME.milestones.filter((m) => m.tier > tier);
  const back = hasProgress(d) && upTo.every((m) => milestoneDone(d, m));
  const full = (n: number) => above.every((m) => m.tier !== n || milestoneDone(d, m));
  const open = back ? above.filter((m) => full(m.tier)).map((m) => m.id) : [];
  d.batch(() => {
    if (!hasProgress(d)) startProgress(d);
    setMilestones(d, upTo.map((m) => m.id), true);
    setMilestones(d, open, false);
  });
}
