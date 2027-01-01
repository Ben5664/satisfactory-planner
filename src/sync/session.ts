import { doc } from '../model/doc';
import { useUI, remote } from '../state/ui';
import { LocalBackend } from './local';
import { SupabaseBackend } from './supabase';
import { Recorder, type LogEntry, type LogGone, type LogQuery } from '../game/changelog';
import { PEER_COLORS, SESSION_ID, type Backend, type Ephemeral, type Peer } from './backend';

let backend: Backend | null = null;
let recorder: Recorder | null = null;
const logWatchers = new Set<(e: LogEntry | LogGone) => void>();
const tellLog = (e: LogEntry | LogGone) => { for (const l of logWatchers) l(e); };
/** Meldet neue und ergänzte Einträge im Verlauf, eigene wie fremde */
export const watchLog = (l: (e: LogEntry | LogGone) => void) => { logWatchers.add(l); return () => { logWatchers.delete(l); }; };
export async function readLog(q: LogQuery): Promise<LogEntry[]> { recorder?.flush(); return (await backend?.readLog(q)) || []; }
let me: Peer = {
  id: SESSION_ID,
  userId: 'local',
  name: localStorage.getItem('sp.name') || 'Pionier',
  color: PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)],
};

export const getMe = () => me;
export const peerColor = (sid: string) => useUI.getState().peers.find((p) => p.id === sid)?.color || '#aaa';
export const peerName = (sid: string) => useUI.getState().peers.find((p) => p.id === sid)?.name || '?';

/** Welt öffnen. false, wenn inzwischen eine andere Welt geöffnet oder diese verlassen wurde. */
export async function openWorld(kind: 'local' | 'supabase', worldId: string, opts: { userId?: string; name?: string; readOnly?: boolean }): Promise<boolean> {
  closeWorld();
  me = { ...me, userId: opts.userId || 'local', name: opts.name || me.name };
  doc.userId = me.userId;
  // Bis alles geladen ist, nichts ändern lassen: Eingaben gingen sonst beim Laden verloren
  doc.load([]);
  doc.readOnly = true;
  const b = (backend = kind === 'local' ? new LocalBackend() : new SupabaseBackend());
  const r = (recorder = new Recorder(() => ({ by: me.userId, n: me.name }), (id) => doc.get(id), (e) => { b.sendLog(e); tellLog(e); }));
  // Vor connect(): Beim Verlassen der Seite muss der Verlauf im Postausgang liegen, bevor das Backend ihn ablegt
  window.addEventListener('pagehide', flushLog);
  document.addEventListener('visibilitychange', flushLog);
  const ui = useUI.getState();
  ui.setFactory(null);
  await b.connect(worldId, doc, me, {
    onPeers: (p) => useUI.getState().setPeers(p),
    onEphemeral: (m) => remote.handle(m),
    onLog: tellLog,
    onStatus: (s, msg) => useUI.getState().setStatus(s, msg),
  });
  if (backend !== b) return false;
  doc.readOnly = !!opts.readOnly;
  doc.setSender((ops) => b.sendOps(ops));
  doc.onLocal = (edits, at, reason) => r.record(edits, at, reason);
  doc.onRemote = (ids) => r.touched(ids);
  if (b instanceof SupabaseBackend && !opts.readOnly) b.adoptOutbox();
  ui.setFactory(doc.factories()[0]?.id ?? null);
  return true;
}

function flushLog() { recorder?.flush(); }

export function closeWorld() {
  recorder?.seal();
  recorder = null;
  doc.onLocal = doc.onRemote = null;
  window.removeEventListener('pagehide', flushLog);
  document.removeEventListener('visibilitychange', flushLog);
  doc.setSender(null);
  backend?.disconnect();
  backend = null;
  remote.cursors.clear(); remote.drags.clear();
}

export function sendEphemeral(m: Ephemeral) { backend?.sendEphemeral(m); }

export function setPresenceFactory(factoryId: string | null) {
  me = { ...me, factoryId: factoryId || undefined };
  backend?.updatePresence(me);
}

export function setMyName(name: string) {
  localStorage.setItem('sp.name', name);
  me = { ...me, name };
  backend?.updatePresence(me);
}
