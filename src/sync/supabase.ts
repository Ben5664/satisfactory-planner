import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import type { Doc } from '../model/doc';
import type { Entity, Op } from '../model/types';
import type { Backend, Ephemeral, Handlers, Peer } from './backend';

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabase: SupabaseClient | null = URL && KEY ? createClient(URL, KEY) : null;
export const hasSupabase = !!supabase;

interface Row { world_id: string; id: string; type: string; data: Entity; updated_at: number; deleted: boolean }

/** Online-Modus: Speichern in Supabase, Live-Änderungen über Realtime. */
export class SupabaseBackend implements Backend {
  kind = 'supabase' as const;
  private ch: RealtimeChannel | null = null;
  private worldId = '';
  private queue = new Map<string, Row>();
  private timer = 0;
  private me: Peer | null = null;
  private h: Handlers | null = null;
  private lastEph = 0;
  private pendingEph: Ephemeral | null = null;

  async connect(worldId: string, doc: Doc, me: Peer, h: Handlers) {
    const sb = supabase!;
    this.worldId = worldId; this.me = me; this.h = h;
    h.onStatus('connecting');
    // Erst abonnieren, dann laden, damit keine Änderung verloren geht
    const buffered: Op[] = [];
    let loaded = false;
    this.ch = sb.channel('world:' + worldId, { config: { broadcast: { self: false }, presence: { key: me.id } } });
    this.ch
      .on('postgres_changes', { event: '*', schema: 'public', table: 'entities', filter: `world_id=eq.${worldId}` }, (p) => {
        const row = p.new as Row;
        if (!row || !row.id) return;
        const op: Op = row.deleted ? { t: 'del', id: row.id, v: Number(row.updated_at) } : { t: 'put', e: { ...row.data, v: Number(row.updated_at) } };
        if (loaded) doc.apply([op], true); else buffered.push(op);
      })
      .on('broadcast', { event: 'eph' }, (p) => h.onEphemeral(p.payload as Ephemeral))
      .on('presence', { event: 'sync' }, () => {
        const st = this.ch!.presenceState<Peer>();
        const peers: Peer[] = [];
        for (const list of Object.values(st)) if (list[0]) peers.push(list[0]);
        peers.sort((a, b) => (a.id === me.id ? -1 : b.id === me.id ? 1 : a.name.localeCompare(b.name)));
        h.onPeers(peers);
      });
    await new Promise<void>((resolve) => {
      this.ch!.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') { await this.ch!.track(this.me!); h.onStatus('online'); resolve(); }
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { h.onStatus('error', status); resolve(); }
        else if (status === 'CLOSED') h.onStatus('offline');
      });
    });
    const all: Entity[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('entities').select('id,data,updated_at').eq('world_id', worldId).eq('deleted', false).range(from, from + 999);
      if (error) { h.onStatus('error', error.message); break; }
      for (const r of data as { id: string; data: Entity; updated_at: number }[]) all.push({ ...r.data, v: Number(r.updated_at) });
      if (!data || data.length < 1000) break;
    }
    doc.load(all);
    loaded = true;
    if (buffered.length) doc.apply(buffered, true);
    window.addEventListener('beforeunload', this.flushNow);
  }

  disconnect() {
    this.flushNow();
    window.removeEventListener('beforeunload', this.flushNow);
    if (this.ch) supabase!.removeChannel(this.ch);
    this.ch = null;
  }

  sendOps(ops: Op[]) {
    for (const op of ops) {
      if (op.t === 'put') {
        this.queue.set(op.e.id, { world_id: this.worldId, id: op.e.id, type: op.e.type, data: op.e, updated_at: op.e.v, deleted: false });
      } else {
        const prev = this.queue.get(op.id);
        this.queue.set(op.id, { world_id: this.worldId, id: op.id, type: prev?.type || 'deleted', data: prev?.data || ({ id: op.id } as Entity), updated_at: op.v, deleted: true });
      }
    }
    if (!this.timer) this.timer = window.setTimeout(() => this.flushNow(), 120);
  }

  private flushNow = () => {
    clearTimeout(this.timer); this.timer = 0;
    if (!this.queue.size) return;
    const rows = [...this.queue.values()];
    this.queue.clear();
    for (let i = 0; i < rows.length; i += 500) {
      supabase!.from('entities').upsert(rows.slice(i, i + 500), { onConflict: 'world_id,id' }).then(({ error }) => {
        if (error) this.h?.onStatus('error', 'Speichern fehlgeschlagen: ' + error.message);
      });
    }
  };

  /** Flüchtige Nachrichten werden auf ~20/s gedrosselt */
  sendEphemeral(msg: Ephemeral) {
    const now = performance.now();
    if (msg.t !== 'dragend' && now - this.lastEph < 50) {
      const first = !this.pendingEph;
      this.pendingEph = msg;
      if (first) setTimeout(() => { const m = this.pendingEph; this.pendingEph = null; if (m) this.sendEphemeral(m); }, 50);
      return;
    }
    this.lastEph = now;
    this.ch?.send({ type: 'broadcast', event: 'eph', payload: msg });
  }

  updatePresence(me: Peer) { this.me = me; this.ch?.track(me); }
}

export interface RemoteWorld { id: string; name: string; role: 'owner' | 'editor' | 'viewer'; created?: string }

export async function listRemoteWorlds(): Promise<RemoteWorld[]> {
  const sb = supabase!;
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return [];
  const { data, error } = await sb.from('world_members').select('role, worlds(id, name, created_at)').eq('user_id', u.user.id);
  if (error) throw error;
  return (data as unknown as { role: RemoteWorld['role']; worlds: { id: string; name: string; created_at?: string } }[])
    .filter((r) => r.worlds)
    .map((r) => ({ id: r.worlds.id, name: r.worlds.name, role: r.role, created: r.worlds.created_at }))
    .sort((a, b) => (a.created || '').localeCompare(b.created || ''));
}

export async function createRemoteWorld(name: string, memberName: string): Promise<string> {
  const { data, error } = await supabase!.rpc('create_world', { world_name: name, member_name: memberName });
  if (error) throw error;
  return data as string;
}

export async function joinRemoteWorld(code: string, memberName: string): Promise<string> {
  const { data, error } = await supabase!.rpc('join_world', { invite_code: code.trim(), member_name: memberName });
  if (error) throw error;
  return data as string;
}

/** Anzahl Fabriken einer Online-Welt (für die Rückfrage beim Löschen) */
export async function remoteFactoryCount(worldId: string): Promise<number> {
  const { count, error } = await supabase!.from('entities').select('id', { count: 'exact', head: true })
    .eq('world_id', worldId).eq('type', 'factory').eq('deleted', false);
  if (error) throw error;
  return count ?? 0;
}

/** Löscht eine Online-Welt samt Inhalt (nur Besitzer, per RLS abgesichert). Gibt false zurück, wenn nichts gelöscht wurde. */
export async function deleteRemoteWorld(worldId: string): Promise<boolean> {
  const { data, error } = await supabase!.from('worlds').delete().eq('id', worldId).select('id');
  if (error) throw error;
  return !!data?.length;
}

export async function createInvite(worldId: string, role: 'editor' | 'viewer'): Promise<string> {
  const { data, error } = await supabase!.from('world_invites').insert({ world_id: worldId, role }).select('code').single();
  if (error) throw error;
  return (data as { code: string }).code;
}

export async function listMembers(worldId: string) {
  const { data, error } = await supabase!.from('world_members').select('user_id, role, display_name').eq('world_id', worldId);
  if (error) throw error;
  return data as { user_id: string; role: string; display_name: string | null }[];
}

export async function setMemberRole(worldId: string, userId: string, role: string) {
  const { error } = await supabase!.from('world_members').update({ role }).eq('world_id', worldId).eq('user_id', userId);
  if (error) throw error;
}
