import { doc } from '../model/doc';
import type { EdgeEntity, NodeEntity } from '../model/types';
import { uid } from '../model/types';
import { BUILDINGS, FOUNDATION, RECIPES, fmt, itemColor, itemName, recipeName, buildingName, BELTS, PIPES, ITEMS } from '../game/data';
import { factoryResult, nominal } from '../game/calc';
import { MACHINE_GAP, footprint, machineSlots, nodeSize, snap, nodeBuilding } from '../game/geometry';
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
      if (wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h) found = n;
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
    ctx.fillStyle = '#16181c';
    ctx.fillRect(0, 0, this.w, this.h);
    if (!this.factoryId) return;
    this.drawGrid();
    const view = { x0: this.cam.x, y0: this.cam.y, x1: this.cam.x + this.w / z, y1: this.cam.y + this.h / z };
    const fr = factoryResult(doc, this.factoryId);
    const nodes = doc.nodes(this.factoryId);
    const sel = useUI.getState().selection;
    const focusLine = useUI.getState().focusLine;
    const lines = new Map(doc.lines(this.factoryId).map((l) => [l.id, l]));
    const boxes = new Map<string, Box>();
    for (const n of nodes.values()) boxes.set(n.id, this.nodeBox(n));

    // Verbindungen
    const edgeGroups = new Map<string, { a: Box; b: Box; f: number; item: string; id: string }[]>();
    for (const e of doc.edges(this.factoryId).values()) {
      const a = boxes.get(e.from), b = boxes.get(e.to);
      if (!a || !b) continue;
      const ax = a.x + a.w, ay = a.y + a.h / 2, bx = b.x, by = b.y + b.h / 2;
      if (Math.max(ax, bx) < view.x0 || Math.min(ax, bx) > view.x1 || Math.max(ay, by) < view.y0 || Math.min(ay, by) > view.y1) continue;
      const col = itemColor(e.item);
      (edgeGroups.get(col) || edgeGroups.set(col, []).get(col)!).push({ a, b, f: fr.edges.get(e.id) || 0, item: e.item, id: e.id });
    }
    const curved = z > 0.4;
    ctx.lineCap = 'round';
    const labels: [number, number, string, string][] = [];
    for (const [col, list] of edgeGroups) {
      ctx.strokeStyle = col;
      ctx.globalAlpha = focusLine ? 0.35 : 0.85;
      ctx.lineWidth = Math.max(1, Math.min(4, z * 0.6));
      ctx.beginPath();
      for (const { a, b, f, item } of list) {
        const p = this.toScreen(a.x + a.w, a.y + a.h / 2), q = this.toScreen(b.x, b.y + b.h / 2);
        ctx.moveTo(p.x, p.y);
        if (curved) {
          const dx = Math.max(30, Math.abs(q.x - p.x) * 0.5);
          ctx.bezierCurveTo(p.x + dx, p.y, q.x - dx, q.y, q.x, q.y);
        } else ctx.lineTo(q.x, q.y);
        if (z > 1.2 && Math.hypot(q.x - p.x, q.y - p.y) > 140) {
          const liq = ITEMS[item]?.liq;
          const cap = (liq ? PIPES : BELTS).find((c) => c >= f - 1e-6);
          const tier = liq ? (cap === 300 ? 'Mk.1' : cap === 600 ? 'Mk.2' : '!') : cap ? 'Mk.' + (BELTS.indexOf(cap) + 1) : '!';
          labels.push([(p.x + q.x) / 2, (p.y + q.y) / 2, `${fmt(f)}/min · ${tier}`, col]);
        }
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Knoten
    const showMachines = z * 4 > 3;
    ctx.font = '12px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    for (const n of nodes.values()) {
      const b = boxes.get(n.id)!;
      if (b.x > view.x1 || b.x + b.w < view.x0 || b.y > view.y1 || b.y + b.h + 4 < view.y0 - 4 / z) continue;
      const s = this.toScreen(b.x, b.y);
      const sw = b.w * z, sh = b.h * z;
      const line = n.lineId ? lines.get(n.lineId) : undefined;
      const r = fr.nodes.get(n.id);
      const dim = focusLine && n.lineId !== focusLine;
      ctx.globalAlpha = dim ? 0.3 : 1;
      const bld = nodeBuilding(n);
      const fill = (bld && BUILDING_TINT[bld]) || KIND_COLORS[n.kind];
      if (sw < 4 || sh < 4 || !showMachines || n.kind === 'source' || n.kind === 'sink' || n.kind === 'note') {
        ctx.fillStyle = fill;
        ctx.fillRect(s.x, s.y, Math.max(1.5, sw), Math.max(1.5, sh));
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.03)';
        ctx.fillRect(s.x, s.y, sw, sh);
        const [fw, fl] = footprint(n);
        const count = machineSlots(n);
        const cols = Math.max(1, Math.min(count, n.cols || count));
        ctx.fillStyle = fill;
        const full = Math.floor(n.count || 0);
        for (let i = 0; i < count; i++) {
          const cx = b.x + (i % cols) * (fw + MACHINE_GAP), cy = b.y + Math.floor(i / cols) * (fl + MACHINE_GAP);
          const p = this.toScreen(cx, cy);
          if (i >= full) ctx.globalAlpha = (dim ? 0.3 : 1) * 0.5;
          ctx.fillRect(p.x, p.y, fw * z, fl * z);
        }
        ctx.globalAlpha = dim ? 0.3 : 1;
        if (fw * z > 14) {
          ctx.strokeStyle = 'rgba(255,255,255,0.12)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let i = 0; i < count; i++) {
            const cx = b.x + (i % cols) * (fw + MACHINE_GAP), cy = b.y + Math.floor(i / cols) * (fl + MACHINE_GAP);
            const p = this.toScreen(cx, cy);
            ctx.rect(p.x + 0.5, p.y + 0.5, fw * z - 1, fl * z - 1);
          }
          ctx.stroke();
        }
      }
      // Rahmen: Linienfarbe / Auswahl / Engpass
      const bad = r && (n.kind === 'machine' || n.kind === 'generator') && r.eff < 0.999;
      const short = r && n.kind === 'sink' && n.rate! > 0 && (r.got[n.item!] || 0) < n.rate! - 1e-6;
      ctx.lineWidth = sel.has(n.id) ? 2.5 : line ? 2 : 1;
      ctx.strokeStyle = sel.has(n.id) ? '#ffffff' : bad || short ? '#ff5a5a' : line ? line.color : 'rgba(255,255,255,0.25)';
      ctx.strokeRect(s.x - 1, s.y - 1, sw + 2, sh + 2);
      if (this.hover === n.id && !sel.has(n.id)) { ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1; ctx.strokeRect(s.x - 3, s.y - 3, sw + 6, sh + 6); }
      // Ausgangsanschluss
      if (!doc.readOnly && n.kind !== 'sink' && n.kind !== 'note' && (this.hover === n.id || this.hoverPort === n.id || sel.has(n.id)) && sw > 12) {
        ctx.fillStyle = this.hoverPort === n.id ? '#fa9549' : '#ddd';
        ctx.beginPath(); ctx.arc(s.x + sw, s.y + sh / 2, 5, 0, Math.PI * 2); ctx.fill();
      }
      // Beschriftung: innerhalb des Knotens (oben) wenn Platz, sonst darüber
      if (sw > 22) {
        const title = this.title(n);
        const sub = this.subtitle(n, r?.eff ?? 1);
        const inside = sh >= 40;
        const maxW = inside ? sw - 8 : Math.max(sw, 160);
        const lx = inside ? s.x + 4 : s.x, ly = inside ? s.y + 4 : s.y - 32;
        ctx.font = '600 12px system-ui, sans-serif';
        const tt = clip(ctx, title, maxW);
        ctx.font = '11px system-ui, sans-serif';
        const st = clip(ctx, sub, maxW);
        const bw = Math.min(maxW, Math.max(ctx.measureText(st).width, (ctx.font = '600 12px system-ui, sans-serif', ctx.measureText(tt).width))) + 8;
        ctx.fillStyle = 'rgba(16,18,22,0.82)';
        ctx.fillRect(lx - 4, ly - 2, bw, 31);
        ctx.fillStyle = bad || short ? '#ff8a8a' : '#e8e8e8';
        ctx.fillText(tt, lx, ly);
        ctx.font = '11px system-ui, sans-serif';
        ctx.fillStyle = '#9aa3ad';
        ctx.fillText(st, lx, ly + 15);
      }
      if (n.kind === 'note' && n.label && sw > 30) {
        ctx.fillStyle = '#ddd'; ctx.font = '11px system-ui'; ctx.fillText(clip(ctx, n.label, sw - 6), s.x + 3, s.y + 3);
      }
    }
    ctx.globalAlpha = 1;

    // Beschriftungen der Verbindungen
    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    for (const [x, y, text, col] of labels) {
      const tw = ctx.measureText(text).width;
      ctx.fillStyle = 'rgba(16,18,22,0.85)';
      ctx.fillRect(x - tw / 2 - 4, y - 8, tw + 8, 16);
      ctx.fillStyle = col;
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
    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    for (const [sid, c] of remote.cursors) {
      if (c.factoryId !== this.factoryId || now - c.t > 15000) continue;
      const p = this.toScreen(c.x, c.y);
      const col = peerColor(sid);
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + 12, p.y + 5); ctx.lineTo(p.x + 5, p.y + 12); ctx.closePath(); ctx.fill();
      ctx.fillText(peerName(sid), p.x + 12, p.y + 12);
    }

    this.drawScale();
  }

  private title(n: NodeEntity) {
    const tag = (k?: string) => (k === 'raw' ? t('raw') : k === 'input' ? t('input') : k === 'target' ? t('target') : k === 'surplus' ? t('surplus') : k);
    switch (n.kind) {
      case 'machine': return n.recipe ? recipeName(n.recipe) : t('noRecipe');
      case 'extractor': return `${buildingName(n.building || '')}: ${n.item ? itemName(n.item) : '?'}`;
      case 'generator': return `${buildingName(n.building || '')}${n.item ? ': ' + itemName(n.item) : ''}`;
      case 'source': return `${tag(n.label) || t('source')}: ${n.item ? itemName(n.item) : '?'}`;
      case 'sink': return `${tag(n.label) || t('sink')}: ${n.item ? itemName(n.item) : '?'}`;
      default: return n.label || t('note');
    }
  }

  private subtitle(n: NodeEntity, eff: number) {
    const effTxt = eff < 0.999 ? ` · ⚠ ${fmt(eff * 100, 0)}%` : '';
    if (n.kind === 'source' || n.kind === 'sink') return n.rate ? `${fmt(n.rate)}/min` : t('unlimited');
    if (n.kind === 'note') return '';
    const b = nodeBuilding(n);
    const bn = b && n.kind === 'machine' ? buildingName(b) + ' · ' : '';
    const sl = n.sloops ? ` · ${n.sloops}× Sloop` : '';
    const rec = n.kind === 'machine' && n.recipe ? RECIPES[n.recipe] : undefined;
    const main = rec ? rec.out[0][0] : n.item;
    const r = factoryResult(doc, this.factoryId!).nodes.get(n.id);
    const rate = main && r ? ` → ${fmt(r.out[main] || 0)}/min` : '';
    return `${bn}${n.count}× @ ${fmt(n.clock * 100, 2)}%${sl}${rate}${effTxt}`;
  }

  private drawGrid() {
    const ctx = this.ctx, { z, x, y } = this.cam;
    const levels: [number, string][] = [[1, 'rgba(255,255,255,0.035)'], [FOUNDATION, 'rgba(255,255,255,0.08)'], [FOUNDATION * 8, 'rgba(255,255,255,0.14)'], [FOUNDATION * 64, 'rgba(255,255,255,0.2)']];
    ctx.lineWidth = 1;
    for (const [step, col] of levels) {
      const px = step * z;
      if (px < 7) continue;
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
    ctx.fillText(`${m} m${f >= 1 ? ` = ${f} ${t('foundations')}` : ''}`, x, y - 6);
  }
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
