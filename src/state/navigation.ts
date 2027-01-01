import { doc } from '../model/doc';
import { OV_TABS, UN_TABS, useOverview, type OvTab, type UnTab } from './overview';
import { useUI, type View, type WorldInfo } from './ui';

/**
 * Letzter Ort und Zurück: Der Browser-Verlauf bekommt je Ansicht einen Eintrag, damit „Zurück“ (am iPhone das Wischen
 * vom Rand) zur vorherigen Ansicht führt statt von der Seite weg. Ein offenes Blatt oder Fenster ist ein eigener Schritt.
 * Den letzten Ort jeder Welt merkt sich außerdem dieser Browser für das nächste Öffnen.
 */
export interface Place { view: View; factoryId: string | null; tab?: OvTab; unlocks?: UnTab }
/** Eintrag im Verlauf; world null = Startseite */
export interface Entry { sp: 1; world: WorldInfo | null; place?: Place; /** Blatt oder Fenster offen */ over?: boolean }

const VIEWS: View[] = ['plan', 'global', 'rail', 'overview', 'recipes', 'world'];
const samePlace = (a?: Place, b?: Place) => a?.view === b?.view && a?.factoryId === b?.factoryId && a?.tab === b?.tab && a?.unlocks === b?.unlocks;

export type Step = { do: 'push' | 'replace'; entry: Entry } | { do: 'back' };
/**
 * Was am Verlauf zu tun ist, damit sein oberster Eintrag zum Zustand der App passt.
 * gone: Der Ort des obersten Eintrags existiert nicht mehr (Fabrik gelöscht).
 */
export function nextSteps(top: Entry | null, cur: Entry, gone = false): Step[] {
  const plain: Entry = { ...cur, over: undefined };
  if (!top) return cur.over ? [{ do: 'replace', entry: plain }, { do: 'push', entry: cur }] : [{ do: 'replace', entry: plain }];
  const same = top.world?.id === cur.world?.id && samePlace(top.place, cur.place);
  if (same) {
    if (!!top.over === !!cur.over) return [];
    return cur.over ? [{ do: 'push', entry: cur }] : [{ do: 'back' }];
  }
  // Aus einem Blatt heraus gewechselt: Das Blatt selbst bleibt nicht als leerer Schritt zurück
  const first: Step = { do: top.over || gone ? 'replace' : 'push', entry: plain };
  return cur.over ? [first, { do: 'push', entry: cur }] : [first];
}

/** Gespeicherten Ort prüfen: unbekannte Ansichten fallen weg, statt einer gelöschten Fabrik gilt `fallback` */
export function validPlace(p: unknown, hasFactory: (id: string) => boolean, fallback: string | null): Place | null {
  const x = p as Partial<Place> | null;
  if (!x || typeof x !== 'object' || !VIEWS.includes(x.view as View)) return null;
  return {
    view: x.view!, factoryId: x.factoryId && hasFactory(x.factoryId) ? x.factoryId : fallback,
    tab: OV_TABS.includes(x.tab as OvTab) ? x.tab : undefined, unlocks: UN_TABS.includes(x.unlocks as UnTab) ? x.unlocks : undefined,
  };
}

const KEY = 'sp.place.';
export const forgetPlace = (worldId: string) => localStorage.removeItem(KEY + worldId);
const hasFactory = (id: string) => doc.get(id)?.type === 'factory';
const topEntry = (): Entry | null => { const s = history.state as Entry | null; return s?.sp === 1 ? s : null; };
/** Impressum, Datenschutz und Neuigkeiten laufen über die Adresse und verwalten ihre Einträge selbst */
const onLegal = () => /^#(impressum|datenschutz|neuigkeiten)$/.test(location.hash);

function current(): Entry {
  const ui = useUI.getState(), ov = useOverview.getState();
  if (!ui.world) return { sp: 1, world: null };
  return {
    sp: 1, world: ui.world,
    place: { view: ui.view, factoryId: ui.factoryId, tab: ui.view === 'overview' ? ov.tab : undefined, unlocks: ui.view === 'recipes' ? ov.unlocks : undefined },
    over: !!(ui.sheet || ui.plannerOpen || ui.hubOpen || ui.sftOpen || ui.trainLink) || undefined,
  };
}

/** Welt fertig geladen und am richtigen Ort; vorher zählt kein Wechsel */
let ready = false;
/** Ein eigenes history.back() ist unterwegs: erst danach wieder vergleichen */
let waiting = 0;
let timer = 0;

function sync() {
  if (waiting || onLegal()) return;
  const cur = current();
  if (cur.world && !ready) return;
  if (cur.place) localStorage.setItem(KEY + cur.world!.id, JSON.stringify(cur.place));
  const top = topEntry();
  const fid = top?.place?.factoryId;
  for (const s of nextSteps(top, cur, top?.world?.id === cur.world?.id && !!fid && !hasFactory(fid))) {
    if (s.do === 'back') {
      waiting = window.setTimeout(() => { waiting = 0; later(); }, 400);
      history.back();
    } else if (s.do === 'push') history.pushState(s.entry, '');
    else history.replaceState(s.entry, '');
  }
}
/** Erst vergleichen, wenn alle Änderungen eines Klicks da sind */
const later = () => { clearTimeout(timer); timer = window.setTimeout(sync, 0); };

const applyPlace = (p: Place) => {
  const ui = useUI.getState();
  if (p.tab) useOverview.setState({ tab: p.tab, open: null });
  if (p.unlocks) useOverview.setState({ unlocks: p.unlocks, open: null });
  if (ui.factoryId !== p.factoryId) ui.setFactory(p.factoryId);
  if (ui.view !== p.view) ui.setView(p.view);
};

/** Letzten Ort dieser Welt wieder öffnen: beim Neuladen den dieses Tabs, sonst den zuletzt besuchten */
export function restorePlace(worldId: string) {
  let saved: unknown = null;
  const top = topEntry();
  if (top?.world?.id === worldId) saved = top.place;
  else try { saved = JSON.parse(localStorage.getItem(KEY + worldId) || 'null'); } catch { /* unlesbar: wie neu */ }
  const p = validPlace(saved, hasFactory, useUI.getState().factoryId);
  if (p) applyPlace(p);
  ready = true;
  later();
}
/** Beim Öffnen einer anderen Welt und beim Verlassen */
export const pausePlaces = () => { ready = false; };

/** Im Planer angelegte Fabrik: verschwindet wieder, wenn man ohne Plan abbricht */
export function closePlanner() {
  const ui = useUI.getState(), f = ui.plannerNew;
  ui.set({ plannerOpen: false, plannerPreset: undefined, plannerAt: undefined, plannerNew: undefined });
  if (f && !doc.nodes(f).size) { doc.deleteFactory(f); ui.setFactory(doc.factories()[0]?.id ?? null); }
}

function closeOverlays() {
  const a = document.activeElement;
  if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement) a.blur(); // übernimmt angefangene Eingaben
  const ui = useUI.getState();
  if (ui.plannerOpen) closePlanner();
  ui.set({ hubOpen: false, sftOpen: false, trainLink: null, sheet: null, ...(ui.sheet === 'routes' ? { routeId: null } : {}) });
}

/** open: Welt eines Eintrags wieder öffnen (Vorwärts nach dem Verlassen), leave: zur Startseite */
export function startNavigation(h: { open(w: WorldInfo): void; leave(): void }) {
  const onPop = () => {
    if (waiting) { clearTimeout(waiting); waiting = 0; later(); return; }
    const e = topEntry();
    if (!e || onLegal()) { later(); return; }
    const ui = useUI.getState();
    if (!e.world) { if (ui.world) h.leave(); return; }
    if (ui.world?.id !== e.world.id) { h.open(e.world); return; }
    if (!ready) return;
    if (!e.over) closeOverlays();
    const p = validPlace(e.place, hasFactory, useUI.getState().factoryId);
    if (p) applyPlace(p);
    later();
  };
  window.addEventListener('popstate', onPop);
  const offs = [useUI.subscribe(later), useOverview.subscribe(later)];
  later();
  return () => { window.removeEventListener('popstate', onPop); offs.forEach((f) => f()); };
}
