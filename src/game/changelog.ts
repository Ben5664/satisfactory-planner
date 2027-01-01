import type { EdgeEntity, Entity, EntityType, FactoryEntity, NodeEntity, NodeKind } from '../model/types';
import { uid } from '../model/types';
import { nodeBuilding, ports } from './geometry';

/**
 * Änderungsverlauf: Aus den eigenen Änderungen wird je Fabrik ein Eintrag, der die Arbeit einiger Minuten zusammenfasst.
 * Gespeichert ist, was sich geändert hat (Kennungen und Werte), der Text entsteht erst beim Anzeigen (ui/logText.ts).
 */
export type LogVal = string | number | boolean | null | string[];
/** Feld, vorher, nachher. Ohne Werte: nur dass es sich geändert hat. Listen (Freischaltungen): weggefallen, dazugekommen. */
export type LogDiff = [field: string] | [field: string, from: LogVal, to: LogVal];
export interface LogChange {
  op: 'add' | 'del' | 'mod';
  t: EntityType;
  /** Wie viele gleiche Objekte */
  c: number;
  ids?: string[];
  d?: LogDiff[];
  /** Gebäudeart, Gebäude, Item, Rezept, Name; Rohr statt Band */
  k?: NodeKind; b?: string; i?: string; r?: string; n?: string; fl?: boolean;
  /** Gelöschte Fabrik: so viele Gebäude standen darin */
  m?: number;
}
export type LogReason = 'import' | 'restore';
export interface LogEntry {
  id: string; type: 'log';
  /** letzte Änderung; `at` = erste */
  v: number; at: number;
  by: string;
  /** Name in diesem Browser, falls die Person kein Mitglied mehr ist */
  n?: string;
  /** Fabrik mit ihrem damaligen Namen; fehlt bei Dingen, die die ganze Welt betreffen */
  f?: string; fn?: string;
  /** Großer Eingriff mit Bezeichnung (Datei, Datum der Sicherung) */
  w?: LogReason; wd?: string;
  c: LogChange[];
}
export type LogGone = { id: string; v: number; gone: true };
/** Filter; `id` = Gebäude, Band, Linie, Route … */
export interface LogQuery { id?: string; factory?: string; by?: string; before?: number; limit: number }

export interface Edit { before?: Entity; after?: Entity }

/** So lange nach der letzten bzw. ersten Änderung zählt Weiteres noch zum selben Eintrag */
const IDLE = 2 * 60 * 1000, LONGEST = 10 * 60 * 1000;
/** Ab so vielen Objekten beginnt ein neuer Eintrag, damit kleine Änderungen danach keinen großen Eintrag neu senden */
const FULL = 200;
const SEND_AFTER = 2500;

const DEFAULTS: Record<string, unknown> = { clock: 1, count: 1, blockOut: true };
const ZERO_IS_UNSET = new Set(['h', 'mid', 'rate', 'sloops']);
const norm = (k: string, v: unknown) => {
  if (v === undefined || v === null || v === '' || (v === 0 && ZERO_IS_UNSET.has(k))) return DEFAULTS[k] ?? null;
  // Ein ausdrücklich wieder geöffnetes Ziel ist etwas anderes als eines ohne Eintrag (siehe progress.ts)
  return v === false && DEFAULTS[k] !== true && k !== 'done' ? null : v;
};
/** Technisches und reine Darstellung (Reihenfolge, Lage des Kastens im Gesamtplan) gehört nicht in den Verlauf */
const SKIP = new Set(['id', 'kind:node', 'type', 'v', 'by', 'factoryId', 'order', 'gx', 'gy', 'cols', 'station', 'item:edge', 'cut', 'icon', 'goal']);
/** Felder, bei denen die Werte nichts sagen oder zu lang wären */
const PLAIN: Record<string, string> = {
  x: 'pos', y: 'pos', a: 'pos', rot: 'rot', mx: 'map', my: 'map', mr: 'map', mid: 'route', from: 'route', to: 'route', fp: 'route', tp: 'route',
  notes: 'notes', color: 'color', rules: 'rules', prios: 'prios', stops: 'stops', goods: 'goods', have: 'have', nodes: 'content', edges: 'content', sa: 'route', sb: 'route', b: 'route', at: 'pos', dir: 'pos',
};
const LISTS = new Set(['alts', 'research']);

export function diffEntity(a: Entity, b: Entity, lineName: (id: string) => string): LogDiff[] {
  const out = new Map<string, LogDiff>();
  const A = a as unknown as Record<string, unknown>, B = b as unknown as Record<string, unknown>;
  for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) {
    if (SKIP.has(k) || SKIP.has(`${k}:${a.type}`)) continue;
    const x = norm(k, A[k]), y = norm(k, B[k]);
    if (x === y || (typeof x === 'object' && typeof y === 'object' && JSON.stringify(x) === JSON.stringify(y))) continue;
    // Der Streckenplan hält beim ersten Öffnen die Lage aller Fabriken fest: Das ist keine Änderung
    if ((k === 'mx' || k === 'my') && x === null) continue;
    if (LISTS.has(k)) {
      const was = (x || []) as string[], now = (y || []) as string[];
      const gone = was.filter((i) => !now.includes(i)), more = now.filter((i) => !was.includes(i));
      if (gone.length || more.length) out.set(k, [k, gone, more]);
    } else if (PLAIN[k]) out.set(PLAIN[k], [PLAIN[k]]);
    else if (k === 'lineId') out.set(k, [k, x && lineName(x as string), y && lineName(y as string)]);
    else if (k === 'text') out.set(k, [k, clip(x as string)!, clip(y as string)!]);
    else out.set(k, [k, x as LogVal, y as LogVal]);
  }
  return [...out.values()];
}

const clip = (s?: string) => (s && s.length > 60 ? s.slice(0, 59) + '…' : s || undefined);
type Look = (id: string) => Entity | undefined;

/** Woran man das Objekt im Verlauf erkennt */
function describe(e: Entity, look: Look, changed: Set<string>): Omit<LogChange, 'op' | 'c'> {
  const name = (id: string) => { const x = look(id); return x && 'name' in x ? x.name : '?'; };
  switch (e.type) {
    case 'node': return { t: 'node', k: e.kind, b: changed.has('building') ? undefined : nodeBuilding(e), r: changed.has('recipe') ? undefined : e.recipe, i: changed.has('item') ? undefined : e.item, n: changed.has('label') ? undefined : clip(e.label) };
    case 'edge': {
      const from = look(e.from);
      return { t: 'edge', fl: (from?.type === 'node' && ports(from)[e.fp ?? -1]?.fluid) || undefined };
    }
    case 'flink': return { t: 'flink', i: e.item, n: clip(`${name(e.from)} → ${name(e.to)}`) };
    case 'goal': return { t: 'goal', n: e.goal };
    case 'todo': return { t: 'todo', n: changed.has('text') ? undefined : clip(e.text) };
    case 'rsignal': return { t: 'rsignal' };
    case 'rjoint': return { t: 'rail' };
    case 'factory': case 'line': case 'route': case 'template': return { t: e.type, n: clip(e.name) };
    default: return { t: e.type };
  }
}

/** Unterschiede zu gleichartigen Änderungen zusammenfassen („10× Konstruktor: Rezept …“) */
export function summarize(edits: Iterable<Edit>, find: Look): LogChange[] {
  const list = [...edits], own = new Map<string, Entity>();
  for (const e of list) { const x = e.after || e.before; if (x) own.set(x.id, x); }
  const look: Look = (id) => own.get(id) || find(id);
  const goneFactories = new Map<string, number>();
  for (const { before, after } of list) if (before?.type === 'factory' && !after) goneFactories.set(before.id, 0);
  const by = new Map<string, LogChange>();
  for (const { before: was, after } of list) {
    // Ein Ziel bekommt seinen Eintrag erst beim ersten Haken: Für den Verlauf gab es das Ziel schon
    const before = !was && after?.type === 'goal' ? { id: after.id, type: after.type, goal: after.goal, v: 0 } as Entity : was;
    const e = before || after;
    if (!e || (!before && !after)) continue;
    const op = !before ? 'add' : !after ? 'del' : 'mod';
    // Gleisstöße entstehen und verschwinden mit ihren Gleisen
    if (e.type === 'rjoint' && op !== 'mod') continue;
    if (op === 'del' && 'factoryId' in e && goneFactories.has(e.factoryId)) {
      if (e.type === 'node') goneFactories.set(e.factoryId, goneFactories.get(e.factoryId)! + 1);
      continue;
    }
    let d: LogDiff[] | undefined;
    if (op === 'mod') {
      d = diffEntity(before!, after!, (id) => { const l = look(id); return l?.type === 'line' ? clip(l.name)! : '?'; });
      if (!d.length) continue;
    }
    const desc = { op, ...describe(op === 'add' ? after! : before!, look, new Set(d?.map((x) => x[0]))), d } as const;
    const key = JSON.stringify(desc), had = by.get(key);
    if (had) { had.c++; had.ids!.push(e.id); } else by.set(key, { ...desc, c: 1, ids: [e.id] });
  }
  const out = [...by.values()];
  for (const c of out) if (c.t === 'factory' && c.op === 'del') c.m = c.ids!.reduce((a, id) => a + (goneFactories.get(id) || 0), 0) || undefined;
  const rank = { factory: 0, line: 2, node: 1 } as Partial<Record<EntityType, number>>;
  return out.sort((a, b) => (rank[a.t] ?? 3) - (rank[b.t] ?? 3) || b.c - a.c);
}

/** Nur die Anzahl je Art: für Importe und zurückgeholte Sicherungen, die fast alles anfassen */
function totals(list: LogChange[]): LogChange[] {
  const by = new Map<string, LogChange>();
  for (const { op, t, c } of list) { const had = by.get(op + t); if (had) had.c += c; else by.set(op + t, { op, t, c }); }
  return [...by.values()];
}

const groupOf = (e: Entity) => ('factoryId' in e ? e.factoryId : e.type === 'factory' ? e.id : '');

interface Open { id: string; at: number; v: number; edits: Map<string, Edit>; sent: boolean; dirty: boolean }

/** Sammelt die eigenen Änderungen und gibt fertige Einträge weiter */
export class Recorder {
  private open = new Map<string, Open>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private who: () => { by: string; n?: string };
  private find: Look;
  private send: (e: LogEntry | LogGone) => void;
  constructor(who: () => { by: string; n?: string }, find: Look, send: (e: LogEntry | LogGone) => void) { this.who = who; this.find = find; this.send = send; }

  record(edits: Edit[], at: number, reason?: { w: LogReason; wd?: string }) {
    if (reason) {
      this.seal();
      const c = totals(summarize(edits, this.find));
      if (c.length) this.send({ id: 'log:' + uid(), type: 'log', v: at, at, ...this.who(), ...reason, c });
      return;
    }
    for (const e of edits) {
      const x = e.after || e.before;
      if (!x) continue;
      const g = groupOf(x);
      // Nur Darstellung oder festgehaltene Lage: Der Ausgangsstand für spätere Änderungen ist dann der neue
      if (e.before && e.after && !this.open.get(g)?.edits.has(x.id) && !diffEntity(e.before, e.after, () => '').length) continue;
      let o = this.open.get(g);
      if (o && (at - o.v > IDLE || at - o.at > LONGEST)) { this.write(g, o); this.open.delete(g); o = undefined; }
      if (!o) this.open.set(g, (o = { id: 'log:' + uid(), at, v: at, edits: new Map(), sent: false, dirty: true }));
      const had = o.edits.get(x.id);
      o.edits.set(x.id, { before: had ? had.before : e.before, after: e.after });
      o.v = at; o.dirty = true;
    }
    this.timer ??= setTimeout(() => this.flush(), SEND_AFTER);
  }

  /** Jemand anders hat diese Objekte geändert: Was danach kommt, ist ein neuer Eintrag mit neuem Ausgangsstand */
  touched(ids: string[]) {
    for (const [g, o] of this.open) if (ids.some((id) => o.edits.has(id))) { this.write(g, o); this.open.delete(g); }
  }

  /** Alles Gesammelte weitergeben; Einträge bleiben offen, solange sie nicht zu groß sind */
  flush() {
    clearTimeout(this.timer); this.timer = undefined;
    for (const [g, o] of this.open) { this.write(g, o); if (o.edits.size >= FULL) this.open.delete(g); }
  }
  /** Alles weitergeben und abschließen */
  seal() { this.flush(); this.open.clear(); }

  private write(g: string, o: Open) {
    if (!o.dirty) return;
    o.dirty = false;
    const c = summarize(o.edits.values(), this.find);
    if (!c.length) {
      // Alles wieder rückgängig gemacht
      if (o.sent) this.send({ id: o.id, v: o.v, gone: true });
      o.sent = false;
      return;
    }
    const f = g ? (this.find(g) || o.edits.get(g)?.before) as FactoryEntity | undefined : undefined;
    this.send({ id: o.id, type: 'log', v: o.v, at: o.at, ...this.who(), ...(g ? { f: g, fn: f?.name } : {}), c });
    o.sent = true;
  }
}

export function matches(e: LogEntry, q: Omit<LogQuery, 'limit'>): boolean {
  return (!q.factory || e.f === q.factory) && (!q.by || e.by === q.by) && (!q.before || e.v < q.before) && (!q.id || e.c.some((c) => c.ids?.includes(q.id!)));
}

/** Wann und von wem zuletzt etwas geändert wurde (steht an jedem Objekt, auch aus der Zeit vor dem Verlauf) */
export function lastTouched(list: Iterable<Entity | NodeEntity | EdgeEntity>): { v: number; by?: string } | null {
  let out: Entity | null = null;
  for (const e of list) if (!out || e.v > out.v) out = e;
  return out && out.v > 0 ? { v: out.v, by: out.by } : null;
}
