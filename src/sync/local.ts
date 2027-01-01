import type { Doc } from '../model/doc';
import type { Entity, Op } from '../model/types';
import type { Backend, Ephemeral, Handlers, Peer } from './backend';
import { matches, type LogEntry, type LogGone, type LogQuery } from '../game/changelog';

/** Der Verlauf teilt sich den Browser-Speicher mit der Welt: Ältestes fällt weg (Zeichen) */
const LOG_MAX = 400_000;
const logKey = (worldId: string) => 'sp.log.' + worldId;
const loadLog = (worldId: string): LogEntry[] => { try { return JSON.parse(localStorage.getItem(logKey(worldId)) || '[]'); } catch { return []; } };
export const clearLocalLog = (worldId: string) => localStorage.removeItem(logKey(worldId));

/**
 * Lokaler Modus: speichert im Browser (localStorage) und synchronisiert
 * live zwischen mehreren Tabs desselben Browsers.
 */
export class LocalBackend implements Backend {
  kind = 'local' as const;
  private ch: BroadcastChannel | null = null;
  private doc: Doc | null = null;
  private worldId = '';
  private saveTimer = 0;
  private peers = new Map<string, Peer & { seen: number }>();
  private me: Peer | null = null;
  private hb = 0;
  private h: Handlers | null = null;

  async connect(worldId: string, doc: Doc, me: Peer, h: Handlers) {
    this.worldId = worldId; this.doc = doc; this.me = me; this.h = h;
    const raw = localStorage.getItem('sp.world.' + worldId);
    doc.load(raw ? (JSON.parse(raw) as Entity[]) : []);
    this.ch = new BroadcastChannel('sp.' + worldId);
    this.ch.onmessage = (ev) => {
      const m = ev.data;
      if (m.k === 'ops') { doc.apply(m.ops, true); }
      else if (m.k === 'log') h.onLog(m.e);
      else if (m.k === 'eph') h.onEphemeral(m.msg);
      else if (m.k === 'hello' || m.k === 'presence') {
        this.peers.set(m.peer.id, { ...m.peer, seen: Date.now() });
        if (m.k === 'hello') this.ch?.postMessage({ k: 'presence', peer: this.me });
        this.emitPeers();
      } else if (m.k === 'bye') { this.peers.delete(m.id); this.emitPeers(); }
    };
    this.ch.postMessage({ k: 'hello', peer: me });
    this.hb = window.setInterval(() => {
      this.ch?.postMessage({ k: 'presence', peer: this.me });
      const now = Date.now();
      for (const [id, p] of this.peers) if (now - p.seen > 6000) this.peers.delete(id);
      this.emitPeers();
    }, 2000);
    window.addEventListener('beforeunload', this.bye);
    h.onStatus('online');
    this.emitPeers();
  }

  private bye = () => { this.ch?.postMessage({ k: 'bye', id: this.me?.id }); this.flush(); };

  private emitPeers() {
    this.h?.onPeers([this.me!, ...[...this.peers.values()].filter((p) => p.id !== this.me!.id)]);
  }

  disconnect() {
    this.bye();
    window.removeEventListener('beforeunload', this.bye);
    clearInterval(this.hb);
    this.ch?.close();
    this.ch = null;
  }

  private flush() {
    if (!this.doc || !this.worldId) return;
    clearTimeout(this.saveTimer);
    try {
      localStorage.setItem('sp.world.' + this.worldId, JSON.stringify(this.doc.snapshot()));
    } catch {
      // Browser-Speicher voll (sehr große Welt im lokalen Modus)
      this.h?.onStatus('error', 'Browser-Speicher voll – diese Welt ist für den lokalen Modus zu groß. Bitte eine Online-Welt nutzen.');
    }
  }

  sendOps(ops: Op[]) {
    this.ch?.postMessage({ k: 'ops', ops });
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.flush(), 400);
  }

  /** Neueste zuerst gespeichert */
  sendLog(e: LogEntry | LogGone) {
    this.ch?.postMessage({ k: 'log', e });
    const list = loadLog(this.worldId).filter((x) => x.id !== e.id);
    if (!('gone' in e)) list.unshift(e);
    let size = 0;
    const keep = list.filter((x) => (size += JSON.stringify(x).length) <= LOG_MAX);
    try { localStorage.setItem(logKey(this.worldId), JSON.stringify(keep)); } catch { /* voll: Die Welt selbst ist wichtiger */ }
  }

  async readLog(q: LogQuery) { return loadLog(this.worldId).filter((e) => matches(e, q)).sort((a, b) => b.v - a.v).slice(0, q.limit); }

  sendEphemeral(msg: Ephemeral) { this.ch?.postMessage({ k: 'eph', msg }); }

  updatePresence(me: Peer) { this.me = me; this.ch?.postMessage({ k: 'presence', peer: me }); this.emitPeers(); }
}

export interface LocalWorld { id: string; name: string }
export function listLocalWorlds(): LocalWorld[] {
  try { return JSON.parse(localStorage.getItem('sp.worlds') || '[]'); } catch { return []; }
}
export function saveLocalWorlds(w: LocalWorld[]) { localStorage.setItem('sp.worlds', JSON.stringify(w)); }
