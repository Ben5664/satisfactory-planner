import { doc } from '../model/doc';
import type { EdgeEntity, FactoryEntity, LineEntity, NodeEntity, TemplateEntity } from '../model/types';
import { uid } from '../model/types';
import { BUILDINGS, FOUNDATION, RECIPES, extractRate, fmt, itemColor, itemName, recipeName, buildingName, getLang, BELTS, PIPES, maxBelt, maxPipe } from '../game/data';
import { worldMilestones } from '../game/progress';
import { factoryResult, factoryDocks } from '../game/calc';
import { stopsAt } from '../ui/trainActions';
import { attachGestures } from './gestures';
import type { SimResult } from '../game/sim';
import { Pipe, type LiveSim } from '../game/live';
import { liveRun } from '../state/liveRun';
import { copyInto, packBox, turned, type Pack } from '../game/template';
import { footprint, nodeBuilding, ports, portPos, portItem, route, snap, rotOf, frontDir, isLogistic, isJunction, connectDir, polyLength, rotateGroup, hasRules, splitRules, isItemRule, mergePrio, PRIO_MERGER, type Route, type PortPos } from '../game/geometry';
import { splitPipe, valveLimit, valveOnRoute, VALVE_MAX } from '../game/valve';
import { useUI, remote, cameras, type Camera, type PlaceSpec } from '../state/ui';
import { sendEphemeral, peerColor, peerName } from '../sync/session';
import { SESSION_ID } from '../sync/backend';
import { ruleName, t, issueText, liveText, fmtDuration } from '../i18n';
import { iconImg, onIconLoad } from './iconCache';
import { recipeDef, isPowerItem } from '../game/power';
import { alignMove, straighten, ALIGN_REACH, SMALL_KINK, type AlignPair } from '../game/align';
import { hasMode, modeOf, TRAIN_STATION, FREIGHT_PLATFORM, FLUID_PLATFORM, EMPTY_PLATFORM, isTrainPart, isPlatform, dockSnap } from '../game/transport';

const BUILDING_TINT: Record<string, string> = {
  Desc_SmelterMk1_C: '#453d37', Desc_FoundryMk1_C: '#483935', Desc_ConstructorMk1_C: '#363f4d', Desc_AssemblerMk1_C: '#3a4254',
  Desc_ManufacturerMk1_C: '#433c54', Desc_OilRefinery_C: '#364848', Desc_Packager_C: '#3c483c', Desc_Blender_C: '#364854',
  Desc_HadronCollider_C: '#48384b', Desc_Converter_C: '#464438', Desc_QuantumEncoder_C: '#4a354b',
};
const KIND_TINT: Record<string, string> = {
  extractor: '#3e3b34', pressurizer: '#3e3b34', generator: '#2e3f39', splitter: '#3a3f48', merger: '#3a3f48', pjunc: '#2c343c', psplit: '#2c343c', pmerge: '#2c343c', valve: '#2c343c',
  storage: '#353d46', tank: '#34404c', awesome: '#3d364b', depot: '#48304f', source: '#2e3d48', sink: '#3c3240', machine: '#343a45', station: '#303942',
};
const IN_COL = '#5fb0ff', OUT_COL = '#f5a028', SEL_COL = '#ffb46b', BAD_COL = '#ff6b6b', WARN_COL = '#f2c14e';
const ZERO2: [number, number] = [0, 0];
const IDLE_COL = '#9aa3b0';
const JUNC_COL = '#7fb4dc';
const PURITY_COL = { impure: '#e08a5f', normal: '#e3c75c', pure: '#7ad37a', variable: '#9aa4b0' } as const;
const CELL = 64;
/** Darstellungs-Versatz je Stapelebene (m): Übereinander-Gebautes liegt sichtbar versetzt wie ein Kartenstapel */
const STACK = 1.2;
type RouteEntry = { a: NodeEntity; b: NodeEntity; mid: number; fp: number; tp: number; r: Route; bb: [number, number, number, number] };
type NodeRec = { n: NodeEntity; b: Box };
type EdgeRec = { e: EdgeEntity; c: RouteEntry };
const cellKey = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768);

/** Einrast-Linie zwischen zwei Anschlüssen */
type Guides = AlignPair[];

type Drag =
  | { k: 'pan'; sx: number; sy: number; cx: number; cy: number; click: boolean; ctx: boolean; node: string | null }
  | { k: 'move'; wx: number; wy: number; ids: string[]; dx: number; dy: number; moved: boolean; guides?: Guides }
  | { k: 'box'; wx: number; wy: number; ex: number; ey: number; add: boolean }
  | { k: 'connect'; node: string; port: number; ex: number; ey: number; target: { node: string; port: number } | null }
  | { k: 'mid'; edge: string; axis: 'x' | 'y'; start: number; base: number; val: number };

interface Box { x: number; y: number; w: number; h: number }
interface Hover { node?: string; port?: { node: string; port: number }; edge?: string; handle?: string }

const isStore = (n: NodeEntity) => n.kind === 'storage' || n.kind === 'tank' || n.kind === 'depot';

/** Zwischenablage für Kopieren/Einfügen (innerhalb dieses Browsers). */
let clipboard: Pack | null = null;

export class FactoryCanvas {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private cam: Camera = { x: -20, y: -20, z: 4 };
  private dirty = true;
  private raf = 0;
  private drag: Drag | null = null;
  private hover: Hover = {};
  private mouse = { x: 0, y: 0, sx: -1, sy: -1, inside: false };
  private spaceDown = false;
  private unsub: (() => void)[] = [];
  private ro: ResizeObserver;
  /** Sichtbare Gebäude/Bänder des letzten Bilds (für Treffertests). */
  private boxes = new Map<string, Box>();
  private routes = new Map<string, Route>();
  /** Zwischenspeicher je Objekt (Einträge sind unveränderlich, Änderungen erzeugen neue Objekte) */
  private boxCache = new WeakMap<NodeEntity, Box>();
  private routeCache = new WeakMap<EdgeEntity, RouteEntry>();
  private portIdx: { fid: string; rev: number; m: Map<string, string> } | null = null;
  private offMap = new Map<string, [number, number]>();
  /** Stapel: übereinander liegende Gebäude (andere Höhe oder gleiche Stelle) */
  private stackOff = new Map<string, [number, number]>();
  private stackLevel = new Map<string, number>();
  private stackNodes = new Map<string, NodeEntity>();
  private sIdx: { fid: string; rev: number; nCells: Map<number, NodeRec[]>; eCells: Map<number, EdgeRec[]>; nodeRecs: NodeRec[]; edgeRecs: EdgeRec[]; byNode: Map<string, EdgeRec[]> } | null = null;
  private linesIdx: { rev: number; fid: string; m: Map<string, LineEntity> } | null = null;
  private animating = false;
  /** Laufende Simulation (Zeitablauf) der gezeigten Fabrik */
  private live: LiveSim | null = null;
  factoryId: string | null = null;
  onContext?: (x: number, y: number, wx: number, wy: number, nodeId: string | null) => void;

  private canvas: HTMLCanvasElement;
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
    this.unsub.push(doc.subscribe(() => this.invalidate()));
    this.unsub.push(onIconLoad(() => this.invalidate()));
    // Schrift (Barlow) wird nachgeladen: danach neu zeichnen
    document.fonts?.ready.then(() => this.invalidate());
    this.unsub.push(useUI.subscribe(() => this.invalidate()));
    const rl = () => this.invalidate();
    remote.listeners.add(rl);
    this.unsub.push(() => remote.listeners.delete(rl));
    this.unsub.push(attachGestures(canvas, () => this.touch));
    canvas.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('dblclick', this.onDbl);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    const tick = window.setInterval(() => { if (remote.cursors.size) this.invalidate(); }, 1000);
    this.unsub.push(() => clearInterval(tick));
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    for (const u of this.unsub) u();
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  setFactory(id: string | null) {
    if (this.factoryId) cameras.set(this.factoryId, { ...this.cam });
    this.factoryId = id;
    const c = id ? cameras.get(id) : undefined;
    if (c) this.cam = { ...c };
    else if (this.w < 10 || this.h < 10) this.pendingFit = true; // Zeichenfläche gerade unsichtbar (anderer Reiter)
    else this.fit();
    this.invalidate();
  }
  private pendingFit = false;

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.w = r.width; this.h = r.height;
    this.canvas.width = Math.max(1, Math.round(r.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * this.dpr));
    if (this.pendingFit && this.w >= 10 && this.h >= 10) { this.pendingFit = false; this.fit(); }
    this.dirty = true;
    this.draw();
  }

  invalidate() {
    if (this.dirty) return;
    this.dirty = true;
    this.raf = requestAnimationFrame(() => this.draw());
  }

  // ---------- Koordinaten ----------
  toWorld(sx: number, sy: number) { return { x: sx / this.cam.z + this.cam.x, y: sy / this.cam.z + this.cam.y }; }
  toScreen(wx: number, wy: number) { return { x: (wx - this.cam.x) * this.cam.z, y: (wy - this.cam.y) * this.cam.z }; }
  center() { return this.toWorld(this.w / 2, this.h / 2); }
  get zoom() { return this.cam.z; }

  fit(ids?: Set<string>) {
    if (!this.factoryId) return;
    // Mobile Ansicht: Wer eine Stelle zeigt, will sie sehen, also das Blatt davor schließen
    if (ids && useUI.getState().sheet) useUI.getState().set({ sheet: null });
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of doc.nodes(this.factoryId).values()) {
      if (ids && ids.size && !ids.has(n.id)) continue;
      const [w, h] = footprint(n);
      x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + w); y1 = Math.max(y1, n.y + h);
    }
    if (!isFinite(x0)) { this.cam = { x: -this.w / 8, y: -this.h / 8, z: 4 }; this.invalidate(); return; }
    // seitlich mehr Rand: Ein-/Ausgänge tragen ihre Beschriftung neben dem Symbol
    const padX = Math.min(140, this.w * 0.12), padY = 36;
    const z = Math.min(30, Math.max(0.02, Math.min((this.w - 2 * padX) / (x1 - x0 + 4), (this.h - 2 * padY) / (y1 - y0 + 4))));
    this.cam = { z, x: (x0 + x1) / 2 - this.w / 2 / z, y: (y0 + y1) / 2 - this.h / 2 / z };
    this.invalidate();
  }

  private offsetFor(id: string): [number, number] {
    if (this.factoryId) this.spatial();
    const s = this.stackOff.get(id);
    const d = this.offMap.size ? this.offMap.get(id) : undefined;
    if (!s) return d || ZERO2;
    return d ? [s[0] + d[0], s[1] + d[1]] : s;
  }

  /** Steht das Gebäude auf der gerade bearbeiteten Ebene? */
  private onLevel(n: NodeEntity) {
    const lv = useUI.getState().level;
    return lv === null || Math.abs((n.h || 0) - lv) < 0.01;
  }

  /** Stapelebenen bestimmen: wer mit einem tiefer (oder früher) liegenden Gebäude überlappt, rückt eine Ebene auf. */
  private computeStacks(nodes: Map<string, NodeEntity>) {
    this.stackOff.clear(); this.stackLevel.clear(); this.stackNodes.clear();
    const list: NodeEntity[] = [];
    for (const n of nodes.values()) if (n.kind !== 'note') list.push(n);
    list.sort((a, b) => (a.h || 0) - (b.h || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const grid = new Map<number, NodeEntity[]>();
    for (const n of list) {
      const b = this.boxOf(n);
      const cx0 = Math.floor(b.x / CELL), cy0 = Math.floor(b.y / CELL), cx1 = Math.floor((b.x + b.w) / CELL), cy1 = Math.floor((b.y + b.h) / CELL);
      let lvl = 0;
      const seen = new Set<NodeEntity>();
      for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
        for (const m of grid.get(cellKey(cx, cy)) || []) {
          if (seen.has(m)) continue;
          seen.add(m);
          const o = this.boxOf(m);
          const ix = Math.min(b.x + b.w, o.x + o.w) - Math.max(b.x, o.x), iy = Math.min(b.y + b.h, o.y + o.h) - Math.max(b.y, o.y);
          if (ix > 0.05 && iy > 0.05 && ix * iy > 0.3 * Math.min(b.w * b.h, o.w * o.h)) lvl = Math.max(lvl, (this.stackLevel.get(m.id) || 0) + 1);
        }
      }
      for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) { const k = cellKey(cx, cy); const l = grid.get(k); if (l) l.push(n); else grid.set(k, [n]); }
      if (lvl > 0) {
        this.stackLevel.set(n.id, lvl);
        const off: [number, number] = [lvl * STACK, -lvl * STACK];
        this.stackOff.set(n.id, off);
        this.stackNodes.set(n.id, { ...n, x: n.x + off[0], y: n.y + off[1] });
      }
    }
  }

  /** Verschiebungen (eigenes Ziehen, Ziehen anderer Nutzer) einmal je Bild sammeln. */
  private buildOffsets() {
    this.offMap.clear();
    const d = this.drag;
    if (d && d.k === 'move' && d.moved) for (const id of d.ids) this.offMap.set(id, [d.dx, d.dy]);
    for (const r of remote.drags.values()) if (r.factoryId === this.factoryId) for (const id of r.ids) if (!this.offMap.has(id)) this.offMap.set(id, [r.dx, r.dy]);
  }

  private boxOf(n: NodeEntity): Box {
    let b = this.boxCache.get(n);
    if (!b) { const [w, h] = footprint(n); b = { x: n.x, y: n.y, w, h }; this.boxCache.set(n, b); }
    return b;
  }

  /** Verlauf eines Bands (zwischengespeichert, solange sich Kante und Endpunkte nicht ändern). */
  private routeFor(e: EdgeEntity, a: NodeEntity, b: NodeEntity, mid: number) {
    const [fp, tp] = this.edgePorts(e);
    let c = this.routeCache.get(e);
    if (!c || c.a !== a || c.b !== b || c.mid !== mid || c.fp !== fp || c.tp !== tp) {
      const r0 = route(portPos(a, fp), portPos(b, tp), mid);
      const q = r0.pts;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < q.length; i += 2) { x0 = Math.min(x0, q[i]); x1 = Math.max(x1, q[i]); y0 = Math.min(y0, q[i + 1]); y1 = Math.max(y1, q[i + 1]); }
      c = { a, b, mid, fp, tp, r: r0, bb: [x0, y0, x1, y1] };
      this.routeCache.set(e, c);
    }
    return c;
  }

  /** Rasterindex (64-m-Zellen) über Gebäude und Bänder – damit beim Zoomen nur der sichtbare Teil angefasst wird. */
  private spatial() {
    const fid = this.factoryId!;
    const rev = doc.factoryRev.get(fid) || 0;
    if (this.sIdx && this.sIdx.fid === fid && this.sIdx.rev === rev) return this.sIdx;
    const nodes0 = doc.nodes(fid);
    this.sIdx = null;
    this.computeStacks(nodes0);
    // Darstellung: gestapelte Gebäude versetzt
    const disp = (n: NodeEntity) => this.stackNodes.get(n.id) || n;
    const nodes = { values: () => [...nodes0.values()].map(disp), get: (id: string) => { const n = nodes0.get(id); return n && disp(n); } };
    const nCells = new Map<number, NodeRec[]>(), eCells = new Map<number, EdgeRec[]>();
    const byNode = new Map<string, EdgeRec[]>();
    const nodeRecs: NodeRec[] = [], edgeRecs: EdgeRec[] = [];
    const add = <T,>(m: Map<number, T[]>, v: T, x0: number, y0: number, x1: number, y1: number) => {
      const cx0 = Math.floor(x0 / CELL), cy0 = Math.floor(y0 / CELL), cx1 = Math.floor(x1 / CELL), cy1 = Math.floor(y1 / CELL);
      for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) { const k = cellKey(cx, cy); const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); }
    };
    for (const n of nodes.values()) { const b = this.boxOf(n); const r = { n, b }; nodeRecs.push(r); add(nCells, r, b.x, b.y, b.x + b.w, b.y + b.h); }
    for (const e of doc.edges(fid).values()) {
      const a = nodes.get(e.from), b = nodes.get(e.to);
      if (!a || !b) continue;
      const c = this.routeFor(e, a, b, e.mid || 0);
      const r = { e, c };
      edgeRecs.push(r);
      add(eCells, r, c.bb[0], c.bb[1], c.bb[2], c.bb[3]);
      for (const id of [e.from, e.to]) { const l = byNode.get(id); if (l) l.push(r); else byNode.set(id, [r]); }
    }
    this.sIdx = { fid, rev, nCells, eCells, nodeRecs, edgeRecs, byNode };
    return this.sIdx;
  }

  /** Belegte Anschlüsse der Fabrik (Schlüssel "Knoten|o3" / "Knoten|i0" → Kante). */
  private portMap(): Map<string, string> {
    const fid = this.factoryId!;
    const rev = doc.factoryRev.get(fid) || 0;
    if (this.portIdx && this.portIdx.fid === fid && this.portIdx.rev === rev) return this.portIdx.m;
    const m = new Map<string, string>();
    for (const e of doc.edges(fid).values()) { const [fp, tp] = this.edgePorts(e); m.set(e.from + '|o' + fp, e.id); m.set(e.to + '|i' + tp, e.id); }
    this.portIdx = { fid, rev, m };
    return m;
  }

  /** Knoten mit aktueller Zieh-Verschiebung. */
  private shifted(n: NodeEntity): NodeEntity {
    const [dx, dy] = this.offsetFor(n.id);
    return dx || dy ? { ...n, x: n.x + dx, y: n.y + dy } : n;
  }

  nodeBox(n: NodeEntity): Box {
    const [dx, dy] = this.offsetFor(n.id);
    const b = this.boxOf(n);
    return dx || dy ? { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h } : b;
  }

  // ---------- Treffer ----------
  private hitNode(wx: number, wy: number): NodeEntity | null {
    if (!this.factoryId) return null;
    let best: NodeEntity | null = null, area = Infinity, top = -1;
    for (const n of doc.nodes(this.factoryId).values()) {
      if (!this.onLevel(n)) continue;
      const b = this.nodeBox(n);
      if (!(wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h)) continue;
      // oberstes Gebäude eines Stapels zuerst, sonst das kleinste
      const lv = this.stackLevel.get(n.id) || 0;
      if (lv > top || (lv === top && b.w * b.h < area)) { best = n; area = b.w * b.h; top = lv; }
    }
    return best;
  }

  private hitPort(wx: number, wy: number, only?: Set<string>): { node: string; port: number } | null {
    if (!this.factoryId || this.cam.z < 0.9) return null;
    const r = Math.max(1.3, 7 * this.reach / this.cam.z);
    // Im Inneren eines Gebäudes gewinnt das Gebäude (Auswählen/Verschieben). Anschlüsse greifen nur in einem
    // schmalen Randstreifen – sonst wären kleine Gebäude wie Splitter (2 × 2 m) komplett von Anschlüssen verdeckt.
    const inner = this.hitNode(wx, wy);
    if (inner) {
      const b = this.nodeBox(inner);
      const edge = Math.min(wx - b.x, b.x + b.w - wx, wy - b.y, b.y + b.h - wy);
      if (edge > Math.min(r, 0.25 * Math.min(b.w, b.h))) return null;
    }
    let best: { node: string; port: number } | null = null, bd = r;
    for (const n0 of doc.nodes(this.factoryId).values()) {
      if (!this.onLevel(n0) || (only && !only.has(n0.id))) continue;
      const b = this.nodeBox(n0);
      if (wx < b.x - r || wx > b.x + b.w + r || wy < b.y - r || wy > b.y + b.h + r) continue;
      const n = this.shifted(n0);
      const ps = ports(n);
      for (let i = 0; i < ps.length; i++) {
        const p = portPos(n, i);
        const d = Math.hypot(p.x - wx, p.y - wy);
        if (d < bd) { bd = d; best = { node: n.id, port: i }; }
      }
    }
    return best;
  }

  private hitEdge(wx: number, wy: number): string | null {
    const tol = Math.max(0.9, 5 * this.reach / this.cam.z);
    let best: string | null = null, bd = tol;
    for (const [id, r] of this.routes) {
      const p = r.pts;
      for (let i = 2; i < p.length; i += 2) {
        const d = segDist(wx, wy, p[i - 2], p[i - 1], p[i], p[i + 1]);
        if (d < bd) { bd = d; best = id; }
      }
    }
    return best;
  }

  /** Rohr unter der Maus, auf das ein Ventil gesetzt würde. */
  private hitPipe(wx: number, wy: number): PipeSnap | null {
    if (!this.factoryId) return null;
    const edges = doc.edges(this.factoryId);
    let best: EdgeEntity | null = null, bd = Math.max(2, 10 * this.reach / this.cam.z);
    for (const [id, r] of this.routes) {
      const d = routeDist(r.pts, wx, wy);
      if (d >= bd) continue;
      const e = edges.get(id);
      if (e && factoryResult(doc, this.factoryId).edges.get(id)?.fluid) { bd = d; best = e; }
    }
    return best && pipeSnap(best, wx, wy);
  }

  private hitHandle(wx: number, wy: number): string | null {
    const sel = useUI.getState().selection;
    const tol = Math.max(1.2, 8 * this.reach / this.cam.z);
    for (const id of sel) {
      const r = this.routes.get(id);
      if (r?.axis && Math.hypot(r.hx - wx, r.hy - wy) < tol) return id;
    }
    return null;
  }

  /** Langer Text, wenn er passt, sonst der kurze. */
  private fitText(long: string, short: string, w: number, font: string) {
    this.ctx.font = font;
    return this.ctx.measureText(long).width <= w ? long : short;
  }

  /** Mögliche Förderrate eines Abbaugebäudes (Reinheit, Takt, Anzahl). */
  private extractMax(n: NodeEntity) {
    return extractRate(n.building || '', n.purity, n.clock ?? 1) * Math.max(1, n.count || 1);
  }

  private portUsed(nodeId: string, port: number, out: boolean): string | null {
    const m = this.portMap();
    // Kreuzungs-Anschlüsse können Ein- oder Ausgang sein: belegt ist belegt
    const n = doc.nodes(this.factoryId!).get(nodeId);
    if (n && ports(n)[port]?.bi) return m.get(nodeId + '|o' + port) ?? m.get(nodeId + '|i' + port) ?? null;
    return m.get(nodeId + (out ? '|o' : '|i') + port) ?? null;
  }

  /** Anschlüsse einer Kante (alte Daten ohne Index: erster passender). */
  private edgePorts(e: EdgeEntity): [number, number] {
    if (e.fp !== undefined && e.tp !== undefined) return [e.fp, e.tp];
    const r = factoryResult(doc, this.factoryId!).edges.get(e.id);
    return [e.fp ?? r?.fp ?? 0, e.tp ?? r?.tp ?? 0];
  }

  // ---------- Eingabe ----------
  private local(e: { clientX: number; clientY: number }) {
    const r = this.canvas.getBoundingClientRect();
    return { sx: e.clientX - r.left, sy: e.clientY - r.top };
  }

  private snapStep() { return useUI.getState().snap8 ? FOUNDATION / 2 : 1; }

  /** Beim Verschieben: Zughalt-Teile rasten an nicht mitbewegten Bahnhöfen/Plattformen ein. */
  private dockMove(d: { ids: string[]; dx: number; dy: number }): boolean {
    const nodes = doc.nodes(this.factoryId!);
    const moving = new Set(d.ids);
    const parts = d.ids.map((id) => nodes.get(id)).filter((n): n is NodeEntity => !!n && isTrainPart(n));
    if (!parts.length || parts.length > 40) return false;
    const others = [...nodes.values()].filter((n) => !moving.has(n.id) && isTrainPart(n));
    if (!others.length) return false;
    let best: { dx: number; dy: number; dist: number } | null = null;
    for (const p of parts) {
      const q = { ...p, x: p.x + d.dx, y: p.y + d.dy };
      const r = dockSnap(q, others, 6);
      if (!r) continue;
      const dist = Math.hypot(r.x - q.x, r.y - q.y);
      if (!best || dist < best.dist) best = { dx: r.x - q.x, dy: r.y - q.y, dist };
    }
    if (best) { d.dx += best.dx; d.dy += best.dy; }
    return !!best;
  }

  /** Verschieben: Bänder zu stehenden Gebäuden und freie Anschlüsse gegenüber, an denen eingerastet werden kann. */
  private movePairs(ids: string[], dx: number, dy: number): AlignPair[] {
    const nodes = doc.nodes(this.factoryId!), moving = new Set(ids), out: AlignPair[] = [];
    if (ids.length > 2000) return out;
    const { byNode } = this.spatial();
    for (const id of ids) for (const { e } of byNode.get(id) || []) {
      const mine = moving.has(e.from), a = nodes.get(e.from), b = nodes.get(e.to);
      if (!a || !b || mine === moving.has(e.to)) continue;
      const [fp, tp] = this.edgePorts(e);
      const from = { node: e.from, port: fp }, to = { node: e.to, port: tp };
      const pa = portPos(a, fp), pb = portPos(b, tp);
      out.push(mine ? { a: pa, b: pb, from, to, linked: true } : { a: pb, b: pa, from: to, to: from, linked: true });
    }
    if (ids.length <= 20) for (const id of ids) { const n = nodes.get(id); if (n) this.freePairs(n, dx, dy, moving, out); }
    return out;
  }

  /** Freie, passende Anschlüsse in der Nähe von n (verschoben um dx/dy), die einem seiner freien Anschlüsse gegenüberliegen. */
  private freePairs(n: NodeEntity, dx: number, dy: number, skip: Set<string>, out: AlignPair[]) {
    const ps = ports(n);
    const mine = ps.map((_, i) => i).filter((i) => n.id === '__ghost' || !this.portUsed(n.id, i, ps[i].out));
    if (!mine.length) return;
    const [w, h] = footprint(n), { nCells } = this.spatial(), nodes = doc.nodes(this.factoryId!);
    const x0 = n.x + dx - ALIGN_REACH, y0 = n.y + dy - ALIGN_REACH, x1 = n.x + dx + w + ALIGN_REACH, y1 = n.y + dy + h + ALIGN_REACH;
    const seen = new Set<string>();
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
      for (const r of nCells.get(cellKey(cx, cy)) || []) {
        const o = nodes.get(r.n.id);
        if (!o || seen.has(o.id) || skip.has(o.id) || !this.onLevel(o) || Math.abs((o.h || 0) - (n.h || 0)) > 0.01) continue;
        seen.add(o.id);
        const [ow, oh] = footprint(o);
        if (o.x > x1 || o.y > y1 || o.x + ow < x0 || o.y + oh < y0) continue;
        const po = ports(o);
        for (let j = 0; j < po.length; j++) {
          const b = portPos(o, j);
          for (const i of mine) {
            const a = portPos(n, i);
            if (a.dx !== -b.dx || a.dy !== -b.dy || !connectDir(ps[i], po[j]) || this.portUsed(o.id, j, po[j].out)) continue;
            out.push({ a, b, linked: false, from: { node: n.id, port: i }, to: { node: o.id, port: j } });
          }
        }
      }
    }
  }

  /** Hilfslinien dort, wo das Gebäude gerade gegenüber einem Anschluss eingerastet ist. */
  private drawGuides(guides: Guides, at: (id: string) => NodeEntity | undefined) {
    const ctx = this.ctx;
    ctx.strokeStyle = '#7ad37a'; ctx.fillStyle = '#7ad37a'; ctx.lineWidth = 1.5;
    for (const g of guides) {
      const a = at(g.from.node), b = at(g.to.node);
      if (!a || !b) continue;
      const pa = portPos(a, g.from.port), pb = portPos(b, g.to.port);
      const p = this.toScreen(pa.x, pa.y), q = this.toScreen(pb.x, pb.y);
      ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      ctx.setLineDash([]);
      for (const c of [p, q]) { ctx.beginPath(); ctx.arc(c.x, c.y, 3.5, 0, Math.PI * 2); ctx.fill(); }
    }
  }

  private ghostGuides: Guides = [];
  /** Gebäude, wie es an der Mausposition platziert würde. */
  ghost(spec: PlaceSpec, wx: number, wy: number): NodeEntity {
    this.ghostGuides = [];
    const n: NodeEntity = {
      id: '__ghost', type: 'node', factoryId: this.factoryId || '', v: 0, kind: spec.kind, building: spec.building, recipe: spec.recipe,
      item: spec.item, rate: spec.rate, label: spec.label, clock: 1, sloops: 0, x: 0, y: 0, rot: spec.rot, purity: spec.kind === 'extractor' ? 'normal' : undefined,
      mode: spec.mode,
    };
    const [w, h] = footprint(n);
    const step = this.snapStep();
    // Mittelpunkt einrasten (bei Fundament-Raster auf halbe Fundamente, wie im Spiel)
    n.x = snap(wx, step) - w / 2; n.y = snap(wy, step) - h / 2;
    if (step === 1) { n.x = Math.round(n.x); n.y = Math.round(n.y); }
    // Bahnhof/Plattformen rasten wie im Spiel am Gleis eines vorhandenen Zughalts ein
    if (isTrainPart(n) && this.factoryId) {
      n.h = useUI.getState().level || undefined;
      const d = dockSnap(n, doc.nodes(this.factoryId).values());
      if (d) { n.x = d.x; n.y = d.y; }
    }
    // Ventil sitzt wie im Spiel direkt auf dem Rohr, gedreht in Fließrichtung
    const pipe = n.kind === 'valve' ? this.hitPipe(wx, wy) : null;
    if (pipe) { n.x = pipe.x; n.y = pipe.y; n.rot = pipe.rot; }
    else if (!isTrainPart(n) && this.factoryId && !doc.readOnly) {
      // Gegenüber einem freien Anschluss so einrasten, dass das Band gerade wird
      n.h = useUI.getState().level || undefined;
      const free: AlignPair[] = [];
      this.freePairs(n, 0, 0, new Set(), free);
      const r = alignMove(free, wx - w / 2 - n.x, wy - h / 2 - n.y, step);
      this.ghostGuides = r.guides;
      if (r.guides.some((g) => g.a.dx)) n.y += r.dy;
      if (r.guides.some((g) => g.a.dy)) n.x += r.dx;
    }
    return n;
  }

  /** Gewähltes Gebäude an dieser Stelle setzen und auswählen. */
  private placeHere(spec: PlaceSpec, w: { x: number; y: number }) {
    const ui = useUI.getState();
    if (spec.tpl) {
      const c = this.templateAt(spec, w.x, w.y);
      if (c) this.addPack(copyInto(c.pack, this.factoryId!, c.x, c.y, ui.level || 0, () => ui.focusLine));
      return;
    }
    const g = this.ghost(spec, w.x, w.y);
    const n: NodeEntity = { ...g, id: uid(), lineId: ui.focusLine, h: ui.level || undefined };
    const pipe = n.kind === 'valve' ? this.hitPipe(w.x, w.y) : null;
    if (pipe) insertValve(n, pipe); else doc.put(n);
    ui.select([n.id]);
  }

  private onDown = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return; // Finger: siehe touch
    if (!this.factoryId) return;
    this.canvas.focus();
    const { sx, sy } = this.local(e);
    const w = this.toWorld(sx, sy);
    const ui = useUI.getState();
    if (e.button === 2) {
      if (ui.place) { ui.set({ place: null }); return; }
      const n = this.hitNode(w.x, w.y);
      this.drag = { k: 'pan', sx, sy, cx: this.cam.x, cy: this.cam.y, click: false, ctx: true, node: n?.id ?? null };
      return;
    }
    if (e.button === 1 || this.spaceDown) { this.drag = { k: 'pan', sx, sy, cx: this.cam.x, cy: this.cam.y, click: false, ctx: false, node: null }; return; }
    if (ui.place && !doc.readOnly) { this.placeHere(ui.place, w); return; }
    const handle = this.hitHandle(w.x, w.y);
    if (handle && !doc.readOnly) {
      const r = this.routes.get(handle)!;
      const ed = doc.get<EdgeEntity>(handle);
      this.drag = { k: 'mid', edge: handle, axis: r.axis!, start: r.axis === 'x' ? w.x : w.y, base: ed?.mid || 0, val: ed?.mid || 0 };
      return;
    }
    const port = doc.readOnly ? null : this.hitPort(w.x, w.y);
    if (port) {
      const n = doc.nodes(this.factoryId).get(port.node)!;
      const p = ports(n)[port.port];
      const used = this.portUsed(port.node, port.port, p.out);
      if (used && !e.altKey) { ui.select([used], e.shiftKey); return; }
      this.drag = { k: 'connect', node: port.node, port: port.port, ex: w.x, ey: w.y, target: null };
      return;
    }
    const n = this.hitNode(w.x, w.y);
    if (n) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) { ui.select([n.id], true); return; }
      if (!ui.selection.has(n.id)) ui.select([n.id]);
      const ids = [...useUI.getState().selection].filter((id) => doc.nodes(this.factoryId!).has(id));
      if (!doc.readOnly) this.drag = { k: 'move', wx: w.x, wy: w.y, ids, dx: 0, dy: 0, moved: false };
      return;
    }
    const edge = this.hitEdge(w.x, w.y);
    if (edge) { ui.select([edge], e.shiftKey || e.ctrlKey || e.metaKey); return; }
    // Linke Taste auf freier Fläche: Bereich markieren (Ansicht verschieben: rechte/mittlere Taste oder Leertaste)
    this.drag = { k: 'box', wx: w.x, wy: w.y, ex: w.x, ey: w.y, add: e.shiftKey || e.ctrlKey || e.metaKey };
  };

  private onMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return; // Finger: siehe touch
    if (!this.factoryId) return;
    const { sx, sy } = this.local(e);
    const w = this.toWorld(sx, sy);
    const inside = sx >= 0 && sy >= 0 && sx <= this.w && sy <= this.h;
    if (!inside && this.mouse.inside) this.invalidate(); // Tooltip beim Verlassen entfernen
    this.mouse = { x: w.x, y: w.y, sx, sy, inside };
    if (inside) sendEphemeral({ t: 'cursor', sid: SESSION_ID, factoryId: this.factoryId, x: w.x, y: w.y });
    const d = this.drag;
    const ui = useUI.getState();
    if (!d) {
      if (!inside) return;
      if (ui.place) { this.invalidate(); return; }
      const handle = this.hitHandle(w.x, w.y);
      const port = handle ? null : this.hitPort(w.x, w.y);
      const node = handle || port ? null : this.hitNode(w.x, w.y)?.id;
      const edge = handle || port || node ? null : this.hitEdge(w.x, w.y);
      const h: Hover = { handle: handle || undefined, port: port || undefined, node: node || undefined, edge: edge || undefined };
      const changed = h.handle !== this.hover.handle || h.node !== this.hover.node || h.edge !== this.hover.edge ||
        h.port?.node !== this.hover.port?.node || h.port?.port !== this.hover.port?.port;
      this.hover = h;
      this.canvas.style.cursor = handle ? (this.routes.get(handle)?.axis === 'x' ? 'ew-resize' : 'ns-resize') : port ? 'crosshair' : node ? (doc.readOnly ? 'pointer' : 'move') : edge ? 'pointer' : 'default';
      if (changed || h.node || h.edge) this.invalidate();
      return;
    }
    this.dragTo(d, sx, sy, w);
  };

  /** Laufendes Ziehen auf die neue Stelle nachführen (Maus und Finger). */
  private dragTo(d: Drag, sx: number, sy: number, w: { x: number; y: number }) {
    if (!this.factoryId) return;
    if (d.k === 'pan') {
      this.cam.x = d.cx - (sx - d.sx) / this.cam.z;
      this.cam.y = d.cy - (sy - d.sy) / this.cam.z;
      if (Math.abs(sx - d.sx) + Math.abs(sy - d.sy) > 4) { d.click = false; d.ctx = false; }
      this.invalidate();
    } else if (d.k === 'move') {
      const step = this.snapStep();
      d.dx = snap(w.x - d.wx, step); d.dy = snap(w.y - d.wy, step);
      d.guides = undefined;
      if (!this.dockMove(d)) {
        const rx = w.x - d.wx, ry = w.y - d.wy;
        const r = alignMove(this.movePairs(d.ids, rx, ry), rx, ry, step);
        d.dx = r.dx; d.dy = r.dy; d.guides = r.guides;
      }
      if (!d.moved && Math.hypot(w.x - d.wx, w.y - d.wy) * this.cam.z > 3) d.moved = true;
      if (d.moved) sendEphemeral({ t: 'drag', sid: SESSION_ID, factoryId: this.factoryId, ids: d.ids, dx: d.dx, dy: d.dy });
      this.invalidate();
    } else if (d.k === 'box') {
      d.ex = w.x; d.ey = w.y; this.invalidate();
    } else if (d.k === 'connect') {
      d.ex = w.x; d.ey = w.y;
      d.target = this.connectTarget(d.node, d.port, w.x, w.y);
      this.invalidate();
    } else if (d.k === 'mid') {
      const cur = d.axis === 'x' ? w.x : w.y;
      d.val = Math.round(d.base + cur - d.start);
      this.invalidate();
    }
  }

  /** Passender freier Anschluss unter dem Mauszeiger (Port oder Gebäude). */
  private connectTarget(nodeId: string, port: number, wx: number, wy: number): { node: string; port: number } | null {
    const nodes = doc.nodes(this.factoryId!);
    const a = nodes.get(nodeId)!;
    const pa = ports(a)[port];
    const ok = (nid: string, i: number) => {
      if (nid === nodeId) return false;
      const p = ports(nodes.get(nid)!)[i];
      return !!p && connectDir(pa, p) !== 0 && !this.portUsed(nid, i, p.out);
    };
    const hp = this.hitPort(wx, wy);
    if (hp && ok(hp.node, hp.port)) return hp;
    const n = this.hitNode(wx, wy);
    if (n && n.id !== nodeId) {
      const sn = this.shifted(n);
      let best = -1, bd = Infinity;
      ports(n).forEach((_, i) => {
        if (!ok(n.id, i)) return;
        const p = portPos(sn, i);
        const dd = Math.hypot(p.x - wx, p.y - wy);
        if (dd < bd) { bd = dd; best = i; }
      });
      if (best >= 0) return { node: n.id, port: best };
    }
    return null;
  }

  private onUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return; // Finger: siehe touch
    const d = this.drag;
    this.drag = null;
    if (!d || !this.factoryId) return;
    const { sx, sy } = this.local(e);
    this.finishDrag(d, this.toWorld(sx, sy), e);
  };

  /** Ziehen beendet: Ergebnis übernehmen (Maus und Finger). */
  private finishDrag(d: Drag, w: { x: number; y: number }, e: { clientX: number; clientY: number }) {
    if (!this.factoryId) return;
    const ui = useUI.getState();
    if (d.k === 'pan') {
      if (d.click) ui.select([]);
      if (d.ctx) {
        if (d.node && !ui.selection.has(d.node)) ui.select([d.node]);
        this.onContext?.(e.clientX, e.clientY, w.x, w.y, d.node);
      }
    } else if (d.k === 'move') {
      if (d.moved && (d.dx || d.dy)) {
        const nodes = doc.nodes(this.factoryId);
        const ops = d.ids.map((id) => nodes.get(id)).filter(Boolean).map((n) => ({ t: 'put' as const, e: { ...n!, x: n!.x + d.dx, y: n!.y + d.dy } }));
        doc.commit(ops);
      }
      if (d.moved) sendEphemeral({ t: 'dragend', sid: SESSION_ID });
    } else if (d.k === 'box') {
      if (Math.hypot(d.ex - d.wx, d.ey - d.wy) * this.cam.z < 4) { if (!d.add) ui.select([]); this.invalidate(); return; }
      const x0 = Math.min(d.wx, d.ex), x1 = Math.max(d.wx, d.ex), y0 = Math.min(d.wy, d.ey), y1 = Math.max(d.wy, d.ey);
      const ids: string[] = [];
      for (const n of doc.nodes(this.factoryId).values()) {
        if (!this.onLevel(n)) continue;
        const b = this.nodeBox(n);
        if (b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0) ids.push(n.id);
      }
      // Bänder, deren beide Enden ausgewählt sind, gehören dazu
      const set = new Set(ids);
      for (const e2 of doc.edges(this.factoryId).values()) if (set.has(e2.from) && set.has(e2.to)) ids.push(e2.id);
      ui.select(ids, d.add);
    } else if (d.k === 'connect') {
      const target = d.target ?? this.connectTarget(d.node, d.port, w.x, w.y);
      if (target) this.connectPorts({ node: d.node, port: d.port }, target);
    } else if (d.k === 'mid') {
      if (d.val !== d.base) doc.patch<EdgeEntity>(d.edge, { mid: d.val });
    }
    this.invalidate();
  }

  // ---------- Finger ----------
  /** Trefferflächen für den Finger vergrößern (nur während einer Fingereingabe) */
  private reach = 1;
  private at(x: number, y: number) {
    const { sx, sy } = this.local({ clientX: x, clientY: y });
    return { sx, sy, w: this.toWorld(sx, sy) };
  }
  private withReach<T>(f: () => T): T {
    this.reach = 2.6;
    try { return f(); } finally { this.reach = 1; }
  }
  /** Anschluss des ausgewählten Gebäudes unter dem Finger. Nur dort, damit Schieben der Ansicht nie aus Versehen verbindet. */
  private touchPort(w: { x: number; y: number }) {
    const ui = useUI.getState();
    if (doc.readOnly || ui.selection.size !== 1 || this.cam.z < 1.4) return null;
    return this.withReach(() => this.hitPort(w.x, w.y, ui.selection));
  }

  /** Tippen: setzen, verbinden oder auswählen. */
  private touchTap(x: number, y: number) {
    if (!this.factoryId) return;
    const { w } = this.at(x, y);
    const ui = useUI.getState();
    this.canvas.focus({ preventScroll: true });
    this.mouse.inside = false; this.hover = {};
    if (ui.place && !doc.readOnly) { this.withReach(() => this.placeHere(ui.place!, w)); return; }
    const from = ui.connectFrom;
    if (from && !doc.readOnly && doc.nodes(this.factoryId).has(from.node)) {
      const target = this.withReach(() => this.connectTarget(from.node, from.port, w.x, w.y));
      // Gebäude ohne passenden Anschluss: weiter auf ein Ziel warten, freie Fläche bricht ab
      if (!target && this.hitNode(w.x, w.y)) { ui.setStatus(ui.status, t('noPortHere')); return; }
      ui.set({ connectFrom: null });
      if (target) this.connectPorts(from, target);
      return;
    }
    if (from) ui.set({ connectFrom: null });
    const port = ui.multi ? null : this.touchPort(w);
    if (port) {
      const used = this.portUsed(port.node, port.port, ports(doc.nodes(this.factoryId).get(port.node)!)[port.port].out);
      if (used) ui.select([used]); else ui.set({ connectFrom: port });
      return;
    }
    const hit = this.hitNode(w.x, w.y)?.id ?? this.withReach(() => this.hitEdge(w.x, w.y));
    if (hit) ui.select([hit], ui.multi);
    else if (!ui.multi) ui.select([]);
  }

  private touch = {
    tap: (x: number, y: number) => this.touchTap(x, y),
    doubleTap: (x: number, y: number) => {
      const ui = useUI.getState();
      if (ui.place || ui.connectFrom || ui.multi) { this.touchTap(x, y); return; }
      const { sx, sy, w } = this.at(x, y);
      const n = this.hitNode(w.x, w.y);
      if (n) this.fit(new Set([n.id])); else this.zoomAt(sx, sy, 1.8);
    },
    longPress: (x: number, y: number) => {
      if (!this.factoryId || doc.readOnly) return;
      const { w } = this.at(x, y);
      const ui = useUI.getState();
      if (ui.place) { this.touchTap(x, y); return; }
      ui.set({ connectFrom: null });
      const n = this.hitNode(w.x, w.y);
      if (n && !ui.selection.has(n.id)) ui.select([n.id]);
      navigator.vibrate?.(12);
      this.onContext?.(x, y, w.x, w.y, n?.id ?? null);
    },
    dragStart: (x: number, y: number) => {
      if (!this.factoryId) return;
      const { sx, sy, w } = this.at(x, y);
      const ui = useUI.getState();
      this.mouse.inside = false; this.hover = {};
      const pan = (): Drag => ({ k: 'pan', sx, sy, cx: this.cam.x, cy: this.cam.y, click: false, ctx: false, node: null });
      const handle = doc.readOnly ? null : this.withReach(() => this.hitHandle(w.x, w.y));
      const port = handle ? null : this.touchPort(w);
      const node = this.hitNode(w.x, w.y);
      if (handle) {
        const r = this.routes.get(handle)!, mid = doc.get<EdgeEntity>(handle)?.mid || 0;
        this.drag = { k: 'mid', edge: handle, axis: r.axis!, start: r.axis === 'x' ? w.x : w.y, base: mid, val: mid };
      } else if (port && !this.portUsed(port.node, port.port, ports(doc.nodes(this.factoryId).get(port.node)!)[port.port].out)) {
        ui.set({ connectFrom: null });
        this.drag = { k: 'connect', node: port.node, port: port.port, ex: w.x, ey: w.y, target: null };
      } else if (node && ui.selection.has(node.id) && !doc.readOnly) {
        // Nur Ausgewähltes lässt sich verschieben, alles andere schiebt die Ansicht
        const ids = [...ui.selection].filter((id) => doc.nodes(this.factoryId!).has(id));
        this.drag = { k: 'move', wx: w.x, wy: w.y, ids, dx: 0, dy: 0, moved: false };
      } else if (ui.multi) this.drag = { k: 'box', wx: w.x, wy: w.y, ex: w.x, ey: w.y, add: true };
      else this.drag = pan();
    },
    dragMove: (x: number, y: number) => {
      if (!this.drag || !this.factoryId) return;
      const { sx, sy, w } = this.at(x, y);
      sendEphemeral({ t: 'cursor', sid: SESSION_ID, factoryId: this.factoryId, x: w.x, y: w.y });
      this.withReach(() => this.dragTo(this.drag!, sx, sy, w));
    },
    dragEnd: (x: number, y: number) => {
      const d = this.drag;
      this.drag = null;
      if (d) this.withReach(() => this.finishDrag(d, this.at(x, y).w, { clientX: x, clientY: y }));
    },
    dragCancel: () => {
      const d = this.drag;
      this.drag = null;
      if (d?.k === 'move' && d.moved) sendEphemeral({ t: 'dragend', sid: SESSION_ID });
      this.invalidate();
    },
    pinch: (cx: number, cy: number, factor: number, dx: number, dy: number) => {
      this.cam.x -= dx / this.cam.z; this.cam.y -= dy / this.cam.z;
      const { sx, sy } = this.at(cx, cy);
      this.zoomAt(sx, sy, factor);
    },
  };

  /** Um einen Bildschirmpunkt herum zoomen. */
  private zoomAt(sx: number, sy: number, factor: number) {
    const before = this.toWorld(sx, sy);
    this.cam.z = Math.min(60, Math.max(0.01, this.cam.z * factor));
    this.cam.x = before.x - sx / this.cam.z; this.cam.y = before.y - sy / this.cam.z;
    this.invalidate();
  }

  /** Auswahl in den sichtbaren Teil schieben, wenn unten/rechts ein Blatt über dem Plan liegt. */
  reveal(ids: Set<string>, freeW: number, freeH: number) {
    if (!this.factoryId) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const nodes = doc.nodes(this.factoryId);
    const add = (id: string) => { const n = nodes.get(id); if (!n) return; const b = this.nodeBox(n); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); };
    for (const id of ids) { const e = doc.get<EdgeEntity>(id); if (e?.type === 'edge') { add(e.from); add(e.to); } else add(id); }
    if (!isFinite(x0)) return;
    const c = this.toScreen((x0 + x1) / 2, (y0 + y1) / 2), m = 24;
    if (c.x >= m && c.x <= freeW - m && c.y >= m && c.y <= freeH - m) return;
    this.cam.x += (c.x - freeW / 2) / this.cam.z; this.cam.y += (c.y - freeH / 2) / this.cam.z;
    this.invalidate();
  }

  /** Band/Rohr zwischen zwei Anschlüssen anlegen (Richtung wird automatisch bestimmt). */
  connectPorts(a: { node: string; port: number }, b: { node: string; port: number }) {
    if (!this.factoryId || doc.readOnly) return;
    const nodes = doc.nodes(this.factoryId);
    const na = nodes.get(a.node), nb = nodes.get(b.node);
    if (!na || !nb) return;
    let pa = ports(na)[a.port], pb = ports(nb)[b.port];
    const dir = connectDir(pa, pb);
    if (!dir) return;
    if (dir < 0) { [a, b] = [b, a]; [pa, pb] = [pb, pa]; }
    const ui = useUI.getState();
    const tier = this.clampTier(pa.fluid ? ui.pipeTier : ui.beltTier, pa.fluid);
    const e: EdgeEntity = { id: uid(), type: 'edge', factoryId: this.factoryId, from: a.node, fp: a.port, to: b.node, tp: b.port, tier, v: 0 };
    const ops: { t: 'put'; e: NodeEntity | EdgeEntity }[] = [{ t: 'put', e }];
    // Zulieferung/Ausgang ohne Item übernimmt das Item der Maschine am anderen Ende
    const src = nodes.get(a.node)!, dst = nodes.get(b.node)!;
    if (src.kind === 'source' && !src.item) { const it = portItem(dst, b.port, false); if (it) ops.push({ t: 'put', e: { ...src, item: it } }); }
    if (dst.kind === 'sink' && !dst.item) { const it = portItem(src, a.port, true); if (it) ops.push({ t: 'put', e: { ...dst, item: it } }); }
    doc.commit(ops);
  }

  private clampTier(tier: number, fluid: boolean) {
    const max = fluid ? maxPipe(worldMilestones(doc)) : maxBelt(worldMilestones(doc));
    return Math.max(1, Math.min(tier, max));
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const { sx, sy } = this.local(e);
    if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 0.5 && e.deltaMode === 0 && Math.abs(e.deltaX) > 0) {
      this.cam.x += e.deltaX / this.cam.z; this.cam.y += e.deltaY / this.cam.z;
      this.invalidate();
      return;
    }
    this.zoomAt(sx, sy, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015) * (e.ctrlKey ? 4 : 1)));
  };

  private onDbl = (e: MouseEvent) => {
    const { sx, sy } = this.local(e);
    const w = this.toWorld(sx, sy);
    const n = this.hitNode(w.x, w.y);
    if (n) this.fit(new Set([n.id]));
    else if (!this.hitEdge(w.x, w.y)) this.onContext?.(e.clientX, e.clientY, w.x, w.y, null);
  };

  private onKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || useUI.getState().view !== 'plan' || useUI.getState().plannerOpen) return;
    if (!this.factoryId) return;
    const ui = useUI.getState();
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (e.code === 'Space') { this.spaceDown = true; this.canvas.style.cursor = 'grab'; return; }
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) doc.redo(); else doc.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); doc.redo(); return; }
    // Kompaktansicht: Zeichenfläche ist versteckt, nur Rückgängig/Wiederholen gelten
    if (ui.planMode === 'compact') { if (e.key === 'Escape') ui.select([]); return; }
    if (mod && k === 'a') { e.preventDefault(); ui.select([...doc.nodes(this.factoryId).keys(), ...doc.edges(this.factoryId).keys()]); return; }
    if (mod && k === 'd') { e.preventDefault(); this.duplicate(); return; }
    if (mod && k === 'c') { this.copy(); return; }
    if (mod && k === 'v') { e.preventDefault(); this.paste(this.mouse.inside ? this.mouse : this.center()); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { this.deleteSelection(); return; }
    if (k === 'f' && !mod) { this.fit(ui.selection.size ? ui.selection : undefined); return; }
    if (k === 'r' && !mod) { if (ui.place) ui.set({ place: { ...ui.place, rot: (ui.place.rot + (e.shiftKey ? 3 : 1)) % 4 } }); else this.rotate(e.shiftKey ? 3 : 1); return; }
    if (k === 'g' && !mod) { this.straighten(); return; }
    if (e.key === 'Escape') { if (ui.place) ui.set({ place: null }); else ui.select([]); return; }
    if (/^[1-6]$/.test(e.key) && !mod) { this.setTier(Number(e.key)); return; }
  };
  private onKeyUp = (e: KeyboardEvent) => { if (e.code === 'Space') { this.spaceDown = false; this.canvas.style.cursor = 'default'; } };

  /** Stufe der gewählten Bänder/Rohre setzen, sonst Standard für neue Bänder. */
  setTier(tier: number) {
    if (!this.factoryId) return;
    const ui = useUI.getState();
    const fr = factoryResult(doc, this.factoryId);
    const edges = [...ui.selection].map((id) => doc.get<EdgeEntity>(id)).filter((e): e is EdgeEntity => e?.type === 'edge');
    if (edges.length && !doc.readOnly) {
      doc.commit(edges.map((e) => {
        const fluid = !!fr.edges.get(e.id)?.fluid;
        return { t: 'put' as const, e: { ...e, tier: this.clampTier(fluid ? Math.min(tier, 2) : tier, fluid) } };
      }));
      return;
    }
    const bt = this.clampTier(tier, false);
    const pt = this.clampTier(Math.min(tier, 2), true);
    localStorage.setItem('sp.beltTier', String(bt)); localStorage.setItem('sp.pipeTier', String(pt));
    ui.set({ beltTier: bt, pipeTier: pt });
  }

  deleteSelection() {
    const ui = useUI.getState();
    if (!ui.selection.size || doc.readOnly || !this.factoryId) return;
    const nodes = doc.nodes(this.factoryId);
    const nodeIds = [...ui.selection].filter((id) => nodes.has(id));
    const edgeIds = [...ui.selection].filter((id) => doc.get(id)?.type === 'edge');
    doc.batch(() => { doc.deleteNodes(this.factoryId!, nodeIds); if (edgeIds.length) doc.del(edgeIds); });
    ui.select([]);
  }

  /**
   * Auswahl drehen. Mehrere Gebäude drehen sich als Ganzes um ihre gemeinsame Mitte (Bänder drehen mit);
   * each = true dreht jedes Gebäude an seinem Platz.
   */
  rotate(steps = 1, each = false) {
    if (doc.readOnly || !this.factoryId) return;
    const nodes = doc.nodes(this.factoryId);
    const picked = [...useUI.getState().selection].map((id) => nodes.get(id)).filter((n): n is NodeEntity => !!n);
    const sel = picked.filter((n) => n.kind !== 'note');
    if (!sel.length) return;
    if (!each && picked.length > 1) {
      const ids = new Set(picked.map((n) => n.id));
      const edges = [...doc.edges(this.factoryId).values()].filter((e) => ids.has(e.from) && ids.has(e.to));
      const r = rotateGroup(picked, edges, steps, useUI.getState().snap8 ? FOUNDATION / 2 : 1);
      doc.commit([...r.nodes, ...r.edges].map((e) => ({ t: 'put' as const, e })));
      return;
    }
    doc.commit(sel.map((n) => {
      const [w, h] = footprint(n);
      const cx = n.x + w / 2, cy = n.y + h / 2;
      const m: NodeEntity = { ...n, rot: (rotOf(n) + steps) % 4 };
      const [w2, h2] = footprint(m);
      // Gleiche Grundfläche: Platz behalten, auch wenn das Gebäude für ein gerades Band neben dem Raster steht
      if (w !== w2) { m.x = Math.round(cx - w2 / 2); m.y = Math.round(cy - h2 / 2); }
      return { t: 'put' as const, e: m };
    }));
  }

  /**
   * Bänder der Auswahl gerade ziehen. Sind nur Bänder gewählt, wird jeder Versatz begradigt, bei Gebäuden und ganzen
   * Bereichen nur kleine Knicke bis 1 m, damit absichtlich verlegte Bänder bleiben.
   */
  straighten() {
    if (doc.readOnly || !this.factoryId) return;
    const ui = useUI.getState(), sel = ui.selection, nodes = doc.nodes(this.factoryId);
    if (!sel.size) return;
    const onlyBelts = ![...sel].some((id) => nodes.has(id));
    const edges = [...doc.edges(this.factoryId).values()].map((e) => { const [fp, tp] = this.edgePorts(e); return e.fp === fp && e.tp === tp ? e : { ...e, fp, tp }; });
    const r = straighten(nodes, edges, (e) => sel.has(e.id) || sel.has(e.from) || sel.has(e.to), onlyBelts ? Infinity : SMALL_KINK);
    if (r.nodes.length) doc.commit(r.nodes.map((e) => ({ t: 'put' as const, e })));
    // Erfolg sieht man im Plan; melden nur, was nicht ging
    if (r.done && !r.blocked) { if (ui.statusMsg && ui.status !== 'error') ui.setStatus(ui.status); return; }
    const msg = r.blocked ? t('straightBlocked').replace('{n}', String(r.blocked)) : t(onlyBelts ? 'straightCorner' : 'straightNone');
    ui.setStatus(ui.status, msg);
    setTimeout(() => { const u = useUI.getState(); if (u.statusMsg === msg) u.setStatus(u.status); }, 4500);
  }

  selectionPack(): Pack | null {
    if (!this.factoryId) return null;
    const sel = useUI.getState().selection;
    const nodes = [...doc.nodes(this.factoryId).values()].filter((n) => sel.has(n.id));
    if (!nodes.length) return null;
    const ids = new Set(nodes.map((n) => n.id));
    const edges = [...doc.edges(this.factoryId).values()].filter((e) => ids.has(e.from) && ids.has(e.to));
    return { nodes, edges };
  }

  copy() { const p = this.selectionPack(); if (p) clipboard = JSON.parse(JSON.stringify(p)); }

  paste(at: { x: number; y: number }) {
    if (!clipboard || doc.readOnly || !this.factoryId) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of clipboard.nodes) { const [w, h] = footprint(n); x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + w); y1 = Math.max(y1, n.y + h); }
    const dx = Math.round(at.x - (x0 + x1) / 2), dy = Math.round(at.y - (y0 + y1) / 2);
    this.insertCopy(clipboard, dx, dy);
  }

  duplicate() {
    const p = this.selectionPack();
    if (!p || doc.readOnly) return;
    let y0 = Infinity, y1 = -Infinity;
    for (const n of p.nodes) { const [, h] = footprint(n); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y + h); }
    this.insertCopy(p, 0, Math.ceil((y1 - y0 + 2) / 2) * 2);
  }

  private insertCopy(p: { nodes: NodeEntity[]; edges: EdgeEntity[] }, dx: number, dy: number) {
    const fid = this.factoryId!;
    // In eine andere Fabrik kopiert: deren Linien gibt es dort nicht
    this.addPack(copyInto(p, fid, dx, dy, 0, (n) => (n.factoryId === fid ? n.lineId : undefined)));
  }
  private addPack(c: Pack) {
    doc.commit([...c.nodes, ...c.edges].map((e) => ({ t: 'put' as const, e })));
    useUI.getState().select(c.nodes.map((n) => n.id));
  }

  /** Vorlage, wie sie mit der Mitte an dieser Stelle stünde */
  private tplCache: { key: string; pack: Pack; w: number; h: number } | null = null;
  private templateAt(spec: PlaceSpec, wx: number, wy: number) {
    const tpl = doc.get<TemplateEntity>(spec.tpl!);
    if (!tpl?.nodes.length) return null;
    const step = this.snapStep(), key = `${tpl.id}:${tpl.v}:${spec.rot}:${step}`;
    if (this.tplCache?.key !== key) { const pack = turned(tpl, spec.rot, step); this.tplCache = { key, pack, ...packBox(pack.nodes) }; }
    const c = this.tplCache!;
    return { ...c, name: tpl.name, x: snap(wx - c.w / 2, step), y: snap(wy - c.h / 2, step) };
  }
  private drawTemplate(spec: PlaceSpec, sim: SimResult) {
    const g = this.templateAt(spec, this.mouse.x, this.mouse.y);
    if (!g) return;
    const ctx = this.ctx, at = new Map(g.pack.nodes.map((n) => [n.id, { ...n, id: '__ghost', x: n.x + g.x, y: n.y + g.y }]));
    let overlap = false;
    const hits = (n: NodeEntity) => { const [w, h] = footprint(n); for (const b of this.boxes.values()) if (b.x < n.x + w - 0.01 && b.x + b.w > n.x + 0.01 && b.y < n.y + h - 0.01 && b.y + b.h > n.y + 0.01) return true; return false; };
    for (const n of at.values()) if (hits(n)) { overlap = true; break; }
    const col = overlap ? BAD_COL : '#7ad37a';
    ctx.globalAlpha = 0.6; ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, 0.5 * this.cam.z);
    for (const e of g.pack.edges) {
      const a = at.get(e.from), b = at.get(e.to);
      if (!a || !b || e.fp === undefined || e.tp === undefined) continue;
      const pts = route(portPos(a, e.fp), portPos(b, e.tp), e.mid || 0).pts;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i += 2) { const q = this.toScreen(pts[i], pts[i + 1]); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }
      ctx.stroke();
    }
    for (const n of at.values()) this.drawNode(n, sim, false, false, false, undefined, col);
    ctx.globalAlpha = 1;
    const q = this.toScreen(g.x + g.w, g.y);
    this.tag(q.x + 8, q.y + 8, `${g.name} · ${fmt(g.w, 0)}×${fmt(g.h, 0)} m`);
  }

  // ---------- Zeichnen ----------
  private draw() {
    // Ein Fehler beim Zeichnen darf nie die ganze Fabrik verschwinden lassen
    try { this.drawAll(); } catch (err) { console.error('Zeichnen fehlgeschlagen', err); }
  }

  private drawAll() {
    this.dirty = false;
    const ctx = this.ctx;
    const { z } = this.cam;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#111316';
    ctx.fillRect(0, 0, this.w, this.h);
    this.boxes.clear(); this.routes.clear();
    if (!this.factoryId) return;
    this.showBuilt = doc.get<FactoryEntity>(this.factoryId)?.status !== 'built';
    this.buildOffsets();
    this.drawGrid();
    const ui = useUI.getState();
    const pad = 2;
    const view = { x0: this.cam.x - pad, y0: this.cam.y - pad, x1: this.cam.x + this.w / z + pad, y1: this.cam.y + this.h / z + pad };
    this.live = this.w >= 10 ? liveRun.frame(this.factoryId) : null;
    const live = this.live;
    const sim = (live && liveRun.snap) || factoryResult(doc, this.factoryId);
    const nodes = doc.nodes(this.factoryId);
    const sel = ui.selection;
    const focusLine = ui.focusLine;
    if (!this.linesIdx || this.linesIdx.rev !== doc.rev || this.linesIdx.fid !== this.factoryId) this.linesIdx = { rev: doc.rev, fid: this.factoryId, m: new Map(doc.lines(this.factoryId).map((l) => [l.id, l])) };
    const lines = this.linesIdx.m;
    // Kandidaten: bei kleinem Ausschnitt aus dem Rasterindex, sonst alles
    const idx = this.spatial();
    const cx0 = Math.floor(view.x0 / CELL), cy0 = Math.floor(view.y0 / CELL), cx1 = Math.floor(view.x1 / CELL), cy1 = Math.floor(view.y1 / CELL);
    const useIdx = (cx1 - cx0 + 1) * (cy1 - cy0 + 1) < idx.nCells.size * 0.5;
    let candNodes: Iterable<NodeRec> = idx.nodeRecs;
    let candEdges: Iterable<EdgeRec> = idx.edgeRecs;
    if (useIdx) {
      const ns = new Set<NodeRec>(), es = new Set<EdgeRec>();
      for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
        const k = cellKey(cx, cy);
        const nl = idx.nCells.get(k); if (nl) for (const n of nl) ns.add(n);
        const el = idx.eCells.get(k); if (el) for (const e of el) es.add(e);
      }
      // verschobene Gebäude und ihre Bänder, ausgewählte Bänder
      if (this.offMap.size) for (const r of idx.nodeRecs) if (this.offMap.has(r.n.id)) { ns.add(r); for (const e of idx.byNode.get(r.n.id) || []) es.add(e); }
      if (sel.size) for (const r of idx.edgeRecs) if (sel.has(r.e.id)) es.add(r);
      candNodes = ns; candEdges = es;
    }
    const visible: NodeEntity[] = [];
    const shiftedCache = new Map<string, NodeEntity>();
    const shifted = { get: (id: string): NodeEntity | undefined => {
      const n0 = nodes.get(id);
      if (!n0) return undefined;
      if (!this.offMap.size || !this.offMap.has(id)) return this.stackNodes.get(id) || n0;
      let n = shiftedCache.get(id);
      if (!n) { n = this.shifted(n0); shiftedCache.set(id, n); }
      return n;
    } };
    const moving = this.offMap.size > 0;
    for (const rec of candNodes) {
      const n = moving && this.offMap.has(rec.n.id) ? shifted.get(rec.n.id)! : rec.n;
      const b = n === rec.n ? rec.b : this.boxOf(n);
      if (b.x <= view.x1 && b.x + b.w >= view.x0 && b.y <= view.y1 && b.y + b.h >= view.y0) { visible.push(n); this.boxes.set(n.id, b); }
    }

    // ---- Bänder und Rohre ----
    const now = live ? live.time : performance.now() / 1000;
    const anim = (ui.anim || !!live) && z >= 1.6;
    let animNeeded = false;
    const thin = z < 0.8;
    const beltW = Math.max(thin ? 1 : 1.6, 1.0 * z), pipeW = Math.max(thin ? 1 : 2, 1.3 * z);
    const bodies = new Map<string, number[][]>(); // Farbe|Breite -> Polylinien
    const addBody = (key: string, pts: number[]) => { const l = bodies.get(key); if (l) l.push(pts); else bodies.set(key, [pts]); };
    const dots = new Map<string, number[]>();
    const labels: [number, number, string][] = [];
    const handles: [number, number][] = [];
    const lifts: [number, number][] = [];
    const level = ui.level;
    const dim = (n?: NodeEntity) => (focusLine && n?.lineId !== focusLine) || (level !== null && !!n && Math.abs((n.h || 0) - level) >= 0.01);
    const midDrag = this.drag?.k === 'mid' ? this.drag : null;
    for (const rec of candEdges) {
      const e = rec.e;
      let c = rec.c;
      if ((moving && (this.offMap.has(e.from) || this.offMap.has(e.to))) || (midDrag && midDrag.edge === e.id)) {
        const a = shifted.get(e.from), b = shifted.get(e.to);
        if (!a || !b) continue;
        c = this.routeFor(e, a, b, midDrag && midDrag.edge === e.id ? midDrag.val : e.mid || 0);
      }
      const a = c.a, b = c.b;
      const [bx0, by0, bx1, by1] = c.bb;
      if (bx1 < view.x0 || bx0 > view.x1 || by1 < view.y0 || by0 > view.y1) continue;
      const r = c.r;
      this.routes.set(e.id, r);
      // Winzige Bänder in der Übersicht weglassen (unsichtbar, kosten aber Zeit)
      if ((bx1 - bx0) * z < 0.75 && (by1 - by0) * z < 0.75 && !sel.has(e.id)) continue;
      const p = r.pts;
      const s = sim.edges.get(e.id);
      const fluid = !!s?.fluid;
      const flow = s?.flow || 0;
      const items = s?.items || {};
      const lane = live?.lane(e.id);
      let main = dominantItem(items);
      // Zeitablauf: Farbe nach dem, was gerade darauf liegt (auch wenn nichts fließt)
      if (lane) main = lane instanceof Pipe ? (lane.fill > 0.002 ? lane.item || undefined : undefined) : lane.last;
      const col = main ? itemColor(main) : IDLE_COL;
      const scr: number[] = new Array(p.length);
      const cx = this.cam.x, cy = this.cam.y;
      for (let i = 0; i < p.length; i += 2) { scr[i] = (p[i] - cx) * z; scr[i + 1] = (p[i + 1] - cy) * z; }
      const faded = dim(a) && dim(b);
      const width = fluid ? pipeW : beltW;
      if (sel.has(e.id)) addBody(`${SEL_COL}|${(width + 4).toFixed(1)}|1`, scr);
      else if (s?.limit || s?.bad || (s && s.cap === 0)) addBody(`${BAD_COL}|${(width + 3).toFixed(1)}|1`, scr);
      else if (live?.stalled(e.id)) addBody(`${OUT_COL}|${(width + 3).toFixed(1)}|0.9`, scr);
      if (thin) addBody(`${col}|${width.toFixed(1)}|${faded ? 0.25 : 0.8}`, scr);
      else {
        // Körper deutlich heller als der Hintergrund, damit auch stehende Bänder sichtbar sind
        addBody(`${fluid ? '#3b4b59' : '#3a404a'}|${width.toFixed(1)}|${faded ? 0.35 : 1}`, scr);
        if (lane instanceof Pipe) {
          // Füllstand des Rohrs als Breite der Flüssigkeit
          if (main) addBody(`${col}|${Math.max(1, width * (0.12 + 0.6 * Math.round(lane.fill * 6) / 6)).toFixed(1)}|${faded ? 0.3 : 0.9}`, scr);
        } else if (lane) addBody(`${anim ? '#565d68' : main ? col : '#565d68'}|${Math.max(1, width * 0.32).toFixed(1)}|${faded ? 0.3 : 0.85}`, scr);
        else addBody(`${flow > 1e-6 ? col : IDLE_COL}|${Math.max(1, width * (fluid ? 0.45 : 0.32)).toFixed(1)}|${faded ? 0.3 : flow > 1e-6 ? 0.9 : 0.85}`, scr);
      }
      if (lane && !(lane instanceof Pipe)) {
        // Zeitablauf: jedes Teil dort, wo es gerade liegt
        if (anim && !faded) {
          const len = polyLength(p);
          lane.each((it, pos) => {
            const pt = pointAt(p, pos * len);
            const x = (pt[0] - cx) * z, y = (pt[1] - cy) * z;
            if (x < -9 || y < -9 || x > this.w + 9 || y > this.h + 9) return;
            const c = itemColor(it), arr = dots.get(c);
            if (arr) arr.push(x, y); else dots.set(c, [x, y]);
          });
        }
      } else if (anim && flow > 1e-6 && !faded && main) {
        animNeeded = true;
        const v = fluid ? 2 : 0.8 + (s!.tier || 1) * 0.5;
        const spacing = Math.min(40, Math.max(fluid ? 2.5 : 0.9, (v * 60) / flow));
        const len = polyLength(p);
        const off = (now * v) % spacing;
        const keys = Object.keys(items);
        const total = flow;
        let k = 0;
        for (let dpos = off; dpos < len; dpos += spacing, k++) {
          // Itemart bei gemischten Bändern anteilig
          let it = main!;
          if (keys.length > 1) { let u = (k * 0.6180339) % 1; for (const key of keys) { u -= items[key] / total; if (u <= 0) { it = key; break; } } }
          const pt = pointAt(p, s?.rev ? len - dpos : dpos); // Rohr fließt entgegen der gezeichneten Richtung
          const q = this.toScreen(pt[0], pt[1]);
          const c = itemColor(it);
          const arr = dots.get(c); if (arr) arr.push(q.x, q.y); else dots.set(c, [q.x, q.y]);
        }
      }
      if (z >= 2.5 && Math.abs((a.h || 0) - (b.h || 0)) > 0.01 && !faded && polyLength(p) * z > 40) lifts.push([r.hx, r.hy]);
      if ((z >= 16 || (z >= 1.5 && (sel.has(e.id) || this.hover.edge === e.id))) && s) {
        const mid = this.toScreen(r.hx, r.hy);
        labels.push([mid.x, mid.y, `Mk.${s.tier} · ${fmt(flow)}/${fmt(s.cap)}`]);
      }
      if (sel.has(e.id) && r.axis && !doc.readOnly) { const q = this.toScreen(r.hx, r.hy); handles.push([q.x, q.y]); }
    }
    ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
    // Reihenfolge: Markierungen (breit) zuerst, dann Körper, dann Mittelstreifen
    const sorted = [...bodies.entries()].sort((a, b) => +b[0].split('|')[1] - +a[0].split('|')[1]);
    for (const [key, polys] of sorted) {
      const [col, w, alpha] = key.split('|');
      ctx.strokeStyle = col; ctx.lineWidth = +w; ctx.globalAlpha = +alpha;
      ctx.beginPath();
      for (const s of polys) { ctx.moveTo(s[0], s[1]); for (let i = 2; i < s.length; i += 2) ctx.lineTo(s[i], s[i + 1]); }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (dots.size) {
      const ds = Math.max(2, 0.55 * z);
      for (const [c, arr] of dots) {
        ctx.fillStyle = c;
        ctx.beginPath();
        for (let i = 0; i < arr.length; i += 2) ctx.rect(arr[i] - ds / 2, arr[i + 1] - ds / 2, ds, ds);
        ctx.fill();
      }
    }

    // ---- Gebäude ----
    const coarse = new Map<string, number[]>();
    const detailed: NodeEntity[] = [];
    for (const n of visible) {
      const b = this.boxOf(n);
      const sw = b.w * z, sh = b.h * z;
      if (Math.max(sw, sh) < 9 && n.kind !== 'note') {
        const r = sim.nodes.get(n.id);
        let col = tintOf(n);
        if (r?.issues.length && (n.kind === 'machine' || n.kind === 'generator' || n.kind === 'extractor')) col = r.eff < 0.01 ? '#8a3a3a' : '#7d6630';
        const st = live && (n.kind === 'machine' || n.kind === 'generator' || n.kind === 'extractor') ? live.nodes.get(n.id)?.shown : undefined;
        if (st) col = st === 'run' ? '#3d7a4a' : st === 'full' ? '#96691f' : st === 'off' ? '#8a3a3a' : tintOf(n);
        else if (live && isStore(n) && live.nodeLive(n.id)?.full) col = '#96691f';
        if (sel.has(n.id)) col = SEL_COL;
        if (dim(n)) col = '#2a2d33';
        const s = this.toScreen(b.x, b.y);
        const arr = coarse.get(col); if (arr) arr.push(s.x, s.y, Math.max(1, sw), Math.max(1, sh)); else coarse.set(col, [s.x, s.y, Math.max(1, sw), Math.max(1, sh)]);
      } else detailed.push(n);
    }
    for (const [col, arr] of coarse) {
      ctx.fillStyle = col; ctx.beginPath();
      for (let i = 0; i < arr.length; i += 4) ctx.rect(arr[i], arr[i + 1], arr[i + 2], arr[i + 3]);
      ctx.fill();
    }
    // Die bearbeitete Ebene liegt obenauf, sonst verdecken sie die blassen Etagen darüber
    const over = (n: NodeEntity) => (this.stackLevel.get(n.id) || 0) + (level !== null && !dim(n) ? 1000 : 0);
    if (this.stackLevel.size) detailed.sort((a, b) => over(a) - over(b));
    for (const n of detailed) this.drawNode(n, sim, sel.has(n.id), this.hover.node === n.id, dim(n), lines.get(n.lineId || '')?.color);
    this.drawStations(detailed, shifted);

    // Förderlifte (Band zwischen verschiedenen Höhen)
    if (lifts.length) {
      const rr2 = Math.max(5, Math.min(9, z * 0.9));
      ctx.font = `700 ${Math.round(rr2 * 1.3)}px Barlow, system-ui, sans-serif`; ctx.textBaseline = 'middle';
      for (const [x, y] of lifts) {
        const q = this.toScreen(x, y);
        ctx.fillStyle = '#15171b'; ctx.strokeStyle = '#5fb0ff'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(q.x, q.y, rr2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#9fd1ff'; const tw = ctx.measureText('⇅').width; ctx.fillText('⇅', q.x - tw / 2, q.y + 0.5);
      }
    }
    // Griffe und Beschriftungen der Bänder
    ctx.font = '11px Barlow, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    for (const [x, y, text] of labels) {
      const tw = ctx.measureText(text).width;
      ctx.fillStyle = 'rgba(21,23,27,0.88)';
      rr(ctx, x - tw / 2 - 5, y - 8, tw + 10, 16, 8); ctx.fill();
      ctx.fillStyle = '#dfe3e8'; ctx.fillText(text, x - tw / 2, y);
    }
    for (const [x, y] of handles) {
      ctx.fillStyle = SEL_COL; ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }

    // ---- Laufende Aktionen ----
    const d = this.drag;
    if (d?.k === 'box') {
      const p = this.toScreen(d.wx, d.wy), q = this.toScreen(d.ex, d.ey);
      ctx.fillStyle = 'rgba(250,149,73,0.1)'; ctx.strokeStyle = OUT_COL; ctx.lineWidth = 1;
      ctx.fillRect(p.x, p.y, q.x - p.x, q.y - p.y); ctx.strokeRect(p.x, p.y, q.x - p.x, q.y - p.y);
    } else if (d?.k === 'connect') {
      const a = shifted.get(d.node);
      if (a) {
        const pa = portPos(a, d.port);
        const fluid = ports(a)[d.port]?.fluid;
        let pts: number[];
        if (d.target) {
          const tb = shifted.get(d.target.node)!;
          const pb = portPos(tb, d.target.port);
          pts = connectDir(ports(a)[d.port], ports(tb)[d.target.port]) >= 0 ? route(pa, pb).pts : route(pb, pa).pts;
        } else pts = [pa.x, pa.y, d.ex, d.ey];
        ctx.strokeStyle = d.target ? '#7ad37a' : OUT_COL; ctx.lineWidth = fluid ? pipeW : beltW; ctx.setLineDash(d.target ? [] : [6, 4]);
        ctx.globalAlpha = 0.8;
        ctx.beginPath();
        for (let i = 0; i < pts.length; i += 2) { const q = this.toScreen(pts[i], pts[i + 1]); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }
        ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
        const tier = this.clampTier(fluid ? ui.pipeTier : ui.beltTier, !!fluid);
        const q = this.toScreen(d.ex, d.ey);
        this.tag(q.x + 12, q.y + 14, `${fluid ? t('pipeLabel') : t('beltLabel')} Mk.${tier} · ${fmt((fluid ? PIPES : BELTS)[tier - 1])}/min`);
      }
    }
    if (d?.k === 'move' && d.moved && d.guides?.length) this.drawGuides(d.guides, (id) => { const n = doc.nodes(this.factoryId!).get(id); return n && this.shifted(n); });
    if (ui.place?.tpl && this.mouse.inside && !doc.readOnly) this.drawTemplate(ui.place, sim);
    else if (ui.place && this.mouse.inside && !doc.readOnly) {
      const g = this.ghost(ui.place, this.mouse.x, this.mouse.y);
      const [gw, gh] = footprint(g);
      let overlap = false;
      for (const b of this.boxes.values()) if (b.x < g.x + gw - 0.01 && b.x + b.w > g.x + 0.01 && b.y < g.y + gh - 0.01 && b.y + b.h > g.y + 0.01) { overlap = true; break; }
      ctx.globalAlpha = 0.6;
      this.drawNode(g, sim, false, false, false, undefined, overlap ? BAD_COL : '#7ad37a');
      ctx.globalAlpha = 1;
      this.drawGuides(this.ghostGuides, (id) => { if (id === g.id) return g; const n = doc.nodes(this.factoryId!).get(id); return n && this.shifted(n); });
      const q = this.toScreen(g.x + gw, g.y);
      this.tag(q.x + 8, q.y + 8, `${placeName(ui.place)} · ${gw}×${gh} m`);
    }

    // ---- Mauszeiger anderer Nutzer ----
    const nowMs = Date.now();
    ctx.font = '600 11px Barlow, system-ui, sans-serif';
    ctx.textBaseline = 'top';
    for (const [sid, c] of remote.cursors) {
      if (c.factoryId !== this.factoryId || nowMs - c.t > 15000) continue;
      const p = this.toScreen(c.x, c.y);
      const col = peerColor(sid);
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + 13, p.y + 5); ctx.lineTo(p.x + 5, p.y + 13); ctx.closePath(); ctx.fill();
      const name = peerName(sid), tw = ctx.measureText(name).width;
      rr(ctx, p.x + 10, p.y + 13, tw + 10, 17, 8); ctx.fill();
      ctx.fillStyle = '#111'; ctx.fillText(name, p.x + 15, p.y + 16);
    }

    this.drawTooltip(sim, shifted);
    this.drawScale();

    // Animation weiterlaufen lassen
    if ((live ? ui.live === 'run' : animNeeded) && !document.hidden) {
      if (!this.animating) this.animating = true;
      this.invalidate();
    } else this.animating = false;
  }

  private tag(x: number, y: number, text: string) {
    const ctx = this.ctx;
    ctx.font = '600 11px Barlow, system-ui, sans-serif'; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(15,17,20,0.92)'; rr(ctx, x, y - 9, tw + 12, 18, 2); ctx.fill();
    ctx.fillStyle = '#eef0f2'; ctx.fillText(text, x + 6, y);
  }

  /** Regeln am Splitter (Symbol des Items am Ausgang) und Prioritäten an der Prioritätsfusion (1 bis 3 Striche wie im Spiel) */
  private drawRouting(n: NodeEntity, cx: number, cy: number, small: number, dx: number, dy: number) {
    const ctx = this.ctx;
    // Richtung zu vorne, links, rechts
    const dirs = [[dx, dy], [dy, -dx], [-dy, dx]];
    if (hasRules(n.building)) {
      dirs.forEach(([x, y], i) => {
        const r = splitRules(n, i + 1).find(isItemRule), img = r && iconImg(r);
        if (!img) return;
        const sz = small * 0.38, px = cx + x * small * 0.3, py = cy + y * small * 0.3;
        ctx.fillStyle = '#15181b'; ctx.beginPath(); ctx.arc(px, py, sz * 0.56, 0, Math.PI * 2); ctx.fill();
        ctx.drawImage(img, px - sz / 2, py - sz / 2, sz, sz);
      });
    } else if (n.building === PRIO_MERGER) {
      ctx.strokeStyle = OUT_COL; ctx.lineWidth = Math.max(1, small * 0.05);
      ctx.beginPath();
      [[-dx, -dy], dirs[1], dirs[2]].forEach(([x, y], i) => {
        for (let k = 0; k < mergePrio(n, i); k++) {
          const at = small * (0.43 - k * 0.09), h = small * 0.11;
          ctx.moveTo(cx + x * at - y * h, cy + y * at + x * h); ctx.lineTo(cx + x * at + y * h, cy + y * at - x * h);
        }
      });
      ctx.stroke();
    }
  }

  private drawNode(n: NodeEntity, sim: SimResult, selected: boolean, hovered: boolean, faded: boolean | null | '' | undefined, lineColor?: string, ghostColor?: string) {
    const ctx = this.ctx, z = this.cam.z;
    const [bw, bh] = footprint(n);
    const s = this.toScreen(n.x, n.y);
    const sw = bw * z, sh = bh * z;
    const r = sim.nodes.get(n.id);
    const a0 = ghostColor ? ctx.globalAlpha : 1;
    const aN = faded ? a0 * 0.3 : a0;
    ctx.globalAlpha = aN;
    if (n.kind === 'note') { this.drawNote(n, s.x, s.y, sw, sh, selected); ctx.globalAlpha = a0; return; }
    const prod = n.kind === 'machine' || n.kind === 'generator' || n.kind === 'extractor';
    const issues = r?.issues || [];
    const lv = ghostColor ? undefined : this.live?.nodeLive(n.id);
    const status = lv ? (lv.full ? 'warn' : !prod ? null : lv.state === 'off' ? 'bad' : lv.state === 'full' ? 'warn' : lv.state === 'wait' ? null : 'ok') : n.kind === 'station' ? (issues.length ? 'warn' : null) : !prod ? null : !issues.length ? 'ok' : (r?.eff ?? 0) < 0.01 ? 'bad' : 'warn';
    const rad = Math.min(sw, sh) * (isLogistic(n) ? 0.2 : 0.08);

    // Linienfarbe als Rahmen außen
    if (lineColor && !ghostColor) {
      ctx.strokeStyle = lineColor; ctx.lineWidth = Math.max(2, 0.5 * z); ctx.globalAlpha = aN * 0.85;
      rr(ctx, s.x - Math.max(2, 0.6 * z), s.y - Math.max(2, 0.6 * z), sw + 2 * Math.max(2, 0.6 * z), sh + 2 * Math.max(2, 0.6 * z), rad + 3); ctx.stroke();
      ctx.globalAlpha = aN;
    }

    if (n.kind === 'source' || n.kind === 'sink') { this.drawIO(n, s.x, s.y, sw, sh, r, selected || hovered, ghostColor); ctx.globalAlpha = a0; return; }

    const stackLv = ghostColor ? 0 : this.stackLevel.get(n.id) || 0;
    ctx.fillStyle = tintOf(n);
    if (stackLv > 0) {
      // Schatten: liegt sichtbar über dem Gebäude darunter
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = Math.min(10, 4 + z * 0.5); ctx.shadowOffsetX = -Math.min(4, 1 + z * 0.3); ctx.shadowOffsetY = Math.min(4, 1 + z * 0.3);
      rr(ctx, s.x, s.y, sw, sh, rad); ctx.fill();
      ctx.restore();
    } else { rr(ctx, s.x, s.y, sw, sh, rad); ctx.fill(); }
    // Zeitablauf: Lager und Speicher füllen sich sichtbar von unten
    if (lv?.fill) {
      ctx.save();
      rr(ctx, s.x, s.y, sw, sh, rad); ctx.clip();
      const top = s.y + sh * (1 - lv.fill);
      ctx.fillStyle = lv.full ? OUT_COL : itemColor(lv.store[0].item);
      ctx.globalAlpha = aN * 0.45; ctx.fillRect(s.x, top, sw, sh * lv.fill);
      ctx.globalAlpha = aN; ctx.fillRect(s.x, top, sw, Math.max(1, Math.min(2, sh * 0.03)));
      ctx.restore();
    }
    // Rahmen
    ctx.lineWidth = selected ? 2.5 : 1.5;
    ctx.strokeStyle = ghostColor || (selected ? SEL_COL : status === 'bad' ? BAD_COL : status === 'warn' ? (lv ? OUT_COL : WARN_COL) : lv && status === 'ok' ? '#7ad37a' : hovered ? '#9aa4b0' : 'rgba(255,255,255,0.18)');
    rr(ctx, s.x, s.y, sw, sh, rad); ctx.stroke();

    const small = Math.min(sw, sh);
    // Vorkommen unter Minern/Pumpen: Rohstofffarbe als Streifen, Reinheit als Plakette
    if (n.kind === 'extractor' && n.item && small >= 8) {
      const bw2 = Math.max(2, Math.min(0.7 * z, sw * 0.12));
      ctx.fillStyle = itemColor(n.item);
      ctx.fillRect(s.x + 1, s.y + rad * 0.5, bw2, sh - rad);
      const bdef = BUILDINGS[n.building || ''];
      if (bdef && !bdef.noPurity && small >= 14) {
        const pur = n.purity || 'normal';
        const fs = Math.max(8, Math.min(12, small / 6));
        ctx.font = `700 ${Math.round(fs)}px Barlow, system-ui, sans-serif`;
        ctx.textBaseline = 'middle';
        const label = sw >= 70 ? t(pur) : pur === 'impure' ? 'U' : pur === 'pure' ? 'R' : pur === 'variable' ? '?' : 'N';
        const tw = ctx.measureText(label).width;
        const ph = fs + 4, pw = tw + 8;
        const px = s.x + sw - pw - 4, py = s.y + 4;
        ctx.fillStyle = PURITY_COL[pur];
        rr(ctx, px, py, pw, ph, ph / 2); ctx.fill();
        ctx.fillStyle = '#15171b';
        ctx.fillText(label, px + 4, py + ph / 2 + 0.5);
      }
    }
    // Vorderseite (Ausgang) als Pfeil
    if (small >= 16 && !isLogistic(n) && n.kind !== 'depot') {
      const [dx, dy] = frontDir(n);
      const cx = s.x + sw / 2 + dx * (sw / 2 - Math.min(6, sw * 0.12)), cy = s.y + sh / 2 + dy * (sh / 2 - Math.min(6, sh * 0.12));
      const a = Math.min(5, small * 0.12);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath(); ctx.moveTo(cx + dx * a, cy + dy * a); ctx.lineTo(cx - dx * a - dy * a, cy - dy * a + dx * a); ctx.lineTo(cx - dx * a + dy * a, cy - dy * a - dx * a); ctx.closePath(); ctx.fill();
    }

    // Pipeline-Kreuzung wie im Spiel: Rohrstücke von der Mitte zu jedem Anschluss (Kreuz oder T)
    if (isJunction(n) && small >= 5) {
      const cx = s.x + sw / 2, cy = s.y + sh / 2;
      const lw = Math.max(2, Math.min(1.3 * z, small * 0.32));
      ctx.strokeStyle = JUNC_COL; ctx.lineWidth = lw; ctx.lineCap = 'butt';
      ctx.beginPath();
      for (let i = 0; i < ports(n).length; i++) { const q = this.toScreen(portPos(n, i).x, portPos(n, i).y); ctx.moveTo(cx, cy); ctx.lineTo(q.x, q.y); }
      ctx.stroke();
      ctx.fillStyle = JUNC_COL;
      ctx.beginPath(); ctx.arc(cx, cy, lw * 0.85, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = tintOf(n);
      ctx.beginPath(); ctx.arc(cx, cy, lw * 0.35, 0, Math.PI * 2); ctx.fill();
    }
    // Ventil: Rohr mit Rückschlag-Symbol (Dreieck in Fließrichtung gegen einen Balken), gedrosselt mit Grenzwert
    if (n.kind === 'valve' && small >= 5) {
      const cx = s.x + sw / 2, cy = s.y + sh / 2, a = small * 0.3;
      const [dx, dy] = frontDir(n);
      const lim = valveLimit(n);
      ctx.strokeStyle = JUNC_COL; ctx.lineWidth = Math.max(2, Math.min(1.3 * z, small * 0.32)); ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.moveTo(cx - dx * sw / 2, cy - dy * sh / 2); ctx.lineTo(cx + dx * sw / 2, cy + dy * sh / 2); ctx.stroke();
      ctx.fillStyle = tintOf(n);
      ctx.beginPath(); ctx.arc(cx, cy, small * 0.42, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = ctx.strokeStyle = lim <= 0 ? BAD_COL : lim < VALVE_MAX ? OUT_COL : '#e3e6ea';
      ctx.lineWidth = Math.max(1, small * 0.1);
      ctx.beginPath(); ctx.moveTo(cx + dx * a, cy + dy * a); ctx.lineTo(cx - dx * a - dy * a, cy - dy * a + dx * a); ctx.lineTo(cx - dx * a + dy * a, cy - dy * a - dx * a); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(cx + dx * a - dy * a, cy + dy * a + dx * a); ctx.lineTo(cx + dx * a + dy * a, cy + dy * a - dx * a); ctx.stroke();
      if (lim < VALVE_MAX && small >= 11 && !ghostColor) {
        const text = lim <= 0 ? t('valveClosed') : `≤ ${fmt(lim)}`;
        if (dx) this.tag(cx - 18, s.y - 11, text); else this.tag(s.x + sw + 6, cy, text);
      }
    }
    // Symbol für Splitter/Merger
    if (isLogistic(n) && !isJunction(n) && n.kind !== 'valve' && small >= 10 && n.kind !== 'storage' && n.kind !== 'tank') {
      ctx.strokeStyle = '#e3e6ea'; ctx.lineWidth = Math.max(1, small * 0.08);
      const cx = s.x + sw / 2, cy = s.y + sh / 2, a = small * 0.3;
      const [dx, dy] = frontDir(n);
      ctx.beginPath();
      if (n.kind === 'splitter' || n.kind === 'psplit') { ctx.moveTo(cx - dx * a, cy - dy * a); ctx.lineTo(cx, cy); ctx.lineTo(cx + dx * a, cy + dy * a); ctx.moveTo(cx, cy); ctx.lineTo(cx - dy * a, cy + dx * a); ctx.moveTo(cx, cy); ctx.lineTo(cx + dy * a, cy - dx * a); }
      else { ctx.moveTo(cx - dx * a, cy - dy * a); ctx.lineTo(cx + dx * a, cy + dy * a); ctx.moveTo(cx - dy * a, cy + dx * a); ctx.lineTo(cx, cy); ctx.moveTo(cx + dy * a, cy - dx * a); ctx.lineTo(cx, cy); }
      ctx.stroke();
      if (small >= 20 && !ghostColor) this.drawRouting(n, cx, cy, small, dx, dy);
    }

    // Gleis bei Bahnhof und Plattformen (auf der Seite gegenüber den Anschlüssen)
    if (n.kind === 'station' && small >= 12 && (n.building === TRAIN_STATION || n.building === FREIGHT_PLATFORM || n.building === FLUID_PLATFORM || n.building === EMPTY_PLATFORM)) {
      const [l] = [footprint({ ...n, rot: 0 })[0]];
      ctx.strokeStyle = 'rgba(200,190,170,0.55)'; ctx.lineWidth = Math.max(1, 0.25 * z);
      ctx.beginPath();
      for (const ly of [1.5, 4.5]) {
        const a = this.localPt(n, 0, ly), b = this.localPt(n, l, ly);
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
    }
    // Spiel-Symbol des Produkts: groß rechts neben dem Text, bei kleinem Zoom mittig als einziges Merkmal
    const img = !isLogistic(n) && small >= 12 && lv?.fill === undefined ? iconImg(this.iconOf(n)) : undefined;
    // Textbreite je Zeile: schmaler nur dort, wo die Zeile neben dem Symbol liegt
    let icoTop = Infinity, icoBot = -Infinity, icoW = 0;
    const textW = (y0: number, y1: number) => (y1 > icoTop && y0 < icoBot ? sw - 10 - icoW : sw - 10);
    if (img) {
      if (small >= 26) {
        const sz = Math.min(110, sh * 0.42, sw * 0.3);
        icoTop = s.y + sh / 2 - sz / 2; icoBot = icoTop + sz; icoW = sz + 6;
        ctx.drawImage(img, s.x + sw - sz - 6, icoTop, sz, sz);
      } else {
        const sz = small * 0.72;
        ctx.drawImage(img, s.x + sw / 2 - sz / 2, s.y + sh / 2 - sz / 2, sz, sz);
      }
    }
    // Texte
    if (small >= 26 && !isLogistic(n) || (n.kind === 'storage' || n.kind === 'tank') && small >= 30) {
      const code = shortCode(nodeBuilding(n) || n.kind);
      const title = this.shortTitle(n);
      const fs = Math.max(9, Math.min(14, small / 5.5));
      ctx.textBaseline = 'top';
      ctx.font = `700 ${Math.round(fs * 0.85)}px Barlow, system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillText(clip(ctx, code, sw - 8), s.x + 5, s.y + 4);
      // Zeitablauf: bei Lagern steht dort der Füllstand, der Name nur bei genug Platz und einzeilig
      const isFill = lv?.fill !== undefined;
      if (title && (!isFill || small >= 70)) {
        ctx.font = `600 ${Math.round(fs)}px Barlow, system-ui, sans-serif`;
        ctx.fillStyle = '#eef0f2';
        const ly = (i: number) => s.y + 6 + fs * 0.95 + i * fs * 1.15;
        const lines = wrap(ctx, title, textW(ly(0), ly(0) + fs * 0.75)).slice(0, isFill ? 1 : Math.max(1, Math.floor((sh - fs * 2.6) / (fs * 1.15))));
        lines.forEach((l, i) => ctx.fillText(clip(ctx, l, textW(ly(i), ly(i) + fs * 0.75)), s.x + 5, ly(i)));
      }
      if (r && n.kind === 'depot' && !isFill && sh >= 40) {
        // Hochlader: was gerade hochgeladen wird
        ctx.font = `${Math.round(fs * 0.8)}px Barlow, system-ui, sans-serif`;
        ctx.fillStyle = '#b8c4d0';
        ctx.fillText(clip(ctx, `⬆ ${fmt(Object.values(r.in).reduce((a, b) => a + b, 0))}/min`, textW(s.y + sh - fs * 0.8 - 8, s.y + sh - 8)), s.x + 5, s.y + sh - fs * 0.8 - 8);
      }
      if (r && n.kind === 'station' && sh >= 40) {
        // Station: Modus und was umgeschlagen wird
        const loadR = Object.values(r.in).reduce((a, b) => a + b, 0), unl = Object.values(r.out).reduce((a, b) => a + b, 0);
        const parts: string[] = [];
        if (hasMode(n)) parts.push(modeOf(n) === 'unload' ? `⬇ ${t('unload')}` : `⬆ ${t('load')}`);
        if (loadR > 1e-6) parts.push(`⬆ ${fmt(loadR)}/min`);
        if (unl > 1e-6) parts.push(`⬇ ${fmt(unl)}/min`);
        ctx.font = `${Math.round(fs * 0.8)}px Barlow, system-ui, sans-serif`;
        ctx.fillStyle = issues.length ? '#ffd98a' : '#b8c4d0';
        ctx.fillText(clip(ctx, parts.join(' · '), textW(s.y + sh - fs * 0.8 - 8, s.y + sh - 8)), s.x + 5, s.y + sh - fs * 0.8 - 8);
      }
      if (r && prod && sh >= 40) {
        // Abbau: tatsächliche Förderung von der möglichen (im Spiel zeigt der Miner immer die mögliche Rate)
        const pct = n.kind === 'generator' && r.genMax ? `${fmt(r.gen)} MW`
          : n.kind === 'extractor' && n.item ? this.fitText(`${fmt(r.out[n.item] || 0)} / ${fmt(this.extractMax(n))} /min`, `${fmt(r.out[n.item] || 0)}/${fmt(this.extractMax(n))}`, sw - 10, `${Math.round(fs * 0.8)}px Barlow, system-ui, sans-serif`)
          : `${Math.round(r.eff * 100)} %`;
        const st = lv?.state === 'wait' ? ` · ${t('simWaitShort')}` : lv?.state === 'full' ? ` · ${t('simFullShort')}` : '';
        const clock = st ? st : (n.clock ?? 1) !== 1 ? ` · ⏱${Math.round((n.clock ?? 1) * 1000) / 10} %` : '';
        ctx.font = `${Math.round(fs * 0.8)}px Barlow, system-ui, sans-serif`;
        ctx.fillStyle = status === 'ok' ? '#9fe29f' : status === 'bad' ? '#ff9a9a' : status ? '#ffd98a' : '#b8c4d0';
        ctx.fillText(clip(ctx, pct + clock, textW(s.y + sh - fs * 0.8 - 8, s.y + sh - 8)), s.x + 5, s.y + sh - fs * 0.8 - 8);
      }
    }
    // Auslastungsbalken unten
    if (r && prod && sw >= 18) {
      const bhh = Math.max(2, Math.min(4, sh * 0.06));
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(s.x + 2, s.y + sh - bhh - 2, sw - 4, bhh);
      ctx.fillStyle = status === 'ok' ? '#7ad37a' : status === 'bad' ? BAD_COL : status ? WARN_COL : '#7d8794';
      // Zeitablauf: Fortschritt des laufenden Zyklus statt der Auslastung
      ctx.fillRect(s.x + 2, s.y + sh - bhh - 2, (sw - 4) * Math.max(0, Math.min(1, lv && n.kind === 'machine' ? lv.progress : n.kind === 'generator' && r.genMax ? r.gen / r.genMax : r.eff)), bhh);
    }
    // Zeitablauf: Füllstand von Lager und Speicher in Prozent, bei genug Platz auch die Stückzahl
    if (lv?.fill !== undefined && small >= 16) {
      const fs = Math.max(8, Math.min(22, small / 3.6)), cy = small >= 30 ? s.y + sh * 0.6 : s.y + sh / 2;
      const only = lv.store.length === 1 ? lv.store[0] : null;
      ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      ctx.fillStyle = lv.full ? '#ffd98a' : '#fff';
      ctx.font = `700 ${Math.round(fs)}px Barlow, system-ui, sans-serif`;
      ctx.fillText(lv.full ? t('simStoreFullShort').toUpperCase() : `${Math.floor(lv.fill * 100)} %`, s.x + sw / 2, cy);
      if (only && small >= 44) {
        const f2 = `600 ${Math.round(Math.max(9, fs * 0.55))}px Barlow, system-ui, sans-serif`;
        ctx.fillStyle = '#eef0f2'; ctx.font = f2;
        ctx.fillText(this.fitText(`${fmt(only.amount, 0)} / ${fmt(only.cap, 0)}`, fmt(only.amount, 0), sw - 8, f2), s.x + sw / 2, cy + fs * 0.9);
      }
      ctx.textAlign = 'left';
    }
    if (n.sloops && sw >= 24) { ctx.fillStyle = '#d9a8ff'; ctx.font = `${Math.max(9, Math.min(13, small / 5))}px Barlow, system-ui`; ctx.textBaseline = 'top'; ctx.fillText('◆'.repeat(Math.min(4, n.sloops)), s.x + sw - 6 - Math.min(4, n.sloops) * 9, s.y + 4); }

    // Höhe (Stockwerk) als kleine Marke
    if (n.h && Math.min(sw, sh) >= 18) {
      const fs = Math.max(8, Math.min(11, Math.min(sw, sh) / 4));
      ctx.font = `700 ${Math.round(fs)}px Barlow, system-ui, sans-serif`; ctx.textBaseline = 'middle';
      const label = `▲${fmt(n.h, 1)}`;
      const tw = ctx.measureText(label).width;
      const ph = fs + 3, pw = tw + 6;
      const px = s.x + sw - pw - 2, py = isLogistic(n) ? s.y + 2 : s.y + sh - ph - (prod ? 9 : 3);
      ctx.fillStyle = 'rgba(95,176,255,0.9)'; rr(ctx, px, py, pw, ph, 3); ctx.fill();
      ctx.fillStyle = '#0e1620'; ctx.fillText(label, px + 3, py + ph / 2 + 0.5);
    }

    // Checkliste: steht schon im Spiel
    if (n.built && !ghostColor && this.showBuilt && small >= 12) {
      const d = Math.max(9, Math.min(16, small / 3)), x = s.x + sw - d - 2, y = s.y + (n.sloops ? 18 : 2);
      ctx.fillStyle = '#2f7d3b'; rr(ctx, x, y, d, d, 2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, d / 8);
      ctx.beginPath(); ctx.moveTo(x + d * 0.24, y + d * 0.52); ctx.lineTo(x + d * 0.43, y + d * 0.72); ctx.lineTo(x + d * 0.78, y + d * 0.3); ctx.stroke();
    }

    this.drawPorts(n, ghostColor);
    ctx.globalAlpha = a0;
  }
  /** Haken der Bau-Checkliste zeigen (nicht mehr, wenn die ganze Fabrik steht) */
  private showBuilt = false;

  private drawPorts(n: NodeEntity, ghostColor?: string) {
    const z = this.cam.z;
    if (z < 1.4) return;
    const ctx = this.ctx;
    const ps = ports(n);
    const [fw, fh] = footprint(n);
    const size = Math.max(4, Math.min(1.3 * z, 0.42 * Math.min(fw, fh) * z, 14));
    const pm = this.factoryId && n.id !== '__ghost' ? this.portMap() : null;
    // Touch: wartet ein Anschluss auf sein Ziel, leuchten er selbst und alle passenden freien Anschlüsse
    const cf = useUI.getState().connectFrom, cn = cf && this.factoryId ? doc.nodes(this.factoryId).get(cf.node) : undefined;
    const from = cn && ports(cn)[cf!.port];
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      const pp = portPos(n, i);
      const q = this.toScreen(pp.x, pp.y);
      let used: boolean, col: string;
      if (p.bi) {
        // Kreuzung: Farbe nach tatsächlicher Richtung, frei = neutral
        const eo = pm?.get(n.id + '|o' + i), ei = pm?.get(n.id + '|i' + i);
        // Rohre zwischen Kreuzungen können entgegen der gezeichneten Richtung fließen (Simulation dreht sie)
        const rev = (id?: string) => !!id && !!factoryResult(doc, n.factoryId).edges.get(id)?.rev;
        const uo = (!!eo && !rev(eo)) || (!!ei && rev(ei)), ui = (!!ei && !rev(ei)) || (!!eo && rev(eo));
        used = uo || ui; col = ghostColor || (uo ? OUT_COL : ui ? IN_COL : JUNC_COL);
      } else {
        used = !!pm && pm.has(n.id + (p.out ? '|o' : '|i') + i);
        col = ghostColor || (p.out ? OUT_COL : IN_COL);
      }
      const hovered = this.hover.port?.node === n.id && this.hover.port.port === i;
      const target = this.drag?.k === 'connect' && this.drag.target?.node === n.id && this.drag.target.port === i;
      ctx.fillStyle = used ? col : '#15171b';
      ctx.strokeStyle = target ? '#7ad37a' : col; ctx.lineWidth = hovered || target ? 2.5 : 1.5;
      const wait = !!from && (cf!.node === n.id ? cf!.port === i : !used && connectDir(from, p) !== 0);
      if (wait) { ctx.strokeStyle = '#7ad37a'; ctx.lineWidth = 3; }
      const sz = hovered || target || wait ? size * 1.3 : size;
      ctx.beginPath();
      if (p.fluid) ctx.arc(q.x, q.y, sz / 2, 0, Math.PI * 2);
      else ctx.rect(q.x - sz / 2, q.y - sz / 2, sz, sz);
      ctx.fill(); ctx.stroke();
    }
  }

  private drawIO(n: NodeEntity, x: number, y: number, w: number, h: number, r: { in: Record<string, number>; out: Record<string, number>; issues: unknown[] } | undefined, hl: boolean, ghostColor?: string) {
    const ctx = this.ctx;
    const col = n.item ? itemColor(n.item) : '#8892a0';
    const [dx] = frontDir(n);
    ctx.fillStyle = '#20242b';
    rr(ctx, x, y, w, h, Math.min(w, h) * 0.25); ctx.fill();
    ctx.strokeStyle = ghostColor || (hl ? SEL_COL : r?.issues.length ? WARN_COL : col); ctx.lineWidth = hl ? 2.5 : 2;
    rr(ctx, x, y, w, h, Math.min(w, h) * 0.25); ctx.stroke();
    // Item-Symbol aus dem Spiel, sonst ein Pfeil in Itemfarbe
    const cx = x + w / 2, cy = y + h / 2, a = Math.min(w, h) * 0.28;
    const img = Math.min(w, h) >= 10 ? iconImg(n.item) : undefined;
    if (img) { const sz = Math.min(w, h) * 0.78; ctx.drawImage(img, cx - sz / 2, cy - sz / 2, sz, sz); }
    else {
      const dir = dx || 1;
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(cx + dir * a, cy); ctx.lineTo(cx - dir * a * 0.6, cy - a * 0.8); ctx.lineTo(cx - dir * a * 0.6, cy + a * 0.8); ctx.closePath(); ctx.fill();
    }
    // Beschriftung daneben
    if (this.cam.z >= 2 && n.id !== '__ghost') {
      const rate = n.kind === 'source' ? Object.values(r?.out || {}).reduce((s, v) => s + v, 0) : Object.values(r?.in || {}).reduce((s, v) => s + v, 0);
      const tag = n.label === 'raw' ? t('raw') : n.label === 'surplus' ? t('surplus') : n.kind === 'source' ? t('source') : t('sink');
      const text = `${tag}: ${n.item ? itemName(n.item) : '–'} · ${fmt(rate)}${n.rate ? '/' + fmt(n.rate) : ''}/min`;
      ctx.font = '600 11px Barlow, system-ui, sans-serif'; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(text).width;
      const tx = n.kind === 'source' ? x - tw - 14 : x + w + 6;
      ctx.fillStyle = 'rgba(15,17,20,0.85)'; rr(ctx, tx, cy - 9, tw + 8, 18, 6); ctx.fill();
      ctx.fillStyle = '#dfe3e8'; ctx.fillText(text, tx + 4, cy);
    }
  }

  private drawNote(n: NodeEntity, x: number, y: number, w: number, h: number, selected: boolean) {
    const ctx = this.ctx;
    ctx.fillStyle = '#4a4630';
    rr(ctx, x, y, w, h, 4); ctx.fill();
    ctx.strokeStyle = selected ? SEL_COL : '#7a7350'; ctx.lineWidth = selected ? 2.5 : 1;
    rr(ctx, x, y, w, h, 4); ctx.stroke();
    if (w < 30) return;
    const fs = Math.max(9, Math.min(16, h / 6));
    ctx.font = `${fs}px Barlow, system-ui, sans-serif`; ctx.textBaseline = 'top';
    const text = n.label || '';
    ctx.fillStyle = text ? '#f1ecd0' : 'rgba(241,236,208,0.4)';
    const lines = wrap(ctx, text || t('note') + '…', w - 12);
    lines.slice(0, Math.max(1, Math.floor((h - 10) / (fs * 1.25)))).forEach((l, i) => ctx.fillText(clip(ctx, l, w - 12), x + 6, y + 6 + i * fs * 1.25));
  }

  private drawTooltip(sim: SimResult, shifted: { get(id: string): NodeEntity | undefined }) {
    if (this.drag || !this.mouse.inside || useUI.getState().place) return;
    const lines: string[] = [];
    let accent = '#dfe3e8';
    if (this.hover.node) {
      const n = shifted.get(this.hover.node);
      const r = sim.nodes.get(this.hover.node);
      if (!n || !r || n.kind === 'note') return;
      lines.push(this.title(n));
      if (n.kind === 'machine' && n.recipe) lines.push(recipeName(n.recipe));
      if (n.h) lines.push(`${t('height')}: ${fmt(n.h, 1)} m`);
      if (n.kind === 'extractor' && n.item && !BUILDINGS[n.building || '']?.noPurity) lines.push(`${t('node')}: ${itemName(n.item)} · ${t(n.purity || 'normal')}`);
      if (n.kind === 'machine' || n.kind === 'extractor') lines.push(`${t('efficiency')}: ${Math.round(r.eff * 100)} % · ${t('clock').replace(' %', '')}: ${Math.round((n.clock ?? 1) * 1000) / 10} %`);
      if (n.kind === 'extractor' && n.item) lines.push(`${t('extractRate')}: ${fmt(r.out[n.item] || 0)} ${t('of')} ${fmt(this.extractMax(n))}/min`);
      if (hasRules(n.building)) for (const [p, k] of [[1, 'front'], [2, 'left'], [3, 'right']] as const) lines.push(`${t(k)}: ${splitRules(n, p).map(ruleName).join(', ')}`);
      if (n.kind === 'valve') lines.push(`${t('valveLimit')}: ${fmt(valveLimit(n))} m³/min`);
      if (n.kind === 'generator') lines.push(`${fmt(r.gen)} / ${fmt(r.genMax)} MW`);
      for (const [it, v] of Object.entries(r.out)) if (v > 1e-6) lines.push(`→ ${itemName(it)}: ${fmt(v)}/min`);
      for (const [it, v] of Object.entries(r.in)) if (v > 1e-6) lines.push(`← ${itemName(it)}: ${fmt(v)}/min`);
      const lv = this.live?.nodeLive(n.id);
      if (lv) {
        if (n.kind === 'machine' || n.kind === 'extractor' || n.kind === 'generator') lines.push(liveText(lv.state, lv.why));
        for (const b of [...lv.in, ...lv.out, ...lv.store]) lines.push(`${itemName(b.item)}: ${fmt(b.amount, 0)} / ${fmt(b.cap, 0)}`);
        if (lv.full) lines.push('⚠ ' + t('simStoreFull'));
        else if (lv.fullIn !== undefined) lines.push(`${t('simFullIn')} ${fmtDuration(lv.fullIn, fmt)}`);
        if (lv.got) lines.push(`${t('simGot')}: ${fmt(lv.got, 0)}`);
      }
      for (const is of r.issues.slice(0, 3)) lines.push('⚠ ' + issueText(is, itemName, fmt));
      if (r.issues.length) accent = r.eff < 0.01 ? BAD_COL : WARN_COL;
    } else if (this.hover.edge) {
      const s = sim.edges.get(this.hover.edge);
      if (!s) return;
      lines.push(`${s.fluid ? t('pipeLabel') : t('beltLabel')} Mk.${s.tier} · ${fmt(s.flow)} / ${fmt(s.cap)} /min`);
      for (const [it, v] of Object.entries(s.items)) lines.push(`${itemName(it)}: ${fmt(v)}/min`);
      const lane = this.live?.lane(this.hover.edge);
      if (lane instanceof Pipe) lines.push(`${lane.item ? itemName(lane.item) + ': ' : ''}${fmt(lane.amount, 1)} / ${fmt(lane.vol, 0)} m³`);
      else if (lane) lines.push(t('simOnBelt').replace('{n}', String(lane.count)));
      if (this.live?.stalled(this.hover.edge)) { lines.push('⚠ ' + t('simStall')); accent = OUT_COL; }
      if (s.limit) { lines.push('⚠ ' + issueText({ kind: 'beltLimit', tier: s.tier, a: Math.min(s.offer, s.acc), b: s.cap }, itemName, fmt)); accent = BAD_COL; }
      if (s.bad) { lines.push('⚠ ' + issueText({ kind: 'wrongItem', item: s.bad }, itemName, fmt)); accent = BAD_COL; }
    } else if (this.hover.port) {
      const n = shifted.get(this.hover.port.node);
      const p = n && ports(n)[this.hover.port.port];
      if (!p) return;
      lines.push(`${p.bi ? t('inOutLabel') : p.out ? t('outputsLabel') : t('inputsLabel')} · ${p.fluid ? t('pipeLabel') : t('beltLabel')}`);
    } else return;
    const ctx = this.ctx;
    ctx.font = '12px Barlow, system-ui, sans-serif'; ctx.textBaseline = 'top';
    // Breite je Zeile in ihrer eigenen Schrift messen (erste Zeile fett), sonst wird sie abgeschnitten
    const w = Math.min(360, Math.max(...lines.map((l, i) => { ctx.font = i === 0 ? '700 12.5px Barlow, system-ui, sans-serif' : '500 12px Barlow, system-ui, sans-serif'; return ctx.measureText(l).width; })) + 16);
    const h = lines.length * 17 + 10;
    let x = this.mouse.sx + 16, y = this.mouse.sy + 16;
    if (x + w > this.w - 4) x = this.mouse.sx - w - 12;
    if (y + h > this.h - 4) y = this.mouse.sy - h - 12;
    ctx.fillStyle = 'rgba(17,19,22,0.97)'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.fillStyle = accent; ctx.fillRect(x, y, 3, h);
    lines.forEach((l, i) => {
      ctx.font = i === 0 ? '700 12.5px Barlow, system-ui, sans-serif' : '500 12px Barlow, system-ui, sans-serif';
      ctx.fillStyle = l.startsWith('⚠') ? '#ffcf8a' : i === 0 ? '#ffffff' : '#c9ced6';
      ctx.fillText(clip(ctx, l, w - 18), x + 11, y + 6 + i * 17);
    });
  }

  private title(n: NodeEntity) {
    switch (n.kind) {
      case 'machine': return n.recipe ? itemName(RECIPES[n.recipe].out[0][0]) + ' · ' + buildingName(RECIPES[n.recipe].b) : buildingName(n.building || '');
      case 'extractor': return buildingName(n.building || '') + (n.item ? ' · ' + itemName(n.item) : '');
      case 'source': case 'sink': return (n.item ? itemName(n.item) : '–') + ' · ' + (n.kind === 'source' ? t('source') : t('sink'));
      default: return buildingName(nodeBuilding(n) || '');
    }
  }

  /**
   * Zughalte und Stationen: Rahmen um Bahnhof + angedockte Plattformen, Nummern P1/P2, großer Pfeil für
   * Beladen/Entladen, lose Plattformen gestrichelt rot, Routen-Schild mit Haltnummer und Fahrtrichtung.
   */
  private drawStations(detailed: NodeEntity[], shifted: { get(id: string): NodeEntity | undefined }) {
    const z = this.cam.z;
    if (z < 0.9) return;
    const ctx = this.ctx;
    const { docks, halts } = factoryDocks(doc, this.factoryId!);
    const box = (n: NodeEntity) => { const [w, h] = footprint(n); const a = this.toScreen(n.x, n.y); return { x: a.x, y: a.y, w: w * z, h: h * z }; };
    const signs: { x: number; y: number; n: NodeEntity }[] = [];
    for (const n0 of detailed) {
      if (n0.kind !== 'station') continue;
      const n = shifted.get(n0.id) || n0;
      if (n.building === TRAIN_STATION) {
        // Rahmen um den ganzen Zughalt
        const parts = [n, ...(halts.get(n.id)?.platforms || []).map((p) => shifted.get(p.id) || p)];
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of parts) { const b = box(p); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
        const st = stopsAt(n);
        const m = Math.max(3, 0.8 * z);
        ctx.strokeStyle = st[0]?.route.color || '#8c929a'; ctx.lineWidth = 2; ctx.setLineDash(st.length ? [] : [6, 4]);
        ctx.globalAlpha = 0.9;
        ctx.strokeRect(x0 - m, y0 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m);
        ctx.setLineDash([]); ctx.globalAlpha = 1;
        signs.push({ x: x0 - m, y: y0 - m, n });
      } else if (isPlatform(n) || n.building === EMPTY_PLATFORM) {
        const b = box(n);
        const dk = docks.get(n.id);
        if (!dk) {
          ctx.strokeStyle = BAD_COL; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
          ctx.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4); ctx.setLineDash([]);
        }
        const small = Math.min(b.w, b.h);
        if (small < 14) continue;
        // Nummer am Zughalt, nah am Gleis
        const [l, w] = footprint({ ...n, rot: 0 });
        const bp = this.localPt(n, l / 2, Math.min(w * 0.3, 10));
        if (dk) this.badge(bp.x, bp.y, `P${dk.idx}`, '#4a525c', '#eef0f2');
        else this.badge(bp.x, bp.y, t('notDockedShort'), BAD_COL, '#1a0d0d');
        if (!isPlatform(n)) continue;
        // Pfeil: Beladen = vom Band zum Gleis, Entladen = vom Gleis zum Band
        const load = modeOf(n) === 'load';
        const ya = w * 0.85, yb = w * 0.45;
        const p0 = this.localPt(n, l / 2, load ? ya : yb), p1 = this.localPt(n, l / 2, load ? yb : ya);
        const col = load ? OUT_COL : IN_COL;
        const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x), hw = Math.max(4, Math.min(16, l * z * 0.22));
        ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = Math.max(2, hw * 0.45); ctx.globalAlpha = 0.85;
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x - Math.cos(ang) * hw, p1.y - Math.sin(ang) * hw); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p1.x - Math.cos(ang) * hw * 1.6 + Math.sin(ang) * hw, p1.y - Math.sin(ang) * hw * 1.6 - Math.cos(ang) * hw);
        ctx.lineTo(p1.x - Math.cos(ang) * hw * 1.6 - Math.sin(ang) * hw, p1.y - Math.sin(ang) * hw * 1.6 + Math.cos(ang) * hw);
        ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
      } else {
        const b = box(n);
        signs.push({ x: b.x, y: b.y - 2, n });
      }
    }
    // Routen-Schilder über dem Halt: Farbe, Name, Halt x/y, Fahrtrichtung
    if (z < 1.6) return;
    ctx.font = '600 12px Barlow, system-ui, sans-serif'; ctx.textBaseline = 'middle';
    for (const sg of signs) {
      const st = stopsAt(sg.n);
      const rows = st.length ? st.map((s) => ({ col: s.route.color, text: `${s.route.name} · ${t('stopOf').replace('{a}', String(s.idx)).replace('{b}', String(s.total))}${s.next ? ` → ${s.next}` : ''}` }))
        : [{ col: '#626870', text: t('noRouteShort') }];
      let y = sg.y - 4 - rows.length * 20;
      for (const r of rows) {
        const tw = ctx.measureText(r.text).width;
        ctx.fillStyle = 'rgba(12,14,16,0.92)'; ctx.fillRect(sg.x, y, tw + 22, 18);
        ctx.fillStyle = r.col; ctx.fillRect(sg.x, y, 4, 18); ctx.fillRect(sg.x + 8, y + 5, 8, 8);
        ctx.fillStyle = st.length ? '#eef0f2' : '#8c929a'; ctx.fillText(r.text, sg.x + 20, y + 9.5);
        y += 20;
      }
    }
  }

  private badge(cx: number, cy: number, text: string, bg: string, fg: string) {
    const ctx = this.ctx;
    ctx.font = '700 12px Barlow, system-ui, sans-serif'; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = bg; ctx.fillRect(cx - tw / 2 - 6, cy - 9, tw + 12, 18);
    ctx.fillStyle = fg; ctx.fillText(text, cx - tw / 2, cy + 0.5);
  }

  /** Bildschirmpunkt zu lokalen Gebäudekoordinaten (Drehung 0: x entlang der Länge, y quer) */
  private localPt(n: NodeEntity, lx: number, ly: number) {
    const [l, w] = footprint({ ...n, rot: 0 });
    let ox = lx - l / 2, oy = ly - w / 2;
    for (let k = 0; k < rotOf(n); k++) [ox, oy] = [-oy, ox];
    const [fx, fy] = footprint(n);
    return this.toScreen(n.x + fx / 2 + ox, n.y + fy / 2 + oy);
  }

  /** Welches Spiel-Symbol ein Gebäude zeigt: Produkt, Rohstoff bzw. Brennstoff, sonst das Gebäude */
  private iconOf(n: NodeEntity): string | undefined {
    if (n.kind === 'machine') { const o = n.recipe ? recipeDef(n.recipe)?.out[0]?.[0] : undefined; return o && !isPowerItem(o) ? o : nodeBuilding(n); }
    if (n.kind === 'extractor' || n.kind === 'generator') return n.item || nodeBuilding(n);
    return nodeBuilding(n);
  }

  private shortTitle(n: NodeEntity) {
    if ((n.kind === 'station' || n.kind === 'storage' || n.kind === 'tank') && n.label) return n.label;
    if (n.kind === 'machine') return n.recipe ? itemName(RECIPES[n.recipe].out[0][0]) : t('chooseRecipe');
    if (n.kind === 'extractor') return n.item ? itemName(n.item) : '';
    if (n.kind === 'depot') return t('depot');
    if (n.kind === 'generator') return n.item ? itemName(n.item) : buildingName(n.building || '');
    return buildingName(nodeBuilding(n) || '');
  }

  private drawGrid() {
    const ctx = this.ctx, { z, x, y } = this.cam;
    const F = FOUNDATION;
    // Karomuster: jedes zweite Fundament (8 m) leicht heller, wie Fundamente im Spiel
    if (F * z >= 10) {
      ctx.fillStyle = 'rgba(255,255,255,0.025)';
      ctx.beginPath();
      const fx0 = Math.floor(x / F), fy0 = Math.floor(y / F);
      const fx1 = Math.ceil((x + this.w / z) / F), fy1 = Math.ceil((y + this.h / z) / F);
      for (let gy = fy0; gy <= fy1; gy++) {
        for (let gx = fx0 + (((fx0 + gy) % 2) + 2) % 2; gx <= fx1; gx += 2) ctx.rect((gx * F - x) * z, (gy * F - y) * z, F * z, F * z);
      }
      ctx.fill();
    }
    const levels: [number, string, number][] = [[1, 'rgba(255,255,255,0.03)', 8], [F, 'rgba(255,255,255,0.08)', 7], [F * 8, 'rgba(255,255,255,0.13)', 6], [F * 64, 'rgba(255,255,255,0.18)', 6]];
    ctx.lineWidth = 1;
    for (const [step, col, minPx] of levels) {
      if (step * z < minPx) continue;
      ctx.strokeStyle = col;
      ctx.beginPath();
      const x0 = Math.floor(x / step) * step, y0 = Math.floor(y / step) * step;
      for (let gx = x0; gx <= x + this.w / z; gx += step) { const sx = Math.round((gx - x) * z) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, this.h); }
      for (let gy = y0; gy <= y + this.h / z; gy += step) { const sy = Math.round((gy - y) * z) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(this.w, sy); }
      ctx.stroke();
    }
  }

  private drawScale() {
    const ctx = this.ctx, z = this.cam.z;
    const steps = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096];
    const m = steps.find((s) => s * z >= 80) || 4096;
    const len = m * z, x = 16, y = this.h - 22;
    ctx.strokeStyle = '#cfd5dc'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y); ctx.moveTo(x, y - 5); ctx.lineTo(x, y + 5); ctx.moveTo(x + len, y - 5); ctx.lineTo(x + len, y + 5); ctx.stroke();
    ctx.fillStyle = '#cfd5dc'; ctx.font = '11px system-ui'; ctx.textBaseline = 'bottom';
    const f = m / FOUNDATION;
    ctx.fillText(`${m} m${f >= 1 ? ` = ${f} ${f === 1 ? t('foundation') : t('foundations')}` : ''}`, x, y - 6);
  }
}

const SHORT: Record<string, string> = {
  Desc_SmelterMk1_C: 'SCH', Desc_FoundryMk1_C: 'GIE', Desc_ConstructorMk1_C: 'KON', Desc_AssemblerMk1_C: 'FAB', Desc_ManufacturerMk1_C: 'MAN',
  Desc_OilRefinery_C: 'RAF', Desc_Packager_C: 'UMF', Desc_Blender_C: 'MIX', Desc_HadronCollider_C: 'TB', Desc_Converter_C: 'KNV', Desc_QuantumEncoder_C: 'QK',
  Desc_MinerMk1_C: 'MINER 1', Desc_MinerMk2_C: 'MINER 2', Desc_MinerMk3_C: 'MINER 3', Desc_OilPump_C: 'ÖL', Desc_WaterPump_C: 'WASSEREXTR.', Desc_FrackingSmasher_C: 'KOMPR.',
  Desc_FrackingExtractor_C: 'QUELLE', Desc_GeneratorCoal_C: 'KOHLEGEN.', Desc_GeneratorFuel_C: 'TREIBST.-GEN.', Desc_GeneratorNuclear_C: 'AKW', Desc_GeneratorBiomass_Automated_C: 'BIOMASSE',
  Desc_GeneratorGeoThermal_C: 'GEO', Desc_ResourceSink_C: 'SINK', Desc_CentralStorage_C: 'HOCHLADER', Desc_StorageContainerMk1_C: 'LAGER', Desc_StorageContainerMk2_C: 'IND. LAGER', Desc_PipeStorageTank_C: 'TANK',
  Desc_TrainStation_C: 'BAHNHOF', Desc_TrainDockingStation_C: 'FRACHTPLATTFORM', Desc_TrainDockingStationLiquid_C: 'FLÜSSIG-PLATTFORM', Desc_TrainPlatformEmpty_C: 'LEERE PLATTFORM',
  Desc_DroneStation_C: 'DROHNE', Desc_TruckStation_C: 'LKW-STATION', Desc_FluidTruckStation_C: 'TANKLASTER',
};
const SHORT_EN: Record<string, string> = {
  Desc_SmelterMk1_C: 'SME', Desc_FoundryMk1_C: 'FDY', Desc_ConstructorMk1_C: 'CON', Desc_AssemblerMk1_C: 'ASM', Desc_ManufacturerMk1_C: 'MFG',
  Desc_OilRefinery_C: 'REF', Desc_Packager_C: 'PKG', Desc_Blender_C: 'BLD', Desc_HadronCollider_C: 'PA', Desc_Converter_C: 'CNV', Desc_QuantumEncoder_C: 'QE',
  Desc_OilPump_C: 'OIL', Desc_WaterPump_C: 'WATER EXT.', Desc_FrackingSmasher_C: 'PRESS.', Desc_FrackingExtractor_C: 'WELL', Desc_GeneratorCoal_C: 'COAL GEN',
  Desc_GeneratorFuel_C: 'FUEL GEN', Desc_GeneratorNuclear_C: 'NUC', Desc_StorageContainerMk1_C: 'STORAGE', Desc_CentralStorage_C: 'UPLOADER', Desc_StorageContainerMk2_C: 'IND. STORAGE',
  Desc_TrainStation_C: 'STATION', Desc_TrainDockingStation_C: 'FREIGHT PLATFORM', Desc_TrainDockingStationLiquid_C: 'FLUID PLATFORM', Desc_TrainPlatformEmpty_C: 'EMPTY PLATFORM',
  Desc_DroneStation_C: 'DRONE PORT', Desc_TruckStation_C: 'TRUCK STATION', Desc_FluidTruckStation_C: 'FLUID TRUCK',
};
/** Item, das eine Maschine an einem Anschluss braucht bzw. liefert. */
function shortCode(b: string) {
  return (getLang() === 'en' ? SHORT_EN[b] : undefined) || SHORT[b] || (BUILDINGS[b] ? buildingName(b).slice(0, 4).toUpperCase() : b.toUpperCase());
}

function tintOf(n: NodeEntity) {
  if (n.kind === 'machine') return BUILDING_TINT[nodeBuilding(n) || ''] || KIND_TINT.machine;
  return KIND_TINT[n.kind] || '#3a4150';
}

function placeName(p: PlaceSpec) {
  if (p.tpl) return doc.get<TemplateEntity>(p.tpl)?.name || '';
  if (p.kind === 'source') return t('source');
  if (p.kind === 'sink') return t('sink');
  if (p.kind === 'note') return t('note');
  return buildingName(p.building || '');
}

function dominantItem(items: Record<string, number>) {
  let best: string | undefined, bv = 0;
  for (const it in items) if (items[it] > bv) { bv = items[it]; best = it; }
  return best;
}

function pointAt(p: number[], d: number): [number, number] {
  for (let i = 2; i < p.length; i += 2) {
    const len = Math.abs(p[i] - p[i - 2]) + Math.abs(p[i + 1] - p[i - 1]);
    if (d <= len) { const f = len ? d / len : 0; return [p[i - 2] + (p[i] - p[i - 2]) * f, p[i - 1] + (p[i + 1] - p[i - 1]) * f]; }
    d -= len;
  }
  return [p[p.length - 2], p[p.length - 1]];
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const tt = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + tt * dx), py - (ay + tt * dy));
}

const routeDist = (p: number[], wx: number, wy: number) => {
  let d = Infinity;
  for (let i = 2; i < p.length; i += 2) d = Math.min(d, segDist(wx, wy, p[i - 2], p[i - 1], p[i], p[i + 1]));
  return d;
};

/** Stelle auf einem Rohr, an der ein Ventil sitzen soll */
interface PipeSnap { e: EdgeEntity; a: NodeEntity; b: NodeEntity; rev: boolean; x: number; y: number; rot: number }

function pipeSnap(e0: EdgeEntity, wx: number, wy: number): PipeSnap | null {
  const nodes = doc.nodes(e0.factoryId);
  const a = nodes.get(e0.from), b = nodes.get(e0.to);
  const s = factoryResult(doc, e0.factoryId).edges.get(e0.id);
  if (!a || !b || !s?.fluid) return null;
  const rev = !!s.rev;
  const e = { ...e0, fp: e0.fp ?? s.fp, tp: e0.tp ?? s.tp };
  const pos = valveOnRoute(route(portPos(a, e.fp), portPos(b, e.tp), e.mid || 0).pts, wx, wy, rev);
  return pos && { e, a, b, rev, ...pos };
}

/** Ventil auf ein Rohr setzen: Das Rohr wird aufgetrennt und beidseitig angeschlossen. */
function insertValve(n: NodeEntity, p: PipeSnap) {
  const v: NodeEntity = { ...n, x: p.x, y: p.y, rot: p.rot, h: p.a.h === p.b.h ? p.a.h : n.h };
  doc.commit([v, ...splitPipe(p.e, p.a, p.b, v, uid(), p.rev)].map((e) => ({ t: 'put' as const, e })));
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
}

function wrap(ctx: CanvasRenderingContext2D, text: string, w: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width > w && line) { out.push(line); line = word; } else line = test;
    }
    out.push(line);
  }
  return out;
}

function clip(ctx: CanvasRenderingContext2D, s: string, w: number) {
  if (ctx.measureText(s).width <= w) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ctx.measureText(s.slice(0, m) + '…').width <= w) lo = m; else hi = m - 1; }
  return s.slice(0, lo) + '…';
}

/** Gebäude sofort an einer Weltposition platzieren (Kontextmenü). */
export function placeAt(factoryId: string, spec: PlaceSpec, wx: number, wy: number): NodeEntity | null {
  if (doc.readOnly) return null;
  const n: NodeEntity = {
    id: uid(), type: 'node', factoryId, v: 0, kind: spec.kind, building: spec.building, recipe: spec.recipe, item: spec.item, rate: spec.rate, label: spec.label,
    clock: 1, sloops: 0, x: 0, y: 0, rot: spec.rot, purity: spec.kind === 'extractor' ? 'normal' : undefined, lineId: useUI.getState().focusLine, h: useUI.getState().level || undefined,
    mode: spec.mode,
  };
  const [w, h] = footprint(n);
  n.x = Math.round(wx - w / 2); n.y = Math.round(wy - h / 2);
  let pipe: PipeSnap | null = null;
  if (n.kind === 'valve') {
    let bd = 2;
    const nodes = doc.nodes(factoryId);
    for (const e of doc.edges(factoryId).values()) {
      const a = nodes.get(e.from), b = nodes.get(e.to);
      if (!a || !b || !ports(a)[e.fp ?? 0]?.fluid) continue;
      const d = routeDist(route(portPos(a, e.fp ?? 0), portPos(b, e.tp ?? 0), e.mid || 0).pts, wx, wy);
      const s = d < bd ? pipeSnap(e, wx, wy) : null;
      if (s) { bd = d; pipe = s; }
    }
  }
  if (pipe) insertValve(n, pipe); else doc.put(n);
  useUI.getState().select([n.id]);
  return n;
}

export type { PortPos };
