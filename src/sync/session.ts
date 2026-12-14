import { doc } from '../model/doc';
import { useUI, remote } from '../state/ui';
import { LocalBackend } from './local';
import { SupabaseBackend } from './supabase';
import { PEER_COLORS, SESSION_ID, type Backend, type Ephemeral, type Peer } from './backend';

let backend: Backend | null = null;
let me: Peer = {
  id: SESSION_ID,
  userId: 'local',
  name: localStorage.getItem('sp.name') || 'Pionier',
  color: PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)],
};

export const getMe = () => me;
export const peerColor = (sid: string) => useUI.getState().peers.find((p) => p.id === sid)?.color || '#aaa';
export const peerName = (sid: string) => useUI.getState().peers.find((p) => p.id === sid)?.name || '?';

export async function openWorld(kind: 'local' | 'supabase', worldId: string, opts: { userId?: string; name?: string; readOnly?: boolean }) {
  closeWorld();
  me = { ...me, userId: opts.userId || 'local', name: opts.name || me.name };
  doc.userId = me.userId;
  doc.readOnly = !!opts.readOnly;
  backend = kind === 'local' ? new LocalBackend() : new SupabaseBackend();
  const ui = useUI.getState();
  await backend.connect(worldId, doc, me, {
    onPeers: (p) => useUI.getState().setPeers(p),
    onEphemeral: (m) => remote.handle(m),
    onStatus: (s, msg) => useUI.getState().setStatus(s, msg),
  });
  doc.setSender((ops) => backend?.sendOps(ops));
  const facs = doc.factories();
  ui.setFactory(facs[0]?.id ?? null);
}

export function closeWorld() {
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
