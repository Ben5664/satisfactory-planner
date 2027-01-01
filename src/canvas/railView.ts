import { doc } from '../model/doc';
import type { NodeEntity } from '../model/types';
import { useUI } from '../state/ui';
import { useRail, commitDraft, deleteRailSel, fmtDist, moveFactory, newDraft, railRun, rotateFactory } from '../state/rail';
import { boxToWorld, railWorld, type Halt, type NetRail, type Placed, type RailDraft, type RailWorld } from '../game/rail/net';
import { arcAt, arcsAt, arcsLen, chop, dubins, flip, toPoint, type Arc, type Pose } from '../game/rail/geo';
import { checkRails } from '../game/rail/signals';
import type { SimTrain } from '../game/rail/sim';
import { FLUID_PLATFORM, FREIGHT_PLATFORM, TRAIN_STATION, isTrainPart, modeOf } from '../game/transport';
import { footprint } from '../game/geometry';
import { itemColor } from '../game/data';
import { t } from '../i18n';
import { iconImg, onIconLoad } from './iconCache';
import { attachGestures } from './gestures';
import { isMobile } from '../ui/useMobile';

/**
 * Zeichenfläche des Streckenplans: Karte oder Raster, Fabriken mit Bahnhöfen, Gleise, Signale und fahrende Züge.
 * Maßstab in Metern, Koordinaten wie im Spiel (x nach Osten, y nach Süden).
 */

/** Ausschnitt der Welt, den public/map.webp zeigt */
export const MAP = { x0: -3246.98, y0: -3750, x1: 4253.02, y1: 3750 };
const TRAIN_W = 6;

type Hit = { k: 'train' | 'signal' | 'joint' | 'rail' | 'factory'; id: string; s?: number };
/** Wo ein gezeichnetes Gleis anfängt oder endet: vorhandenes Ende, mitten auf einem Gleis oder freie Fläche */
type Anchor = { k: 'ref'; ref: string; x: number; y: number } | { k: 'rail'; id: string; s: number; x: number; y: number } | { k: 'free'; x: number; y: number };
type Drag =
  | { k: 'pan'; sx: number; sy: number; cx: number; cy: number; moved: boolean }
  | { k: 'factory'; id: string; wx: number; wy: number; dx: number; dy: number }
  | { k: 'joint'; id: string; wx: number; wy: number; dx: number; dy: number };

/** Ansicht beim Verlassen des Reiters, mit der Größe der Fläche: sonst hielte `resize` beim Zurückkommen die falsche Mitte */
let saved: { cam: { x: number; y: number; z: number }; w: number; h: number } | null = null;
let mapImg: HTMLImageElement | null = null;
const TAG_FONT = '600 13px "Barlow Condensed", Barlow, sans-serif';
/** Bild der Spielkarte ist nicht vorhanden oder ließ sich nicht laden */

export class RailCanvas {
  /** Weltpunkt oben links und Pixel je Meter */
  cam = saved ? { ...saved.cam } : { x: -200, y: -200, z: 0.4 };
  private el: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private w = saved?.w ?? 0;
  private h = saved?.h ?? 0;
  private raf = 0;
  private dirty = true;
  private drag: Drag | null = null;
  private from: Anchor | null = null;
  private trail: Anchor[] = [];
  private peek: { old: { x: number; y: number; z: number }; now: { x: number; y: number; z: number } } | null = null;
  /** Zuletzt mit dem Finger bedient: Ziele großzügiger treffen */
  private touch = false;
  /** Namensschilder der Fabriken in Weltkoordinaten: Antippen wählt die Fabrik */
  private tags: { id: string; x0: number; y0: number; x1: number; y1: number }[] = [];
  private mouse: { x: number; y: number } | null = null;
  private hover: Hit | null = null;
  private off: (() => void)[] = [];
  private issues: { rev: number; at: { x: number; y: number; err: boolean }[] } = { rev: -1, at: [] };
  private fitted = !!saved;

  constructor(el: HTMLCanvasElement) {
    this.el = el;
    this.g = el.getContext('2d')!;
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(el);
    this.off.push(() => ro.disconnect(), doc.subscribe(() => this.invalidate()), useRail.subscribe((s, p) => { if (s.tool !== p.tool) this.start(null); this.invalidate(); }), useUI.subscribe(() => this.invalidate()), onIconLoad(() => this.invalidate()));
    const on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => { el.addEventListener(k, f, o); this.off.push(() => el.removeEventListener(k, f, o)); };
    // Fingergesten zuerst anmelden: sie halten Touch-Ereignisse von der Mausbedienung fern
    this.off.push(attachGestures(el, () => ({
      tap: (x, y) => { this.touch = true; this.at(x, y); this.click(); this.hover = null; },
      doubleTap: (x, y) => { this.at(x, y); this.open(); },
      dragStart: (x, y) => { this.touch = true; this.at(x, y); this.press(x, y, true); },
      dragMove: (x, y) => this.moveTo(x, y),
      dragEnd: () => this.release(false),
      dragCancel: () => { this.drag = null; this.invalidate(); },
      pinch: (x, y, f, dx, dy) => { const r = el.getBoundingClientRect(); this.cam.x -= dx / this.cam.z; this.cam.y -= dy / this.cam.z; this.zoomAt(x - r.left, y - r.top, f); },
    })));
    // Finger laufen nur über die Gesten, sonst zählt jedes Tippen doppelt
    const mouse = (k: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointerleave', f: (e: PointerEvent) => void) => on(k, (e) => { if (e.pointerType !== 'touch') f(e); });
    mouse('pointerdown', (e) => { this.touch = false; el.focus(); el.setPointerCapture(e.pointerId); this.at(e.clientX, e.clientY); this.press(e.clientX, e.clientY, e.button !== 0 ? 'pan' : false); });
    mouse('pointermove', (e) => this.moveTo(e.clientX, e.clientY));
    mouse('pointerup', (e) => this.release(e.button === 0));
    mouse('pointerleave', () => { if (!this.drag) { this.mouse = null; this.hover = null; this.invalidate(); } });
    on('dblclick', () => { if (!this.touch) this.open(); });
    on('contextmenu', (e) => { e.preventDefault(); this.start(null); });
    on('wheel', (e) => { e.preventDefault(); const r = el.getBoundingClientRect(); this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    const key = (e: KeyboardEvent) => this.key(e);
    window.addEventListener('keydown', key);
    this.off.push(() => window.removeEventListener('keydown', key));
    this.resize();
    const loop = () => { this.raf = requestAnimationFrame(loop); if (useRail.getState().live === 'run') this.dirty = true; if (this.dirty) { this.dirty = false; this.draw(); } };
    loop();
  }

  destroy() { cancelAnimationFrame(this.raf); for (const f of this.off) f(); this.unpeek(); if (this.fitted) saved = { cam: this.cam, w: this.w, h: this.h }; }
  invalidate() { this.dirty = true; }

  private resize() {
    const r = this.el.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    if (!r.width || !r.height) return;
    // Mitte halten, wenn das Handy gedreht wird
    if (this.fitted) { this.cam.x += (this.w - r.width) / 2 / this.cam.z; this.cam.y += (this.h - r.height) / 2 / this.cam.z; }
    this.w = r.width; this.h = r.height;
    this.el.width = Math.round(r.width * d); this.el.height = Math.round(r.height * d);
    if (!this.fitted) { this.fitted = true; this.fit(); }
    this.dirty = false; this.draw();
  }

  private zoomAt(px: number, py: number, f: number) {
    const z = Math.max(0.03, Math.min(12, this.cam.z * f)), wx = this.cam.x + px / this.cam.z, wy = this.cam.y + py / this.cam.z;
    this.cam = { z, x: wx - px / z, y: wy - py / z };
    this.invalidate();
  }
  /** Alles zeigen: Bahnhöfe und Gleise */
  fit() {
    const w = railWorld(doc), b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const add = (x: number, y: number) => { b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y); };
    for (const p of w.placed.values()) { add(p.box.x0, p.box.y0); add(p.box.x1, p.box.y1); }
    for (const r of w.net.rails) for (let k = 0; k <= 4; k++) { const p = arcsAt(r.arcs, (r.len * k) / 4); add(p.x, p.y); }
    if (!isFinite(b.x0)) { add(MAP.x0, MAP.y0); add(MAP.x1, MAP.y1); }
    this.show(b, isMobile() ? 42 : 60);
  }
  /** Der Teil der Zeichenfläche, den am Handy weder Blatt noch Leisten verdecken */
  private room() {
    const o = { x: 0, y: 50, w: this.w, h: this.h - 50 };
    if (!isMobile()) return o;
    const c = this.el.getBoundingClientRect(), box = (q: string) => document.querySelector(q)?.getBoundingClientRect();
    const sheet = box('.sheet'), bar = box('.m-sel'), top = box('.rl-tools');
    let bottom = this.h, right = this.w;
    if (bar) bottom = Math.min(bottom, bar.top - c.top);
    if (sheet) { if (sheet.left > c.left + 40) right = sheet.left - c.left; else bottom = Math.min(bottom, sheet.top - c.top); }
    // Über dem Blatt ist es eng: dort darf die Karte unter die obere Leiste
    const y = Math.min(top ? top.bottom - c.top : 0, Math.max(0, bottom - 180));
    return { x: 0, y, w: Math.max(80, right), h: Math.max(80, bottom - y) };
  }
  private show(b: { x0: number; y0: number; x1: number; y1: number }, pad: number) {
    const v = this.room(), p = Math.min(pad, v.w / 4, v.h / 4), z = Math.max(0.03, Math.min(4, Math.min((v.w - 2 * p) / (b.x1 - b.x0 || 1), (v.h - 2 * p) / (b.y1 - b.y0 || 1))));
    this.cam = { z, x: (b.x0 + b.x1) / 2 - (v.x + v.w / 2) / z, y: (b.y0 + b.y1) / 2 - (v.y + v.h / 2) / z };
    this.invalidate();
  }
  /** Blatt am Handy auf oder zu: alles in den freien Teil rücken und danach die alte Ansicht zurückholen, wenn sie niemand verändert hat */
  sheet(open: boolean, onSel = false) {
    if (open) { const old = { ...this.cam }, p = onSel && this.selPoint(); if (p) { const c = this.center(); this.cam = { ...old, x: old.x + p.x - c.x, y: old.y + p.y - c.y }; this.invalidate(); } else this.fit(); this.peek = { old, now: { ...this.cam } }; } else { this.unpeek(); this.invalidate(); }
  }
  private unpeek() {
    const p = this.peek, c = this.cam;
    if (p && p.now.x === c.x && p.now.y === c.y && p.now.z === c.z) this.cam = p.old;
    this.peek = null;
  }
  private selPoint(): { x: number; y: number } | null {
    const w = railWorld(doc), { sel } = useRail.getState();
    if (sel?.k === 'factory') { const b = w.placed.get(sel.id)?.box; return b ? { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 } : null; }
    if (sel?.k === 'rail') { const r = w.net.rails[w.net.railOf.get(sel.id) ?? -1]; return r ? arcsAt(r.arcs, r.len / 2) : null; }
    const at = sel?.k === 'signal' ? doc.rsignals.get(sel.id)?.at : sel?.k === 'joint' ? sel.id : undefined;
    return w.net.joints.find((j) => j.ref === at)?.p ?? null;
  }
  focus(x: number, y: number, r = 120) { this.show({ x0: x - r, y0: y - r, x1: x + r, y1: y + r }, 20); }
  /** Heranzoomen, wenn ein Bahnhof an dieser Stelle sonst nur ein Punkt wäre */
  near(x: number, y: number) { if (this.cam.z < 0.5) this.focus(x, y, 400); }
  center() { const v = this.room(); return { x: this.cam.x + (v.x + v.w / 2) / this.cam.z, y: this.cam.y + (isMobile() ? v.y + v.h / 2 : this.h / 2) / this.cam.z }; }

  /* ───────────── Eingabe ───────────── */

  private at(cx: number, cy: number) { const r = this.el.getBoundingClientRect(); this.mouse = { x: this.cam.x + (cx - r.left) / this.cam.z, y: this.cam.y + (cy - r.top) / this.cam.z }; }

  /** Nächste Stelle auf einem gebauten Gleis */
  private railAt(x: number, y: number, tol: number): { i: number; s: number; p: Pose; d: number } | null {
    const { net } = railWorld(doc);
    let best: { i: number; s: number; p: Pose; d: number } | null = null;
    net.rails.forEach((r, i) => {
      if (r.station) return;
      const step = Math.max(1, Math.min(4, tol));
      for (let s = 0; s <= r.len + step; s += step) { const q = Math.min(s, r.len), p = arcsAt(r.arcs, q), d = Math.hypot(p.x - x, p.y - y); if (d < tol && (!best || d < best.d)) best = { i, s: q, p, d }; }
    });
    return best;
  }
  private hit(x: number, y: number): Hit | null {
    const w = railWorld(doc), z = this.cam.z, sim = railRun.sim, { tool } = useRail.getState(), big = this.touch ? 1.7 : 1;
    if (tool === 'select') { const l = this.tags.find((q) => x > q.x0 && x < q.x1 && y > q.y0 && y < q.y1); if (l) return { k: 'factory', id: l.id }; }
    if (sim) for (const t of sim.trains) {
      if (t.state === 'enter') continue;
      for (let b = 0; b < t.len; b += 6) { const p = sim.pose(t, b); if (Math.hypot(p.x - x, p.y - y) < Math.max(5, (10 * big) / z)) return { k: 'train', id: t.id }; }
    }
    const tol = Math.max(3, (9 * big) / z);
    for (const j of w.net.joints) for (const m of [1, -1] as const) if (j.sig[m]) { const p = signalPos(j.p, m, z); if (Math.hypot(p.x - x, p.y - y) < tol) return { k: 'signal', id: j.sig[m]!.id }; }
    if ((tool === 'track' || tool === 'erase' || z > 0.6)) for (const j of w.net.joints) if (!j.ref.startsWith('s:') && Math.hypot(j.p.x - x, j.p.y - y) < Math.min(tol, 8 * big)) return { k: 'joint', id: j.ref };
    const r = this.railAt(x, y, Math.max(3.5, (this.touch ? 16 : 7) / z));
    if (r) return { k: 'rail', id: w.net.rails[r.i].id, s: r.s };
    for (const p of [...w.placed.values()].reverse()) if (x > p.box.x0 - 4 && x < p.box.x1 + 4 && y > p.box.y0 - 4 && y < p.box.y1 + 4) return { k: 'factory', id: p.f.id };
    return null;
  }

  private press(sx: number, sy: number, mode: boolean | 'pan') {
    const { tool, sel } = useRail.getState(), m = this.mouse!, h = mode === 'pan' ? null : this.hit(m.x, m.y);
    this.drag = { k: 'pan', sx, sy, cx: this.cam.x, cy: this.cam.y, moved: mode === true };
    if (doc.readOnly || tool !== 'select' || !h) return;
    // Mit dem Finger erst auswählen, dann ziehen, damit Schieben der Ansicht nichts verstellt
    if (mode === true && sel?.id !== h.id) return;
    if (h.k === 'factory' || h.k === 'joint') this.drag = { k: h.k, id: h.id, wx: m.x, wy: m.y, dx: 0, dy: 0 };
  }
  private moveTo(cx: number, cy: number) {
    this.at(cx, cy);
    const d = this.drag, m = this.mouse!;
    if (d?.k === 'pan') {
      if (Math.hypot(cx - d.sx, cy - d.sy) > 4) d.moved = true;
      if (d.moved) { this.cam.x = d.cx - (cx - d.sx) / this.cam.z; this.cam.y = d.cy - (cy - d.sy) / this.cam.z; }
    } else if (d) { const g = d.k === 'factory' ? 8 : 1; d.dx = Math.round((m.x - d.wx) / g) * g; d.dy = Math.round((m.y - d.wy) / g) * g; } else {
      const h = this.hit(m.x, m.y), tool = useRail.getState().tool;
      if (h?.id !== this.hover?.id) { this.hover = h; this.invalidate(); }
      this.el.style.cursor = tool !== 'select' ? 'crosshair' : h ? (h.k === 'factory' ? 'move' : 'pointer') : 'grab';
      if (tool === 'select') return;
    }
    this.invalidate();
  }
  private release(click: boolean) {
    const d = this.drag; this.drag = null;
    if (!d) return;
    if (d.k === 'pan') { if (!d.moved && click) this.click(); } else if (d.dx || d.dy) {
      const p = d.k === 'factory' ? railWorld(doc).placed.get(d.id) : undefined;
      if (p) moveFactory(d.id, p.x + d.dx, p.y + d.dy);
      else if (d.k === 'joint') { const dr = newDraft(), j = dr.joints.get(d.id); if (j) { dr.joints.set(j.id, { ...j, x: j.x + d.dx, y: j.y + d.dy, cut: undefined }); commitDraft(dr); } }
    } else if (click) this.click();
    this.invalidate();
  }

  private click() {
    const { tool, set } = useRail.getState(), m = this.mouse!, h = this.hit(m.x, m.y);
    if (tool === 'select' || doc.readOnly) set({ sel: h && { k: h.k, id: h.id } });
    else if (tool === 'erase') { if (h && h.k !== 'factory' && h.k !== 'train') { set({ sel: { k: h.k, id: h.id } }); deleteRailSel(); } } else if (tool === 'track') this.trackClick(this.anchor(m.x, m.y));
    else this.signalClick(m.x, m.y, tool);
    this.invalidate();
  }
  private open() {
    const m = this.mouse; if (!m || useRail.getState().tool !== 'select') return;
    const h = this.hit(m.x, m.y);
    if (h?.k === 'factory') { useUI.getState().setFactory(h.id); useUI.getState().setView('plan'); }
  }
  private key(e: KeyboardEvent) {
    if ((e.target as HTMLElement)?.closest?.('input,textarea,select')) return;
    const { sel, set, tool } = useRail.getState();
    if ((e.ctrlKey || e.metaKey) && !doc.readOnly) {
      if (e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) doc.redo(); else doc.undo(); } else if (e.key.toLowerCase() === 'y') { e.preventDefault(); doc.redo(); }
      return;
    }
    if (e.key === 'Escape') { if (this.from) this.start(null); else if (tool !== 'select') set({ tool: 'select' }); else set({ sel: null }); this.invalidate(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') deleteRailSel();
    else if (e.key.toLowerCase() === 'f') this.fit();
    else if (e.key.toLowerCase() === 'r' && sel?.k === 'factory') rotateFactory(sel.id);
  }

  /* ───────────── Gleise zeichnen ───────────── */

  private anchor(x: number, y: number): Anchor {
    const w = railWorld(doc), tol = Math.max(5, (this.touch ? 22 : 12) / this.cam.z);
    let best: Anchor | null = null, bd = tol;
    for (const j of w.net.joints) { const d = Math.hypot(j.p.x - x, j.p.y - y); if (d < bd) { bd = d; best = { k: 'ref', ref: j.ref, x: j.p.x, y: j.p.y }; } }
    if (best) return best;
    const r = this.railAt(x, y, tol);
    if (r) return { k: 'rail', id: w.net.rails[r.i].id, s: r.s, x: r.p.x, y: r.p.y };
    return { k: 'free', x: Math.round(x), y: Math.round(y) };
  }
  /** Mögliche Richtungen, in denen ein Gleis einen Ankerpunkt verlassen kann (Seite des Stoßes und Pose nach außen) */
  private leaves(d: RailDraft, a: Anchor): { side: 1 | -1; p: Pose }[] {
    if (a.k === 'free') return [];
    let p: Pose;
    if (a.k === 'ref') {
      p = d.pose(a.ref)!;
      if (a.ref.endsWith(':o') && a.ref.startsWith('s:')) return [{ side: 1, p }];
      if (a.ref.startsWith('s:')) return [{ side: -1, p: flip(p) }];
    } else p = arcsAt(d.arcs(d.rails.get(a.id)!)!, a.s);
    return [{ side: 1, p }, { side: -1, p: flip(p) }];
  }
  private trackPath(d: RailDraft, a: Anchor, b: Anchor): { arcs: Arc[]; sa: 1 | -1; sb: 1 | -1; swap: boolean } | null {
    const R = useRail.getState().opt.radius, la = this.leaves(d, a), lb = this.leaves(d, b);
    if (!la.length && !lb.length) { const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy); return len < 12 ? null : { arcs: [{ x: a.x, y: a.y, a: Math.atan2(dy, dx), k: 0, len }], sa: 1, sb: -1, swap: false }; }
    if (!la.length || !lb.length) {
      const swap = !la.length, end = swap ? a : b;
      const c = (swap ? lb : la).map((l) => ({ l, arcs: toPoint(l.p, end.x, end.y, R) })).filter((x) => x.arcs.length).sort((x, y) => arcsLen(x.arcs) - arcsLen(y.arcs))[0];
      return c ? { arcs: c.arcs, sa: c.l.side, sb: -1, swap } : null;
    }
    if (a.k === 'ref' && b.k === 'ref' && a.ref === b.ref) return null;
    const all = la.flatMap((x) => lb.map((y) => ({ x, y, arcs: dubins(x.p, flip(y.p), R)[0] }))).filter((q) => q.arcs).sort((p, q) => arcsLen(p.arcs) - arcsLen(q.arcs))[0];
    return all ? { arcs: all.arcs, sa: all.x.side, sb: all.y.side, swap: false } : null;
  }
  private trackClick(b: Anchor) {
    const from = this.origin(), { set } = useRail.getState();
    if (!from) { this.start(b); set({ msg: null }); return; }
    const d = newDraft(), w = this.trackPath(d, from, b);
    if (!w) { set({ msg: { text: t('rlTooClose'), bad: true } }); return; }
    const L = arcsLen(w.arcs);
    const [s, e] = w.swap ? [b, from] : [from, b];
    // Beide Enden auf demselben Gleis: erst das hintere teilen, dann stimmt der Abstand des vorderen noch
    const ref = (a: Anchor): string | undefined => (a.k === 'ref' ? a.ref : a.k === 'rail' ? d.split(a.id, a.s)?.joint : undefined);
    let sr: string | undefined, er: string | undefined;
    if (s.k === 'rail' && e.k === 'rail' && s.id === e.id) {
      const [lo, hi] = s.s < e.s ? [s, e] : [e, s], c = d.split(hi.id, hi.s)!, c2 = d.split(c.first, lo.s)!;
      [sr, er] = s === lo ? [c2.joint, c.joint] : [c.joint, c2.joint];
    } else { sr = ref(s); er = ref(e); }
    const p0 = w.arcs[0];
    sr ??= d.joint({ x: p0.x, y: p0.y, a: p0.a });
    const end = d.lay(sr, w.sa, chop(w.arcs), er, w.sb);
    commitDraft(d);
    set({ msg: { text: `${t('rlLaid')}: ${fmtDist(L)}` }, sel: null });
    // Weiterbauen am neuen freien Ende
    const next = w.swap ? undefined : end, np = next && b.k === 'free' ? d.pose(next) : undefined;
    this.start(np ? { k: 'ref', ref: next!, x: np.x, y: np.y } : null, from);
  }
  /** Anfang des nächsten Gleises setzen oder den Gleisbau beenden; `prev` merkt sich den Punkt davor fürs Rückgängigmachen */
  private start(a: Anchor | null, prev?: Anchor) {
    this.trail = a && prev ? [...this.trail, prev] : [];
    this.from = a;
    this.invalidate();
    if (useRail.getState().laying !== !!a) useRail.getState().set({ laying: !!a });
  }
  /** Anfangspunkt des nächsten Gleises. Ist er durch Rückgängig oder Mitspieler verschwunden, gilt der Punkt davor. */
  private origin(): Anchor | null {
    const { net } = railWorld(doc);
    const there = (a: Anchor) => a.k === 'free' || (a.k === 'ref' ? net.joints.some((j) => j.ref === a.ref) : net.railOf.has(a.id));
    if (this.from && !there(this.from)) { const t = [...this.trail]; let a = t.pop(); while (a && !there(a)) a = t.pop(); this.start(a ?? null); this.trail = t; }
    return this.from;
  }
  /** Gleisbau beenden (am Handy gibt es keine Esc-Taste) */
  finish() { this.start(null); }

  /* ───────────── Signale setzen ───────────── */

  /** Stelle und Richtung für ein neues Signal: rechts vom Gleis in Fahrtrichtung, auf der Seite des Mauszeigers */
  private signalSpot(x: number, y: number): { rail: NetRail; s: number; joint?: number; dir: 1 | -1; p: Pose } | null {
    const { net } = railWorld(doc), r = this.railAt(x, y, Math.max(14, 24 / this.cam.z));
    if (!r) return null;
    const rail = net.rails[r.i];
    let s = r.s, p = r.p, joint: number | undefined;
    for (const [j, d] of [[rail.a, r.s], [rail.b, rail.len - r.s]] as const) {
      const J = net.joints[j];
      if (d < 12 && J.plus.length === 1 && J.minus.length === 1) { joint = j; p = J.p; }
    }
    if (joint === undefined) {
      if (rail.len < 24) return null;
      s = Math.max(12, Math.min(rail.len - 12, s)); p = arcsAt(rail.arcs, s);
    }
    const right = -Math.sin(p.a) * (x - p.x) + Math.cos(p.a) * (y - p.y) >= 0;
    return { rail, s, joint, dir: right ? 1 : -1, p };
  }
  private signalClick(x: number, y: number, kind: 'block' | 'path') {
    const { set } = useRail.getState(), h = this.hit(x, y), d = newDraft();
    if (h?.k === 'signal') { const s = d.signals.get(h.id)!; d.signals.set(s.id, { ...s, kind }); commitDraft(d); set({ sel: { k: 'signal', id: s.id }, msg: null }); return; }
    const w = this.signalSpot(x, y);
    if (!w) { set({ msg: { text: t('rlNoSpot'), bad: true } }); return; }
    const at = w.joint !== undefined ? railWorld(doc).net.joints[w.joint].ref : d.split(w.rail.id, w.s, true)!.joint;
    const old = [...d.signals.values()].find((s) => s.at === at && s.dir === w.dir);
    const id = old?.id ?? `sig${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    d.signals.set(id, { id, type: 'rsignal', v: 0, at, dir: w.dir, kind });
    commitDraft(d);
    set({ sel: { k: 'signal', id }, msg: null });
  }

  /* ───────────── Zeichnen ───────────── */

  private draw() {
    const { g, cam, w, h } = this, dpr = this.el.width / (w || 1), z = cam.z, ui = useRail.getState(), W = railWorld(doc), sim = railRun.frame();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#111316'; g.fillRect(0, 0, w, h);
    this.background(ui.bg);
    g.setTransform(dpr * z, 0, 0, dpr * z, -cam.x * z * dpr, -cam.y * z * dpr);
    const view = { x0: cam.x - 40, y0: cam.y - 40, x1: cam.x + w / z + 40, y1: cam.y + h / z + 40 };
    const seen = (b: { x0: number; y0: number; x1: number; y1: number }) => b.x1 > view.x0 && b.x0 < view.x1 && b.y1 > view.y0 && b.y0 < view.y1;
    const moving = this.drag?.k === 'factory' ? this.drag : null;
    for (const p of W.placed.values()) if (seen(p.box)) this.factory(p, ui.sel?.id === p.f.id, moving?.id === p.f.id ? moving : null);
    this.rails(W, ui, view);
    for (const p of W.halts.values()) this.halt(p, W);
    if (ui.tool === 'track' || ui.tool === 'erase' || z > 0.9) this.joints(W, ui.tool === 'track');
    this.signals(W, ui.sel?.k === 'signal' ? ui.sel.id : null, !!sim);
    if (sim) {
      for (const tr of sim.trains) if (tr.state !== 'enter') this.train(tr, ui.sel?.id === tr.id, view);
      for (const c of sim.crashes) this.mark(c.x, c.y, '#ef5b4c', '✕');
    }
    if (this.issues.rev !== doc.rev) this.issues = { rev: doc.rev, at: checkRails(W.net, W.runs).filter((i) => i.at).map((i) => ({ x: i.at!.x, y: i.at!.y, err: i.err })) };
    for (const i of this.issues.at) this.mark(i.x, i.y, i.err ? '#ef5b4c' : '#f2c14e', '!');
    if (this.mouse && ui.tool === 'track') this.preview();
    if (this.mouse && (ui.tool === 'block' || ui.tool === 'path') && this.hover?.k !== 'signal') { const s = this.signalSpot(this.mouse.x, this.mouse.y); if (s) { g.globalAlpha = 0.65; this.signal(s.p, s.dir, ui.tool, '#dfe3e8', true); g.globalAlpha = 1; } }
    this.labels(W);
  }

  private background(bg: 'grid' | 'map') {
    const { g, cam, w, h } = this, z = cam.z;
    if (bg === 'map') {
      if (!mapImg) { mapImg = new Image(); mapImg.onload = () => this.invalidate(); mapImg.onerror = () => { mapImg = null; useRail.getState().set({ bg: 'grid', msg: { text: t('rlMapMissing'), bad: true } }); }; mapImg.src = `${import.meta.env.BASE_URL}map.webp`; }
      if (mapImg.complete && mapImg.naturalWidth) {
        g.imageSmoothingQuality = 'high';
        g.drawImage(mapImg, (MAP.x0 - cam.x) * z, (MAP.y0 - cam.y) * z, (MAP.x1 - MAP.x0) * z, (MAP.y1 - MAP.y0) * z);
        // Abdunkeln, damit Gleise und Signale lesbar bleiben
        g.fillStyle = 'rgba(12,14,16,.45)'; g.fillRect(0, 0, w, h);
      }
    }
    // Raster: Fundamente (8 m), 100 m und 1 km, je nach Zoom
    for (const [step, min, col] of [[8, 0.9, 'rgba(255,255,255,.045)'], [100, 0.07, 'rgba(255,255,255,.07)'], [1000, 0, 'rgba(255,255,255,.17)']] as const) {
      if (z < min) continue;
      g.strokeStyle = col; g.lineWidth = 1; g.beginPath();
      for (let x = Math.ceil(cam.x / step) * step; x < cam.x + w / z; x += step) { const p = Math.round((x - cam.x) * z) + 0.5; g.moveTo(p, 0); g.lineTo(p, h); }
      for (let y = Math.ceil(cam.y / step) * step; y < cam.y + h / z; y += step) { const p = Math.round((y - cam.y) * z) + 0.5; g.moveTo(0, p); g.lineTo(w, p); }
      g.stroke();
    }
    // Maßstab
    const m = [10, 20, 50, 100, 200, 500, 1000, 2000].find((v) => v * z >= 70) || 5000;
    g.fillStyle = 'rgba(14,16,18,.8)'; g.fillRect(12, h - 32, m * z + 16, 22);
    g.strokeStyle = '#c9ccd1'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(20, h - 20); g.lineTo(20, h - 15); g.lineTo(20 + m * z, h - 15); g.lineTo(20 + m * z, h - 20); g.stroke();
    g.fillStyle = '#c9ccd1'; g.font = '600 11px Barlow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillText(fmtDist(m), 20 + (m * z) / 2, h - 18);
  }

  private factory(p: Placed, sel: boolean, mv: { dx: number; dy: number } | null) {
    const { g } = this, z = this.cam.z, b = p.box;
    g.save();
    if (mv) g.translate(mv.dx, mv.dy);
    g.fillStyle = sel || mv ? 'rgba(245,160,40,.1)' : 'rgba(30,34,39,.72)'; g.strokeStyle = sel || mv ? '#f5a028' : '#4a525b'; g.lineWidth = (sel ? 2 : 1.2) / z;
    g.fillRect(b.x0 - 4, b.y0 - 4, b.x1 - b.x0 + 8, b.y1 - b.y0 + 8); g.strokeRect(b.x0 - 4, b.y0 - 4, b.x1 - b.x0 + 8, b.y1 - b.y0 + 8);
    // Gebäude der Fabrik als Grundriss
    const nodes = doc.nodes(p.f.id);
    if (z > 0.25 && nodes.size < 4000) {
      g.fillStyle = '#333a43'; g.beginPath();
      for (const n of nodes.values()) { if (n.kind === 'note' || isTrainPart(n)) continue; const q = nodeRect(p, n); g.rect(q.x0, q.y0, q.x1 - q.x0, q.y1 - q.y0); }
      g.fill();
    }
    if (mv) for (const h of railWorld(doc).halts.values()) if (h.factoryId === p.f.id) for (const q of h.parts) { g.fillStyle = 'rgba(245,160,40,.3)'; g.fillRect(q.box.x0, q.box.y0, q.box.x1 - q.box.x0, q.box.y1 - q.box.y0); }
    g.restore();
  }

  private halt(h: Halt, W: RailWorld) {
    const { g } = this, z = this.cam.z;
    for (const { node: n, box: b, idx } of h.parts) {
      const plat = n.building === FREIGHT_PLATFORM || n.building === FLUID_PLATFORM, load = modeOf(n) === 'load';
      g.fillStyle = n.building === TRAIN_STATION ? '#55606d' : plat ? (load ? '#3f5a48' : '#3d5068') : '#2c3239';
      g.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = Math.min(0.6, 1 / z); g.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      if (plat && z > 0.7) {
        const [ox, oy] = [-Math.sin(h.inP.a) * 11, Math.cos(h.inP.a) * 11], cx = (b.x0 + b.x1) / 2 + ox, cy = (b.y0 + b.y1) / 2 + oy;
        g.fillStyle = '#e8eaed'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 6px "Barlow Condensed", sans-serif'; g.fillText(`P${idx} ${load ? '⬆' : '⬇'}`, cx, cy);
      }
    }
    // Gleis im Bahnhof mit Fahrtrichtung
    const rail = W.net.rails[W.net.stationRail.get(h.id)!];
    this.track(rail.arcs, '#aeb6c0', z);
    g.fillStyle = '#f5a028';
    const s = Math.max(5, (z < 0.3 ? 4.5 : 7) / z), p = arcAt(rail.arcs[0], rail.len - 8);
    g.save(); g.translate(p.x, p.y); g.rotate(p.a); g.beginPath(); g.moveTo(-s, -s * 0.8); g.lineTo(s, 0); g.lineTo(-s, s * 0.8); g.closePath(); g.fill(); g.restore();
  }

  private trace(arcs: Arc[]) {
    const { g } = this;
    g.beginPath(); g.moveTo(arcs[0].x, arcs[0].y);
    for (const c of arcs) {
      if (Math.abs(c.k) < 1e-6) { const e = arcAt(c, c.len); g.lineTo(e.x, e.y); continue; }
      const r = 1 / c.k, cx = c.x - Math.sin(c.a) * r, cy = c.y + Math.cos(c.a) * r, a0 = c.k > 0 ? c.a - Math.PI / 2 : c.a + Math.PI / 2;
      g.arc(cx, cy, Math.abs(r), a0, a0 + c.k * c.len, c.k < 0);
    }
  }
  private track(arcs: Arc[], col: string, z: number, wide = 0) {
    const { g } = this;
    g.lineCap = 'butt'; g.lineJoin = 'round';
    if (z < 1.2) { this.trace(arcs); g.strokeStyle = 'rgba(8,9,11,.85)'; g.lineWidth = Math.max(6, 5 / z) + wide; g.stroke(); g.strokeStyle = col; g.lineWidth = Math.max(2.6, 2.4 / z) + wide; g.stroke(); return; }
    // Nah: Schwellen und zwei Schienen
    this.trace(arcs); g.strokeStyle = 'rgba(16,18,21,.9)'; g.lineWidth = 6; g.stroke();
    g.setLineDash([0.8, 1.6]); g.strokeStyle = '#4b4238'; g.lineWidth = 5; g.stroke(); g.setLineDash([]);
    g.strokeStyle = col; g.lineWidth = 3.9 + wide; g.stroke(); g.strokeStyle = '#17191c'; g.lineWidth = 3; g.stroke();
  }

  private rails(W: RailWorld, ui: ReturnType<typeof useRail.getState>, view: { x0: number; y0: number; x1: number; y1: number }) {
    const z = this.cam.z, routeId = useUI.getState().routeId, run = W.runs.find((r) => r.route.id === routeId), on = new Set(run?.legs.flatMap((l) => l?.map((s) => s.rail) || []));
    W.net.rails.forEach((r, i) => {
      if (r.station) return;
      const a = r.arcs[0], e = arcsAt(r.arcs, r.len), m = r.len;
      if (Math.max(a.x, e.x) + m < view.x0 || Math.min(a.x, e.x) - m > view.x1 || Math.max(a.y, e.y) + m < view.y0 || Math.min(a.y, e.y) - m > view.y1) return;
      const hot = ui.sel?.k === 'rail' && ui.sel.id === r.id, over = this.hover?.k === 'rail' && this.hover.id === r.id;
      this.track(r.arcs, hot ? '#f5a028' : ui.blocks ? `hsl(${(r.block * 137.5) % 360},65%,62%)` : on.has(i) ? run!.route.color : over ? '#dfe5ec' : '#97a1ad', z, hot ? 1 : 0);
    });
  }

  private joints(W: RailWorld, open: boolean) {
    const { g } = this, z = this.cam.z, sel = useRail.getState().sel, mv = this.drag?.k === 'joint' ? this.drag : null;
    for (const j of W.net.joints) {
      const end = !j.plus.length || !j.minus.length, st = j.ref.startsWith('s:');
      if (st && !(open && end)) continue;
      const d = mv?.id === j.ref ? mv : { dx: 0, dy: 0 };
      g.beginPath(); g.arc(j.p.x + d.dx, j.p.y + d.dy, end && open ? Math.max(3, 5 / z) : Math.max(1.1, 2.6 / z), 0, 7);
      g.fillStyle = sel?.id === j.ref ? '#f5a028' : end ? '#5cc97b' : '#d9dee4'; g.fill(); g.strokeStyle = '#0b0d0f'; g.lineWidth = 1 / z; g.stroke();
    }
  }

  private signals(W: RailWorld, sel: string | null, live: boolean) {
    W.net.joints.forEach((j, i) => { for (const m of [1, -1] as const) { const s = j.sig[m]; if (s) this.signal(j.p, m, s.kind, live ? (railRun.sim!.signalGreen(i, m) ? '#4ade80' : '#ef4444') : s.kind === 'block' ? '#4fa3e0' : '#f2c14e', sel === s.id); } });
  }
  /** Blocksignal rund, Pfadsignal als Raute; der Strich zeigt in Fahrtrichtung */
  private signal(at: Pose, dir: 1 | -1, kind: 'block' | 'path', col: string, sel: boolean) {
    const { g } = this, z = this.cam.z, p = signalPos(at, dir, z), r = Math.max(1.9, Math.min(6, 6 * Math.max(0.5, Math.min(1, z * 2.4))) / z);
    g.save(); g.translate(p.x, p.y); g.rotate(p.a);
    g.beginPath(); g.moveTo(0, 0); g.lineTo(r * 2.1, 0); g.strokeStyle = '#0b0d0f'; g.lineWidth = r * 0.9; g.stroke(); g.strokeStyle = col; g.lineWidth = r * 0.45; g.stroke();
    g.beginPath(); if (kind === 'block') g.arc(0, 0, r, 0, 7); else { g.moveTo(r * 1.3, 0); g.lineTo(0, r * 1.3); g.lineTo(-r * 1.3, 0); g.lineTo(0, -r * 1.3); g.closePath(); }
    g.fillStyle = col; g.fill(); g.strokeStyle = sel ? '#fff' : '#0b0d0f'; g.lineWidth = r * (sel ? 0.5 : 0.35); g.stroke();
    g.restore();
  }

  private train(tr: SimTrain, sel: boolean, view: { x0: number; y0: number; x1: number; y1: number }) {
    const { g } = this, z = this.cam.z, sim = railRun.sim!, head = sim.pose(tr);
    if (head.x < view.x0 - tr.len || head.x > view.x1 + tr.len || head.y < view.y0 - tr.len || head.y > view.y1 + tr.len) return;
    // Weit weg wären die Wagen nur Striche: ein Punkt in der Farbe der Route
    if (z * 16 < 4) { g.beginPath(); g.arc(head.x, head.y, (sel ? 7 : 5.5) / z, 0, 7); g.fillStyle = tr.state === 'crash' ? '#ef5b4c' : tr.route.color; g.fill(); g.strokeStyle = sel ? '#fff' : '#0b0d0f'; g.lineWidth = 2 / z; g.stroke(); return; }
    const locos = Math.max(1, tr.route.locos ?? 1), n = Math.round(tr.len / 16), wd = Math.max(TRAIN_W, 7 / z);
    const slots = cargoCars(tr, n - locos);
    for (let k = n - 1; k >= 0; k--) {
      const a = sim.pose(tr, k * 16 + 1), b = sim.pose(tr, k * 16 + 15), it = k >= locos ? slots[k - locos] : undefined;
      g.save(); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2); g.rotate(Math.atan2(a.y - b.y, a.x - b.x));
      g.fillStyle = tr.state === 'crash' ? '#ef5b4c' : k < locos ? tr.route.color : it ? itemColor(it) : '#565f6a';
      g.strokeStyle = sel ? '#fff' : '#0b0d0f'; g.lineWidth = Math.max(0.6, (sel ? 2 : 1) / z);
      g.beginPath(); if (k === 0) { g.moveTo(-7, -wd / 2); g.lineTo(3, -wd / 2); g.lineTo(8, 0); g.lineTo(3, wd / 2); g.lineTo(-7, wd / 2); g.closePath(); } else g.rect(-7, -wd / 2, 14, wd);
      g.fill(); g.stroke();
      g.restore();
      const im = it && z * 16 > 12 ? iconImg(it) : undefined;
      if (im) { const s = Math.min(13, Math.max(8, 14 / z)); g.drawImage(im, (a.x + b.x) / 2 - s / 2, (a.y + b.y) / 2 - s / 2, s, s); }
    }
  }

  private mark(x: number, y: number, col: string, ch: string) {
    const { g } = this, z = this.cam.z, r = 8 / z;
    g.beginPath(); g.arc(x, y - r * 2, r, 0, 7); g.fillStyle = col; g.fill(); g.strokeStyle = '#0b0d0f'; g.lineWidth = 1.5 / z; g.stroke();
    g.fillStyle = '#0b0d0f'; g.font = `700 ${12 / z}px Barlow, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, x, y - r * 2 + 0.6 / z);
  }

  private preview() {
    const { g } = this, z = this.cam.z, b = this.anchor(this.mouse!.x, this.mouse!.y);
    g.beginPath(); g.arc(b.x, b.y, 6 / z, 0, 7); g.strokeStyle = b.k === 'free' ? '#8c929a' : '#5cc97b'; g.lineWidth = 2 / z; g.stroke();
    const from = this.origin();
    if (!from) return;
    g.beginPath(); g.arc(from.x, from.y, 7 / z, 0, 7); g.fillStyle = '#f5a028'; g.fill(); g.strokeStyle = '#0b0d0f'; g.lineWidth = 2 / z; g.stroke();
    const w = this.trackPath(newDraft(), from, b);
    if (!w) return;
    this.trace(w.arcs); g.strokeStyle = '#f5a028'; g.lineWidth = Math.max(3, 3 / z); g.setLineDash([10 / z, 6 / z]); g.stroke(); g.setLineDash([]);
    const m = arcsAt(w.arcs, arcsLen(w.arcs) / 2);
    this.tag(m.x, m.y, fmtDist(arcsLen(w.arcs)), '#f5a028');
  }

  private tagWidth(text: string) { this.g.font = TAG_FONT; return this.g.measureText(text).width + 12; }
  private tag(x: number, y: number, text: string, col: string, sub?: string) {
    const { g } = this, z = this.cam.z;
    g.save(); g.translate(x, y); g.scale(1 / z, 1 / z);
    g.font = TAG_FONT;
    const w = Math.max(g.measureText(text).width, sub ? g.measureText(sub).width : 0) + 12, h = sub ? 34 : 20;
    g.fillStyle = 'rgba(11,13,15,.88)'; g.fillRect(-w / 2, -h / 2, w, h); g.strokeStyle = col; g.lineWidth = 1; g.strokeRect(-w / 2, -h / 2, w, h);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ebe8e1'; g.fillText(text, 0, sub ? -7 : 1);
    if (sub) { g.fillStyle = '#8c929a'; g.fillText(sub, 0, 9); }
    g.restore();
  }

  private labels(W: RailWorld) {
    const { cam } = this, z = cam.z, mv = this.drag?.k === 'factory' ? this.drag : null, sel = useRail.getState().sel, sim = railRun.sim;
    if (z > 0.8) for (const h of W.halts.values()) { const s = h.parts.find((q) => q.node === h.node)!.box; // Links vom Gleis: rechts stehen die Signale
      const a = h.inP.a, o = 21 / z; this.tag((s.x0 + s.x1) / 2 + Math.sin(a) * o, (s.y0 + s.y1) / 2 - Math.cos(a) * o, h.node.label || t('rlStation'), '#6b7580'); }
    this.tags = [];
    for (const p of W.placed.values()) {
      const d = mv?.id === p.f.id ? mv : { dx: 0, dy: 0 }, y = p.box.y0 + d.dy - 18 / z, half = this.tagWidth(p.f.name) / 2 / z;
      const x0 = p.box.x0 + d.dx, x1 = p.box.x1 + d.dx;
      // Am Rand rückt das Schild ins Bild, solange die Fabrik selbst zu sehen ist
      let x = (x0 + x1) / 2;
      if (x1 > cam.x && x0 < cam.x + this.w / z) x = Math.max(cam.x + half + 4 / z, Math.min(cam.x + this.w / z - half - 4 / z, x));
      this.tags.push({ id: p.f.id, x0: x - half, x1: x + half, y0: y - 12 / z, y1: y + 12 / z });
      this.tag(x, y, p.f.name, sel?.id === p.f.id ? '#f5a028' : '#4a525b', mv?.id === p.f.id ? `X ${Math.round(p.x + d.dx)} · Y ${Math.round(p.y + d.dy)}` : undefined);
    }
    if (sim && sel?.k === 'train') { const tr = sim.trains.find((q) => q.id === sel.id); if (tr && tr.state !== 'enter') { const p = sim.pose(tr); this.tag(p.x, p.y - 22 / z, `${tr.route.name} ${tr.no}`, tr.route.color, `${Math.round(tr.v * 3.6)} km/h`); } }
  }
}

function nodeRect(p: Placed, n: NodeEntity) { const [w, h] = footprint(n); return boxToWorld(p, { x0: n.x, y0: n.y, x1: n.x + w, y1: n.y + h }); }

/** Signale stehen rechts neben dem Gleis; weit herausgezoomt rücken sie so weit ab, dass man sie noch trennen kann */
function signalPos(p: Pose, dir: 1 | -1, z: number): Pose {
  const a = dir > 0 ? p.a : p.a + Math.PI, off = Math.max(5.5, Math.min(24, 8 / z));
  return { x: p.x - Math.sin(a) * off, y: p.y + Math.cos(a) * off, a };
}

/** Welches Gut auf welchem Wagen gezeigt wird: nach Menge verteilt, volle Wagen zuerst */
function cargoCars(tr: SimTrain, cars: number): (string | undefined)[] {
  const list = Object.entries(tr.cargo).filter(([, v]) => v >= 1).sort((a, b) => b[1] - a[1]), out: (string | undefined)[] = new Array(cars).fill(undefined);
  const sum = list.reduce((s, [, v]) => s + v, 0);
  if (!sum) return out;
  let k = 0;
  list.forEach(([it, v], i) => { const n = Math.max(1, Math.round((v / sum) * cars)); for (let q = 0; q < n && k < cars - (list.length - 1 - i); q++) out[k++] = it; });
  return out;
}
