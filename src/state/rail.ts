import { create } from 'zustand';
import { doc } from '../model/doc';
import { uid, type FactoryEntity, type NodeEntity, type Op } from '../model/types';
import { t } from '../i18n';
import { EMPTY_PLATFORM, FREIGHT_PLATFORM, TRAIN_STATION } from '../game/transport';
import { worldFlow } from '../game/calc';
import { RailDraft, boxToWorld, localBox, obstacles, railWorld, type Placed } from '../game/rail/net';
import { autoTrack } from '../game/rail/plan';
import { autoSignals, DEFAULT_SPACING } from '../game/rail/signals';
import { RailSim } from '../game/rail/sim';
import { useUI } from './ui';

export type RailTool = 'select' | 'track' | 'block' | 'path' | 'erase';
export type RailSel = { k: 'factory' | 'rail' | 'signal' | 'joint' | 'train'; id: string } | null;
/** Abschnitt im Blatt am Handy */
export type RailTab = 'auto' | 'live' | 'net' | 'trains' | 'sel';
export interface RailOptions { mode: 'ring' | 'direct'; radius: number; bypass: 'auto' | 'on' | 'off'; keep: boolean; signals: boolean; spacing: number }

const store = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; } };
const DEFAULTS: RailOptions = { mode: 'ring', radius: 40, bypass: 'auto', keep: false, signals: true, spacing: DEFAULT_SPACING };

interface RailUI {
  tool: RailTool;
  sel: RailSel;
  bg: 'grid' | 'map';
  /** Gleise nach Blöcken einfärben */
  blocks: boolean;
  opt: RailOptions;
  live: 'off' | 'run' | 'pause';
  speed: number;
  msg: { text: string; bad?: boolean } | null;
  /** Gleisbau: der Anfang ist gesetzt, es fehlt der nächste Punkt */
  laying: boolean;
  tab: RailTab;
  set(p: Partial<RailUI>): void;
  setOpt(p: Partial<RailOptions>): void;
}

/** Zustand des Streckenplaners in diesem Browser (nicht im gemeinsamen Dokument) */
export const useRail = create<RailUI>((set) => ({
  tool: 'select', sel: null, blocks: false, live: 'off', speed: 5, msg: null, laying: false, tab: 'auto',
  bg: typeof localStorage !== 'undefined' && localStorage.getItem('sp.railBg') === 'grid' ? 'grid' : 'map',
  opt: typeof localStorage === 'undefined' ? DEFAULTS : store('sp.railOpt', DEFAULTS),
  set: (p) => { if (p.bg) localStorage.setItem('sp.railBg', p.bg); set(p); },
  setOpt: (p) => set((s) => { const opt = { ...s.opt, ...p }; localStorage.setItem('sp.railOpt', JSON.stringify(opt)); return { opt }; }),
}));

export const RAIL_SPEEDS = [1, 5, 20, 60];

/* ───────────── Laufende Simulation ───────────── */

class RailRun {
  sim: RailSim | null = null;
  private rev = -1;
  private last = 0;
  start() { this.sim = null; this.last = 0; this.build(); useRail.getState().set({ live: 'run', tool: 'select', msg: null }); }
  stop() { this.sim = null; useRail.getState().set({ live: 'off' }); }
  private build() {
    const w = railWorld(doc);
    this.rev = doc.rev;
    this.sim = new RailSim(w.net, w.runs, worldFlow(doc).routes);
  }
  /** Je Bild aufgerufen, solange der Streckenplan zu sehen ist. Nach einer Änderung am Plan beginnt der Ablauf neu. */
  frame(): RailSim | null {
    const { live, speed } = useRail.getState();
    if (live === 'off') return null;
    if (this.rev !== doc.rev || !this.sim) this.build();
    const now = performance.now();
    if (live === 'run' && this.last) this.sim!.run(Math.min(0.1, (now - this.last) / 1000) * speed);
    this.last = live === 'run' ? now : 0;
    return this.sim;
  }
}
export const railRun = new RailRun();
useUI.subscribe((s, p) => { if (s.world !== p.world) { railRun.stop(); useRail.getState().set({ sel: null, tool: 'select', msg: null }); } });

/* ───────────── Änderungen am Plan ───────────── */

/** Lage der gezeigten Fabriken festhalten, damit Verschieben im Gesamtplan die Gleise nicht mitnimmt */
function pinOps(placed: Map<string, Placed>): Op[] {
  return [...placed.values()].filter((p) => !p.fixed).map((p) => ({ t: 'put', e: { ...p.f, mx: p.x, my: p.y } as FactoryEntity }));
}

export const newDraft = () => new RailDraft(railWorld(doc).halts, doc);

/** Entwurf als einen Rückgängig-Schritt übernehmen */
export function commitDraft(d: RailDraft) {
  const ops: Op[] = pinOps(railWorld(doc).placed);
  const pairs = [[doc.rjoints, d.joints], [doc.rails, d.rails], [doc.rsignals, d.signals]] as const;
  for (const [old, now] of pairs) {
    for (const [id, e] of now) if (old.get(id) !== e) ops.push({ t: 'put', e });
    for (const id of old.keys()) if (!now.has(id)) ops.push({ t: 'del', id, v: 0 });
  }
  doc.commit(ops);
}

export const fmtDist = (m: number) => (m >= 1000 ? `${(m / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} km` : `${Math.round(m)} m`);

export function planTrack() {
  const { opt, set } = useRail.getState(), w = railWorld(doc), d = newDraft(), routes = doc.routes();
  if (w.halts.size < 2) { set({ msg: { text: t('rlNeedStations'), bad: true } }); return; }
  const r = autoTrack(d, routes, obstacles(doc, w.placed), { mode: opt.mode, radius: opt.radius, keep: opt.keep, bypass: opt.bypass === 'auto' ? undefined : opt.bypass === 'on' });
  const s = opt.signals ? autoSignals(d, routes, { spacing: opt.spacing }) : null;
  commitDraft(d);
  let text = t('rlPlanned').replace('{n}', String(r.stations)).replace('{l}', fmtDist(r.length));
  if (s) text += ' ' + t('rlSigned').replace('{b}', String(s.block)).replace('{p}', String(s.path));
  if (r.blocked) text += ' ' + t('rlBlocked');
  set({ msg: { text, bad: r.blocked > 0 }, sel: null, tool: 'select' });
}

export function planSignals() {
  const { opt, set } = useRail.getState(), d = newDraft();
  if (!d.rails.size) { set({ msg: { text: t('rlNoTrack'), bad: true } }); return; }
  const s = autoSignals(d, doc.routes(), { spacing: opt.spacing });
  commitDraft(d);
  set({ msg: { text: t('rlSigned').replace('{b}', String(s.block)).replace('{p}', String(s.path)) + (s.block + s.path ? '' : ' ' + t('rlNoTraffic')), bad: !(s.block + s.path) }, sel: null });
}

export function clearSignals() { const d = newDraft(); d.signals.clear(); d.mergeCuts(); commitDraft(d); useRail.getState().set({ sel: null, msg: null }); }
export function clearTrack() { const d = newDraft(); d.signals.clear(); d.rails.clear(); d.joints.clear(); commitDraft(d); useRail.getState().set({ sel: null, msg: null }); }

export function moveFactory(id: string, x: number, y: number) {
  const w = railWorld(doc);
  doc.commit([...pinOps(w.placed).filter((o) => o.t === 'put' && o.e.id !== id), { t: 'put', e: { ...w.placed.get(id)!.f, mx: x, my: y } as FactoryEntity }]);
}

/** Um 90° um die eigene Mitte drehen */
export function rotateFactory(id: string) {
  const p = railWorld(doc).placed.get(id);
  if (!p || doc.readOnly) return;
  const r = (p.r + 1) % 4, nb = boxToWorld({ x: 0, y: 0, r }, localBox(doc.nodes(id).values()));
  const x = Math.round(((p.box.x0 + p.box.x1) / 2 - (nb.x0 + nb.x1) / 2) / 8) * 8, y = Math.round(((p.box.y0 + p.box.y1) / 2 - (nb.y0 + nb.y1) / 2) / 8) * 8;
  doc.commit([{ t: 'put', e: { ...p.f, mx: x, my: y, mr: r } as FactoryEntity }]);
}

/** Neue Fabrik, die nur aus einem Bahnhof mit Plattformen besteht, zum Planen der Strecke vor der Fabrik */
export function addStation(x: number, y: number, platforms = 4) {
  const id = uid(), n = railWorld(doc).halts.size + 1;
  const base = { type: 'node', v: 0, factoryId: id, kind: 'station', clock: 1, sloops: 0, y: 0 } as const;
  const ops: Op[] = [{ t: 'put', e: { id, type: 'factory', v: 0, name: `${t('rlStation')} ${n}`, status: 'concept', order: doc.factories().length, mx: Math.round(x / 8) * 8, my: Math.round((y - 17) / 8) * 8 } as FactoryEntity }];
  ops.push({ t: 'put', e: { ...base, id: uid(), building: TRAIN_STATION, x: 0, label: `${t('rlStation')} ${n}` } as NodeEntity });
  for (let k = 1; k <= platforms; k++) ops.push({ t: 'put', e: { ...base, id: uid(), building: k === platforms && platforms > 4 ? EMPTY_PLATFORM : FREIGHT_PLATFORM, mode: 'load', x: -16 * k } as NodeEntity });
  doc.commit([...pinOps(railWorld(doc).placed), ...ops]);
  useRail.getState().set({ sel: { k: 'factory', id } });
}

/** Art oder Richtung eines Signals ändern; ein Signal, das dort schon in diese Richtung steht, wird ersetzt */
export function changeSignal(id: string, p: { kind?: 'block' | 'path'; dir?: 1 | -1 }) {
  const s = doc.rsignals.get(id), d = newDraft();
  if (!s || doc.readOnly) return;
  if (p.dir) for (const o of [...d.signals.values()]) if (o.id !== id && o.at === s.at && o.dir === p.dir) d.signals.delete(o.id);
  d.signals.set(id, { ...s, ...p });
  commitDraft(d);
}

export function deleteRailSel() {
  const { sel, set } = useRail.getState();
  if (!sel || doc.readOnly) return;
  const d = newDraft();
  if (sel.k === 'signal') { d.signals.delete(sel.id); d.mergeCuts(); } else if (sel.k === 'rail') d.removeRail(sel.id);
  else if (sel.k === 'joint') { const { plus, minus } = d.at(sel.id); for (const r of [...plus, ...minus]) d.removeRail(r.id); } else return;
  commitDraft(d);
  set({ sel: null });
}
