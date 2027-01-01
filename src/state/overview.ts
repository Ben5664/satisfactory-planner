import { create } from 'zustand';

/** Bereiche der Übersicht */
export const OV_TABS = ['home', 'factories', 'lines', 'items', 'issues', 'buildings', 'build', 'goals'] as const;
export type OvTab = (typeof OV_TABS)[number];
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
  set(p: Partial<OvState>): void;
}

const start = { tab: 'home', open: null, groups: {}, q: '', status: 'all', facSort: 'order', lineSort: 'factory', itemFilter: 'all' } as const;

/** Bleibt beim Wechsel in den Plan erhalten, damit man danach an derselben Stelle weiterliest */
export const useOverview = create<OvState>((set) => ({ ...start, set: (p) => set(p) }));
export const resetOverview = () => useOverview.setState(start);
