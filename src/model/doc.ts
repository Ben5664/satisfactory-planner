import type { EdgeEntity, Entity, FactoryEntity, FactoryLinkEntity, LineEntity, NodeEntity, Op, RailEntity, RailJointEntity, RailSignalEntity, RouteEntity, SettingsEntity, TemplateEntity, TodoEntity } from './types';
import { SETTINGS_ID } from './types';
import type { Edit, LogReason } from '../game/changelog';

/** Fabrik, deren Plan sich mit diesem Objekt ändert. To-dos gehören zur Fabrik, lösen aber keine neue Berechnung aus. */
const planOf = (e: Entity) => ('factoryId' in e && e.type !== 'todo' ? e.factoryId : undefined);

type Listener = () => void;
type Sender = (ops: Op[]) => void;

/**
 * Gemeinsames Dokument einer Welt. Last-Writer-Wins pro Entität.
 * Bewusst mutabel (Maps), damit auch zehntausende Maschinen ohne Kopieren gehalten werden können.
 */
export class Doc {
  entities = new Map<string, Entity>();
  tombs = new Map<string, number>();
  nodesByFactory = new Map<string, Map<string, NodeEntity>>();
  edgesByFactory = new Map<string, Map<string, EdgeEntity>>();
  /** Lieferungen zwischen Fabriken */
  flinkMap = new Map<string, FactoryLinkEntity>();
  /** Transportrouten (Zug, Drohne, Lkw) */
  routeMap = new Map<string, RouteEntity>();
  /** Streckenplan: Gleisstöße, Gleise, Signale */
  rjoints = new Map<string, RailJointEntity>();
  rails = new Map<string, RailEntity>();
  rsignals = new Map<string, RailSignalEntity>();
  rev = 0;
  factoryRev = new Map<string, number>();
  userId = 'local';
  readOnly = false;
  private listeners = new Set<Listener>();
  private sender: Sender | null = null;
  /** Änderungsverlauf: eigene Änderungen mit Stand davor und danach; fremde Änderungen nur mit ID */
  onLocal: ((edits: Edit[], at: number, reason?: { w: LogReason; wd?: string }) => void) | null = null;
  onRemote: ((ids: string[]) => void) | null = null;
  private reason: { w: LogReason; wd?: string } | undefined;
  private notifyQueued = false;
  private undoStack: Map<string, Entity | null>[] = [];
  private redoStack: Map<string, Entity | null>[] = [];
  private tx: Map<string, Entity | null> | null = null;
  private clock = 0;

  setSender(s: Sender | null) { this.sender = s; }

  subscribe(l: Listener) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }

  private notify() {
    if (this.notifyQueued) return;
    this.notifyQueued = true;
    requestAnimationFrame(() => {
      this.notifyQueued = false;
      for (const l of this.listeners) l();
    });
  }

  private bump(factoryId?: string) {
    this.rev++;
    if (factoryId) this.factoryRev.set(factoryId, (this.factoryRev.get(factoryId) || 0) + 1);
    this.notify();
  }

  /** Monotone Zeitstempel, auch wenn mehrere Änderungen in derselben Millisekunde passieren. */
  now() { this.clock = Math.max(Date.now(), this.clock + 1); return this.clock; }

  get<T extends Entity = Entity>(id: string) { return this.entities.get(id) as T | undefined; }
  settings(): SettingsEntity {
    return (this.entities.get(SETTINGS_ID) as SettingsEntity) || { id: SETTINGS_ID, type: 'settings', alts: [], v: 0 };
  }
  factories(): FactoryEntity[] {
    const out: FactoryEntity[] = [];
    for (const e of this.entities.values()) if (e.type === 'factory') out.push(e);
    return out.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
  }
  lines(factoryId?: string): LineEntity[] {
    const out: LineEntity[] = [];
    for (const e of this.entities.values()) if (e.type === 'line' && (!factoryId || e.factoryId === factoryId)) out.push(e);
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
  /** To-dos einer Fabrik: offene zuerst, sonst in der Reihenfolge, in der sie eingetragen wurden */
  todos(factoryId: string): TodoEntity[] {
    const out: TodoEntity[] = [];
    for (const e of this.entities.values()) if (e.type === 'todo' && e.factoryId === factoryId) out.push(e);
    return out.sort((a, b) => +!!a.done - +!!b.done || a.order - b.order);
  }
  templates(): TemplateEntity[] {
    const out: TemplateEntity[] = [];
    for (const e of this.entities.values()) if (e.type === 'template') out.push(e);
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
  flinks(): FactoryLinkEntity[] { return [...this.flinkMap.values()]; }
  routes(): RouteEntity[] { return [...this.routeMap.values()].sort((a, b) => a.name.localeCompare(b.name)); }
  nodes(factoryId: string) { return this.nodesByFactory.get(factoryId) || new Map<string, NodeEntity>(); }
  edges(factoryId: string) { return this.edgesByFactory.get(factoryId) || new Map<string, EdgeEntity>(); }

  private index(e: Entity, add: boolean) {
    if (e.type === 'flink') { if (add) this.flinkMap.set(e.id, e); else this.flinkMap.delete(e.id); return; }
    if (e.type === 'route') { if (add) this.routeMap.set(e.id, e); else this.routeMap.delete(e.id); return; }
    if (e.type === 'rjoint') { if (add) this.rjoints.set(e.id, e); else this.rjoints.delete(e.id); return; }
    if (e.type === 'rail') { if (add) this.rails.set(e.id, e); else this.rails.delete(e.id); return; }
    if (e.type === 'rsignal') { if (add) this.rsignals.set(e.id, e); else this.rsignals.delete(e.id); return; }
    if (e.type === 'node' || e.type === 'edge') {
      const idx = e.type === 'node' ? this.nodesByFactory : this.edgesByFactory;
      let m = idx.get(e.factoryId) as Map<string, Entity> | undefined;
      if (!m) { m = new Map(); idx.set(e.factoryId, m as never); }
      if (add) m.set(e.id, e); else m.delete(e.id);
    }
  }

  /** Wendet Operationen an (lokal oder von anderen Nutzern). Gibt angewandte Ops zurück. */
  apply(ops: Op[], remote: boolean): Op[] {
    const applied: Op[] = [];
    const touched = new Set<string | undefined>();
    const foreign: string[] = [];
    for (const op of ops) {
      if (op.t === 'put') {
        const cur = this.entities.get(op.e.id);
        const tomb = this.tombs.get(op.e.id);
        if (remote && cur && cur.v > op.e.v) continue;
        if (remote && tomb !== undefined && tomb >= op.e.v) continue;
        if (remote && cur?.v !== op.e.v) foreign.push(op.e.id);
        if (this.tx && !remote && !this.tx.has(op.e.id)) this.tx.set(op.e.id, cur ? { ...cur } : null);
        if (cur) this.index(cur, false);
        this.entities.set(op.e.id, op.e);
        this.tombs.delete(op.e.id);
        this.index(op.e, true);
        touched.add(planOf(op.e));
        if (cur) touched.add(planOf(cur));
        applied.push(op);
      } else {
        const cur = this.entities.get(op.id);
        if (remote && cur && cur.v > op.v) continue;
        this.tombs.set(op.id, op.v);
        if (!cur) continue;
        if (remote) foreign.push(op.id);
        if (this.tx && !remote && !this.tx.has(op.id)) this.tx.set(op.id, { ...cur });
        this.index(cur, false);
        this.entities.delete(op.id);
        touched.add(planOf(cur));
        applied.push(op);
      }
    }
    // Vor dem Melden der Änderung, damit der Verlauf den eigenen Stand abschließt
    if (foreign.length) this.onRemote?.(foreign);
    if (applied.length) {
      this.rev++;
      for (const f of touched) if (f) this.factoryRev.set(f, (this.factoryRev.get(f) || 0) + 1);
      this.notify();
    }
    return applied;
  }

  /** Lokale Änderung: versionieren, anwenden, senden. */
  commit(ops: Op[], undoable = true) {
    if (this.readOnly || !ops.length) return;
    const stamped = ops.map((op): Op => {
      const v = this.now();
      return op.t === 'put' ? { t: 'put', e: { ...op.e, v, by: this.userId } as Entity } : { t: 'del', id: op.id, v };
    });
    const before = this.onLocal ? stamped.map((op) => this.entities.get(op.t === 'put' ? op.e.id : op.id)) : [];
    const own = !this.tx && undoable;
    if (own) this.tx = new Map();
    const applied = this.apply(stamped, false);
    if (own) {
      if (this.tx!.size) { this.undoStack.push(this.tx!); this.redoStack = []; if (this.undoStack.length > 200) this.undoStack.shift(); }
      this.tx = null;
    }
    this.sender?.(applied);
    this.onLocal?.(stamped.map((op, i) => ({ before: before[i], after: op.t === 'put' ? op.e : undefined })), this.clock, this.reason);
  }

  /** Großen Eingriff (Import, Sicherung zurückholen) im Verlauf als einen Eintrag führen */
  because(w: LogReason, wd: string, fn: () => void) { this.reason = { w, wd }; try { fn(); } finally { this.reason = undefined; } }

  /** Mehrere commit()-Aufrufe zu einem Rückgängig-Schritt zusammenfassen. */
  batch(fn: () => void) {
    if (this.tx) { fn(); return; }
    this.tx = new Map();
    try { fn(); } finally {
      const t = this.tx;
      this.tx = null;
      if (t.size) { this.undoStack.push(t); this.redoStack = []; }
    }
  }

  put(e: Entity) { this.commit([{ t: 'put', e }]); }
  patch<T extends Entity>(id: string, p: Partial<T>) {
    const cur = this.entities.get(id);
    if (cur) this.commit([{ t: 'put', e: { ...cur, ...p } as Entity }]);
  }
  del(ids: string[]) { this.commit(ids.map((id) => ({ t: 'del', id, v: 0 }))); }

  private restore(snapshot: Map<string, Entity | null>): Map<string, Entity | null> {
    const inverse = new Map<string, Entity | null>();
    const ops: Op[] = [];
    for (const [id, before] of snapshot) {
      const cur = this.entities.get(id);
      inverse.set(id, cur ? { ...cur } : null);
      if (before) ops.push({ t: 'put', e: before }); else ops.push({ t: 'del', id, v: 0 });
    }
    this.commit(ops, false);
    return inverse;
  }
  undo() { const s = this.undoStack.pop(); if (s) this.redoStack.push(this.restore(s)); }
  redo() { const s = this.redoStack.pop(); if (s) this.undoStack.push(this.restore(s)); }

  /** Vollständiger Zustand ersetzen (Laden). */
  load(entities: Entity[]) {
    this.entities.clear(); this.tombs.clear(); this.nodesByFactory.clear(); this.edgesByFactory.clear(); this.flinkMap.clear(); this.routeMap.clear();
    this.rjoints.clear(); this.rails.clear(); this.rsignals.clear();
    this.undoStack = []; this.redoStack = [];
    for (const e of entities) { this.entities.set(e.id, e); this.index(e, true); }
    for (const f of this.nodesByFactory.keys()) this.factoryRev.set(f, (this.factoryRev.get(f) || 0) + 1);
    this.bump();
  }

  snapshot(): Entity[] { return [...this.entities.values()]; }

  /** Löscht eine Fabrik mit allem Inhalt. */
  deleteFactory(id: string) {
    const ids = [id, ...this.nodes(id).keys(), ...this.edges(id).keys(), ...this.lines(id).map((l) => l.id), ...this.todos(id).map((x) => x.id)];
    for (const l of this.flinkMap.values()) if (l.from === id || l.to === id) ids.push(l.id);
    // Ein gemeinsamer Schritt, damit Rückgängig die Fabrik samt ihren Halten auf einmal zurückholt
    this.batch(() => {
      this.del(ids);
      // Halte in dieser Fabrik aus den Routen nehmen
      for (const r of [...this.routeMap.values()]) if (r.stops.some((s) => s.factoryId === id)) {
        const keep = r.stops.map((s, i) => (s.factoryId === id ? -1 : i)).filter((i) => i >= 0);
        const goods = r.goods?.map((g) => ({ ...g, from: keep.indexOf(g.from), to: keep.indexOf(g.to) })).filter((g) => g.from >= 0 && g.to >= 0);
        this.put({ ...r, stops: keep.map((i) => r.stops[i]), goods: goods?.length ? goods : undefined });
      }
    });
  }

  /** Löscht Knoten inklusive anhängender Verbindungen. */
  deleteNodes(factoryId: string, nodeIds: Iterable<string>) {
    const set = new Set(nodeIds);
    const ids = [...set];
    for (const e of this.edges(factoryId).values()) if (set.has(e.from) || set.has(e.to)) ids.push(e.id);
    this.del(ids);
  }
}

export const doc = new Doc();
