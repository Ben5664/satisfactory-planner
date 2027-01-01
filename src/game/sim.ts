import { BUILDINGS, ITEMS, PURITY, RECIPES, BELTS, PIPES, machinePower, shardsFor } from './data';
import { nodeBuilding, ports, portItem, isJunction, hasRules, mergePrio, splitWays, PRIO_MERGER, type PortDef } from './geometry';
import { valveLimit } from './valve';
import { DEPOT_BASE, type DepotSpec } from './depot';
import type { EdgeEntity, NodeEntity } from '../model/types';

/**
 * Durchsatz-Simulation einer Fabrik im eingeschwungenen Zustand.
 *
 * Jede Verbindung (Band/Rohr) hat ein Angebot (was oben herauskommen will), eine Aufnahme
 * (was unten angenommen wird) und eine Kapazität (Mk-Stufe). Der Fluss ist das Minimum.
 * Gebäude rechnen vorwärts ihre Angebote und rückwärts ihre Aufnahme aus (Rückstau).
 * Splitter verteilen gleichmäßig mit Überlauf, Merger nehmen gleichmäßig mit Rückstau auf –
 * wie im Spiel. Iteriert wird bis zum Fixpunkt.
 */

export type Rates = Record<string, number>;

export type IssueKind =
  | 'noRecipe' | 'noInput' | 'starved' | 'beltIn' | 'beltOut' | 'blocked' | 'unconnectedOut'
  | 'wrongItem' | 'noExit' | 'portType' | 'beltLimit' | 'target' | 'noFuel' | 'unused' | 'supplyShort'
  | 'routeFull' | 'routeUnwanted' | 'routeShort' | 'noRoute' | 'notDocked';

export interface Issue { kind: IssueKind; node?: string; edge?: string; item?: string; a?: number; b?: number; tier?: number }

export interface NodeSim {
  eff: number;
  nomIn: Rates; nomOut: Rates;
  in: Rates; out: Rates;
  /** Unverbundene Eingänge, die als extern versorgt gelten */
  ext?: Rates;
  /** Station: Treibstoff am Treibstoff-Eingang (in = nur Ladung) */
  fuel?: Rates;
  power: number; powerMax: number; gen: number; genMax: number;
  shards: number; sloops: number;
  issues: Issue[];
}

export interface EdgeSim {
  flow: number; cap: number; offer: number; acc: number;
  items: Rates; fluid: boolean; tier: number;
  /** Band ist der Engpass (oben wollen mehr rein, unten würden mehr nehmen) */
  limit: boolean;
  bad?: string;
  fp: number; tp: number;
  /** Rohr zwischen zwei Kreuzungen fließt entgegen der gezeichneten Richtung */
  rev?: boolean;
}

export interface SimResult {
  nodes: Map<string, NodeSim>;
  edges: Map<string, EdgeSim>;
  power: number; powerMax: number; gen: number;
  issues: Issue[];
  iterations: number;
}

/**
 * Station (Bahnhof-Plattform, Drohnenlandeplatz, Lkw-Station) im Zusammenspiel mit den Routen:
 * mix/rate = was an den Ausgängen entladen wird (rate Infinity = so viel wie abgenommen wird),
 * accept = wie viel die Ladung-Eingänge insgesamt aufnehmen (fehlt = alles).
 */
export interface StationParam { mix?: Rates; rate?: number; accept?: number }
export interface SimOptions { blockOut: boolean; extIn: boolean; maxIt?: number; stations?: Map<string, StationParam>; /** Ausbau des Dimensionalen Depots (fehlt = ohne Forschung) */ depot?: DepotSpec }

const INF = Number.POSITIVE_INFINITY;
const EPS = 1e-9;

/** Wasserstand: wie viel bekommt ein unbegrenzter Teilnehmer, wenn sich total mit den anderen (je Obergrenze) teilt. */
export function fairShare(total: number, others: number[]): number {
  if (!(total > 0)) return 0;
  if (total === INF) return INF;
  const s = others.length > 1 ? [...others].sort((a, b) => a - b) : others;
  let rem = total, k = s.length + 1;
  for (const o of s) {
    if (o * k >= rem) break;
    rem -= o; k--;
  }
  return rem / k;
}

export const T_MACHINE = 1, T_EXTRACT = 2, T_GEN = 3, T_SOURCE = 4, T_SPLIT = 5, T_MERGE = 6, T_STORE = 7, T_SINK = 8, T_AWESOME = 9, T_STATION = 10, T_DEPOT = 11, T_NONE = 0;

export interface Info {
  n: NodeEntity;
  t: number;
  ports: PortDef[];
  ins: number[]; // Kanten rein
  outs: number[]; // Kanten raus
  outByPort: Map<number, number[]>;
  need: Rates; // pro Minute bei 100 %
  needKeys: string[];
  prod: { item: string; rate: number; port: number; mix: Rates }[];
  rate: number; // Quelle / Senke / Extraktor / Depot-Hochlader
  item?: string;
  genMax: number;
  powerMax: number;
  esup: number; eout: number; eff: number;
  extItems?: Set<string>;
  mixConst?: Rates;
  /** Pipeline-Kreuzung */
  junc?: boolean;
  /** Station: Entladen/Aufnahme aus den Routen; Ausgang mit Abnahme nach Gesamtplan: accept */
  st?: StationParam;
  /** Intelligenter und Programmierbarer Splitter: wohin welches Item darf */
  ways?: ReturnType<typeof splitWays>;
  /** Prioritätsfusion */
  prio?: boolean;
  /** Ventil: höchster Durchfluss in m³/min */
  limit?: number;
}

/** Aufbereitetes Netz einer Fabrik: Gebäude mit ihren Mengen und gerichtete Verbindungen (auch für den Zeitablauf in live.ts). */
export interface Network {
  infos: Info[];
  E: EdgeEntity[];
  from: number[]; to: number[]; fpA: number[]; tpA: number[];
  cap: number[]; fluidA: boolean[]; tierA: number[];
  edgeIssues: Issue[];
  /** Rohre, die entgegen der gezeichneten Richtung fließen */
  revSet: Set<string>;
}

export function buildNetwork(nodeMap: Map<string, NodeEntity>, edgeMap: Map<string, EdgeEntity>, stations?: Map<string, StationParam>, depot: DepotSpec = DEPOT_BASE): Network {
  const infos: Info[] = [];
  const index = new Map<string, number>();
  for (const n of nodeMap.values()) {
    if (n.kind === 'note') continue;
    index.set(n.id, infos.length);
    const I = makeInfo(n);
    if (I.t === T_STATION || I.t === T_SINK) I.st = stations?.get(n.id);
    if (I.t === T_DEPOT) I.rate = depot.rate * Math.max(1, n.count || 1);
    infos.push(I);
  }

  // Rohre zwischen Kreuzungen: Richtung ergibt sich aus der Anlage (wie im Spiel)
  const revSet = new Set<string>();
  edgeMap = orientPipes(infos, index, edgeMap, revSet);

  // Kanten
  const E: EdgeEntity[] = [];
  const from: number[] = [], to: number[] = [], fpA: number[] = [], tpA: number[] = [];
  const cap: number[] = [], fluidA: boolean[] = [], tierA: number[] = [];
  const edgeIssues: Issue[] = [];
  const usedIn = new Map<number, Set<number>>(), usedOut = new Map<number, Set<number>>();
  for (const e of edgeMap.values()) {
    const a = index.get(e.from), b = index.get(e.to);
    if (a === undefined || b === undefined) continue;
    const A = infos[a], B = infos[b];
    const fp = e.fp ?? firstPort(A.ports, true, usedOut.get(a));
    const tp = e.tp ?? firstPort(B.ports, false, usedIn.get(b));
    (usedOut.get(a) || usedOut.set(a, new Set()).get(a)!).add(fp);
    (usedIn.get(b) || usedIn.set(b, new Set()).get(b)!).add(tp);
    const pa = A.ports[fp], pb = B.ports[tp];
    const fluid = pa ? pa.fluid : !!pb?.fluid;
    const tier = e.tier ?? (fluid ? 2 : 6);
    let c = fluid ? PIPES[Math.min(Math.max(tier, 1), 2) - 1] : BELTS[Math.min(Math.max(tier, 1), 6) - 1];
    if (!pa || !pb || !(pa.out || pa.bi) || (pb.out && !pb.bi) || pa.fluid !== pb.fluid) {
      c = 0;
      edgeIssues.push({ kind: 'portType', edge: e.id, node: e.to, item: pa?.fluid ? 'pipe' : 'belt' });
    }
    const k = E.length;
    E.push(e); from.push(a); to.push(b); fpA.push(fp); tpA.push(tp); cap.push(c); fluidA.push(fluid); tierA.push(tier);
    A.outs.push(k);
    const lst = A.outByPort.get(fp); if (lst) lst.push(k); else A.outByPort.set(fp, [k]);
    B.ins.push(k);
  }
  // Pipeline-Kreuzung: mehrere Zuläufe auf einen Ablauf verhalten sich wie ein Zusammenführer, sonst wie ein Verteiler
  for (const I of infos) if (I.n.kind === 'pjunc' && I.ins.length > 1 && I.outs.length === 1) I.t = T_MERGE;
  return { infos, E, from, to, fpA, tpA, cap, fluidA, tierA, edgeIssues, revSet };
}

export function simulate(nodeMap: Map<string, NodeEntity>, edgeMap: Map<string, EdgeEntity>, opt: SimOptions): SimResult {
  const { infos, E, from, to, fpA, tpA, cap, fluidA, tierA, edgeIssues, revSet } = buildNetwork(nodeMap, edgeMap, opt.stations, opt.depot);
  const M = E.length;
  const offer = new Float64Array(M);
  const acc = new Float64Array(M);
  for (let k = 0; k < M; k++) acc[k] = cap[k];
  const mix: (Rates | null)[] = new Array(M).fill(null);
  const wrong: (string | undefined)[] = new Array(M).fill(undefined);

  // Externe Eingänge (Option): benötigte Items ohne passende Zuleitung
  if (opt.extIn) {
    for (const I of infos) {
      if ((I.t !== T_MACHINE && I.t !== T_GEN) || !I.needKeys.length) continue;
      if (I.ins.length === 0) { I.extItems = new Set(I.needKeys); continue; }
    }
  }

  const supply = (k: number) => Math.min(offer[k], cap[k]);
  const accept = (k: number) => Math.min(acc[k], cap[k]);

  // Reihenfolge: topologisch (Kahn), Kreise in Indexreihenfolge anhängen
  const order: number[] = [];
  {
    const NN = infos.length;
    const indeg = new Int32Array(NN);
    for (let k = 0; k < M; k++) indeg[to[k]]++;
    const q: number[] = [];
    for (let i = 0; i < NN; i++) if (!indeg[i]) q.push(i);
    const seen = new Uint8Array(NN);
    let head = 0, scan = 0;
    while (order.length < NN) {
      if (head >= q.length) { while (scan < NN && seen[scan]) scan++; if (scan >= NN) break; q.push(scan); }
      const i = q[head++];
      if (seen[i]) continue;
      seen[i] = 1; order.push(i);
      for (const k of infos[i].outs) if (--indeg[to[k]] <= 0 && !seen[to[k]]) q.push(to[k]);
    }
  }

  /** Splitter mit Regeln: darf das Item über diese Verbindung hinaus? */
  const mayLeave = (I: Info, k: number, it: string) => { const w = I.ways!.way(it); return w.main.includes(fpA[k]) || w.over.includes(fpA[k]); };
  /**
   * Splitter mit Item-Regeln: Teile kommen der Reihe nach, ein Item ohne freien Ausgang hält alles dahinter auf.
   * Ergibt den höchsten Durchsatz der Mischung m; `open` = dieser Ausgang gilt als frei.
   */
  const sortLimit = (I: Info, m: Rates, open = -1): number => {
    const outs = I.outs, its = Object.keys(m).filter((it) => m[it] > 1e-9);
    const mask = its.map((it) => outs.reduce((a, k, j) => (mayLeave(I, k, it) ? a | (1 << j) : a), 0));
    let best = INF;
    // Jede Gruppe von Ausgängen muss alles schlucken, was nur über sie hinauskann (0 = gar kein Ausgang)
    for (let g = 0; g < 1 << outs.length; g++) {
      let part = 0, room = 0;
      its.forEach((it, j) => { if ((mask[j] & ~g) === 0) part += m[it]; });
      if (part < 1e-9) continue;
      outs.forEach((k, j) => { if (g & (1 << j)) room += k === open ? INF : accept(k); });
      best = Math.min(best, room / part);
    }
    return best;
  };

  // Optimistischer Start: jede Verbindung trägt anfangs, was sie tragen könnte. So findet die
  // Iteration den Zustand mit vollem Durchsatz auch bei Kreisläufen (z. B. Wasser-Rückführung),
  // statt in einem gegenseitigen Stau hängenzubleiben.
  {
    const types: (Set<string> | null)[] = new Array(M).fill(null);
    for (const I of infos) {
      if (I.t === T_MACHINE || I.t === T_GEN) {
        for (const p of I.prod) for (const k of I.outByPort.get(p.port) || []) types[k] = new Set([p.item]);
      } else if ((I.t === T_EXTRACT || I.t === T_SOURCE) && I.item) {
        for (const k of I.outs) types[k] = new Set([I.item]);
      } else if (I.t === T_STATION && I.st?.mix && (I.st.rate ?? 0) > 0) {
        const its = Object.keys(I.st.mix).filter((it) => I.st!.mix![it] > 0);
        if (its.length) for (const k of I.outs) types[k] = new Set(its);
      }
    }
    for (let pass = 0; pass < 50; pass++) {
      let changed = false;
      for (const i of order) {
        const I = infos[i];
        if (I.t !== T_SPLIT && I.t !== T_MERGE && I.t !== T_STORE) continue;
        let u: Set<string> | null = null;
        for (const k of I.ins) if (types[k]) { if (!u) u = new Set(types[k]); else for (const it of types[k]!) u.add(it); }
        if (!u) continue;
        for (const k of I.outs) {
          const s = I.ways ? new Set([...u].filter((it) => mayLeave(I, k, it))) : u;
          if (!types[k] || types[k]!.size < s.size) { types[k] = s; changed = true; }
        }
      }
      if (!changed) break;
    }
    for (let k = 0; k < M; k++) {
      const t = types[k];
      if (!t || !cap[k]) continue;
      const m: Rates = {};
      for (const it of t) m[it] = 1 / t.size;
      mix[k] = m;
      offer[k] = cap[k];
    }
  }

  let delta = 0;
  let nominal = false;
  // Dämpfung gegen Pendeln (Splitter/Merger/Maschinen beeinflussen sich gegenseitig)
  let damp = 1;
  // Nur Gebäude neu rechnen, deren Umgebung sich geändert hat (große Fabriken!)
  const NN = infos.length;
  const dirtyF = new Uint8Array(NN).fill(1), dirtyB = new Uint8Array(NN).fill(1);
  const isMergeLike = new Uint8Array(NN);
  for (let i = 0; i < NN; i++) isMergeLike[i] = infos[i].t === T_MERGE || infos[i].t === T_STORE || infos[i].t === T_STATION || (infos[i].t === T_SPLIT && infos[i].ins.length > 1) ? 1 : 0;
  const TOL = 1e-7;
  const touchDown = (k: number) => { dirtyF[to[k]] = 1; dirtyB[to[k]] = 1; };
  const setOffer = (k: number, v: number) => {
    const o = offer[k];
    if (damp < 1 && isFinite(o) && isFinite(v)) v = o + (v - o) * damp;
    const d = o === v ? 0 : (o === INF || v === INF ? 1e6 : Math.abs(o - v));
    if (d > delta) delta = d;
    offer[k] = v;
    if (d > TOL * (1 + Math.abs(v))) touchDown(k);
  };
  const setAcc = (k: number, v: number) => {
    const o = acc[k];
    if (damp < 1 && isFinite(o) && isFinite(v)) v = o + (v - o) * damp;
    const d = o === v ? 0 : (o === INF || v === INF ? 1e6 : Math.abs(o - v));
    if (d > delta) delta = d;
    acc[k] = v;
    if (d > TOL * (1 + (isFinite(v) ? Math.abs(v) : 0))) {
      dirtyF[from[k]] = 1; dirtyB[from[k]] = 1;
      if (isMergeLike[to[k]]) dirtyF[to[k]] = 1;
    }
  };
  const setMix = (k: number, m: Rates | null) => {
    const o = mix[k];
    if (o === m) return;
    mix[k] = m;
    if (!o || !m) { touchDown(k); return; }
    let n = 0;
    for (const it in m) { n++; if (!(it in o) || Math.abs(o[it] - m[it]) > 1e-9) { touchDown(k); return; } }
    for (const _ in o) n--;
    if (n !== 0) touchDown(k);
  };

  /** Angebot je Item an den Eingängen eines Gebäudes. */
  const supplyByItem = (I: Info): Rates => {
    const S: Rates = {};
    for (const k of I.ins) {
      const m = mix[k]; if (!m) continue;
      const s = supply(k);
      for (const it in m) S[it] = (S[it] || 0) + s * m[it];
    }
    return S;
  };

  /** Was hinter einem Rohr hängt, durch Ventile hindurch (ein Ventil vor der Maschine ändert den Verteiler-Strang nicht). */
  const behindValves = (k: number): number => {
    let i = to[k];
    for (let g = 0; g < 20 && infos[i].limit !== undefined && infos[i].outs.length === 1; g++) i = to[infos[i].outs[0]];
    return i;
  };

  const portAccept = (I: Info, port: number): number => {
    const lst = I.outByPort.get(port);
    if (!lst || !lst.length) return opt.blockOut ? 0 : INF;
    let s = 0; for (const k of lst) s += accept(k);
    return s;
  };

  const forward = (i: number) => {
    const I = infos[i];
    switch (I.t) {
      case T_MACHINE: case T_GEN: {
        const S = supplyByItem(I);
        let esup = I.needKeys.length ? 1 : (I.t === T_GEN ? 0 : 1);
        if (!nominal) for (const it of I.needKeys) {
          const s = I.extItems?.has(it) ? I.need[it] : (S[it] || 0);
          esup = Math.min(esup, s / I.need[it]);
        }
        let eout = 1;
        for (const p of I.prod) eout = Math.min(eout, portAccept(I, p.port) / p.rate);
        if (!I.prod.length && I.t === T_MACHINE && !I.needKeys.length) esup = 0;
        I.esup = esup; I.eout = eout;
        I.eff = Math.max(0, Math.min(1, esup, eout));
        // Angebot = was die Maschine liefern könnte, wenn unten alles abgenommen würde.
        // Bei mehreren Ausgängen stoppt ein gestauter Ausgang auch die anderen.
        const e1 = Math.max(0, Math.min(1, esup));
        for (const p of I.prod) {
          const lst = I.outByPort.get(p.port);
          if (!lst) continue;
          let e = e1;
          if (I.prod.length > 1 && !nominal) for (const q of I.prod) if (q !== p) e = Math.min(e, portAccept(I, q.port) / q.rate);
          for (const k of lst) { setOffer(k, e * p.rate / lst.length); setMix(k, I.mixConst && I.prod.length === 1 ? I.mixConst : p.mix); }
        }
        break;
      }
      case T_STATION: {
        // Entladen: was die Route hier abliefert (gemischt, wie im Spiel)
        const st = I.st, r = st?.rate ?? 0;
        const m = st?.mix && r > 0 ? st.mix : null;
        for (const k of I.outs) { setOffer(k, !m ? 0 : r === INF ? cap[k] : r / I.outs.length); setMix(k, m || {}); }
        break;
      }
      case T_EXTRACT: case T_SOURCE: {
        // Zulieferung ohne Item liefert nichts (sonst liefe „leere“ Ware über die Bänder)
        if (!I.item) { for (const k of I.outs) { setOffer(k, 0); setMix(k, {}); } break; }
        const r = I.rate > 0 ? I.rate : INF;
        for (const k of I.outs) { setOffer(k, r === INF ? cap[k] : r / I.outs.length); setMix(k, I.mixConst!); }
        break;
      }
      case T_SPLIT: {
        let X = 0; const m: Rates = {};
        for (const k of I.ins) { const s = supply(k); X += s; addMix(m, mix[k], s); }
        const mm = normMix(m, I.ins.map((k) => mix[k]));
        if (I.junc && I.outs.length > 1) {
          // Rohrnetz wie im Spiel (Verteiler-Strang): Maschinen an dieser Kreuzung werden zuerst gefüllt,
          // der Rest teilt sich gleichmäßig auf (weiter zur nächsten Kreuzung, Ausgänge, Speicher).
          // So kann ein Strang auch von zwei Seiten gespeist werden.
          const isUser = (k: number) => { const u = infos[behindValves(k)]; return u.t === T_MACHINE || u.t === T_GEN; };
          const local = I.outs.filter(isUser), onward = I.outs.filter((k) => !isUser(k));
          let taken = 0;
          for (const k of local) taken += accept(k);
          const rest = Math.max(0, X - Math.min(X, taken));
          for (const k of local) { setOffer(k, fairShare(X, local.filter((q) => q !== k).map(accept))); setMix(k, mm); }
          for (const k of onward) { setOffer(k, fairShare(rest, onward.filter((q) => q !== k).map(accept))); setMix(k, mm); }
          break;
        }
        if (I.ways?.filter && mm) {
          // Regeln nach Item: Angebot = was käme, wenn nur dieser Ausgang frei wäre; Mischung = wie es sich wirklich aufteilt
          const its = Object.keys(mm).filter((it) => mm[it] > 1e-9), room = I.outs.map(accept);
          const may = its.map((it) => { const w = I.ways!.way(it), on = (ps: number[]) => I.outs.flatMap((k, o) => (ps.includes(fpA[k]) ? [o] : [])); return { main: on(w.main), over: on(w.over) }; });
          const share = (x: number, caps: number[]) => sortFlow(its.map((it) => x * mm[it]), may, caps);
          const real = share(Math.min(X, sortLimit(I, mm)), room);
          I.outs.forEach((k, o) => {
            const open = share(Math.min(X, sortLimit(I, mm, k)), room.map((a, q) => (q === o ? INF : a)));
            const sum = open.reduce((a, r) => a + r[o], 0), src = real.some((r) => r[o] > 1e-9) ? real : open;
            setOffer(k, sum);
            const m2: Rates = {};
            its.forEach((it, n) => { if (src[n][o] > 1e-9) m2[it] = src[n][o]; });
            setMix(k, normMix(m2, [Object.fromEntries(its.filter((it) => mayLeave(I, k, it)).map((it) => [it, 1]))]));
          });
          break;
        }
        if (I.ways) {
          // Intelligenter Splitter: „Beliebig“ verteilt gleichmäßig, „Überlauf“ bekommt nur den Rest, „Nichts“ nichts
          const { main, over: ov } = I.ways.way('');
          const rule = (k: number) => (main.includes(fpA[k]) ? 'any' : ov.includes(fpA[k]) ? 'overflow' : 'none');
          const any = I.outs.filter((k) => rule(k) === 'any'), over = I.outs.filter((k) => rule(k) === 'overflow');
          let taken = 0;
          for (const k of any) taken += accept(k);
          const rest = any.length ? Math.max(0, X - Math.min(X, taken)) : X;
          for (const k of I.outs) {
            const r = rule(k);
            if (r === 'none') { setOffer(k, 0); setMix(k, {}); continue; }
            const grp = r === 'any' ? any : over;
            setOffer(k, fairShare(r === 'any' ? X : rest, grp.filter((q) => q !== k).map(accept)));
            setMix(k, mm);
          }
          break;
        }
        const a = I.outs.map(accept);
        for (let j = 0; j < I.outs.length; j++) {
          const others = a.filter((_, q) => q !== j);
          setOffer(I.outs[j], fairShare(X, others));
          setMix(I.outs[j], mm);
        }
        break;
      }
      case T_MERGE: case T_STORE: {
        let X = 0; const m: Rates = {}; let wsum = 0;
        for (const k of I.ins) { const s = supply(k); X += s; const w = Math.min(s, accept(k)); wsum += w; addMix(m, mix[k], w); }
        if (wsum < EPS) for (const k of I.ins) addMix(m, mix[k], supply(k));
        const mm = normMix(m, I.ins.map((k) => mix[k]));
        if (I.limit !== undefined) X = Math.min(X, I.limit); // Ventil drosselt
        if (I.t === T_STORE && I.outs.length > 1) {
          // Industrieller Lagercontainer: beide Ausgänge ziehen aus demselben Lager – was einer nicht abnimmt, geht an den anderen
          const a = I.outs.map((k) => accept(k));
          I.outs.forEach((k, j) => { setOffer(k, fairShare(X, a.filter((_, q) => q !== j))); setMix(k, mm); });
        } else for (const k of I.outs) { setOffer(k, X / I.outs.length); setMix(k, mm); }
        break;
      }
    }
  };

  const backward = (i: number) => {
    const I = infos[i];
    switch (I.t) {
      case T_MACHINE: case T_GEN: {
        if (!I.ins.length) break;
        const S = supplyByItem(I);
        const ratio: Rates = {};
        for (const it of I.needKeys) ratio[it] = I.extItems?.has(it) || nominal ? 1 : (S[it] || 0) / I.need[it];
        for (const k of I.ins) {
          const m = mix[k];
          if (!m) { setAcc(k, cap[k]); continue; }
          let a = INF; wrong[k] = undefined;
          for (const it in m) {
            const p = m[it]; if (p < 1e-9) continue;
            const need = I.need[it];
            if (!need) { a = 0; if (I.needKeys.length) wrong[k] = it; break; }
            let lim = nominal ? 1 : Math.min(1, I.eout);
            for (const o of I.needKeys) if (o !== it) lim = Math.min(lim, ratio[o]);
            const total = need * Math.max(0, lim);
            const others: number[] = [];
            for (const k2 of I.ins) if (k2 !== k) { const m2 = mix[k2]; if (m2 && m2[it]) others.push(supply(k2) * m2[it]); }
            a = Math.min(a, fairShare(total, others) / p);
          }
          setAcc(k, a);
        }
        break;
      }
      case T_SPLIT: {
        let A = 0;
        if (I.ways?.filter) {
          const m: Rates = {};
          for (const k of I.ins) addMix(m, mix[k], supply(k) || 1);
          A = sortLimit(I, normMix(m, I.ins.map((k) => mix[k])) ?? {});
        } else for (const k of I.outs) if (!I.ways || mayLeave(I, k, '')) A += accept(k);
        for (const k of I.ins) setAcc(k, I.ins.length > 1 ? fairShare(A, I.ins.filter((x) => x !== k).map(supply)) : A);
        break;
      }
      case T_MERGE: case T_STORE: {
        if (!I.outs.length) {
          for (const k of I.ins) setAcc(k, I.t === T_STORE ? INF : 0);
          break;
        }
        let A = 0; for (const k of I.outs) A += accept(k);
        if (I.limit !== undefined) A = Math.min(A, I.limit);
        for (const k of I.ins) {
          const others: number[] = [];
          let left = A;
          // Prioritätsfusion: erst die höheren Eingänge, gleich hohe teilen sich den Rest
          const p = I.prio ? mergePrio(I.n, tpA[k]) : 1;
          for (const k2 of I.ins) if (k2 !== k) {
            const d = I.prio ? mergePrio(I.n, tpA[k2]) - p : 0;
            if (d > 0) left -= Math.min(left, supply(k2)); else if (!d) others.push(supply(k2));
          }
          setAcc(k, fairShare(left, others));
        }
        break;
      }
      case T_SINK: {
        // Ausgänge nehmen alles auf; eine Zielmenge ist nur eine Vorgabe zur Kontrolle.
        // Ausnahme: Abnahme nach Gesamtplan (accept = was die Abnehmer-Fabriken abholen)
        const A = I.st?.accept;
        for (const k of I.ins) {
          if (A === undefined) { setAcc(k, INF); continue; }
          const others: number[] = [];
          for (const k2 of I.ins) if (k2 !== k) others.push(supply(k2));
          setAcc(k, fairShare(Math.max(0, A), others));
        }
        break;
      }
      case T_DEPOT:
        for (const k of I.ins) setAcc(k, fairShare(I.rate, I.ins.filter((x) => x !== k).map(supply)));
        break;
      case T_STATION: {
        // Beladen: nimmt auf, was die Route mitnehmen kann (fair auf die Eingänge verteilt); Treibstoff immer
        const A = I.st?.accept;
        const cargo = I.ins.filter((k) => !I.ports[tpA[k]]?.fuel);
        for (const k of I.ins) if (I.ports[tpA[k]]?.fuel) setAcc(k, INF);
        for (const k of cargo) {
          if (A === undefined) { setAcc(k, INF); continue; }
          const others: number[] = [];
          for (const k2 of cargo) if (k2 !== k) others.push(supply(k2));
          setAcc(k, fairShare(Math.max(0, A), others));
        }
        break;
      }
      case T_AWESOME: {
        for (const k of I.ins) {
          const m = mix[k]; let bad: string | undefined;
          if (m) for (const it in m) if (m[it] > 1e-9 && (ITEMS[it]?.liq || !(ITEMS[it]?.sink > 0))) { bad = it; break; }
          wrong[k] = bad;
          setAcc(k, bad ? 0 : INF);
        }
        break;
      }
    }
  };

  // Startzustand: alle Maschinen laufen nominal (100 %). Stimmt die Anlage, ist das bereits der
  // Fixpunkt; sonst sinkt die Iteration von dort auf den tatsächlich erreichbaren Durchsatz.
  nominal = true;
  for (let q = order.length - 1; q >= 0; q--) backward(order[q]);
  for (const i of order) forward(i);
  for (let q = order.length - 1; q >= 0; q--) backward(order[q]);
  nominal = false;
  dirtyF.fill(1); dirtyB.fill(1);

  let iterations = 0;
  const MAX_IT = opt.maxIt ?? 300;
  for (; iterations < MAX_IT; iterations++) {
    delta = 0;
    damp = iterations < 12 ? 1 : iterations < 200 ? 0.5 : 0.25;
    let work = 0;
    for (const i of order) if (dirtyF[i]) { dirtyF[i] = 0; forward(i); work++; }
    for (let q = order.length - 1; q >= 0; q--) { const i = order[q]; if (dirtyB[i]) { dirtyB[i] = 0; backward(i); work++; } }
    if (!work || (delta < 1e-5 && iterations > 0)) break;
  }
  damp = 1;
  for (const i of order) forward(i);

  // Ergebnisse
  const flow = new Float64Array(M);
  for (let k = 0; k < M; k++) flow[k] = Math.max(0, Math.min(offer[k], acc[k], cap[k]));

  // Was oben ohne Bandgrenze hinein wollte (für Engpass-Markierung)
  const want = (k: number) => {
    const I = infos[from[k]];
    if (I.t === T_MACHINE || I.t === T_GEN) { const p = I.prod.find((q) => q.port === fpA[k]); return p ? Math.min(1, I.esup) * p.rate : offer[k]; }
    if (I.t === T_EXTRACT) return I.rate;
    if (I.t === T_SOURCE) return !I.item ? 0 : I.rate > 0 ? I.rate : INF;
    return offer[k];
  };
  const edges = new Map<string, EdgeSim>();
  const issues: Issue[] = [];
  const nodeEdgeIssues = new Map<string, Issue[]>();
  const pushNodeIssue = (id: string, is: Issue) => { const l = nodeEdgeIssues.get(id); if (l) l.push(is); else nodeEdgeIssues.set(id, [is]); };
  for (const is of edgeIssues) pushNodeIssue(is.node!, is);
  for (let k = 0; k < M; k++) {
    const items: Rates = {};
    const m = mix[k];
    if (m) for (const it in m) if (m[it] * flow[k] > 1e-9) items[it] = m[it] * flow[k];
    const limit = cap[k] > 0 && flow[k] >= cap[k] * 0.9999 && acc[k] > cap[k] * (1 + 1e-6) + 1e-6 && want(k) > cap[k] * (1 + 1e-6) + 1e-6;
    const rv = revSet.has(E[k].id);
    edges.set(E[k].id, { flow: flow[k], cap: cap[k], offer: offer[k], acc: acc[k], items, fluid: fluidA[k], tier: tierA[k], limit, bad: offer[k] > 1e-9 ? wrong[k] : undefined, fp: rv ? tpA[k] : fpA[k], tp: rv ? fpA[k] : tpA[k], rev: rv || undefined });
    if (wrong[k] && offer[k] > 1e-9) pushNodeIssue(infos[to[k]].n.id, { kind: 'wrongItem', edge: E[k].id, node: infos[to[k]].n.id, item: wrong[k] });
    if (limit) issues.push({ kind: 'beltLimit', edge: E[k].id, tier: tierA[k], a: Math.min(want(k), acc[k]), b: cap[k], item: dominant(items) });
  }

  const nodes = new Map<string, NodeSim>();
  let power = 0, powerMax = 0, gen = 0;
  for (let i = 0; i < infos.length; i++) {
    const I = infos[i], n = I.n;
    const inR: Rates = {}, outR: Rates = {};
    for (const k of I.ins) for (const it in edges.get(E[k].id)!.items) inR[it] = (inR[it] || 0) + edges.get(E[k].id)!.items[it];
    for (const k of I.outs) for (const it in edges.get(E[k].id)!.items) outR[it] = (outR[it] || 0) + edges.get(E[k].id)!.items[it];
    const res: NodeSim = { eff: 1, nomIn: {}, nomOut: {}, in: {}, out: {}, power: 0, powerMax: I.powerMax, gen: 0, genMax: I.genMax, shards: 0, sloops: 0, issues: [] };
    const count = Math.max(1, n.count || 1);
    if (n.kind === 'machine' || n.kind === 'extractor' || n.kind === 'generator' || n.kind === 'pressurizer') res.shards = shardsFor(n.clock ?? 1) * count;
    if (n.kind === 'machine') res.sloops = Math.min(n.sloops || 0, BUILDINGS[nodeBuilding(n) || '']?.sl || 0) * count;
    if (I.t === T_MACHINE || I.t === T_GEN) {
      res.nomIn = { ...I.need };
      for (const p of I.prod) res.nomOut[p.item] = (res.nomOut[p.item] || 0) + p.rate;
      // Wirkungsgrad auch aus den tatsächlichen Flüssen begrenzen
      let e = I.eff;
      for (const it of I.needKeys) if (!I.extItems?.has(it)) e = Math.min(e, (inR[it] || 0) / I.need[it] + 1e-12);
      e = Math.max(0, Math.min(1, e));
      if (n.kind === 'generator' && !I.needKeys.length && I.genMax > 0) e = 1; // Geothermie
      res.eff = e;
      for (const it of I.needKeys) res.in[it] = I.need[it] * e;
      for (const p of I.prod) res.out[p.item] = (res.out[p.item] || 0) + p.rate * e;
      if (I.extItems?.size) { res.ext = {}; for (const it of I.extItems) res.ext[it] = I.need[it] * e; }
      res.gen = I.genMax * e;
      res.power = I.powerMax * e;
      diagnose(I, res, inR);
    } else if (I.t === T_EXTRACT) {
      res.nomOut = I.item ? { [I.item]: I.rate } : {};
      res.out = outR;
      const got = I.item ? outR[I.item] || 0 : 0;
      res.eff = I.rate > 0 ? Math.min(1, got / I.rate) : 0;
      if (!I.outs.length && !opt.blockOut && I.item) { res.out = { [I.item]: I.rate }; res.eff = 1; }
      res.power = I.powerMax;
      if (!I.item) res.issues.push({ kind: 'noRecipe', node: n.id });
      else if (res.eff < 0.995) blockedCause(I, res, I.item, 0);
    } else if (I.t === T_STATION) {
      res.out = outR; res.power = I.powerMax;
      for (const k of I.ins) {
        const its = edges.get(E[k].id)!.items, tgt = I.ports[tpA[k]]?.fuel ? (res.fuel ||= {}) : res.in;
        for (const it in its) tgt[it] = (tgt[it] || 0) + its[it];
      }
    } else if (I.t === T_SOURCE) {
      res.out = outR; res.nomOut = I.item ? { [I.item]: I.rate } : {};
      const got = I.item ? outR[I.item] || 0 : 0;
      res.eff = I.rate > 0 ? Math.min(1, got / I.rate) : 1;
      if (I.rate > 0 && got < I.rate * 0.995 && I.item) res.issues.push({ kind: 'unused', node: n.id, item: I.item, a: got, b: I.rate });
    } else {
      res.in = inR; res.out = outR;
      res.power = I.powerMax;
      if (I.ways?.filter) for (const it of new Set(I.ins.flatMap((k) => (offer[k] > 1e-9 ? Object.keys(mix[k] ?? {}) : [])))) {
        if (I.ins.some((k) => (mix[k]?.[it] ?? 0) > 1e-9) && !I.outs.some((k) => mayLeave(I, k, it))) res.issues.push({ kind: 'noExit', node: n.id, item: it });
      }
      if (I.t === T_SINK && I.rate > 0) {
        let got = 0; for (const it in inR) got += inR[it];
        res.eff = Math.min(1, got / I.rate);
        if (got < I.rate * 0.995) res.issues.push({ kind: 'target', node: n.id, item: n.item, a: got, b: I.rate });
      }
    }
    const ei = nodeEdgeIssues.get(n.id);
    if (ei) for (const is of ei) if (!res.issues.some((x) => x.kind === is.kind && x.edge === is.edge)) res.issues.push(is);
    power += res.power; powerMax += I.powerMax; gen += res.gen;
    issues.push(...res.issues);
    nodes.set(n.id, res);
  }
  return { nodes, edges, power, powerMax, gen, issues, iterations };

  function blockedCause(I: Info, res: NodeSim, item: string, port: number) {
    const lst = I.outByPort.get(port);
    if (!lst || !lst.length) { res.issues.push({ kind: 'unconnectedOut', node: I.n.id, item }); return; }
    const k = lst[0];
    if (offer[k] >= cap[k] * 0.999 && flow[k] >= cap[k] * 0.999 && cap[k] > 0) res.issues.push({ kind: 'beltOut', node: I.n.id, edge: E[k].id, item, tier: tierA[k], a: cap[k], b: offer[k] });
    else res.issues.push({ kind: 'blocked', node: I.n.id, edge: E[k].id, item, a: flow[k] });
  }

  function diagnose(I: Info, res: NodeSim, inR: Rates) {
    const n = I.n;
    if (n.kind === 'machine' && !n.recipe) { res.issues.push({ kind: 'noRecipe', node: n.id }); return; }
    if (n.kind === 'generator' && I.genMax > 0 && !I.needKeys.length && BUILDINGS[n.building || '']?.fuel?.length) { res.issues.push({ kind: 'noFuel', node: n.id }); return; }
    if (res.eff >= 0.995) return;
    if (I.eout + 1e-6 < I.esup) {
      let worst = I.prod[0], wv = INF;
      for (const p of I.prod) { const v = portAccept(I, p.port) / p.rate; if (v < wv) { wv = v; worst = p; } }
      if (worst) blockedCause(I, res, worst.item, worst.port);
      return;
    }
    // Ursache ist das Item, von dem zu wenig ANGEBOTEN wird – nicht das, was wegen Mangels an etwas anderem
    // nur teilweise abgenommen wird (z. B. Kohlegenerator: fehlt Wasser, staut sich die Kohle nur zurück).
    const S = supplyByItem(I);
    let worst = '', wv = INF, wa = INF;
    for (const it of I.needKeys) {
      if (I.extItems?.has(it)) continue;
      const v = Math.min(1, (S[it] || 0) / I.need[it]), a = (inR[it] || 0) / I.need[it];
      if (v < wv - 1e-9 || (v <= wv + 1e-9 && a < wa)) { wv = v; wa = a; worst = it; }
    }
    if (!worst) return;
    const carrying = I.ins.filter((k) => mix[k] && mix[k]![worst]);
    if (!carrying.length) {
      if (!I.ins.some((k) => wrong[k] && offer[k] > 1e-9)) res.issues.push({ kind: 'noInput', node: n.id, item: worst });
      return;
    }
    const full = carrying.every((k) => flow[k] >= cap[k] * 0.999 && offer[k] >= cap[k] * 0.999);
    if (full) res.issues.push({ kind: 'beltIn', node: n.id, edge: E[carrying[0]].id, item: worst, tier: tierA[carrying[0]], a: inR[worst] || 0, b: I.need[worst] });
    else res.issues.push({ kind: 'starved', node: n.id, item: worst, a: inR[worst] || 0, b: I.need[worst] });
  }
}

/**
 * Im Spiel haben Rohre keine Richtung: Wird ein Verteiler-Strang aus Pipeline-Kreuzungen von zwei Seiten
 * gespeist, fließt jede Hälfte zur Mitte – so trägt kein Rohrstück mehr als seine 300/600 m³/min.
 * Rohre zwischen zwei Kreuzungen werden deshalb hier ausgerichtet: je Rohrnetz ein maximaler Fluss
 * (kürzeste Wege zuerst, also nächste Abnehmer zuerst) mit den Nennmengen der Erzeuger und Abnehmer.
 * Fließt ein Rohr netto entgegen der gezeichneten Richtung, wird es für die Simulation umgedreht.
 * Ventile gehören zum Netz, lassen aber nur in ihrer Richtung und höchstens ihren Durchfluss durch.
 */
function orientPipes(infos: Info[], index: Map<string, number>, edgeMap: Map<string, EdgeEntity>, revSet: Set<string>): Map<string, EdgeEntity> {
  const V = (i: number | undefined) => i !== undefined && infos[i].limit !== undefined;
  const J = (i: number | undefined) => i !== undefined && (V(i) || isJunction(infos[i].n));
  const und: EdgeEntity[] = [];
  for (const e of edgeMap.values()) {
    const a = index.get(e.from), b = index.get(e.to);
    if (a !== b && J(a) && J(b) && e.fp !== undefined && e.tp !== undefined) und.push(e);
  }
  // Fest gerichtet: Rohre an einem Ventil
  const fixed = (e: EdgeEntity) => V(index.get(e.from)) || V(index.get(e.to));
  if (und.every(fixed)) return edgeMap;
  const pipeCap = (e: EdgeEntity) => Math.min(PIPES[Math.min(Math.max(e.tier ?? 2, 1), 2) - 1], infos[index.get(e.from)!].limit ?? INF, infos[index.get(e.to)!].limit ?? INF);
  // Netze (Union-Find über Kreuzungen)
  const par = new Map<number, number>();
  const find = (x: number): number => { let r = x; while (par.has(r) && par.get(r) !== r) r = par.get(r)!; par.set(x, r); return r; };
  for (const e of und) { const a = find(index.get(e.from)!), b = find(index.get(e.to)!); if (a !== b) par.set(a, b); }
  // Nennmengen an den Rändern
  const outCnt = new Map<string, number>(), inCnt = new Map<string, number>();
  for (const e of edgeMap.values()) {
    outCnt.set(e.from + '|' + e.fp, (outCnt.get(e.from + '|' + e.fp) || 0) + 1);
    outCnt.set(e.from, (outCnt.get(e.from) || 0) + 1);
    inCnt.set(e.to + '|' + e.tp, (inCnt.get(e.to + '|' + e.tp) || 0) + 1);
  }
  const supplyOf = (A: Info, e: EdgeEntity) => {
    if (A.t === T_SOURCE && !A.item) return 0;
    if (A.t === T_EXTRACT || A.t === T_SOURCE) return A.rate > 0 ? A.rate / (outCnt.get(e.from) || 1) : INF;
    if (A.t === T_MACHINE || A.t === T_GEN) { const pr = A.prod.find((q) => q.port === e.fp); return pr ? pr.rate / (outCnt.get(e.from + '|' + e.fp) || 1) : 0; }
    return INF;
  };
  const demandOf = (B: Info, e: EdgeEntity) => {
    if (B.t === T_MACHINE || B.t === T_GEN) {
      const it = B.n.kind === 'machine' ? portItem(B.n, e.tp ?? 0, false) : B.needKeys.find((k) => ITEMS[k]?.liq);
      return it ? (B.need[it] || 0) / (inCnt.get(e.to + '|' + e.tp) || 1) : 0;
    }
    return INF;
  };
  type Net = { nodes: Map<number, number>; arcs: { to: number[]; cap: number[]; adj: number[][] }; und: { e: EdgeEntity; arc: number; c: number }[] };
  const nets = new Map<number, Net>();
  const net = (root: number) => {
    let n = nets.get(root);
    if (!n) { n = { nodes: new Map(), arcs: { to: [], cap: [], adj: [[], []] }, und: [] }; nets.set(root, n); }
    return n;
  };
  const vid = (n: Net, i: number) => { let v = n.nodes.get(i); if (v === undefined) { v = n.nodes.size + 2; n.nodes.set(i, v); n.arcs.adj[v] = []; } return v; };
  // Kante u→v mit Kapazität c, Rückkante v→u mit Kapazität cr (cr = c bei ungerichteten Rohren)
  const arc = (n: Net, u: number, v: number, c: number, cr: number) => {
    const A = n.arcs, k = A.to.length;
    A.to.push(v, u); A.cap.push(c, cr); A.adj[u].push(k); A.adj[v].push(k + 1);
    return k;
  };
  for (const e of und) {
    const a = index.get(e.from)!, b = index.get(e.to)!;
    const n = net(find(a)), c = pipeCap(e);
    n.und.push({ e, arc: arc(n, vid(n, a), vid(n, b), c, fixed(e) ? 0 : c), c });
  }
  for (const e of edgeMap.values()) {
    const a = index.get(e.from), b = index.get(e.to);
    if (a === undefined || b === undefined || J(a) === J(b)) continue;
    if (J(b)) { const n = nets.get(find(b!)); if (n) arc(n, 0, vid(n, b), Math.min(supplyOf(infos[a], e), pipeCap(e)), 0); }
    else { const n = nets.get(find(a)); if (n) arc(n, vid(n, a), 1, Math.min(demandOf(infos[b], e), pipeCap(e)), 0); }
  }
  // Rohre ohne Nettofluss behalten ihre gezeichnete Richtung – außer ihr Anfang bekommt sonst von nirgends etwas,
  // ihr Ende aber schon (sonst bliebe alles dahinter trocken, obwohl z. B. ein anderer Abnehmer nur zuerst dran war).
  const feedIdlePipes = (n: Net) => {
    const { to, cap, adj } = n.arcs;
    const next: number[][] = adj.map(() => []), idle: { from: number; id: string }[][] = adj.map(() => []);
    for (const u of n.und) {
      const v = to[u.arc], w = to[u.arc ^ 1], flow = u.c - cap[u.arc];
      if (!(u.c > 0)) continue;
      if (flow < -1e-6) next[v].push(w); else next[w].push(v);
      if (Math.abs(flow) <= 1e-6 && !fixed(u.e)) idle[v].push({ from: w, id: u.e.id });
    }
    const fed = new Set<number>(), q: number[] = [];
    const reach = (v: number) => { if (!fed.has(v)) { fed.add(v); q.push(v); } };
    for (const k of adj[0]) if (cap[k] + cap[k ^ 1] > 1e-9) reach(to[k]);
    const turn: { from: number; id: string }[] = [];
    for (let h = 0, j = 0; ;) {
      if (h < q.length) { const v = q[h++]; next[v].forEach(reach); turn.push(...idle[v]); continue; }
      if (j >= turn.length) break;
      const r = turn[j++];
      if (!fed.has(r.from)) { revSet.add(r.id); reach(r.from); }
    }
  };
  // Maximaler Fluss je Netz (Edmonds-Karp: kürzeste Wege zuerst)
  for (const n of nets.values()) {
    const { to, cap, adj } = n.arcs;
    const size = n.nodes.size + 2;
    for (let guard = 0; guard < 10000; guard++) {
      const prev = new Int32Array(size).fill(-1);
      prev[0] = -2;
      const q = [0];
      for (let h = 0; h < q.length && prev[1] === -1; h++) {
        const u = q[h];
        for (const k of adj[u]) if (cap[k] > 1e-9 && prev[to[k]] === -1) { prev[to[k]] = k; q.push(to[k]); }
      }
      if (prev[1] === -1) break;
      let f = INF;
      for (let v = 1; v !== 0; v = to[prev[v] ^ 1]) f = Math.min(f, cap[prev[v]]);
      if (!(f > 1e-9) || !isFinite(f)) break;
      for (let v = 1; v !== 0; v = to[prev[v] ^ 1]) { cap[prev[v]] -= f; cap[prev[v] ^ 1] += f; }
    }
    for (const u of n.und) {
      const net = u.c - cap[u.arc]; // Nettofluss in gezeichneter Richtung
      if (net < -1e-6) revSet.add(u.e.id);
    }
    feedIdlePipes(n);
  }
  if (!revSet.size) return edgeMap;
  const m = new Map(edgeMap);
  for (const id of revSet) { const e = m.get(id)!; m.set(id, { ...e, from: e.to, to: e.from, fp: e.tp, tp: e.fp }); }
  return m;
}

function firstPort(ps: PortDef[], out: boolean, used?: Set<number>): number {
  for (let i = 0; i < ps.length; i++) if (ps[i].out === out && !used?.has(i)) return i;
  for (let i = 0; i < ps.length; i++) if (ps[i].bi && !used?.has(i)) return i;
  for (let i = 0; i < ps.length; i++) if (ps[i].out === out) return i;
  return -1;
}

/**
 * Splitter mit Item-Regeln: Mengen s je Item auf die Ausgänge verteilen, die es nehmen dürfen (zuerst `main` reihum, was
 * nicht passt nach `over`). caps = was jeder Ausgang höchstens nimmt. Steckt ein Item fest, weichen andere, die auch
 * woanders hinauskönnen – wie im Spiel, wo der volle Ausgang immer das nächste passende Teil nimmt.
 */
export function sortFlow(s: number[], may: { main: number[]; over: number[] }[], caps: number[]): number[][] {
  const out = s.map(() => caps.map(() => 0)), rest = [...s], room = [...caps];
  for (const stage of ['main', 'over'] as const) {
    // Alle Items laufen gleichzeitig ein; ist ein Ausgang voll, geht es mit den übrigen weiter
    let time = 1;
    const rate = [...rest];
    for (let guard = 0; time > 1e-12 && guard <= caps.length; guard++) {
      const into = caps.map(() => 0), open = may.map((w) => w[stage].filter((o) => room[o] > 1e-9));
      open.forEach((l, i) => { for (const o of l) into[o] += rate[i] / l.length; });
      let dt = time;
      into.forEach((v, o) => { if (v > 1e-12) dt = Math.min(dt, room[o] / v); });
      open.forEach((l, i) => { for (const o of l) { const v = (rate[i] / l.length) * dt; out[i][o] += v; rest[i] -= v; } });
      into.forEach((v, o) => { if (v > 1e-12) room[o] = Math.max(0, room[o] - v * dt); });
      time -= dt;
    }
  }
  const ways = may.map((w) => [...w.main, ...w.over]);
  rest.forEach((_, i) => {
    for (let guard = 0; rest[i] > 1e-9 && guard < 20; guard++) {
      // Kürzeste Kette von vollen Ausgängen zu einem freien: je Schritt macht ein Item Platz
      const from = new Map<number, { item: number; prev: number }>(), q = [...ways[i]];
      for (const o of q) from.set(o, { item: i, prev: -1 });
      let end = -1;
      for (let h = 0; h < q.length && end < 0; h++) {
        if (room[q[h]] > 1e-9) { end = q[h]; break; }
        out.forEach((r, j) => { if (r[q[h]] > 1e-9) for (const o of ways[j]) if (!from.has(o)) { from.set(o, { item: j, prev: q[h] }); q.push(o); } });
      }
      if (end < 0) break;
      let v = Math.min(rest[i], room[end]);
      for (let o = end; from.get(o)!.prev >= 0; o = from.get(o)!.prev) { const f = from.get(o)!; v = Math.min(v, out[f.item][f.prev]); }
      room[end] -= v; rest[i] -= v;
      for (let o = end; o >= 0; o = from.get(o)!.prev) { const f = from.get(o)!; out[f.item][o] += v; if (f.prev >= 0) out[f.item][f.prev] -= v; }
    }
  });
  return out;
}

function addMix(m: Rates, src: Rates | null, w: number) {
  if (!src || !(w > 0)) return;
  for (const it in src) m[it] = (m[it] || 0) + src[it] * w;
}

function normMix(m: Rates, fallback: (Rates | null)[]): Rates | null {
  let s = 0; for (const it in m) s += m[it];
  if (s > EPS) { const o: Rates = {}; for (const it in m) o[it] = m[it] / s; return o; }
  // Keine Menge: Itemarten trotzdem weitergeben (gleich gewichtet), damit Aufnahme berechnet werden kann
  const keys = new Set<string>();
  for (const f of fallback) if (f) for (const it in f) keys.add(it);
  if (!keys.size) return null;
  const o: Rates = {}; for (const it of keys) o[it] = 1 / keys.size;
  return o;
}

function dominant(items: Rates): string | undefined {
  let best: string | undefined, bv = 0;
  for (const it in items) if (items[it] > bv) { bv = items[it]; best = it; }
  return best;
}

function makeInfo(n: NodeEntity): Info {
  const I: Info = {
    n, t: T_NONE, ports: ports(n), ins: [], outs: [], outByPort: new Map(),
    need: {}, needKeys: [], prod: [], rate: 0, genMax: 0, powerMax: 0, esup: 1, eout: 1, eff: 1,
  };
  const count = Math.max(1, n.count || 1);
  const clock = n.clock ?? 1;
  const outPort = (fluid: boolean, taken: Set<number>) => {
    for (let i = 0; i < I.ports.length; i++) { const p = I.ports[i]; if (p.out && p.fluid === fluid && !taken.has(i)) { taken.add(i); return i; } }
    return -1;
  };
  switch (n.kind) {
    case 'machine': {
      I.t = T_MACHINE;
      const r = n.recipe ? RECIPES[n.recipe] : undefined;
      if (r) {
        const b = BUILDINGS[r.b];
        const amp = b && b.sl > 0 ? 1 + Math.min(n.sloops || 0, b.sl) / b.sl : 1;
        const cpm = (60 / r.t) * clock * count;
        for (const [it, a] of r.in) I.need[it] = (I.need[it] || 0) + a * cpm;
        const taken = new Set<number>();
        for (const [it, a] of r.out) I.prod.push({ item: it, rate: a * cpm * amp, port: outPort(!!ITEMS[it]?.liq, taken), mix: { [it]: 1 } });
        I.powerMax = machinePower(r.b, clock, n.sloops || 0, n.recipe) * count;
        if (I.prod.length === 1) I.mixConst = { [I.prod[0].item]: 1 };
      } else if (n.building) {
        I.powerMax = 0;
      }
      break;
    }
    case 'extractor': {
      I.t = T_EXTRACT;
      const b = BUILDINGS[n.building || ''];
      if (b && n.item) {
        const pur = b.noPurity ? 1 : PURITY[n.purity || 'normal'];
        I.rate = (b.rate || 0) * pur * clock * count;
        I.item = n.item;
        I.mixConst = { [n.item]: 1 };
      }
      if (b) I.powerMax = machinePower(n.building!, clock, 0) * count;
      break;
    }
    case 'generator': {
      I.t = T_GEN;
      const b = BUILDINGS[n.building || ''];
      if (b?.gen) {
        if (!b.fuel?.length) {
          I.genMax = b.gen * PURITY[n.purity || 'normal'] * count;
        } else {
          const fuel = n.item && b.fuel.includes(n.item) ? n.item : undefined;
          I.genMax = b.gen * clock * count;
          if (fuel) {
            const e = ITEMS[fuel]?.e || 1;
            I.need[fuel] = (I.genMax * 60) / e;
            if (b.water) I.need['Desc_Water_C'] = (I.genMax * b.water * 60) / 1000;
            const waste = b.waste?.[fuel];
            if (waste) I.prod.push({ item: waste[0], rate: I.need[fuel] * waste[1], port: outPort(false, new Set()), mix: { [waste[0]]: 1 } });
          }
        }
      }
      break;
    }
    case 'pressurizer': {
      I.t = T_NONE;
      I.powerMax = machinePower(n.building || 'Desc_FrackingSmasher_C', clock, 0) * count;
      break;
    }
    case 'source': {
      I.t = T_SOURCE; I.rate = n.rate || 0; I.item = n.item;
      if (n.item) I.mixConst = { [n.item]: 1 };
      break;
    }
    case 'sink': I.t = T_SINK; I.rate = n.rate || 0; break;
    case 'station': I.t = T_STATION; I.powerMax = BUILDINGS[n.building || '']?.p || 0; break;
    case 'awesome': I.t = T_AWESOME; I.powerMax = BUILDINGS['Desc_ResourceSink_C']?.p || 30; break;
    case 'depot': I.t = T_DEPOT; break;
    case 'splitter': I.t = T_SPLIT; if (hasRules(n.building)) I.ways = splitWays(n); break;
    case 'psplit': case 'pjunc': I.t = T_SPLIT; I.junc = true; break;
    case 'merger': I.t = T_MERGE; I.prio = n.building === PRIO_MERGER; break;
    case 'pmerge': I.t = T_MERGE; I.junc = true; break;
    // Ventil: ein Zulauf, ein Ablauf, dazwischen gedrosselt; zurück fließt nichts
    case 'valve': I.t = T_MERGE; I.limit = valveLimit(n); break;
    case 'storage': case 'tank': I.t = T_STORE; break;
  }
  I.needKeys = Object.keys(I.need);
  return I;
}
