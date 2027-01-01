import { create } from 'zustand';
import { useUI } from './ui';

/** Bereiche der Übersicht */
export const OV_TABS = ['home', 'factories', 'lines', 'items', 'issues', 'todos', 'buildings', 'build'] as const;
export type OvTab = (typeof OV_TABS)[number];
/** Unterseiten der Freischaltungen (am Handy „Rezepte“) */
export const UN_TABS = ['phases', 'milestones', 'mam', 'alts'] as const;
export type UnTab = (typeof UN_TABS)[number];
export type FactorySort = 'order' | 'name' | 'power' | 'issues';
export type LineSort = 'factory' | 'name' | 'power';
export type ItemFilter = 'all' | 'plus' | 'minus' | 'raw';

interface OvState {
  tab: OvTab;
  /** Aufgeklappte Zeile (immer nur eine, damit die Liste kurz bleibt) */
  open: string | null;
  /** Von Hand auf- oder zugeklappte Fabrik-Gruppen (Schlüssel: Bereich + Fabrik) */
  groups: Record<string, boolean>;
  q: string;
  status: string;
  facSort: FactorySort;
  lineSort: LineSort;
  itemFilter: ItemFilter;
  unlocks: UnTab;
  /** Ziele: auch Fabriken zählen, die noch nicht stehen */
  planned: boolean;
  set(p: Partial<OvState>): void;
}

const start = { tab: 'home', open: null, groups: {}, q: '', status: 'all', facSort: 'order', lineSort: 'factory', itemFilter: 'all', unlocks: 'phases', planned: false } as const;

/** Bleibt beim Wechsel in den Plan erhalten, damit man danach an derselben Stelle weiterliest */
export const useOverview = create<OvState>((set) => ({ ...start, set: (p) => set(p) }));
export const resetOverview = () => useOverview.setState(start);
/** Unterseite der Freischaltungen öffnen */
export function goUnlocks(unlocks: UnTab) {
  useOverview.setState({ unlocks, open: null });
  useUI.getState().setView('recipes');
}
