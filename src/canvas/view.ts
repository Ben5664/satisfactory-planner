import { doc } from '../model/doc';
import type { EdgeEntity, NodeEntity } from '../model/types';
import { uid } from '../model/types';
import { BUILDINGS, FOUNDATION, RECIPES, fmt, itemColor, itemName, recipeName, buildingName, BELTS, PIPES, ITEMS, getLang } from '../game/data';
import { factoryResult, nominal } from '../game/calc';
import { CARD_PAD, isVirtual, footprint, machineSlots, gridCols, machineOffset, nodeSize, snap, nodeBuilding } from '../game/geometry';
import { useUI, remote, cameras, type Camera } from '../state/ui';
import { sendEphemeral, peerColor, peerName } from '../sync/session';
import { SESSION_ID } from '../sync/backend';
import { t } from '../i18n';

const KIND_COLORS: Record<string, string> = {
  machine: '#3a4150', extractor: '#3d4a3a', generator: '#4a4232', source: '#2f4656', sink: '#4a3346', note: '#3c3c3c',
};
const BUILDING_TINT: Record<string, string> = {
  Desc_SmelterMk1_C: '#5a4637', Desc_FoundryMk1_C: '#5f3f33', Desc_ConstructorMk1_C: '#3e4b5e', Desc_AssemblerMk1_C: '#45506b',
  Desc_ManufacturerMk1_C: '#56456b', Desc_OilRefinery_C: '#3f5a55', Desc_Packager_C: '#4a5a40', Desc_Blender_C: '#3f5a6b',
  Desc_HadronCollider_C: '#5e3e5a', Desc_Converter_C: '#5b5338', Desc_QuantumEncoder_C: '#62385a',
};

type Drag =
  | { k: 'pan'; sx: number; sy: number; cx: number; cy: number }
  | { k: 'move'; wx: number; wy: number; ids: string[]; dx: number; dy: number; moved: boolean }
  | { k: 'box'; wx: number; wy: number; ex: number; ey: number; add: boolean }
  | { k: 'connect'; from: string; ex: number; ey: number };

interface Box { x: number; y: number; w: number; h: number }

export class FactoryCanvas {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private cam: Camera = { x: -20, y: -20, z: 4 };
  private dirty = true;
  private raf = 0;
  private drag: Drag | null = null;
  private hover: string | null = null;
  private hoverPort: string | null = null;
  private spaceDown = false;
  private unsub: (() => void)[] = [];
  private ro: ResizeObserver;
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
    this.unsub.push(useUI.subscribe(() => this.invalidate()));
    const rl = () => this.invalidate();
    remote.listeners.add(rl);
    this.unsub.push(() => remote.listeners.delete(rl));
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
    else this.fit();
    this.invalidate();
  }

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.w = r.width; this.h = r.height;
    this.canvas.width = Math.max(1, Math.round(r.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * this.dpr));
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

  fit(ids?: Set<string>) {
    if (!this.factoryId) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of doc.nodes(this.factoryId).values()) {
      if (ids && ids.size && !ids.has(n.id)) continue;
      const [w, h] = nodeSize(n);
      x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + w); y1 = Math.max(y1, n.y + h);
    }
    if (!isFinite(x0)) { this.cam = { x: -this.w / 8, y: -this.h / 8, z: 4 }; this.invalidate(); return; }
    const pad = 24;
    const z = Math.min(40, Math.max(0.02, Math.min((this.w - 2 * pad) / (x1 - x0 + 1), (this.h - 2 * pad) / (y1 - y0 + 1))));
    this.cam = { z, x: (x0 + x1) / 2 - this.w / 2 / z, y: (y0 + y1) / 2 - this.h / 2 / z };
    this.invalidate();
  }

  private offsetFor(id: string): [number, number] {
    const d = this.drag;
    if (d && d.k === 'move' && d.moved && d.ids.includes(id)) return [d.dx, d.dy];
    for (const r of remote.drags.values()) if (r.factoryId === this.factoryId && r.ids.includes(id)) return [r.dx, r.dy];
    return [0, 0];
  }

  nodeBox(n: NodeEntity): Box {
    const [w, h] = nodeSize(n);
    const [ox, oy] = this.offsetFor(n.id);
    return { x: n.x + ox, y: n.y + oy, w, h };
  }

  private hit(wx: number, wy: number): NodeEntity | null {
    if (!this.factoryId) return null;
    let found: NodeEntity | null = null;
    for (const n of doc.nodes(this.factoryId).values()) {
      const b = this.nodeBox(n);
      const head = this.cam.z >= HEADER_ZOOM && !isVirtual(n) ? HEADER_PX / this.cam.z : 0;
      if (wx >= b.x && wx <= b.x + b.w && wy >= b.y - head && wy <= b.y + b.h) found = n;
    }
    return found;
  }

  private portHit(wx: number, wy: number): string | null {
    if (!this.factoryId || doc.readOnly) return null;
    const r = Math.max(1.5, 8 / this.cam.z);
    for (const n of doc.nodes(this.factoryId).values()) {
      if (n.kind === 'sink' || n.kind === 'note') continue;
      const b = this.nodeBox(n);
      const px = b.x + b.w, py = b.y + b.h / 2;
      if ((wx - px) ** 2 + (wy - py) ** 2 <= r * r) return n.id;
    }
    return null;
  }

  // ---------- Eingabe ----------
  private local(e: PointerEvent | WheelEvent | MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { sx: e.clientX - r.left, sy: e.clientY - r.top };
  }

  private onDown = (e: PointerEvent) => {
    if (!this.factoryId) return;
    this.canvas.focus();
    const { sx, sy } = this.local(e);
    const w = this.toWorld(sx, sy);
    if (e.button === 1 || e.button === 2 || this.spaceDown) {
      if (e.button === 2) {
        const n = this.hit(w.x, w.y);
        this.drag = { k: 'pan', sx, sy, cx: this.cam.x, cy: this.cam.y };
        (this.drag as { ctx?: boolean }).ctx = true;
        (this.drag as { node?: string | null }).node = n?.id ?? null;
        return;
      }
      this.drag = { k: 'pan', sx, sy, cx: this.cam.x, cy: this.cam.y };
      return;
    }
    const port = this.portHit(w.x, w.y);
    if (port) { this.drag = { k: 'connect', from: port, ex: w.x, ey: w.y }; return; }
    const n = this.hit(w.x, w.y);
    const ui = useUI.getState();
    if (n) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) { ui.select([n.id], true); return; }
      if (!ui.selection.has(n.id)) ui.select([n.id]);
      const ids = [...useUI.getState().selection].filter((id) => doc.nodes(this.factoryId!).has(id));
      if (!doc.readOnly) this.drag = { k: 'move', wx: w.x, wy: w.y, ids, dx: 0, dy: 0, moved: false };
      return;
    }
    if (e.shiftKey) { this.drag = { k: 'box', wx: w.x, wy: w.y, ex: w.x, ey: w.y, add: true }; return; }
    this.drag = { k: 'pan', sx, sy, cx: this.cam.x, cy: this.cam.y };
    (this.drag as { click?: boolean }).click = true;
  };

  private onMove = (e: PointerEvent) => {
    if (!this.factoryId) return;
    const { sx, sy } = this.local(e);
    const w = this.toWorld(sx, sy);
    const inside = sx >= 0 && sy >= 0 && sx <= this.w && sy <= this.h;
    if (inside) sendEphemeral({ t: 'cursor', sid: SESSION_ID, factoryId: this.factoryId, x: w.x, y: w.y });
    const d = this.drag;
    if (!d) {
      if (!inside) return;
      const port = this.portHit(w.x, w.y);
      const h = port ? null : this.hit(w.x, w.y)?.id ?? null;
      if (h !== this.hover || port !== this.hoverPort) {
        this.hover = h; this.hoverPort = port;
        this.canvas.style.cursor = port ? 'crosshair' : h ? (doc.readOnly ? 'pointer' : 'move') : 'default';
        this.invalidate();
      }
      return;
    }
    if (d.k === 'pan') {
      this.cam.x = d.cx - (sx - d.sx) / this.cam.z;
      this.cam.y = d.cy - (sy - d.sy) / this.cam.z;
      if (Math.abs(sx - d.sx) + Math.abs(sy - d.sy) > 4) { (d as { click?: boolean }).click = false; (d as { ctx?: boolean }).ctx = false; }
      this.invalidate();
    } else if (d.k === 'move') {
      const step = useUI.getState().snap8 ? FOUNDATION : 1;
      d.dx = snap(w.x - d.wx, step); d.dy = snap(w.y - d.wy, step);
      if (!d.moved && Math.hypot(w.x - d.wx, w.y - d.wy) * this.cam.z > 3) d.moved = true;
      if (d.moved) sendEphemeral({ t: 'drag', sid: SESSION_ID, factoryId: this.factoryId, ids: d.ids, dx: d.dx, dy: d.dy });
      this.invalidate();
    } else if (d.k === 'box' || d.k === 'connect') {
      d.ex = w.x; d.ey = w.y;
      this.invalidate();
    }
  };

  private onUp = (e: PointerEvent) => {
    const d = this.drag;
    this.drag = null;
    if (!d || !this.factoryId) return;
    const { sx, sy } = this.local(e);
    const w = this.toWorld(sx, sy);
    if (d.k === 'pan') {
      const dd = d as { click?: boolean; ctx?: boolean; node?: string | null };
      if (dd.click) useUI.getState().select([]);
      if (dd.ctx) {
        if (dd.node && !useUI.getState().selection.has(dd.node)) useUI.getState().select([dd.node]);
        this.onContext?.(e.clientX, e.clientY, w.x, w.y, dd.node ?? null);
      }
    } else if (d.k === 'move') {
      if (d.moved && (d.dx || d.dy)) {
        const nodes = doc.nodes(this.factoryId);
        const ops = d.ids.map((id) => nodes.get(id)).filter(Boolean).map((n) => ({ t: 'put' as const, e: { ...n!, x: n!.x + d.dx, y: n!.y + d.dy } }));
        doc.commit(ops);
      }
      if (d.moved) sendEphemeral({ t: 'dragend', sid: SESSION_ID });
    } else if (d.k === 'box') {
      const x0 = Math.min(d.wx, d.ex), x1 = Math.max(d.wx, d.ex), y0 = Math.min(d.wy, d.ey), y1 = Math.max(d.wy, d.ey);
      const ids: string[] = [];
      for (const n of doc.nodes(this.factoryId).values()) {
        const b = this.nodeBox(n);
        if (b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0) ids.push(n.id);
      }
      useUI.getState().select(ids, d.add);
    } else if (d.k === 'connect') {
      const target = this.hit(w.x, w.y);
      if (target && target.id !== d.from) this.connect(d.from, target.id);
    }
    this.invalidate();
  };

  /** Verbindung zwischen zwei Knoten anlegen (passendes Item wird automatisch gewählt) */
  connect(fromId: string, toId: string) {
    const nodes = doc.nodes(this.factoryId!);
    const a = nodes.get(fromId), b = nodes.get(toId);
    if (!a || !b) return;
    const outs = Object.keys(nominal(a).nomOut);
    if (a.kind === 'source' && a.item) outs.push(a.item);
    let ins = Object.keys(nominal(b).nomIn);
    if (b.kind === 'sink') ins = b.item ? [b.item] : outs;
    const existing = new Set([...doc.edges(this.factoryId!).values()].filter((e) => e.from === fromId && e.to === toId).map((e) => e.item));
    const match = outs.filter((i) => ins.includes(i));
    const item = match.find((i) => !existing.has(i));
    if (!item) {
      useUI.getState().setStatus(useUI.getState().status, match.length ? t('alreadyConnected') : t('noMatchingItem'));
      return;
    }
    doc.batch(() => {
      if (b.kind === 'sink' && !b.item) doc.patch(b.id, { item });
      const e: EdgeEntity = { id: uid(), type: 'edge', factoryId: this.factoryId!, from: fromId, to: toId, item, v: 0 };
      doc.put(e);
    });
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const { sx, sy } = this.local(e);
    if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 0.5 && e.deltaMode === 0 && Math.abs(e.deltaX) > 0) {
      // Touchpad: zweifingrig verschieben
      this.cam.x += e.deltaX / this.cam.z; this.cam.y += e.deltaY / this.cam.z;
      this.invalidate();
      return;
    }
    const before = this.toWorld(sx, sy);
    const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015) * (e.ctrlKey ? 4 : 1));
    this.cam.z = Math.min(60, Math.max(0.01, this.cam.z * factor));
    this.cam.x = before.x - sx / this.cam.z; this.cam.y = before.y - sy / this.cam.z;
    this.invalidate();
  };

  private onDbl = (e: MouseEvent) => {
    const { sx, sy } = this.local(e);
    const w = this.toWorld(sx, sy);
    const n = this.hit(w.x, w.y);
    if (n) this.fit(new Set([n.id]));
    else this.onContext?.(e.clientX, e.clientY, w.x, w.y, null);
  };

  private onKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || useUI.getState().view !== 'plan' || useUI.getState().plannerOpen) return;
    if (!this.factoryId) return;
    const ui = useUI.getState();
    const mod = e.ctrlKey || e.metaKey;
    if (e.code === 'Space') { this.spaceDown = true; this.canvas.style.cursor = 'grab'; return; }
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) doc.redo(); else doc.undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); doc.redo(); return; }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); ui.select(doc.nodes(this.factoryId).keys()); return; }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); this.duplicate(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { if (ui.selection.size && !doc.readOnly) { doc.deleteNodes(this.factoryId, ui.selection); ui.select([]); } return; }
    if (e.key === 'f' || e.key === 'F') { this.fit(ui.selection.size ? ui.selection : undefined); return; }
    if (e.key === 'r' || e.key === 'R') { this.rotate(); return; }
    if (e.key === 'Escape') { ui.select([]); return; }
  };
  private onKeyUp = (e: KeyboardEvent) => { if (e.code === 'Space') { this.spaceDown = false; this.canvas.style.cursor = 'default'; } };

  rotate() {
    if (doc.readOnly || !this.factoryId) return;
    const nodes = doc.nodes(this.factoryId);
    doc.commit([...useUI.getState().selection].map((id) => nodes.get(id)).filter(Boolean).map((n) => ({ t: 'put' as const, e: { ...n!, rot: n!.rot === 90 ? 0 : 90 } })));
  }

  duplicate() {
    if (doc.readOnly || !this.factoryId) return;
    const sel = useUI.getState().selection;
    const nodes = doc.nodes(this.factoryId);
    const map = new Map<string, string>();
    const ops: { t: 'put'; e: NodeEntity | EdgeEntity }[] = [];
    let maxY = -Infinity, minY = Infinity;
    for (const id of sel) { const n = nodes.get(id); if (n) { const b = this.nodeBox(n); maxY = Math.max(maxY, b.y + b.h); minY = Math.min(minY, b.y); } }
    const dy = Math.ceil((maxY - minY + FOUNDATION) / FOUNDATION) * FOUNDATION;
    for (const id of sel) {
      const n = nodes.get(id);
      if (!n) continue;
      const nid = uid(); map.set(id, nid);
      ops.push({ t: 'put', e: { ...n, id: nid, y: n.y + dy } });
    }
    for (const e of doc.edges(this.factoryId).values()) {
      if (map.has(e.from) && map.has(e.to)) ops.push({ t: 'put', e: { ...e, id: uid(), from: map.get(e.from)!, to: map.get(e.to)! } });
    }
    doc.commit(ops);
    useUI.getState().select(map.values());
  }

  // ---------- Zeichnen ----------
  private draw() {
    this.dirty = false;
    const ctx = this.ctx;
    const { z } = this.cam;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#15171b';
    ctx.fillRect(0, 0, this.w, this.h);
    if (!this.factoryId) return;
    this.drawGrid();
    const view = { x0: this.cam.x, y0: this.cam.y - HEADER_PX / z, x1: this.cam.x + this.w / z, y1: this.cam.y + this.h / z };
    const fr = factoryResult(doc, this.factoryId);
    const nodes = doc.nodes(this.factoryId);
    const sel = useUI.getState().selection;
    const focusLine = useUI.getState().focusLine;
    const lines = new Map(doc.lines(this.factoryId).map((l) => [l.id, l]));
    const boxes = new Map<string, Box>();
    const visible: NodeEntity[] = [];
    for (const n of nodes.values()) {
      const b = this.nodeBox(n);
      boxes.set(n.id, b);
      if (b.x <= view.x1 && b.x + b.w >= view.x0 && b.y <= view.y1 && b.y + b.h >= view.y0) visible.push(n);
    }
    const showHeader = z >= HEADER_ZOOM;

    // ---- Verbindungen (unter den Karten) ----
    const groups = new Map<string, [number, number, number, number][]>();
    const arrows: [number, number, string][] = [];
    const labels: [number, number, string, string][] = [];
    const curved = z > 0.35;
    for (const e of doc.edges(this.factoryId).values()) {
      const a = boxes.get(e.from), b = boxes.get(e.to);
      if (!a || !b) continue;
      const ax = a.x + a.w, ay = a.y + a.h / 2, bx = b.x, by = b.y + b.h / 2;
      if (Math.max(ax, bx) < view.x0 || Math.min(ax, bx) > view.x1 || Math.max(ay, by) < view.y0 || Math.min(ay, by) > view.y1) continue;
      const f = fr.edges.get(e.id) || 0;
      const liq = ITEMS[e.item]?.liq;
      const caps = liq ? PIPES : BELTS;
      const tierIdx = caps.findIndex((c) => c >= f - 1e-6);
      const width = Math.max(1, Math.min(5, z * 0.5)) * (tierIdx < 0 ? 1.8 : 1 + tierIdx * 0.12);
      const col = itemColor(e.item);
      const key = col + '|' + width.toFixed(1);
      const p = this.toScreen(ax, ay), q = this.toScreen(bx, by);
      (groups.get(key) || groups.set(key, []).get(key)!).push([p.x, p.y, q.x, q.y]);
      if (z >= 1.2) arrows.push([q.x, q.y, col]);
      if (z >= HEADER_ZOOM && Math.hypot(q.x - p.x, q.y - p.y) > 170) {
        const tier = tierIdx < 0 ? '⚠' : liq ? `Mk.${tierIdx + 1}` : `Mk.${tierIdx + 1}`;
        labels.push([(p.x + q.x) / 2, (p.y + q.y) / 2, `${fmt(f)}/min · ${tier}`, col]);
      }
    }
    ctx.lineCap = 'round';
    ctx.globalAlpha = focusLine ? 0.3 : 0.9;
    for (const [key, segs] of groups) {
      const [col, w] = key.split('|');
      ctx.strokeStyle = col; ctx.lineWidth = +w;
      ctx.beginPath();
      for (const [px, py, qx, qy] of segs) {
        ctx.moveTo(px, py);
        if (curved) { const dx = Math.max(24, Math.abs(qx - px) * 0.5); ctx.bezierCurveTo(px + dx, py, qx - dx, qy, qx, qy); }
        else ctx.lineTo(qx, qy);
      }
      ctx.stroke();
    }
    for (const [x, y, col] of arrows) {
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 7, y - 4); ctx.lineTo(x - 7, y + 4); ctx.closePath(); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // ---- Karten ----
    const coarse = new Map<string, number[]>();
    const selCoarse: number[] = [];
    for (const n of visible) {
      const b = boxes.get(n.id)!;
      const s = this.toScreen(b.x, b.y);
      const sw = b.w * z, sh = b.h * z;
      const r = fr.nodes.get(n.id);
      const line = n.lineId ? lines.get(n.lineId) : undefined;
      ctx.globalAlpha = focusLine && n.lineId !== focusLine ? 0.28 : 1;
      const bad = !!r && (n.kind === 'machine' || n.kind === 'generator') && r.eff < 0.999;
      const short = !!r && n.kind === 'sink' && n.rate! > 0 && (r.got[n.item!] || 0) < n.rate! - 1e-6;
      const border = sel.has(n.id) ? '#ffffff' : bad || short ? '#ff5a5a' : line ? line.color : null;
      if ((sw < 14 || sh < 14) && n.kind !== 'note') {
        // Grobe Detailstufe: Rechtecke gesammelt zeichnen
        const bld = nodeBuilding(n);
        const col = border && border !== '#ffffff' ? border : n.kind === 'source' || n.kind === 'sink' ? (n.item ? itemColor(n.item) : '#8d96a1') : (bld && BUILDING_TINT[bld]) || KIND_COLORS[n.kind];
        const key = col + '|' + ctx.globalAlpha;
        (coarse.get(key) || coarse.set(key, []).get(key)!).push(s.x, s.y, Math.max(2, sw), Math.max(2, sh));
        if (border === '#ffffff') selCoarse.push(s.x, s.y, sw, sh);
        continue;
      }
      if (n.kind === 'note') this.drawNote(n, s.x, s.y, sw, sh, border);
      else if (n.kind === 'source' || n.kind === 'sink') this.drawIO(n, s.x, s.y, sw, sh, border, r?.out[n.item!] ?? r?.got[n.item!] ?? 0, short);
      else this.drawGroup(n, s.x, s.y, sw, sh, border, r?.eff ?? 1, !!line);
      if (this.hover === n.id && !sel.has(n.id)) {
        ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
        rr(ctx, s.x - 3, s.y - 3, sw + 6, sh + 6, 6); ctx.stroke();
      }
      // Anschlüsse
      if (z >= 0.8 && n.kind !== 'note' && sh > 10) {
        const nm = r ? r.nomIn : {};
        const hasIn = n.kind === 'sink' || Object.keys(nm).length > 0;
        const hasOut = n.kind !== 'sink';
        const pr = Math.min(5, Math.max(3, z * 0.8));
        if (hasIn) { ctx.fillStyle = '#15171b'; ctx.strokeStyle = '#8d96a1'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(s.x, s.y + sh / 2, pr, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
        if (hasOut && !doc.readOnly) {
          const hot = this.hoverPort === n.id;
          ctx.fillStyle = hot ? '#fa9549' : '#d8dde3';
          ctx.beginPath(); ctx.arc(s.x + sw, s.y + sh / 2, hot ? pr + 2 : pr, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    for (const [key, r] of coarse) {
      const [col, a] = key.split('|');
      ctx.globalAlpha = +a; ctx.fillStyle = col;
      ctx.beginPath();
      for (let i = 0; i < r.length; i += 4) ctx.rect(r[i], r[i + 1], r[i + 2], r[i + 3]);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (selCoarse.length) {
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5;
      for (let i = 0; i < selCoarse.length; i += 4) ctx.strokeRect(selCoarse[i] - 1, selCoarse[i + 1] - 1, selCoarse[i + 2] + 2, selCoarse[i + 3] + 2);
    }

    // ---- Beschriftungen ----
    ctx.textBaseline = 'top';
    for (const n of visible) {
      if (n.kind === 'note' || n.kind === 'source' || n.kind === 'sink') continue;
      const b = boxes.get(n.id)!;
      const s = this.toScreen(b.x, b.y);
      const sw = b.w * z, sh = b.h * z;
      const r = fr.nodes.get(n.id);
      const dim = focusLine && n.lineId !== focusLine;
      const bad = !!r && r.eff < 0.999 && (n.kind === 'machine' || n.kind === 'generator');
      const line = n.lineId ? lines.get(n.lineId) : undefined;
      const force = (sel.size === 1 && sel.has(n.id)) || this.hover === n.id;
      ctx.globalAlpha = dim ? 0.35 : 1;
      if (showHeader || force) {
        const maxW = Math.max(sw, Math.min(sw + GAP_X * z * 0.8, 260));
        const title = this.title(n), sub = this.subtitle(n, r);
        ctx.font = '600 12px system-ui, sans-serif';
        const tt = clip(ctx, title, maxW - 10);
        const tw = ctx.measureText(tt).width;
        ctx.font = '11px system-ui, sans-serif';
        const st = clip(ctx, sub, maxW - 10);
        const w = Math.min(maxW, Math.max(tw, ctx.measureText(st).width) + 12);
        const y = s.y - HEADER_PX;
        ctx.fillStyle = force ? 'rgba(32,36,43,0.97)' : 'rgba(21,23,27,0.88)';
        rr(ctx, s.x, y, w, HEADER_PX - 3, 4); ctx.fill();
        if (line) { ctx.fillStyle = line.color; ctx.fillRect(s.x, y + 3, 3, HEADER_PX - 9); }
        ctx.fillStyle = bad ? '#ff9a9a' : '#eef0f2';
        ctx.font = '600 12px system-ui, sans-serif';
        ctx.fillText(tt, s.x + 7, y + 3);
        ctx.fillStyle = '#9aa3ad';
        ctx.font = '11px system-ui, sans-serif';
        ctx.fillText(st, s.x + 7, y + 17);
      } else if (sw >= 40 && sh >= 14) {
        // Weit herausgezoomt: Name mittig in der Karte
        const fs = Math.max(10, Math.min(16, sh / 3));
        ctx.font = `600 ${fs}px system-ui, sans-serif`;
        const tt = clip(ctx, this.shortTitle(n), sw - 10);
        const tw = ctx.measureText(tt).width;
        ctx.fillStyle = 'rgba(15,17,20,0.78)';
        rr(ctx, s.x + sw / 2 - tw / 2 - 5, s.y + sh / 2 - fs / 2 - 4, tw + 10, fs + 8, 4); ctx.fill();
        ctx.fillStyle = bad ? '#ff9a9a' : '#eef0f2';
        ctx.fillText(tt, s.x + sw / 2 - tw / 2, s.y + sh / 2 - fs / 2);
      }
    }
    ctx.globalAlpha = 1;

    // Beschriftungen der Verbindungen (nicht über Karten)
    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    for (const [x, y, text, col] of labels) {
      const w = this.toWorld(x, y);
      if (visible.some((n) => { const b = boxes.get(n.id)!; return w.x >= b.x - 4 && w.x <= b.x + b.w + 4 && w.y >= b.y - HEADER_PX / z && w.y <= b.y + b.h + 2; })) continue;
      const tw = ctx.measureText(text).width;
      ctx.fillStyle = 'rgba(21,23,27,0.92)';
      rr(ctx, x - tw / 2 - 6, y - 9, tw + 12, 18, 9); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#dfe3e8';
      ctx.fillText(text, x - tw / 2, y);
    }

    // Laufende Aktionen
    const d = this.drag;
    if (d?.k === 'box') {
      const p = this.toScreen(d.wx, d.wy), q = this.toScreen(d.ex, d.ey);
      ctx.fillStyle = 'rgba(250,149,73,0.1)'; ctx.strokeStyle = '#fa9549'; ctx.lineWidth = 1;
      ctx.fillRect(p.x, p.y, q.x - p.x, q.y - p.y); ctx.strokeRect(p.x, p.y, q.x - p.x, q.y - p.y);
    } else if (d?.k === 'connect') {
      const a = boxes.get(d.from);
      if (a) {
        const p = this.toScreen(a.x + a.w, a.y + a.h / 2), q = this.toScreen(d.ex, d.ey);
        ctx.strokeStyle = '#fa9549'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); ctx.setLineDash([]);
      }
    }

    // Mauszeiger anderer Nutzer
    const now = Date.now();
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    for (const [sid, c] of remote.cursors) {
      if (c.factoryId !== this.factoryId || now - c.t > 15000) continue;
      const p = this.toScreen(c.x, c.y);
      const col = peerColor(sid);
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + 13, p.y + 5); ctx.lineTo(p.x + 5, p.y + 13); ctx.closePath(); ctx.fill();
      const name = peerName(sid), tw = ctx.measureText(name).width;
      rr(ctx, p.x + 10, p.y + 13, tw + 10, 17, 8); ctx.fill();
      ctx.fillStyle = '#111'; ctx.fillText(name, p.x + 15, p.y + 16);
    }

    this.drawScale();
  }

  private drawGroup(n: NodeEntity, sx: number, sy: number, sw: number, sh: number, border: string | null, eff: number, inLine: boolean) {
    const ctx = this.ctx, z = this.cam.z;
    const bld = nodeBuilding(n);
    const tint = (bld && BUILDING_TINT[bld]) || KIND_COLORS[n.kind];
    if (sw < 14 || sh < 14) {
      // Grobe Detailstufe: ein Rechteck pro Gruppe
      ctx.fillStyle = border && border !== '#ffffff' ? border : tint;
      ctx.fillRect(sx, sy, Math.max(2, sw), Math.max(2, sh));
      if (border === '#ffffff') { ctx.strokeStyle = border; ctx.lineWidth = 1.5; ctx.strokeRect(sx - 1, sy - 1, sw + 2, sh + 2); }
      return;
    }
    const rad = Math.min(8, Math.max(2, z * 0.8));
    ctx.fillStyle = '#1e2228';
    rr(ctx, sx, sy, sw, sh, rad); ctx.fill();
    ctx.lineWidth = border === '#ffffff' ? 2.5 : border ? 2 : 1;
    ctx.strokeStyle = border || '#3a404b';
    ctx.stroke();
    const [fw, fl] = footprint(n);
    const count = machineSlots(n);
    const cols = gridCols(n);
    const mw = fw * z, ml = fl * z;
    if (mw < 2.5 || ml < 2.5) {
      ctx.fillStyle = tint;
      ctx.fillRect(sx + CARD_PAD * z, sy + CARD_PAD * z, sw - 2 * CARD_PAD * z, sh - 2 * CARD_PAD * z);
    } else {
      const mrad = Math.min(5, mw * 0.08);
      ctx.fillStyle = tint;
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const [ox, oy] = machineOffset(i, fw, fl, cols);
        const px = sx + ox * z, py = sy + oy * z;
        if (mw >= 8) ctx.roundRect(px, py, mw, ml, mrad); else ctx.rect(px, py, mw, ml);
      }
      ctx.fill();
      if (mw >= 10) {
        // heller Streifen oben = Vorderseite
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const [ox, oy] = machineOffset(i, fw, fl, cols);
          ctx.rect(sx + ox * z + mrad, sy + oy * z + 1, mw - 2 * mrad, Math.max(2, ml * 0.06));
        }
        ctx.fill();
      }
      if (mw >= 28 && ml >= 22 && bld) {
        const code = shortCode(bld);
        const fs = Math.min(18, mw / 3.2);
        ctx.font = `700 ${fs}px system-ui, sans-serif`;
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(255,255,255,0.38)';
        const tw = ctx.measureText(code).width;
        for (let i = 0; i < count; i++) {
          const [ox, oy] = machineOffset(i, fw, fl, cols);
          ctx.fillText(code, sx + ox * z + mw / 2 - tw / 2, sy + oy * z + ml / 2);
        }
        if (n.sloops && mw >= 40) {
          ctx.fillStyle = '#c79bff';
          ctx.font = `600 ${Math.min(12, fs * 0.7)}px system-ui, sans-serif`;
          for (let i = 0; i < count; i++) {
            const [ox, oy] = machineOffset(i, fw, fl, cols);
            ctx.fillText('◆'.repeat(n.sloops), sx + ox * z + 4, sy + oy * z + ml - 8);
          }
        }
      }
    }
    if (eff < 0.999 && sw >= 46 && sh >= 18) {
      const txt = `⚠ ${fmt(eff * 100, 0)}%`;
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      const tw = ctx.measureText(txt).width;
      ctx.fillStyle = '#ff5a5a';
      rr(ctx, sx + sw - tw - 14, sy + 4, tw + 10, 17, 8); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(txt, sx + sw - tw - 9, sy + 13);
    }
    void inLine;
  }

  private drawIO(n: NodeEntity, sx: number, sy: number, sw: number, sh: number, border: string | null, rate: number, short: boolean) {
    const ctx = this.ctx;
    const col = n.item ? itemColor(n.item) : '#8d96a1';
    const tip = Math.min(sh / 2, sw * 0.25);
    ctx.beginPath();
    if (n.kind === 'source') {
      ctx.moveTo(sx, sy); ctx.lineTo(sx + sw - tip, sy); ctx.lineTo(sx + sw, sy + sh / 2); ctx.lineTo(sx + sw - tip, sy + sh); ctx.lineTo(sx, sy + sh);
    } else {
      ctx.moveTo(sx, sy); ctx.lineTo(sx + sw, sy); ctx.lineTo(sx + sw, sy + sh); ctx.lineTo(sx, sy + sh); ctx.lineTo(sx + tip, sy + sh / 2);
    }
    ctx.closePath();
    ctx.fillStyle = '#1e2228'; ctx.fill();
    ctx.globalAlpha *= 0.28; ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha /= 0.28;
    ctx.lineWidth = border === '#ffffff' ? 2.5 : 1.5;
    ctx.strokeStyle = border || col; ctx.stroke();
    if (sw < 44 || sh < 18) return;
    const tag = n.label === 'raw' ? t('raw') : n.label === 'input' ? t('input') : n.label === 'target' ? t('target') : n.label === 'surplus' ? t('surplus') : n.label || (n.kind === 'source' ? t('source') : t('sink'));
    const pad = n.kind === 'sink' ? tip + 4 : 6;
    const maxW = sw - pad - (n.kind === 'source' ? tip : 6);
    ctx.textBaseline = 'top';
    const big = sh >= 46;
    let y = sy + (big ? 6 : Math.max(2, sh / 2 - 13));
    if (big) { ctx.font = '10px system-ui, sans-serif'; ctx.fillStyle = '#aab2bb'; ctx.fillText(clip(ctx, tag.toUpperCase(), maxW), sx + pad, y); y += 13; }
    ctx.font = '600 12px system-ui, sans-serif'; ctx.fillStyle = '#eef0f2';
    ctx.fillText(clip(ctx, n.item ? itemName(n.item) : '?', maxW), sx + pad, y); y += 15;
    if (sh >= 30) {
      ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = short ? '#ff9a9a' : '#c4cad1';
      const txt = n.kind === 'sink' && n.rate ? `${fmt(rate)} / ${fmt(n.rate)}/min` : `${fmt(n.kind === 'sink' ? rate : n.rate || 0)}/min`;
      ctx.fillText(clip(ctx, txt, maxW), sx + pad, y);
    }
  }

  private drawNote(n: NodeEntity, sx: number, sy: number, sw: number, sh: number, border: string | null) {
    const ctx = this.ctx;
    ctx.fillStyle = '#3a3420';
    rr(ctx, sx, sy, sw, sh, Math.min(6, sw * 0.05)); ctx.fill();
    ctx.lineWidth = border === '#ffffff' ? 2.5 : 1;
    ctx.strokeStyle = border || '#6d6235'; ctx.stroke();
    if (sw < 40 || sh < 16) return;
    const fs = Math.max(11, Math.min(15, sh / 5));
    ctx.font = `${fs}px system-ui, sans-serif`;
    ctx.fillStyle = n.label ? '#f1e7c4' : 'rgba(241,231,196,0.45)';
    ctx.textBaseline = 'top';
    const lines = wrap(ctx, n.label || t('note') + '…', sw - 12);
    const maxLines = Math.max(1, Math.floor((sh - 8) / (fs + 3)));
    lines.slice(0, maxLines).forEach((l, i) => ctx.fillText(i === maxLines - 1 && lines.length > maxLines ? clip(ctx, l + '…', sw - 12) : l, sx + 6, sy + 6 + i * (fs + 3)));
  }

  private title(n: NodeEntity) {
    switch (n.kind) {
      case 'machine': return n.recipe ? recipeName(n.recipe) : t('noRecipe');
      case 'extractor': return `${n.item ? itemName(n.item) : '?'} · ${buildingName(n.building || '')}${BUILDINGS[n.building || '']?.noPurity ? '' : ' · ' + t(n.purity || 'normal')}`;
      case 'generator': return `${buildingName(n.building || '')}${n.item ? ' · ' + itemName(n.item) : ''}`;
      default: return n.label || '';
    }
  }

  private shortTitle(n: NodeEntity) {
    if (n.kind === 'machine' && n.recipe) return itemName(RECIPES[n.recipe].out[0][0]);
    if (n.kind === 'extractor') return n.item ? itemName(n.item) : '?';
    return buildingName(n.building || '');
  }

  private subtitle(n: NodeEntity, r: { out: Record<string, number>; gen: number; eff: number } | undefined) {
    const effTxt = r && r.eff < 0.999 ? ` · ⚠ ${fmt(r.eff * 100, 0)}%` : '';
    const b = nodeBuilding(n);
    const bn = b && n.kind === 'machine' ? buildingName(b) + ' · ' : '';
    const sl = n.sloops ? ` · ${n.sloops}◆` : '';
    let rate = '';
    if (n.kind === 'generator') rate = ` → ${fmt(r?.gen || 0)} MW`;
    else {
      const main = n.kind === 'machine' && n.recipe ? RECIPES[n.recipe]?.out[0][0] : n.item;
      if (main && r) rate = ` → ${fmt(r.out[main] || 0)}/min`;
    }
    return `${bn}${n.count}× ${fmt(n.clock * 100, 2)}%${sl}${rate}${effTxt}`;
  }

  private drawGrid() {
    const ctx = this.ctx, { z, x, y } = this.cam;
    const F = FOUNDATION;
    // Karomuster: jedes zweite Fundament (8 m) leicht heller, wie Fundamente im Spiel
    if (F * z >= 12) {
      ctx.fillStyle = 'rgba(255,255,255,0.022)';
      ctx.beginPath();
      const fx0 = Math.floor(x / F), fy0 = Math.floor(y / F);
      const fx1 = Math.ceil((x + this.w / z) / F), fy1 = Math.ceil((y + this.h / z) / F);
      for (let gy = fy0; gy <= fy1; gy++) {
        for (let gx = fx0 + (((fx0 + gy) % 2) + 2) % 2; gx <= fx1; gx += 2) {
          ctx.rect((gx * F - x) * z, (gy * F - y) * z, F * z, F * z);
        }
      }
      ctx.fill();
    }
    const levels: [number, string, number][] = [[1, 'rgba(255,255,255,0.03)', 9], [F, 'rgba(255,255,255,0.07)', 7], [F * 8, 'rgba(255,255,255,0.12)', 6], [F * 64, 'rgba(255,255,255,0.18)', 6]];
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

/** Höhe der Kopfzeile über einer Gruppe (px) und Zoom, ab dem sie gezeigt wird */
const HEADER_PX = 36;
const HEADER_ZOOM = 1.5;
/** Spaltenabstand des Auto-Layouts (m) */
const GAP_X = 32;

const SHORT: Record<string, string> = {
  Desc_SmelterMk1_C: 'SCH', Desc_FoundryMk1_C: 'GIE', Desc_ConstructorMk1_C: 'KON', Desc_AssemblerMk1_C: 'FAB', Desc_ManufacturerMk1_C: 'MAN',
  Desc_OilRefinery_C: 'RAF', Desc_Packager_C: 'UMF', Desc_Blender_C: 'MIX', Desc_HadronCollider_C: 'TB', Desc_Converter_C: 'KNV', Desc_QuantumEncoder_C: 'QK',
  Desc_MinerMk1_C: 'M1', Desc_MinerMk2_C: 'M2', Desc_MinerMk3_C: 'M3', Desc_OilPump_C: 'ÖL', Desc_WaterPump_C: 'H₂O', Desc_FrackingSmasher_C: 'DR',
  Desc_GeneratorCoal_C: 'KG', Desc_GeneratorFuel_C: 'TG', Desc_GeneratorNuclear_C: 'AKW', Desc_GeneratorBiomass_Automated_C: 'BIO', Desc_GeneratorGeoThermal_C: 'GEO',
};
const SHORT_EN: Record<string, string> = {
  Desc_SmelterMk1_C: 'SME', Desc_FoundryMk1_C: 'FDY', Desc_ConstructorMk1_C: 'CON', Desc_AssemblerMk1_C: 'ASM', Desc_ManufacturerMk1_C: 'MFG',
  Desc_OilRefinery_C: 'REF', Desc_Packager_C: 'PKG', Desc_Blender_C: 'BLD', Desc_HadronCollider_C: 'PA', Desc_Converter_C: 'CNV', Desc_QuantumEncoder_C: 'QE',
  Desc_OilPump_C: 'OIL', Desc_FrackingSmasher_C: 'WELL', Desc_GeneratorCoal_C: 'COAL', Desc_GeneratorFuel_C: 'FUEL', Desc_GeneratorNuclear_C: 'NUC', Desc_GeneratorGeoThermal_C: 'GEO',
};
function shortCode(b: string) {
  return (getLang() === 'en' ? SHORT_EN[b] : undefined) || SHORT[b] || buildingName(b).slice(0, 3).toUpperCase();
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

export function addNodeAt(factoryId: string, partial: Partial<NodeEntity>, wx: number, wy: number): NodeEntity {
  const step = useUI.getState().snap8 ? FOUNDATION : 1;
  const n: NodeEntity = {
    id: uid(), type: 'node', factoryId, kind: 'machine', count: 1, clock: 1, sloops: 0, cols: 4, x: 0, y: 0, v: 0, lineId: useUI.getState().focusLine, ...partial,
  };
  const [w, h] = nodeSize(n);
  n.x = snap(wx - w / 2, step); n.y = snap(wy - h / 2, step);
  doc.put(n);
  useUI.getState().select([n.id]);
  return n;
}

export const isBuilding = (id: string) => !!BUILDINGS[id];
