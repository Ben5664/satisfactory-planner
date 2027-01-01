import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import type { Doc } from '../model/doc';
import type { Entity, Op } from '../model/types';
import { matches, type LogEntry, type LogGone, type LogQuery } from '../game/changelog';
import { SESSION_ID, type Backend, type Ephemeral, type Handlers, type Peer } from './backend';
import { readOutbox, saveOutbox } from './outbox';
import { useUI } from '../state/ui';
import { t } from '../i18n';

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

// Link aus einer „Passwort vergessen“-Mail: supabase-js liest und entfernt die Angaben in der Adresse, darum vorher merken
/** Der Link aus der Mail ist abgelaufen oder wurde schon benutzt */
export const badAuthLink = typeof location !== 'undefined' && /error_code=otp_expired|error=access_denied/.test(location.hash);

export const supabase: SupabaseClient | null = URL && KEY ? createClient(URL, KEY) : null;
export const hasSupabase = !!supabase;
supabase?.auth.onAuthStateChange((ev) => { if (ev === 'PASSWORD_RECOVERY') useUI.getState().set({ passwordOpen: true }); });

/** Einträge des Änderungsverlaufs liegen als Typ „log“ in derselben Tabelle, gehören aber nicht zum Dokument */
const LOG = 'log';
interface Row { world_id: string; id: string; type: string; data: Entity | LogEntry; updated_at: number; deleted: boolean }
type Head = { id: string; updated_at: number; data?: Entity };

const PAGE = 1000;
const CHUNK = 500;
/** Wartezeiten bis zum nächsten Versuch (ms) */
const RETRY = [2000, 5000, 10000, 20000, 30000];
const retryIn = (n: number) => RETRY[Math.min(n, RETRY.length - 1)];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** War die Seite länger im Hintergrund (Handy gesperrt), kann die Live-Verbindung unbemerkt Änderungen verpasst haben */
const HIDDEN_MS = 30000;

/**
 * Online-Modus: Speichern in Supabase, Live-Änderungen über Realtime. Eine Änderung bleibt in `rows`, bis der Server sie
 * bestätigt hat. Nach jeder Unterbrechung wird nachgesendet und mit dem Stand auf dem Server abgeglichen.
 */
export class SupabaseBackend implements Backend {
  kind = 'supabase' as const;
  private ch: RealtimeChannel | null = null;
  private worldId = '';
  private doc: Doc | null = null;
  private rows = new Map<string, Row>();
  private sending = false;
  private tries = 0;
  private saveError = '';
  private stored = false;
  private timer = 0;
  private storeTimer = 0;
  private syncing = false;
  private syncAgain = false;
  private syncTimer = 0;
  private joined = false;
  private loaded = false;
  private closed = false;
  private hiddenAt = 0;
  private shown = '';
  private me: Peer | null = null;
  private h: Handlers | null = null;
  private lastEph = 0;
  private pendingEph: Ephemeral | null = null;

  async connect(worldId: string, doc: Doc, me: Peer, h: Handlers) {
    const sb = supabase!;
    this.worldId = worldId; this.doc = doc; this.me = me; this.h = h;
    this.status();
    // Erst abonnieren, dann laden, damit keine Änderung verloren geht
    const buffered: Op[] = [];
    this.ch = sb.channel('world:' + worldId, { config: { broadcast: { self: false }, presence: { key: me.id } } });
    this.ch
      .on('postgres_changes', { event: '*', schema: 'public', table: 'entities', filter: `world_id=eq.${worldId}` }, (p) => {
        const row = p.new as Row;
        if (!row || !row.id) return;
        if (row.type === LOG) {
          if (row.deleted) h.onLog({ id: row.id, v: Number(row.updated_at), gone: true }); else if (row.data) h.onLog(row.data as LogEntry);
          return;
        }
        // Sehr große Objekte kommen ohne Inhalt an: über den Abgleich holen
        if (!row.deleted && !row.data?.type) { void this.resync(); return; }
        const op: Op = row.deleted ? { t: 'del', id: row.id, v: Number(row.updated_at) } : { t: 'put', e: { ...(row.data as Entity), v: Number(row.updated_at) } };
        if (this.loaded) doc.apply([op], true); else buffered.push(op);
      })
      .on('broadcast', { event: 'eph' }, (p) => h.onEphemeral(p.payload as Ephemeral))
      .on('presence', { event: 'sync' }, () => {
        const st = this.ch?.presenceState<Peer>();
        if (!st) return;
        const peers: Peer[] = [];
        for (const list of Object.values(st)) if (list[0]) peers.push(list[0]);
        peers.sort((a, b) => (a.id === me.id ? -1 : b.id === me.id ? 1 : a.name.localeCompare(b.name)));
        h.onPeers(peers);
      });
    await new Promise<void>((resolve) => {
      // Nicht ewig auf die Live-Verbindung warten: kommt sie später, gleicht resync() ab
      setTimeout(resolve, 3000);
      // Wird nach jeder Unterbrechung erneut aufgerufen
      this.ch!.subscribe((status) => {
        if (this.closed) { resolve(); return; }
        this.joined = status === 'SUBSCRIBED';
        if (this.joined) { void this.ch?.track(this.me!); void this.flush(); void this.resync(); }
        this.status();
        resolve();
      });
    });
    let all: Head[] | null = null;
    for (let i = 0; !this.closed; i++) {
      all = await this.pages('id,data,updated_at');
      if (all) break;
      // Nie mit einer scheinbar leeren Welt weitermachen
      this.show('error', t('syncNoLoad'));
      await sleep(retryIn(i));
    }
    if (this.closed || !all) return;
    doc.load(all.map((r) => ({ ...r.data!, v: Number(r.updated_at) })));
    this.loaded = true;
    if (buffered.length) doc.apply(buffered, true);
    window.addEventListener('pagehide', this.onHide);
    window.addEventListener('online', this.onOnline);
    document.addEventListener('visibilitychange', this.onVisible);
    this.status();
  }

  /** Was beim letzten Mal nicht mehr gespeichert werden konnte, übernehmen und nachsenden */
  adoptOutbox() {
    const left = readOutbox<Row>(this.worldId);
    if (!left.rows.length || !this.doc) return;
    for (const r of left.rows) if (!this.rows.has(r.id)) this.rows.set(r.id, r);
    this.doc.apply(left.rows.filter((r) => r.type !== LOG).map((r): Op => (r.deleted ? { t: 'del', id: r.id, v: r.updated_at } : { t: 'put', e: { ...(r.data as Entity), v: r.updated_at } })), true);
    left.done();
    this.store();
    void this.flush();
  }

  disconnect() {
    this.closed = true;
    window.removeEventListener('pagehide', this.onHide);
    window.removeEventListener('online', this.onOnline);
    document.removeEventListener('visibilitychange', this.onVisible);
    clearTimeout(this.syncTimer);
    this.store();
    void this.flush();
    if (this.ch) void supabase!.removeChannel(this.ch);
    this.ch = null;
  }

  sendOps(ops: Op[]) {
    for (const op of ops) {
      if (op.t === 'put') {
        this.rows.set(op.e.id, { world_id: this.worldId, id: op.e.id, type: op.e.type, data: op.e, updated_at: op.e.v, deleted: false });
      } else {
        const prev = this.rows.get(op.id);
        this.rows.set(op.id, { world_id: this.worldId, id: op.id, type: prev?.type || 'deleted', data: prev?.data || ({ id: op.id } as Entity), updated_at: op.v, deleted: true });
      }
    }
    this.queued();
  }

  sendLog(e: LogEntry | LogGone) {
    const gone = 'gone' in e;
    this.rows.set(e.id, { world_id: this.worldId, id: e.id, type: LOG, data: gone ? ({ id: e.id, type: LOG } as LogEntry) : e, updated_at: e.v, deleted: gone });
    this.queued();
  }

  async readLog(q: LogQuery): Promise<LogEntry[]> {
    let s = supabase!.from('entities').select('data').eq('world_id', this.worldId).eq('type', LOG).eq('deleted', false);
    const has: Record<string, unknown> = { ...(q.factory ? { f: q.factory } : {}), ...(q.by ? { by: q.by } : {}), ...(q.id ? { c: [{ ids: [q.id] }] } : {}) };
    if (Object.keys(has).length) s = s.contains('data', has);
    if (q.before) s = s.lt('updated_at', q.before);
    // Was der Server noch nicht bestätigt hat, gilt vor dem, was er liefert
    const own = new Map([...this.rows].filter(([, r]) => r.type === LOG));
    const { data, error } = await s.order('updated_at', { ascending: false }).limit(q.limit);
    if (error) throw error;
    const list = (data as { data: LogEntry }[]).map((r) => r.data), last = list.length === q.limit ? list[list.length - 1].v : 0;
    const open = [...own.values()].filter((r) => !r.deleted && r.updated_at >= last && matches(r.data as LogEntry, q)).map((r) => r.data as LogEntry);
    return [...open, ...list.filter((e) => !own.has(e.id))].sort((a, b) => b.v - a.v);
  }

  private queued() {
    if (this.tries) {
      // Störung: gleich im Browser ablegen, gesendet wird beim nächsten Versuch
      if (!this.storeTimer) this.storeTimer = window.setTimeout(() => { this.storeTimer = 0; this.store(); }, 300);
      this.status();
    } else if (!this.timer) this.timer = window.setTimeout(() => void this.flush(), 120);
  }

  private flush = async () => {
    clearTimeout(this.timer); this.timer = 0;
    if (this.sending || !this.rows.size) return;
    this.sending = true;
    const batch = [...this.rows.values()].slice(0, CHUNK);
    let error: { message: string; code?: string } | null;
    try {
      ({ error } = await supabase!.from('entities').upsert(batch, { onConflict: 'world_id,id' }).abortSignal(AbortSignal.timeout(20000)));
    } catch (e) { error = { message: String((e as Error).message || e) }; }
    this.sending = false;
    if (error) {
      this.tries++;
      this.saveError = error.code === '42501' ? t('syncDenied') : t('syncUnsaved');
    } else {
      this.tries = 0;
      // Inzwischen erneut Geändertes bleibt stehen
      for (const r of batch) if (this.rows.get(r.id) === r) this.rows.delete(r.id);
    }
    if (error || this.stored || this.closed) this.store();
    this.status();
    // Nach dem Verlassen der Welt liegt der Rest im Postausgang
    if (this.rows.size && !(error && this.closed)) this.timer = window.setTimeout(() => void this.flush(), error ? retryIn(this.tries - 1) : 0);
  };

  private store() {
    this.stored = this.rows.size > 0;
    if (!saveOutbox(this.worldId, SESSION_ID, [...this.rows.values()])) console.warn('Postausgang passt nicht in den Browser-Speicher');
  }

  private onHide = () => { if (this.rows.size) { this.store(); void this.flush(); } };
  private onOnline = () => { void this.flush(); void this.resync(); };
  private onVisible = () => {
    if (document.visibilityState === 'hidden') { this.hiddenAt = Date.now(); this.onHide(); return; }
    if (this.hiddenAt && Date.now() - this.hiddenAt > HIDDEN_MS) this.onOnline();
    this.hiddenAt = 0;
  };

  /** Alle Objekte der Welt seitenweise nach ID (stabil, auch wenn währenddessen gelöscht wird); null bei einem Fehler */
  private async pages(cols: string): Promise<Head[] | null> {
    const out: Head[] = [];
    try {
      for (let last = ''; ;) {
        let q = supabase!.from('entities').select(cols).eq('world_id', this.worldId).eq('deleted', false).neq('type', LOG).retry(false);
        if (last) q = q.gt('id', last);
        const { data, error } = await q.order('id').limit(PAGE);
        if (error || !data) return null;
        out.push(...(data as unknown as Head[]));
        if (data.length < PAGE) return out;
        last = out[out.length - 1].id;
      }
    } catch { return null; }
  }

  /** Verpasste Änderungen nachholen: erst nur die Stände vergleichen, dann laden, was neuer ist */
  private async resync() {
    if (!this.loaded || this.closed) return;
    if (this.syncing) { this.syncAgain = true; return; }
    this.syncing = true; this.syncAgain = false;
    clearTimeout(this.syncTimer);
    const ok = await this.pull();
    this.syncing = false;
    if (this.closed) return;
    if (!ok) this.syncTimer = window.setTimeout(() => void this.resync(), 10000);
    else if (this.syncAgain) void this.resync();
  }

  private async pull(): Promise<boolean> {
    const doc = this.doc!;
    const before = new Map([...doc.entities.values()].map((e) => [e.id, e.v]));
    const heads = await this.pages('id,updated_at');
    if (!heads) return false;
    const newer = heads.filter((r) => Number(r.updated_at) > Math.max(doc.get(r.id)?.v ?? -1, doc.tombs.get(r.id) ?? -1, this.rows.get(r.id)?.updated_at ?? -1));
    let got: Head[] = [];
    if (newer.length > 2000) {
      const all = await this.pages('id,data,updated_at');
      if (!all) return false;
      got = all;
    } else {
      for (let i = 0; i < newer.length; i += 100) {
        const { data, error } = await supabase!.from('entities').select('id,data,updated_at').eq('world_id', this.worldId).eq('deleted', false).in('id', newer.slice(i, i + 100).map((r) => r.id));
        if (error || !data) return false;
        got.push(...(data as unknown as Head[]));
      }
    }
    if (this.closed) return true;
    const ops: Op[] = got.map((r) => ({ t: 'put', e: { ...r.data!, v: Number(r.updated_at) } }));
    // Was vorher da war, unverändert ist und auf dem Server fehlt, hat jemand gelöscht
    const there = new Set(heads.map((r) => r.id));
    for (const [id, v] of before) if (!there.has(id) && !this.rows.has(id) && doc.get(id)?.v === v) ops.push({ t: 'del', id, v });
    if (ops.length) doc.apply(ops, true);
    return true;
  }

  private status() {
    if (this.closed) return;
    let open = 0;
    if (this.tries) for (const r of this.rows.values()) if (r.type !== LOG) open++;
    if (open) this.show('error', this.saveError.replace('{n}', String(open)));
    else if (!this.loaded) this.show('connecting');
    else if (this.joined) this.show('online');
    else this.show('offline', t('syncOffline'));
  }
  /** Nur Änderungen melden, damit andere Hinweise in der Kopfzeile stehen bleiben */
  private show(s: 'connecting' | 'online' | 'offline' | 'error', msg?: string) {
    const k = s + (msg || '');
    if (k === this.shown) return;
    this.shown = k;
    this.h?.onStatus(s, msg);
  }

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

export async function removeMember(worldId: string, userId: string) {
  const { data, error } = await supabase!.from('world_members').delete().eq('world_id', worldId).eq('user_id', userId).select('user_id');
  if (error) throw error;
  if (!data?.length) throw new Error(t('memberRemoveDenied'));
}

export interface Invite { code: string; role: 'editor' | 'viewer'; created_at: string }
export async function listInvites(worldId: string): Promise<Invite[]> {
  const { data, error } = await supabase!.from('world_invites').select('code, role, created_at').eq('world_id', worldId).order('created_at', { ascending: false });
  if (error) throw error;
  return data as Invite[];
}
export async function revokeInvite(code: string) {
  const { error } = await supabase!.from('world_invites').delete().eq('code', code);
  if (error) throw error;
}
