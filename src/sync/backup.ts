import { doc, type Doc } from '../model/doc';
import type { Entity, Op } from '../model/types';

/**
 * Sicherungen einer Welt in diesem Browser (IndexedDB). Automatisch beim Öffnen, alle 10 Minuten (wenn sich etwas
 * geändert hat), beim Verlassen und vor größeren Eingriffen, dazu jederzeit von Hand.
 */
export type BackupKind = 'auto' | 'manual' | 'before';
export interface BackupMeta { id: string; world: string; at: number; kind: BackupKind; factories: number; buildings: number; /** Kennung des Stands, damit Gleiches nicht doppelt gesichert wird */ sig: string }
interface WorldRef { kind: 'local' | 'supabase'; id: string; role?: string }

const EVERY = 10 * 60 * 1000;
const HOUR = 3600 * 1000, DAY = 24 * HOUR;
const keyOf = (w: WorldRef) => `${w.kind}:${w.id}`;

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (opening ||= new Promise((res, rej) => {
    const r = indexedDB.open('sp-backups', 1);
    // Liste und Inhalt getrennt, damit die Liste ohne die großen Daten lädt
    r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'id' }).createIndex('world', 'world'); r.result.createObjectStore('data'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { opening = null; rej(r.error); };
  }));
}
const ask = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const finished = (tx: IDBTransaction) => new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });

const pipe = (b: Blob, s: ReadableWritablePair<Uint8Array, BufferSource>) => new Response(b.stream().pipeThrough(s as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>));
async function pack(text: string): Promise<ArrayBuffer | string> {
  if (typeof CompressionStream === 'undefined') return text;
  return pipe(new Blob([text]), new CompressionStream('gzip')).arrayBuffer();
}
const unpack = async (d: ArrayBuffer | string) => (typeof d === 'string' ? d : pipe(new Blob([d]), new DecompressionStream('gzip')).text());

const watchers = new Set<() => void>();
/** Meldet jede neue Sicherung */
export const watchBackups = (l: () => void) => { watchers.add(l); return () => { watchers.delete(l); }; };

/** Neueste zuerst */
export async function listBackups(w: WorldRef): Promise<BackupMeta[]> {
  const all = await ask((await db()).transaction('meta').objectStore('meta').index('world').getAll(keyOf(w)) as IDBRequest<BackupMeta[]>);
  return all.sort((a, b) => b.at - a.at);
}

export function signature(d: Doc): string {
  let v = 0;
  for (const e of d.entities.values()) if (e.v > v) v = e.v;
  return `${d.entities.size}:${v}`;
}

/**
 * Welche Sicherungen weg können: von Hand angelegte bleiben, sonst die neuesten 6, danach eine je Stunde für einen Tag
 * und eine je Tag für zwei Wochen.
 */
export function expired(list: BackupMeta[], now: number): BackupMeta[] {
  const seen = new Set<string>();
  return list.filter((b) => b.kind !== 'manual').sort((a, b) => b.at - a.at).filter((b, i) => {
    if (i < 6) return false;
    const age = now - b.at;
    if (age > 14 * DAY) return true;
    const slot = age < DAY ? 'h' + Math.floor(b.at / HOUR) : 'd' + Math.floor(b.at / DAY);
    if (seen.has(slot)) return true;
    seen.add(slot);
    return false;
  });
}

/** Aktuellen Stand sichern. null, wenn die Welt leer ist oder derselbe Stand schon gesichert wurde. */
export async function makeBackup(w: WorldRef, kind: BackupKind): Promise<BackupMeta | null> {
  const ents = doc.snapshot(), world = keyOf(w), at = Date.now();
  if (!ents.length) return null;
  const meta: BackupMeta = { id: `${world}:${at}:${Math.random().toString(36).slice(2, 6)}`, world, at, kind, sig: signature(doc), factories: 0, buildings: 0 };
  for (const e of ents) if (e.type === 'factory') meta.factories++; else if (e.type === 'node') meta.buildings++;
  const old = await listBackups(w);
  if (kind !== 'manual' && old[0]?.sig === meta.sig) return null;
  const data = await pack(JSON.stringify(ents));
  const tx = (await db()).transaction(['meta', 'data'], 'readwrite');
  tx.objectStore('meta').put(meta); tx.objectStore('data').put(data, meta.id);
  for (const b of expired([meta, ...old], at)) { tx.objectStore('meta').delete(b.id); tx.objectStore('data').delete(b.id); }
  await finished(tx);
  for (const l of watchers) l();
  return meta;
}

export async function readBackup(id: string): Promise<Entity[]> {
  const d = await ask((await db()).transaction('data').objectStore('data').get(id) as IDBRequest<ArrayBuffer | string | undefined>);
  if (d === undefined) throw new Error('backup missing');
  return JSON.parse(await unpack(d)) as Entity[];
}

async function drop(ids: string[]) {
  const tx = (await db()).transaction(['meta', 'data'], 'readwrite');
  for (const id of ids) { tx.objectStore('meta').delete(id); tx.objectStore('data').delete(id); }
  await finished(tx);
}
export const deleteBackup = (id: string) => drop([id]);
export const deleteBackupsOf = async (w: WorldRef) => drop((await listBackups(w)).map((b) => b.id));

/** Inhalt ohne Stand und Bearbeiter, unabhängig von der Reihenfolge der Felder (die Datenbank ordnet sie um) */
const content = (e: Entity) => JSON.stringify(e, (k, v) => (k === 'v' || k === 'by' ? undefined
  : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

/** Änderungen, die die Welt auf den gesicherten Stand bringen (ein Rückgängig-Schritt) */
export function restoreOps(d: Doc, ents: Entity[]): Op[] {
  // Dateien aus einer Übergangszeit können Einträge des Verlaufs enthalten
  ents = ents.filter((e) => (e.type as string) !== 'log');
  const want = new Set(ents.map((e) => e.id));
  const ops: Op[] = ents.filter((e) => { const c = d.get(e.id); return !c || content(c) !== content(e); }).map((e) => ({ t: 'put', e }));
  for (const id of d.entities.keys()) if (!want.has(id)) ops.push({ t: 'del', id, v: 0 });
  return ops;
}

let timer = 0, cur: WorldRef | null = null;
const auto = () => { if (cur && !doc.readOnly) makeBackup(cur, 'auto').catch((e) => console.warn('Sicherung fehlgeschlagen', e)); };
export function startBackups(w: WorldRef) { stopBackups(false); cur = w; auto(); timer = window.setInterval(auto, EVERY); }
export function stopBackups(last = true) { clearInterval(timer); if (last) auto(); cur = null; }
/** Vor einem größeren Eingriff (Import, Wiederherstellen) */
export const backupBefore = () => (cur ? makeBackup(cur, 'before').catch(() => null) : Promise.resolve(null));
