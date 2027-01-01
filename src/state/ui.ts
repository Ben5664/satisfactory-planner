import { create } from 'zustand';
import type { Peer, Ephemeral } from '../sync/backend';
import type { NodeKind } from '../model/types';
import { hasUnreadNews } from '../news';

/** Gebäude, das gerade platziert wird (wie die Baupistole im Spiel). */
export interface PlaceSpec { kind: NodeKind; building?: string; recipe?: string; item?: string; rate?: number; label?: string; rot: number; mode?: 'load' | 'unload'; /** eigene Vorlage statt eines einzelnen Gebäudes */ tpl?: string }

export type View = 'plan' | 'global' | 'rail' | 'overview' | 'recipes' | 'world';

/** Blatt, das in der mobilen Ansicht über dem Plan liegt */
export type Sheet = 'lists' | 'build' | 'details' | 'more' | 'routes' | 'rail';

export interface Camera { x: number; y: number; z: number }

export interface WorldInfo { kind: 'local' | 'supabase'; id: string; name: string; role: 'owner' | 'editor' | 'viewer' }

interface UIState {
  world: WorldInfo | null;
  view: View;
  factoryId: string | null;
  selection: Set<string>;
  peers: Peer[];
  status: string;
  statusMsg?: string;
  snap8: boolean;
  plannerOpen: boolean;
  /** Dialog „Zentrallager anlegen“ */
  hubOpen: boolean;
  /** Dialog „Neues Passwort“ (nach dem Link aus der Mail oder von Hand geöffnet) */
  passwordOpen: boolean;
  /** Import aus satisfactorytools.com */
  sftOpen: boolean;
  /** Dialog „Bahnanbindung planen“ */
  trainLink: { factoryId: string; item: string; dir: 'load' | 'unload' } | null;
  plannerPreset?: { item: string; rate: number } | { item: string; rate: number }[];
  /** Für den Planer neu angelegte Fabrik: verschwindet wieder, wenn man ohne Plan abbricht */
  plannerNew?: string;
  plannerAt?: { x: number; y: number };
  focusLine: string | null;
  /** Nur diese Höhe bearbeiten (andere Ebenen blass); null = alle */
  level: number | null;
  place: PlaceSpec | null;
  /** Stufe für neue Bänder (1–6) und Rohre (1–2) */
  beltTier: number;
  pipeTier: number;
  anim: boolean;
  /** Im Gesamtplan geöffnete Route */
  routeId: string | null;
  /** Fabrikplan: Detailplan (alle Gebäude) oder Kompaktansicht (Flussdiagramm je Rezept) */
  planMode: 'detail' | 'compact';
  /** Zeitablauf der geöffneten Fabrik („Simulieren“): aus, läuft, angehalten; gesteuert über state/liveRun.ts */
  live: 'off' | 'run' | 'pause';
  liveSpeed: number;
  /** Mobile Ansicht: offenes Blatt (am PC immer null) */
  sheet: Sheet | null;
  /** Touch: Tippen fügt zur Auswahl hinzu, Ziehen markiert einen Bereich (ersetzt Umschalt + Maus) */
  multi: boolean;
  /** Touch: angetippter Anschluss, der auf sein Ziel wartet */
  connectFrom: { node: string; port: number } | null;
  /** Einführung in die Fingerbedienung noch nicht bestätigt */
  touchHelp: boolean;
  /** Aus der Übersicht angesprungenes To-do, wird in der Fabrik kurz hervorgehoben */
  todoId: string | null;
  /** Neue Einträge auf der Seite „Neuigkeiten“ seit dem letzten Besuch */
  newsUnread: boolean;
  setView(v: View): void;
  setFactory(id: string | null): void;
  select(ids: Iterable<string>, add?: boolean): void;
  setPeers(p: Peer[]): void;
  setStatus(s: string, msg?: string): void;
  set(p: Partial<UIState>): void;
}

export const useUI = create<UIState>((set) => ({
  world: null,
  view: 'plan',
  factoryId: null,
  selection: new Set(),
  peers: [],
  status: 'offline',
  snap8: false,
  plannerOpen: false,
  hubOpen: false,
  passwordOpen: false,
  sftOpen: false,
  trainLink: null,
  focusLine: null,
  routeId: null,
  planMode: typeof localStorage !== 'undefined' && localStorage.getItem('sp.planMode') === 'compact' ? 'compact' : 'detail',
  live: 'off',
  liveSpeed: 1,
  sheet: null,
  multi: false,
  connectFrom: null,
  todoId: null,
  touchHelp: typeof localStorage !== 'undefined' && !localStorage.getItem('sp.touchHelp'),
  newsUnread: typeof localStorage !== 'undefined' && hasUnreadNews(localStorage),
  level: null,
  place: null,
  beltTier: Number(typeof localStorage !== 'undefined' && localStorage.getItem('sp.beltTier')) || 1,
  pipeTier: Number(typeof localStorage !== 'undefined' && localStorage.getItem('sp.pipeTier')) || 1,
  anim: typeof localStorage === 'undefined' || localStorage.getItem('sp.anim') !== '0',
  setView: (view) => set({ view }),
  setFactory: (factoryId) => set({ factoryId, selection: new Set(), level: null, connectFrom: null }),
  select: (ids, add) => set((s) => {
    const sel = add ? new Set(s.selection) : new Set<string>();
    for (const id of ids) { if (add && sel.has(id)) sel.delete(id); else sel.add(id); }
    return { selection: sel };
  }),
  setPeers: (peers) => set({ peers }),
  setStatus: (status, statusMsg) => set({ status, statusMsg }),
  set: (p) => set(p),
}));

/** Flüchtiger Zustand anderer Nutzer (außerhalb von React für Performance) */
export const remote = {
  cursors: new Map<string, { factoryId: string; x: number; y: number; t: number }>(),
  drags: new Map<string, { factoryId: string; ids: string[]; dx: number; dy: number }>(),
  listeners: new Set<() => void>(),
  handle(msg: Ephemeral) {
    if (msg.t === 'cursor') remote.cursors.set(msg.sid, { factoryId: msg.factoryId, x: msg.x, y: msg.y, t: Date.now() });
    else if (msg.t === 'drag') remote.drags.set(msg.sid, { factoryId: msg.factoryId, ids: msg.ids, dx: msg.dx, dy: msg.dy });
    else if (msg.t === 'dragend') remote.drags.delete(msg.sid);
    for (const l of remote.listeners) l();
  },
};

export const cameras = new Map<string, Camera>();
