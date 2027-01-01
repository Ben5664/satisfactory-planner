import type { Doc } from '../model/doc';
import type { Op } from '../model/types';
import type { LogEntry, LogGone, LogQuery } from '../game/changelog';

export interface Peer {
  id: string; // Sitzungs-ID
  userId: string;
  name: string;
  color: string;
  factoryId?: string;
}

/** Flüchtige Nachrichten (nicht gespeichert): Mauszeiger und Verschieben in Echtzeit */
export type Ephemeral =
  | { t: 'cursor'; sid: string; factoryId: string; x: number; y: number }
  | { t: 'drag'; sid: string; factoryId: string; ids: string[]; dx: number; dy: number }
  | { t: 'dragend'; sid: string };

export interface Handlers {
  onPeers(peers: Peer[]): void;
  onEphemeral(msg: Ephemeral): void;
  /** Eintrag im Änderungsverlauf von jemand anderem (neu, ergänzt oder zurückgenommen) */
  onLog(e: LogEntry | LogGone): void;
  onStatus(s: 'connecting' | 'online' | 'offline' | 'error', msg?: string): void;
}

export interface Backend {
  kind: 'local' | 'supabase';
  connect(worldId: string, doc: Doc, me: Peer, h: Handlers): Promise<void>;
  disconnect(): void;
  sendOps(ops: Op[]): void;
  sendLog(e: LogEntry | LogGone): void;
  /** Verlauf seitenweise, Neuestes zuerst; wird nur beim Ansehen geladen */
  readLog(q: LogQuery): Promise<LogEntry[]>;
  sendEphemeral(msg: Ephemeral): void;
  updatePresence(me: Peer): void;
}

export const SESSION_ID = Math.random().toString(36).slice(2, 10);

export const PEER_COLORS = ['#fa9549', '#5fb0ff', '#7ad37a', '#e66a9a', '#c79bff', '#ffd35c', '#4fd1c5', '#ff7b6b'];
