import type { RouteEntity } from '../../model/types';
import { uid } from '../../model/types';
import { RailDraft, RailNet, VEHICLE_LEN, runRoutes, trainLength, type RouteRun, type Step } from './net';
import { MIN_RADIUS } from './geo';

/**
 * Signale automatisch setzen und prüfen, nach den Regeln des Spiels:
 * - Blocksignal: der Block dahinter ist frei oder rot. Pfadsignal: reserviert den Weg bis zum nächsten Blocksignal,
 *   Züge auf getrennten Wegen dürfen gleichzeitig durch.
 * - Vor Weichen, Kreuzungen und eingleisigen Abschnitten mit Gegenverkehr stehen Pfadsignale, dahinter ein Blocksignal,
 *   sobald ein ganzer Zug Platz hat. Ist weniger Platz, folgt gleich das nächste Pfadsignal (Kette).
 * - Vor Bahnhöfen stehen Blocksignale, denn ein Pfad-Block darf keinen Bahnhof enthalten.
 */

/** Abstand eines Signals zu Weiche, Kreuzung oder Bahnhof: im Spiel mindestens 12 m Gleis dazwischen */
const OFFSET = 9;
const EXPAND = 3;
/** Luft hinter dem letzten Wagen */
const SLACK = 8;
export const DEFAULT_SPACING = 300;

export interface SignalOptions { spacing?: number; /** Länge des längsten Zugs; fehlt = aus den Routen */ trainLen?: number }
export interface SignalResult { block: number; path: number; /** Gleise ohne Zugverkehr (keine Route fährt darüber) */ unused: number }

/** Längster Zug auf den Routen; ohne Routen eine Lok mit 4 Wagen */
export const longestTrain = (routes: RouteEntity[]) => {
  const ts = routes.filter((r) => r.vehicle === 'train' && r.stops.length > 1);
  return ts.length ? Math.max(...ts.map(trainLength)) : 5 * VEHICLE_LEN;
};

/** Wege, für die signalisiert wird: alle Zugrouten; gibt es keine, von jedem Bahnhof zu jedem erreichbaren */
export function trafficLegs(net: RailNet, routes: RouteEntity[]): { legs: { from: string; steps: Step[] }[]; byRoute: boolean } {
  const out: { from: string; steps: Step[] }[] = [];
  for (const run of runRoutes(net, routes, true)) run.legs.forEach((l, i) => { if (l) out.push({ from: run.stops[i], steps: l }); });
  if (out.length) return { legs: out, byRoute: true };
  for (const a of net.stationRail.keys()) for (const b of net.stationRail.keys()) if (a !== b) { const p = net.path(a, b, true); if (p) out.push({ from: a, steps: p }); }
  return { legs: out, byRoute: false };
}

interface Item { a: number; b: number; k: 'station' | 'zone' }

/** Ersetzt alle Signale im Entwurf */
export function autoSignals(d: RailDraft, routes: RouteEntity[], opt: SignalOptions = {}): SignalResult {
  d.signals.clear();
  d.mergeCuts();
  const net = new RailNet(d);
  const { legs } = trafficLegs(net, routes);
  const need = (opt.trainLen ?? longestTrain(routes)) + SLACK;
  // Viele Züge auf kurzer Strecke brauchen kürzere Blöcke, sonst stehen sie sich gegenseitig im Weg
  const trains = routes.reduce((n, r) => n + (r.vehicle === 'train' ? Math.max(0, r.count) : 0), 0);
  const total = new Set(legs.flatMap((l) => l.steps.map((s) => s.rail))), length = [...total].reduce((l, i) => l + net.rails[i].len, 0);
  const spacing = Math.max(Math.min(opt.spacing ?? DEFAULT_SPACING, length / Math.max(1, trains * 3)), need);

  // Welche Gleise werden in welcher Richtung befahren?
  const use = net.rails.map(() => 0);
  const mark = (steps: Step[]) => { for (const s of steps) use[s.rail] |= s.dir > 0 ? 1 : 2; };
  for (const l of legs) mark(l.steps);
  const unused = net.rails.filter((r, i) => !r.station && !use[i]).length;
  // Gleise ohne Route, die trotzdem durchgehen (z. B. eine Umfahrung für später): mitsignalisieren, sonst verbinden sie
  // die Blöcke an ihren beiden Enden. Richtung so, dass kein Gegenverkehr entsteht.
  net.rails.forEach((r, i) => {
    if (r.station || use[i]) return;
    for (const dir of [1, -1] as const) {
      const on = net.toStation({ rail: i, dir }, 1), back = net.toStation({ rail: i, dir: -dir as 1 | -1 }, -1);
      if (!on || !back) continue;
      const steps = [...back.slice(1).reverse().map((s): Step => ({ rail: s.rail, dir: -s.dir as 1 | -1 })), ...on];
      if (steps.some((s) => !net.rails[s.rail].station && use[s.rail] & (s.dir > 0 ? 2 : 1))) continue;
      legs.push({ from: net.rails[steps[0].rail].station!, steps: steps.slice(1) });
      mark(steps);
      return;
    }
  });
  const conflict = net.rails.map((r, i) => {
    if (!use[i] || r.station) return [];
    if (use[i] === 3) return [[0, r.len]];
    const out: [number, number][] = [];
    for (const n of net.near[i]) {
      if (!use[n.other] || net.rails[n.other].station) continue;
      const last = out[out.length - 1];
      if (last && n.s - last[1] <= EXPAND * 2) last[1] = n.s; else out.push([n.s, n.s]);
    }
    return out;
  });

  const want = new Map<string, { rail: number; s: number; dir: 1 | -1; kind: 'block' | 'path' }>();
  for (const leg of legs) {
    const steps: Step[] = [{ rail: net.stationRail.get(leg.from)!, dir: 1 }, ...leg.steps];
    const start: number[] = [];
    let pos = 0;
    const raw: Item[] = [];
    for (const st of steps) {
      const r = net.rails[st.rail];
      start.push(pos);
      if (r.station) raw.push({ a: pos, b: pos + r.len, k: 'station' });
      const zs = conflict[st.rail].map(([x, y]) => (st.dir > 0 ? [x, y] : [r.len - y, r.len - x]));
      for (const [x, y] of st.dir > 0 ? zs : zs.reverse()) raw.push({ a: pos + x - EXPAND, b: pos + y + EXPAND, k: 'zone' });
      pos += r.len;
    }
    // Zusammenhängende Stellen verbinden
    const items: Item[] = [];
    for (const it of raw) {
      const last = items[items.length - 1];
      if (last && last.k === 'zone' && it.k === 'zone' && it.a <= last.b + 0.01) last.b = Math.max(last.b, it.b); else items.push({ ...it });
    }
    const put = (p: number, kind: 'block' | 'path') => {
      let i = start.length - 1;
      while (i > 0 && start[i] > p) i--;
      const st = steps[i], r = net.rails[st.rail];
      if (r.station) return;
      const s = st.dir > 0 ? p - start[i] : r.len - (p - start[i]);
      const key = `${st.rail}|${st.dir}|${Math.round(s / 3)}`;
      const near = [0, -1, 1].map((o) => want.get(`${st.rail}|${st.dir}|${Math.round(s / 3) + o}`)).find(Boolean);
      if (!near) want.set(key, { rail: st.rail, s, dir: st.dir, kind });
      else if (kind === 'path') near.kind = 'path';
    };
    for (let i = 1; i < items.length; i++) {
      const A = items[i - 1], B = items[i], g = B.a - A.b;
      if (g < 6) continue; // kein Platz: gehört zusammen (die Prüfung meldet es, falls ein Bahnhof betroffen ist)
      const off = Math.min(OFFSET, g / 2), first = A.b + off, last = B.a - off;
      const roomy = g >= need + 2 * OFFSET;
      if (!roomy) {
        // Kein ganzer Zug passt dazwischen: nur ein Signal
        if (B.k === 'zone') put(A.k === 'station' ? first : last, 'path');
        else put(first, 'block');
        continue;
      }
      put(first, 'block');
      const n = Math.max(1, Math.floor((last - first) / spacing));
      for (let k = 1; k < n; k++) put(first + ((last - first) * k) / n, 'block');
      put(last, B.k === 'zone' ? 'path' : 'block');
    }
  }

  // Signale setzen: vorhandenen Stoß nehmen, wenn er dicht dabei liegt, sonst Gleis teilen
  const byRail = new Map<number, { s: number; dir: 1 | -1; kind: 'block' | 'path' }[]>();
  for (const w of want.values()) (byRail.get(w.rail) || byRail.set(w.rail, []).get(w.rail)!).push(w);
  const res: SignalResult = { block: 0, path: 0, unused };
  const done = new Set<string>();
  const sign = (at: string, dir: 1 | -1, kind: 'block' | 'path') => {
    if (done.has(at + dir)) return;
    done.add(at + dir);
    const id = uid();
    d.signals.set(id, { id, type: 'rsignal', v: 0, at, dir, kind });
    res[kind]++;
  };
  for (const [ri, list] of byRail) {
    const r = net.rails[ri];
    const linear = (j: number) => net.joints[j].plus.length === 1 && net.joints[j].minus.length === 1 && !net.joints[j].ref.startsWith('s:');
    let id = r.id;
    // Von hinten nach vorne teilen, damit die Abstände vorne gültig bleiben
    for (const w of list.sort((x, y) => y.s - x.s)) {
      if (w.s < 2 && linear(r.a)) { sign(net.joints[r.a].ref, (r.sa * w.dir) as 1 | -1, w.kind); continue; }
      if (r.len - w.s < 2 && linear(r.b)) { sign(net.joints[r.b].ref, (-r.sb * w.dir) as 1 | -1, w.kind); continue; }
      const cut = d.split(id, w.s, true);
      if (!cut) continue;
      id = cut.first;
      sign(cut.joint, w.dir, w.kind);
    }
  }
  repair(d);
  res.block = res.path = 0;
  for (const s of d.signals.values()) res[s.kind]++;
  return res;
}

/**
 * Wo viele Gleise dicht beieinander liegen, können sich Blöcke um ein Signal herum berühren. So ein Signal trennt nichts
 * und bliebe im Spiel rot: weglassen. Führen danach beide Arten in denselben Block, werden Pfadsignale daraus.
 */
function repair(d: RailDraft) {
  for (let k = 0; k < 6; k++) {
    const net = new RailNet(d), kinds = new Map<number, Set<string>>(), stations = new Set(net.rails.filter((r) => r.station).map((r) => r.block));
    const into: { id: string; block: number }[] = [];
    let changed = false;
    for (const j of net.joints) for (const m of [1, -1] as const) {
      const s = j.sig[m];
      if (!s) continue;
      const a = net.rails[(m > 0 ? j.minus : j.plus)[0]]?.block, b = net.rails[(m > 0 ? j.plus : j.minus)[0]]?.block;
      if (a === b) { d.signals.delete(s.id); changed = true; } else if (b !== undefined) { into.push({ id: s.id, block: b }); (kinds.get(b) || kinds.set(b, new Set()).get(b)!).add(s.kind); }
    }
    if (!changed) for (const x of into) {
      const s = d.signals.get(x.id)!;
      const kind = stations.has(x.block) ? 'block' : 'path';
      if (s.kind === kind || (kinds.get(x.block)!.size < 2 && (kind === 'path' || s.kind === 'block'))) continue;
      d.signals.set(s.id, { ...s, kind }); changed = true;
    }
    if (!changed) return;
  }
}

/* ───────────── Prüfung ───────────── */

export type RailIssueKind =
  | 'broken' | 'noPath' | 'tight' | 'deadEnd' | 'selfLoop' | 'mixed' | 'pathStation' | 'noExit' | 'noSignals' | 'longTrain' | 'shortBlock';
export interface RailIssue { kind: RailIssueKind; /** Fehler (Züge fahren nicht oder stoßen zusammen) oder Hinweis */ err: boolean; at?: { x: number; y: number }; name?: string; a?: string; b?: string; n?: number }

export function checkRails(net: RailNet, runs: RouteRun[]): RailIssue[] {
  const out: RailIssue[] = [];
  if (net.broken) out.push({ kind: 'broken', err: false, n: net.broken });
  for (const run of runs) run.legs.forEach((l, i) => {
    if (!l) out.push({ kind: 'noPath', err: true, name: run.route.name, a: run.stops[i], b: run.stops[(i + 1) % run.stops.length], at: net.src.halts.get(run.stops[i])?.outP });
  });
  net.rails.forEach((r, i) => { if (r.r < MIN_RADIUS - 0.05) out.push({ kind: 'tight', err: true, n: r.r, at: net.poseAt(i, r.len / 2) }); });

  // Je Block: welche Signale führen hinein, welche hinaus?
  const entry = new Map<number, { path: number; block: number; at: { x: number; y: number } }>(), exits = new Set<number>(), stations = new Set<number>();
  for (const r of net.rails) if (r.station) stations.add(r.block);
  for (const j of net.joints) for (const m of [1, -1] as const) {
    const s = j.sig[m];
    if (!s) continue;
    const into = (m > 0 ? j.plus : j.minus)[0], from = (m > 0 ? j.minus : j.plus)[0];
    if (into === undefined || from === undefined) { out.push({ kind: 'deadEnd', err: true, at: j.p }); continue; }
    const B = net.rails[into].block, A = net.rails[from].block;
    if (A === B) { out.push({ kind: 'selfLoop', err: true, at: j.p }); continue; }
    const e = entry.get(B) || { path: 0, block: 0, at: j.p };
    e[s.kind]++; if (s.kind === 'path') e.at = j.p;
    entry.set(B, e); exits.add(A);
  }
  for (const [b, e] of entry) {
    if (e.path && e.block) out.push({ kind: 'mixed', err: true, at: e.at });
    if (e.path && stations.has(b)) out.push({ kind: 'pathStation', err: true, at: e.at });
    if (!exits.has(b)) out.push({ kind: 'noExit', err: e.path > 0, at: e.at });
  }

  const trains = runs.reduce((n, r) => n + (r.ok ? Math.max(0, r.route.count) : 0), 0);
  if (trains > 1 && !entry.size) out.push({ kind: 'noSignals', err: true, n: trains });
  for (const run of runs) {
    if (!run.ok) continue;
    const L = trainLength(run.route);
    const short = run.stops.map((s) => net.src.halts.get(s)!).find((h) => h.len + 0.1 < L);
    if (short) out.push({ kind: 'longTrain', err: false, name: run.route.name, a: short.id, at: short.inP, n: L - short.len });
    if (trains < 2) continue;
    // Hinter einem Pfad-Block muss der ganze Zug Platz haben, bevor das nächste Signal ihn halten kann
    const seen = new Set<string>();
    for (const leg of run.legs) {
      const marks: { pos: number; kind: 'block' | 'path' | 'station'; j: number }[] = [];
      let pos = 0;
      for (const st of leg!) {
        const r = net.rails[st.rail], back = net.exit({ rail: st.rail, dir: -st.dir as 1 | -1 });
        const sig = net.joints[back.j].sig[-back.m as 1 | -1];
        if (sig) marks.push({ pos, kind: sig.kind, j: back.j });
        pos += r.len;
        if (r.station) marks.push({ pos, kind: 'station', j: back.j });
      }
      for (let i = 1; i + 1 < marks.length; i++) {
        const free = marks[i + 1].pos - marks[i].pos, at = net.joints[marks[i].j];
        if (marks[i - 1].kind !== 'path' || marks[i].kind !== 'block' || free + 0.5 >= L || seen.has(at.ref)) continue;
        seen.add(at.ref);
        out.push({ kind: 'shortBlock', err: false, at: at.p, n: free, name: run.route.name });
      }
    }
  }
  return out;
}
