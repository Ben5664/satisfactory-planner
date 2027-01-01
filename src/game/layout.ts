import { BUILDINGS, FOUNDATION, ITEMS, BELTS, PIPES, extractorFor, extractRate, type Milestones, type Purity } from './data';
import { assignNodes, type NodeUse, type ResourceNodes } from './nodes';
import { ports, footprint, IO_SIZE, PRESSURIZER } from './geometry';
import { straighten } from './align';
import { packBlocks, type Block, type PackArea, type PackInfo } from './pack';
import type { PlanResult } from './solver';
import type { EdgeEntity, LineEntity, NodeEntity, NodeKind } from '../model/types';
import { uid } from '../model/types';
import { recipeDef, isGenRecipe, isPowerItem, parseGenRecipe } from './power';

export interface BuildOptions {
  factoryId: string;
  lineId: string | null;
  maxClock: number; // 1 .. 2.5
  originX: number;
  originY: number;
  targets: { item: string; rate: number }[];
  /** Höchste nutzbare Band- und Rohrstufe (1-basiert) */
  beltMax: number;
  pipeMax: number;
  /** Erledigte Meilensteine (für die Wahl der Miner); fehlt = alle */
  ms?: Milestones;
  /** Reinheit der Vorkommen für automatisch gesetzte Abbaugebäude */
  purity?: Purity;
  /** Bevorzugter Miner für feste Rohstoffe */
  miner?: string;
  /** Vorhandene Vorkommen: Diese Rohstoffe kommen genau daher, ein Abbaugebäude je Vorkommen */
  nodes?: ResourceNodes[];
  /** Höchste Taktrate der Abbaugebäude auf diesen Vorkommen (sonst maxClock) */
  nodeClock?: number;
  /** Platzsparend: höchstens diese Fläche und so viele Etagen */
  area?: PackArea;
}

export interface Built { nodes: NodeEntity[]; edges: EdgeEntity[]; /** nur mit area: was das Packen ergeben hat */ pack?: PackInfo }

/** Höchstens so viele Maschinen untereinander in einer Reihe. */
const MAX_ROW = 16;
const LANE = 4; // Abstand der Verteiler-Spuren (m)
/** Spurbreite: Pipeline-Kreuzungen sind 4 × 4 m groß, Splitter 2 × 2 m */
const laneW = (fluid: boolean) => (fluid ? 6 : LANE);
/** halbe Größe eines Verteilers (Splitter bzw. Pipeline-Kreuzung) */
const halfOf = (fluid: boolean) => (fluid ? 2 : 1);
/** Anschluss eines Zusammenführers (0,1,2 rein = hinten, links, rechts; 3 raus) als Index der Pipeline-Kreuzung */
const mergePort = (p: number, fluid: boolean) => (fluid ? [0, 2, 3, 1][p] : p);
const MACHINE_GAP = 2;
const EPS = 1e-6;

const isLiq = (item: string) => !!ITEMS[item]?.liq;
const round = (v: number) => Math.round(v * 1e4) / 1e4;

export function tierFor(rate: number, fluid: boolean, max: number): number {
  const caps = fluid ? PIPES : BELTS;
  for (let t = 1; t <= max; t++) if (caps[t - 1] >= rate - 1e-6) return t;
  return max;
}

interface End { node: NodeEntity; port: number }
interface IO { item: string; per: number; port: number; fluid: boolean } // per = pro Maschine bei 100 %
interface Row { m: number; clock: number; busOf: number[]; y: number; ins: (End | null)[]; outs: (End | null)[] }
interface Group {
  recipe: string; b: string; total: number;
  /** Generator: verbrannter Brennstoff (statt Rezept) */
  fuel?: string;
  inItems: IO[]; outItems: IO[]; primary: number;
  rows: Row[]; depth: number; order: number; l: number; w: number;
  x: number; y: number; width: number; height: number;
}
interface ConsRef { g: Group; row: Row; j: number; rate: number; depth: number; order: number }
interface Bus { cons: ConsRef[]; demand: number; sink?: string; /** Rest neben den Verbrauchern, der an den Ausgang geht */ sinkRest?: number; ins: { end: End; rate: number }[] }
interface Unit { g: Group; row: Row; j: number }

/**
 * Baut aus einem Optimierungsergebnis eine echte Anlage: einzelne Maschinen,
 * Splitter-Ketten an den Eingängen, Merger-Ketten an den Ausgängen und Sammelbänder
 * dazwischen – mit der kleinsten Bandstufe, die den Durchsatz schafft.
 *
 * Splitter teilen im Spiel gleichmäßig. Damit kein Sammelband zu wenig bekommt, liefert jede
 * Maschinenreihe genau einem Sammelband zu; die Taktrate der Reihe ist so gewählt, dass die
 * Menge exakt passt. Nur bei Nebenprodukten und Kreisläufen wird auf Verteiler zurückgegriffen.
 */
export function buildFromPlan(plan: PlanResult, o: BuildOptions): Built {
  if (!o.area) {
    const { nodes, edges } = construct(plan, o);
    // Reste unter einem Meter (z. B. zwischen Sammelband und Reihe) gerade ziehen
    return { nodes: pulled(nodes, edges), edges };
  }
  // Mehrere Zuschnitte der Reihen und zwei Reihenfolgen probieren: die wenigsten Etagen gewinnen, dann die dichteste Packung
  const area = { ...o.area, x: o.originX, y: o.originY };
  let best: (Built & { pack: PackInfo }) | null = null;
  for (const part of [1, 2, 3]) for (const tall of [false, true]) {
    const { nodes, edges, blocks } = construct(plan, o, part);
    const pack = packBlocks(blocks, edges, area, tall);
    if (!best || pack.floors < best.pack.floors) best = { nodes, edges, pack };
  }
  const { nodes, edges, pack } = best!;
  if (!pack.fits) return best!;
  // Gerade ziehen nur, wenn danach noch alles auf der Fläche steht
  const straight = pulled(nodes, edges), was = new Map(nodes.map((n) => [n.id, n]));
  const inside = (n: NodeEntity) => {
    const q = was.get(n.id)!, [w, l] = footprint(n);
    return (q.x === n.x && q.y === n.y) || (n.x >= pack.x && n.y >= pack.y && n.x + w <= pack.x + area.w && n.y + l <= pack.y + area.l);
  };
  return { nodes: straight.every(inside) ? straight : nodes, edges, pack };
}

/** Kleinste Fläche (beide Seiten um gleich viele Fundamente vergrößert), auf die der Plan mit den erlaubten Etagen passt */
export function enoughArea(plan: PlanResult, o: BuildOptions & { area: PackArea }): PackArea | null {
  const at = (k: number): PackArea => ({ ...o.area, w: o.area.w + k * FOUNDATION, l: o.area.l + k * FOUNDATION });
  const fits = (k: number) => !!buildFromPlan(plan, { ...o, area: at(k) }).pack?.fits;
  let hi = 1;
  while (!fits(hi)) { hi *= 2; if (hi > 256) return null; }
  for (let lo = hi >> 1; hi - lo > 1;) { const mid = (lo + hi) >> 1; if (fits(mid)) hi = mid; else lo = mid; }
  return at(hi);
}

const pulled = (nodes: NodeEntity[], edges: EdgeEntity[]) => {
  const fixed = new Map(straighten(new Map(nodes.map((n) => [n.id, n])), edges, () => true).nodes.map((n) => [n.id, n]));
  return nodes.map((n) => fixed.get(n.id) ?? n);
};

/** part: Platzsparend – längste Reihe, die auf die Fläche passt, geteilt durch diese Zahl */
function construct(plan: PlanResult, o: BuildOptions, part = 1): { nodes: NodeEntity[]; edges: EdgeEntity[]; blocks: Block[] } {
  const gap = o.area ? 0 : MACHINE_GAP;
  const blocks: Block[] = [];
  let block: Block = { kind: 'row', depth: 0, nodes: [] };
  const startBlock = (kind: Block['kind'], depth = 0, building?: string) => { blocks.push((block = { kind, depth, building, nodes: [] })); };
  const nodes: NodeEntity[] = [];
  const edges: EdgeEntity[] = [];
  const cmax = (fluid: boolean) => (fluid ? PIPES[o.pipeMax - 1] : BELTS[o.beltMax - 1]);
  const mk = (kind: NodeKind, p: Partial<NodeEntity>): NodeEntity => {
    const n: NodeEntity = { id: uid(), type: 'node', factoryId: o.factoryId, v: 0, kind, x: 0, y: 0, clock: 1, sloops: 0, lineId: o.lineId, ...p };
    nodes.push(n);
    block.nodes.push(n);
    return n;
  };
  const link = (a: End, b: End, rate: number, fluid: boolean) => {
    edges.push({ id: uid(), type: 'edge', factoryId: o.factoryId, v: 0, from: a.node.id, fp: a.port, to: b.node.id, tp: b.port, tier: tierFor(rate, fluid, fluid ? o.pipeMax : o.beltMax) });
  };

  // ---------- A) Rezeptgruppen und Mengenaufteilung ----------
  const groups: Group[] = [];
  for (const pr of plan.recipes) {
    const r = recipeDef(pr.recipe);
    if (!r || !(pr.machines > 1e-9)) continue;
    const cpm = 60 / r.t;
    const fuel = isGenRecipe(pr.recipe) ? parseGenRecipe(pr.recipe).fuel : undefined;
    const probe = (fuel ? { kind: 'generator', building: r.b, item: fuel } : { kind: 'machine', recipe: pr.recipe }) as NodeEntity;
    const ps = ports(probe);
    const takePort = (out: boolean, fluid: boolean, used: Set<number>) => {
      for (let i = 0; i < ps.length; i++) if (ps[i].out === out && ps[i].fluid === fluid && !used.has(i)) { used.add(i); return i; }
      return -1;
    };
    const ui = new Set<number>(), uo = new Set<number>();
    const io = (used: Set<number>, out: boolean) => ([item, a]: [string, number]) => ({ item, per: a * cpm, port: takePort(out, isLiq(item), used), fluid: isLiq(item) });
    const [l, w] = footprint(probe);
    groups.push({
      recipe: pr.recipe, b: r.b, total: pr.machines, fuel,
      // Strom ist kein Gut auf einem Band: er geht ins Stromnetz
      inItems: r.in.map(io(ui, false)), outItems: r.out.filter(([it]) => !isPowerItem(it)).map(io(uo, true)), primary: 0,
      rows: [], depth: 1, order: groups.length, l, w, x: 0, y: 0, width: 0, height: 0,
    });
  }

  const producers = new Map<string, { g: Group; j: number }[]>();
  const consumers = new Map<string, Group[]>();
  for (const g of groups) {
    g.outItems.forEach((it, j) => (producers.get(it.item) || producers.set(it.item, []).get(it.item)!).push({ g, j }));
    for (const it of g.inItems) (consumers.get(it.item) || consumers.set(it.item, []).get(it.item)!).push(g);
  }

  // Tiefe (längster Weg ab Rohstoffen)
  const state = new Map<Group, number>();
  const depthOf = (g: Group): number => {
    const s = state.get(g);
    if (s === -1) return 0;
    if (s !== undefined) return s;
    state.set(g, -1);
    let d = 1;
    for (const it of g.inItems) for (const p of producers.get(it.item) || []) if (p.g !== g) d = Math.max(d, depthOf(p.g) + 1);
    state.set(g, d);
    return d;
  };
  for (const g of groups) g.depth = depthOf(g);
  const maxDepth = Math.max(1, ...groups.map((g) => g.depth));

  // Ausgänge (Ziel + Überschuss) und Rohstoffquellen
  const sinkSpecs = new Map<string, { label: string; rate: number }[]>();
  const addSink = (item: string, label: string, rate: number) => { if (rate > EPS) (sinkSpecs.get(item) || sinkSpecs.set(item, []).get(item)!).push({ label, rate }); };
  for (const t of o.targets) if (t.item && t.rate > 0 && !isPowerItem(t.item)) addSink(t.item, 'target', t.rate);
  for (const [item, rate] of Object.entries(plan.surplus)) addSink(item, 'surplus', rate);
  const srcSpecs = new Map<string, { label: string; rate: number }[]>();
  const addSrc = (item: string, label: string, rate: number) => { if (rate > EPS) (srcSpecs.get(item) || srcSpecs.set(item, []).get(item)!).push({ label, rate }); };
  for (const [item, rate] of Object.entries(plan.mined)) addSrc(item, 'raw', rate);
  for (const [item, rate] of Object.entries(plan.inputsUsed)) addSrc(item, 'input', rate);

  // Hauptprodukt je Gruppe: das erste Produkt, das gebraucht wird
  for (const g of groups) {
    const j = g.outItems.findIndex((it) => consumers.has(it.item) || sinkSpecs.has(it.item));
    g.primary = Math.max(0, j);
  }

  const rowsFor = (g: Group, x: number, bus: number): Row[] => {
    if (!(x > 1e-5)) return [];
    const n = Math.max(1, Math.ceil(x / o.maxClock - EPS));
    const clock = Math.round((x / n) * 1e7) / 1e7;
    let per = o.area ? Math.max(1, Math.floor(Math.min(MAX_ROW, Math.floor(o.area.l / g.w)) / part)) : MAX_ROW;
    for (const it of [...g.inItems, ...g.outItems]) per = Math.min(per, Math.max(1, Math.floor(cmax(it.fluid) / (it.per * clock) + 1e-9)));
    const L = Math.ceil(n / per);
    const rows: Row[] = [];
    for (let i = 0; i < L; i++) {
      const busOf = g.outItems.map(() => -1);
      busOf[g.primary] = bus;
      rows.push({ m: Math.floor(n / L) + (i < n % L ? 1 : 0), clock, busOf, y: 0, ins: [], outs: [] });
    }
    return rows;
  };

  const consByRow = new Map<Row, { bus: Bus; ref: ConsRef }[]>();
  /** Verbraucher eines Items zu Sammelbändern bündeln (je höchstens eine volle Bandstufe). */
  const busesFor = (item: string): Bus[] => {
    const C = cmax(isLiq(item));
    const cons: ConsRef[] = [];
    for (const g of consumers.get(item) || []) {
      const j = g.inItems.findIndex((it) => it.item === item);
      if (g.inItems[j].port < 0) continue;
      g.rows.forEach((row, r) => cons.push({ g, row, j, rate: g.inItems[j].per * row.clock * row.m, depth: g.depth, order: g.order * 1000 + r }));
    }
    cons.sort((a, b) => a.depth - b.depth || a.order - b.order);
    const buses: Bus[] = [];
    for (const c of cons) {
      let last = buses[buses.length - 1];
      if (last && last.demand + c.rate <= C + EPS) { last.cons.push(c); last.demand += c.rate; }
      else buses.push((last = { cons: [c], demand: c.rate, ins: [] }));
      (consByRow.get(c.row) || consByRow.set(c.row, []).get(c.row)!).push({ bus: last, ref: c });
    }
    return buses;
  };

  /** Reihe an einer Maschinengrenze teilen (vor dem Bauen); Verbraucher-Bezüge werden mitgeteilt. */
  const fanRows = new Set<Row>();
  const splitRow = (g: Group, row: Row, k: number): Row => {
    const nr: Row = { m: k, clock: row.clock, busOf: [...row.busOf], y: 0, ins: [], outs: [] };
    row.m -= k;
    g.rows.splice(g.rows.indexOf(row) + 1, 0, nr);
    for (const { bus, ref } of consByRow.get(row) || []) {
      const per = g.inItems[ref.j].per * row.clock;
      ref.rate = per * row.m;
      const nref: ConsRef = { ...ref, row: nr, rate: per * k };
      bus.cons.splice(bus.cons.indexOf(ref) + 1, 0, nref);
      (consByRow.get(nr) || consByRow.set(nr, []).get(nr)!).push({ bus, ref: nref });
    }
    return nr;
  };

  // Zuteilung der Erzeuger zu den Sammelbändern. Feste Reihen (Nebenprodukte, schon festgelegte
  // Gruppen) kommen ungeteilt oder an Maschinengrenzen geteilt auf ein Band. Den Rest füllen frei
  // teilbare Erzeuger exakt auf: Rohstoffquellen und Gruppen, deren Taktrate noch wählbar ist.
  // Was übrig bleibt, geht an die Ausgänge (Ziel/Überschuss).
  const busMap = new Map<string, Bus[]>();
  const alloc = new Map<Group, { bus: number; amt: number }[]>();
  const srcAlloc = new Map<string, { label: string; bus: number; amt: number }[]>();
  const fanout = new Map<string, { u: Unit; rate: number; parts: { bus: number; amt: number }[] }[]>();
  const processed = new Set<Group>();
  const unitRate = (u: Unit) => u.g.outItems[u.j].per * u.row.clock * u.row.m;
  const allocate = (item: string) => {
    const buses = busesFor(item);
    busMap.set(item, buses);
    const left = buses.map((b) => b.demand);
    const argmax = () => { let bi = 0; for (let i = 1; i < left.length; i++) if (left[i] > left[bi]) bi = i; return bi; };
    const fixed: Unit[] = [];
    const free: { g?: Group; label?: string; amt: number }[] = [];
    for (const s of srcSpecs.get(item) || []) free.push({ label: s.label, amt: s.rate });
    const ps = [...(producers.get(item) || [])].sort((a, b) => a.g.depth - b.g.depth || a.g.order - b.g.order);
    for (const p of ps) {
      if (processed.has(p.g)) for (const row of p.g.rows) fixed.push({ g: p.g, row, j: p.j });
      else free.push({ g: p.g, amt: p.g.total * p.g.outItems[p.j].per });
    }
    const putRow = (u: Unit, bi: number) => { u.row.busOf[u.j] = bi; left[bi] -= unitRate(u); };
    // 1) feste Reihen ungeteilt aufs Band mit dem größten offenen Bedarf
    let rest: Unit[] = [];
    for (const u of fixed.sort((a, b) => unitRate(b) - unitRate(a))) {
      const bi = left.length ? argmax() : -1;
      if (bi >= 0 && left[bi] >= unitRate(u) - EPS) putRow(u, bi); else rest.push(u);
    }
    // 2) übrige feste Reihen an Maschinengrenzen teilen, um offene Lücken zu füllen
    const rest2: Unit[] = [];
    for (const u of rest) {
      const q = u.g.outItems[u.j].per * u.row.clock;
      let done = false;
      while (!done && left.length && !fanRows.has(u.row)) {
        const bi = argmax();
        const k = Math.min(u.row.m, Math.floor((left[bi] + EPS) / q));
        if (k <= 0) break;
        if (k === u.row.m) { putRow(u, bi); done = true; } else putRow({ ...u, row: splitRow(u.g, u.row, k) }, bi);
      }
      if (!done) rest2.push(u);
    }
    rest = rest2;
    // 3) teilbare Erzeuger füllen exakt auf (Reste unter 0,001/min sind Rundung)
    const spare: typeof free = [];
    let bi = 0;
    const put = (f: (typeof free)[number], bus: number, amt: number) => {
      if (f.g) (alloc.get(f.g) || alloc.set(f.g, []).get(f.g)!).push({ bus, amt });
      else (srcAlloc.get(item) || srcAlloc.set(item, []).get(item)!).push({ label: f.label!, bus, amt });
    };
    for (const f of free) {
      let have = f.amt;
      while (have > 1e-3 && bi < left.length) {
        const amt = Math.min(have, left[bi]);
        if (amt > 1e-3) put(f, bi, amt);
        left[bi] -= amt; have -= amt;
        if (left[bi] <= 1e-3) bi++;
      }
      if (have > 1e-3) spare.push({ ...f, amt: have });
    }
    // 4) Ausgänge: Reste auf eigene Sammelbänder bis zur Bandgrenze
    const sinks = sinkSpecs.get(item);
    if (sinks?.length) {
      const C = cmax(isLiq(item));
      const label = sinks.some((x) => x.label === 'target') ? 'target' : 'surplus';
      const first = buses.length;
      const sinkBus = (need: number) => {
        for (let i = first; i < buses.length; i++) if (buses[i].demand + need <= C + EPS) return i;
        buses.push({ cons: [], demand: 0, sink: label, ins: [] });
        left.push(0);
        return buses.length - 1;
      };
      for (const u of rest) { const r = unitRate(u); const i = sinkBus(r); u.row.busOf[u.j] = i; buses[i].demand += r; }
      rest = [];
      for (const f of spare) {
        let have = f.amt;
        while (have > 1e-3) {
          const i = sinkBus(Math.min(have, 1e-3 * 2));
          const amt = Math.min(have, C - buses[i].demand);
          put(f, i, amt); buses[i].demand += amt; have -= amt;
        }
      }
    } else {
      for (const f of spare) put(f, Math.max(0, buses.length - 1), f.amt);
    }
    // 5) Notlösung: feste Reihen, die nirgends passen, per Splitter aufteilen
    if (rest.length && buses.length) {
      const fan = fanout.get(item) || fanout.set(item, []).get(item)!;
      for (const u of rest) {
        const parts: { bus: number; amt: number }[] = [];
        let have = unitRate(u);
        for (let i = 0; i < left.length && have > EPS; i++) {
          const amt = Math.min(have, left[i]);
          if (amt > EPS) { parts.push({ bus: i, amt }); left[i] -= amt; have -= amt; }
        }
        if (have > EPS) parts.push({ bus: buses.length - 1, amt: have });
        if (parts.length === 1) u.row.busOf[u.j] = parts[0].bus;
        else { fan.push({ u, rate: unitRate(u), parts }); fanRows.add(u.row); u.row.busOf[u.j] = -2; }
      }
    }
  };
  /**
   * Rohstoff aus angegebenen Vorkommen: Jedes Vorkommen hat genau ein Abbaugebäude und seine feste Menge.
   * Darum richten sich hier die Sammelbänder nach den Vorkommen (gebündelt bis zur Bandgrenze), und die
   * Maschinenreihen dahinter werden so geteilt, dass jedes Band exakt aufgebraucht wird.
   */
  const nodeUses = new Map<string, { use: NodeUse; bus: number }[]>();
  const allocateNodes = (item: string) => {
    const C = cmax(isLiq(item));
    const cons = busesFor(item).flatMap((b) => b.cons);
    const demand = cons.reduce((s, c) => s + c.rate, 0);
    const sinks = sinkSpecs.get(item);
    const want = demand + (sinks || []).reduce((s, x) => s + x.rate, 0);
    // Was sonst noch liefert: feste Reihen (Nebenprodukte) und Zulieferungen
    const sup: { amt: number; put(bus: number): void }[] = [];
    for (const p of producers.get(item) || []) for (const row of p.g.rows) {
      const u = { g: p.g, row, j: p.j };
      sup.push({ amt: unitRate(u), put: (bus) => { row.busOf[p.j] = bus; } });
    }
    for (const s of srcSpecs.get(item) || []) {
      if (s.label === 'raw') continue;
      for (let have = s.rate; have > 1e-3; have -= C) {
        const amt = Math.min(have, C);
        sup.push({ amt, put: (bus) => { (srcAlloc.get(item) || srcAlloc.set(item, []).get(item)!).push({ label: s.label, bus, amt }); } });
      }
    }
    const uses: { use: NodeUse; bus: number }[] = [];
    nodeUses.set(item, uses);
    const other = sup.reduce((s, x) => s + x.amt, 0);
    for (const use of assignNodes(item, Math.max(0, want - other), o.nodes!, { ms: o.ms, miner: o.miner, clock: o.nodeClock ?? o.maxClock, beltMax: o.beltMax, pipeMax: o.pipeMax }))
      sup.push({ amt: use.rate, put: (bus) => { uses.push({ use, bus }); } });

    // Lieferungen zu Bändern bündeln: je auf das vollste Band, auf das sie noch passen
    const buses: Bus[] = [];
    busMap.set(item, buses);
    const size: number[] = [];
    for (const s of sup.sort((a, b) => b.amt - a.amt)) {
      let bi = -1;
      size.forEach((v, i) => { if (v + s.amt <= C + EPS && (bi < 0 || v > size[bi])) bi = i; });
      if (bi < 0) { bi = size.length; size.push(0); buses.push({ cons: [], demand: 0, ins: [] }); }
      size[bi] += s.amt;
      s.put(bi);
    }
    // Verbraucher der Reihe nach auf die Bänder; an der Grenze wird die Reihe geteilt
    let bi = 0;
    let room = size[0] ?? 0;
    const next = () => { bi++; room = size[bi] ?? 0; };
    for (let c of cons) {
      while (room <= 1e-3 && bi < size.length - 1) next();
      while (c.rate > room + 1e-3 && bi < size.length - 1 && !fanRows.has(c.row)) {
        const rest = splitRowAt(c, room);
        buses[bi].cons.push(c); buses[bi].demand += c.rate;
        next();
        c = rest;
      }
      if (!buses[bi]) break;
      buses[bi].cons.push(c); buses[bi].demand += c.rate; room -= c.rate;
    }
    for (const bus of buses) for (const ref of bus.cons) for (const e of consByRow.get(ref.row) || []) if (e.ref === ref) e.bus = bus;
    // Der Rohstoff selbst ist auch Ziel: was die Verbraucher übrig lassen, geht an den Ausgang
    if (sinks?.length) for (; bi < size.length; next()) {
      if (room <= 1e-3) continue;
      const bus = buses[bi];
      bus.sink = sinks.some((x) => x.label === 'target') ? 'target' : 'surplus';
      if (bus.cons.length) bus.sinkRest = room; else bus.demand = room;
    }
  };
  /** Reihe so teilen, dass der Verbraucher `ref` genau `rate` abnimmt; der Rest wird eine neue Reihe (eigene Taktrate). */
  const splitRowAt = (ref: ConsRef, rate: number): ConsRef => {
    const { g, row } = ref;
    const total = row.m * row.clock, xa = total * (rate / ref.rate), xb = total - xa;
    const count = (x: number) => Math.max(1, Math.ceil(x / o.maxClock - EPS));
    const nr: Row = { m: count(xb), clock: xb / count(xb), busOf: [...row.busOf], y: 0, ins: [], outs: [] };
    row.m = count(xa); row.clock = xa / row.m;
    g.rows.splice(g.rows.indexOf(row) + 1, 0, nr);
    let res = ref;
    for (const { bus, ref: r } of [...(consByRow.get(row) || [])]) {
      const per = g.inItems[r.j].per;
      r.rate = per * xa;
      const nref: ConsRef = { ...r, row: nr, rate: per * xb };
      const at = bus.cons.indexOf(r);
      if (at >= 0) bus.cons.splice(at + 1, 0, nref);
      (consByRow.get(nr) || consByRow.set(nr, []).get(nr)!).push({ bus, ref: nref });
      if (r === ref) res = nref;
    }
    return res;
  };
  const fromNodes = (item: string) => !!plan.mined[item] && !!o.nodes?.some((n) => n.item === item && n.count > 0);
  const ready = (item: string, self: Group) =>
    !fromNodes(item) &&
    (consumers.get(item) || []).every((c) => c !== self && processed.has(c)) &&
    (producers.get(item) || []).every((p) => p.j === p.g.primary || processed.has(p.g));
  for (const g of [...groups].sort((a, b) => b.depth - a.depth || a.order - b.order)) {
    const main = g.outItems[g.primary];
    if (main && !busMap.has(main.item) && ready(main.item, g)) allocate(main.item);
    const al = alloc.get(g);
    g.rows = al?.length ? al.flatMap((a) => rowsFor(g, a.amt / main.per, a.bus)) : rowsFor(g, g.total, -1);
    processed.add(g);
  }
  // Übrige Items (Nebenprodukte, Kreisläufe, reine Rohstoffe) – alle Reihen stehen jetzt fest
  const rest = [...new Set<string>([...consumers.keys(), ...sinkSpecs.keys(), ...producers.keys()])].filter((item) => !busMap.has(item));
  // Erst alle anderen, dann die Rohstoffe aus Vorkommen: Sie teilen Reihen passend zu den Vorkommen
  for (const item of rest) if (!fromNodes(item)) allocate(item);
  for (const item of rest) if (fromNodes(item)) allocateNodes(item);

  // ---------- B) Gebäude platzieren ----------
  for (const g of groups) {
    const nIn = g.inItems.length, nOut = g.outItems.length;
    const pitch = g.w + gap;
    const wIn = g.inItems.reduce((s, it) => s + laneW(it.fluid), 0), wOut = g.outItems.reduce((s, it) => s + laneW(it.fluid), 0);
    g.width = (nIn ? wIn + 2 : 0) + g.l + (nOut ? wOut + 2 : 0);
    g.height = g.rows.reduce((s, r) => s + r.m * pitch + 6, 0);
  }
  const columns: Group[][] = [];
  for (let d = 1; d <= maxDepth; d++) columns.push(groups.filter((g) => g.depth === d));
  // Spalte 0: Abbaugebäude auf Vorkommen (Rohstoffe) und Zulieferungen aus anderen Fabriken
  const purity: Purity = o.purity || 'normal';
  const rawB = new Map<string, string>();
  for (const item of Object.keys(plan.mined)) { const b = extractorFor(item, o.ms, o.miner); if (b) rawB.set(item, b); }
  const col0 = Math.max(6, ...[...rawB.values()].map((b) => (BUILDINGS[b].well ? Math.max(BUILDINGS[b].l, BUILDINGS[PRESSURIZER].l) : BUILDINGS[b].l)));
  const colX: number[] = [];
  const chanW = 16; // Platz für Sammelbänder vor jeder Spalte
  let x = o.originX;
  colX[0] = x;
  x += col0 + chanW;
  for (let c = 0; c < columns.length; c++) {
    colX[c + 1] = x;
    x += Math.max(8, ...columns[c].map((g) => g.width)) + chanW;
  }
  colX[maxDepth + 1] = x;

  for (let c = 0; c < columns.length; c++) {
    let y = o.originY;
    for (const g of columns[c]) {
      g.x = colX[c + 1]; g.y = y;
      buildGroup(g);
      y += g.height + 10;
    }
  }

  function buildGroup(g: Group) {
    const nIn = g.inItems.length;
    const laneOff = (items: { fluid: boolean }[], j: number) => items.slice(0, j).reduce((s, it) => s + laneW(it.fluid), 0);
    const mx = g.x + (nIn ? laneOff(g.inItems, nIn) + 2 : 0);
    const pitch = g.w + gap;
    let y = g.y;
    for (const row of g.rows) {
      const m = row.m;
      row.y = y;
      startBlock('row', g.depth, g.b);
      const ms: NodeEntity[] = [];
      for (let k = 0; k < m; k++) {
        const at = { building: g.b, clock: row.clock, x: mx, y: y + k * pitch, rot: 0 };
        ms.push(g.fuel ? mk('generator', { ...at, item: g.fuel }) : mk('machine', { ...at, recipe: g.recipe }));
      }
      // Eingänge: Splitter-Ketten links
      g.inItems.forEach((it, j) => {
        row.ins[j] = null;
        if (it.port < 0) return;
        const per = it.per * row.clock;
        if (m === 1) { row.ins[j] = { node: ms[0], port: it.port }; return; }
        const lx = g.x + laneOff(g.inItems, j);
        const sp: NodeEntity[] = [];
        for (let k = 0; k < m - 1; k++) sp.push(mk(it.fluid ? 'pjunc' : 'splitter', { x: lx, y: portY(ms[k], it.port) - halfOf(it.fluid), rot: 1 }));
        for (let k = 0; k < m - 1; k++) {
          link({ node: sp[k], port: 2 }, { node: ms[k], port: it.port }, per, it.fluid);
          const next: End = k < m - 2 ? { node: sp[k + 1], port: 0 } : { node: ms[m - 1], port: it.port };
          link({ node: sp[k], port: 1 }, next, per * (m - k - 1), it.fluid);
        }
        row.ins[j] = { node: sp[0], port: 0 };
      });
      // Ausgänge: Merger-Ketten rechts
      g.outItems.forEach((it, j) => {
        row.outs[j] = null;
        if (it.port < 0) return;
        const per = it.per * row.clock;
        if (m === 1) { row.outs[j] = { node: ms[0], port: it.port }; return; }
        const lx = mx + g.l + 2 + laneOff(g.outItems, j);
        const mg: NodeEntity[] = [];
        const mp = (p: number) => mergePort(p, it.fluid);
        for (let k = 1; k < m; k++) mg.push(mk(it.fluid ? 'pjunc' : 'merger', { x: lx, y: portY(ms[k], it.port) - halfOf(it.fluid), rot: 1 }));
        link({ node: ms[0], port: it.port }, { node: mg[0], port: mp(0) }, per, it.fluid);
        for (let k = 1; k < m; k++) {
          link({ node: ms[k], port: it.port }, { node: mg[k - 1], port: mp(2) }, per, it.fluid);
          if (k < m - 1) link({ node: mg[k - 1], port: mp(3) }, { node: mg[k], port: mp(0) }, per * (k + 1), it.fluid);
        }
        row.outs[j] = { node: mg[m - 2], port: mp(3) };
      });
      y += m * pitch + 6;
    }
  }

  // ---------- C) Sammelbänder je Item ----------
  let srcY = o.originY, sinkY = o.originY;
  const newSource = (item: string, label: string, rate: number): End => {
    startBlock('src');
    const n = mk('source', { item, rate: Math.floor(rate * 1e4 + 1e-3) / 1e4, label, x: colX[0] + col0 - IO_SIZE[0], y: srcY });
    srcY += 8;
    return { node: n, port: 0 };
  };
  let wells = 0;
  const placeExtractor = (item: string, b: string, purity: Purity, clock: number): End => {
    const def = BUILDINGS[b];
    startBlock('src');
    // Quellenextraktoren brauchen einen Quellenkompressor (bis zu 8 Satelliten je Quelle)
    if (def.well && wells++ % 8 === 0) {
      mk('pressurizer', { building: PRESSURIZER, x: colX[0] + col0 - BUILDINGS[PRESSURIZER].l, y: srcY });
      srcY += BUILDINGS[PRESSURIZER].w + 2;
    }
    const e = mk('extractor', { building: b, item, purity: def.noPurity ? undefined : purity, clock, x: colX[0] + col0 - def.l, y: srcY, rot: 0 });
    srcY += def.w + 2;
    return { node: e, port: 0 };
  };
  /** Abbaugebäude für eine Menge: so wenige wie möglich, Taktrate passend, je Gebäude höchstens ein volles Band. */
  const newExtractors = (item: string, b: string, amt: number): { end: End; rate: number }[] => {
    const per = extractRate(b, purity);
    const cap = Math.min(per * o.maxClock, cmax(isLiq(item)));
    const n = Math.max(1, Math.ceil(amt / cap - EPS));
    // Taktrate exakt: schon ein Hauch zu viel frisches Wasser würde einen Rückführkreislauf im
    // Merger verdrängen und die Anlage zum Stehen bringen (wie im Spiel).
    const clock = Math.max(0.01, amt / n / per);
    const res: { end: End; rate: number }[] = [];
    for (let k = 0; k < n; k++) res.push({ end: placeExtractor(item, b, purity, clock), rate: amt / n });
    return res;
  };
  const chanCount = new Map<number, number>();
  for (const [item, buses] of busMap) {
    const fluid = isLiq(item);
    // Abbau und Zulieferungen zuerst in den Sammelstrang, Maschinenausgänge zuletzt: Fehlt unten
    // etwas Abnahme, staut der Merger dann den größten Zulauf – das sind die Miner, die gefahrlos
    // zurückstauen – und nicht eine Rückführung (z. B. Wasser), die sonst die Anlage lahmlegt.
    for (const { use, bus } of nodeUses.get(item) || [])
      buses[bus].ins.push({ end: placeExtractor(item, use.building, use.purity, use.clock), rate: use.rate });
    for (const s of srcAlloc.get(item) || []) {
      if (!buses[s.bus]) continue;
      const b = s.label === 'raw' ? rawB.get(item) : undefined;
      if (b) buses[s.bus].ins.push(...newExtractors(item, b, s.amt));
      else buses[s.bus].ins.push({ end: newSource(item, s.label, s.amt), rate: s.amt });
    }
    for (const p of producers.get(item) || []) for (const row of p.g.rows) {
      const end = row.outs[p.j], b = row.busOf[p.j];
      if (end && b >= 0 && buses[b]) buses[b].ins.push({ end, rate: p.g.outItems[p.j].per * row.clock * row.m });
    }
    for (const f of fanout.get(item) || []) {
      const end = f.u.row.outs[f.u.j];
      if (!end) continue;
      const n = end.node;
      const [fx] = footprint(n);
      startBlock('bus', f.u.g.depth + 0.25);
      const outsE = splitChain(end, f.parts.length, n.x + fx + 3, n.y + 2, fluid, f.rate, 0);
      f.parts.forEach((p, i) => buses[p.bus]?.ins.push({ end: outsE[i], rate: p.amt }));
    }
    for (const bus of buses) buildBus(item, bus, fluid);
  }

  function buildBus(item: string, bus: Bus, fluid: boolean) {
    if (!bus.ins.length) return;
    const cons: { end: End; rate: number; depth: number }[] = [];
    if (bus.sink) {
      const rate = bus.sinkRest ?? bus.demand;
      startBlock('sink');
      const n = mk('sink', { item, rate: bus.sink === 'target' ? round(rate) : 0, label: bus.sink, x: colX[maxDepth + 1], y: sinkY });
      sinkY += 8;
      cons.push({ end: { node: n, port: 0 }, rate, depth: maxDepth + 1 });
    }
    if (!bus.sink || bus.sinkRest !== undefined) {
      for (const c of bus.cons) { const end = c.row.ins[c.j]; if (end) cons.push({ end, rate: c.rate, depth: c.depth }); }
    }
    if (!cons.length) return;
    const col = Math.min(...cons.map((c) => c.depth));
    const slot = chanCount.get(col) || 0;
    chanCount.set(col, slot + 1);
    const bx = colX[col] - chanW + 2 + (slot % 3) * LANE + Math.floor(slot / 3) * 0.5;
    const by = Math.round(Math.min(...cons.map((c) => c.end.node.y), ...bus.ins.map((i) => i.end.node.y)));
    const total = bus.ins.reduce((s, i) => s + i.rate, 0);
    if (bus.ins.length === 1 && cons.length === 1) { link(bus.ins[0].end, cons[0].end, total, fluid); return; }
    startBlock('bus', col - 0.5);
    let trunk: End;
    let yy = by;
    if (bus.ins.length === 1) trunk = bus.ins[0].end;
    else {
      const r = mergeChain(bus.ins, bx, yy, fluid, total);
      trunk = r.end; yy = r.y + (fluid ? 6 : 3); // Pipeline-Kreuzungen sind 4 m lang
    }
    if (cons.length === 1) { link(trunk, cons[0].end, total, fluid); return; }
    const outsE = splitChain(trunk, cons.length, bx, yy, fluid, total, 1);
    cons.forEach((c, i) => link(outsE[i], c.end, c.rate, fluid));
  }

  /** Splitter-Kette (senkrecht, Drehung 1): liefert k Ausgänge. */
  function splitChain(input: End, k: number, x0: number, y0: number, fluid: boolean, rate: number, rot: number): End[] {
    const res: End[] = [];
    let prev = input;
    let y = y0;
    const t = Math.max(1, Math.ceil((k - 1) / 2));
    for (let i = 0; i < t; i++) {
      const s = mk(fluid ? 'pjunc' : 'splitter', { x: Math.round(x0), y: Math.round(y), rot });
      link(prev, { node: s, port: 0 }, rate, fluid);
      const sides = rot === 1 ? [2, 3] : [3, 2];
      for (const p of sides) if (res.length < k - (i === t - 1 ? 1 : 0)) res.push({ node: s, port: p });
      prev = { node: s, port: 1 };
      y += fluid ? 6 : 4;
    }
    if (res.length < k) res.push(prev);
    return res.slice(0, k);
  }

  /** Merger-Kette (senkrecht): nimmt alle Eingänge auf und liefert den Sammelstrang. */
  function mergeChain(ins: { end: End; rate: number }[], x0: number, y0: number, fluid: boolean, rate: number): { end: End; y: number } {
    let y = y0;
    let idx = 0;
    let prev: End | null = null;
    while (idx < ins.length) {
      const m = mk(fluid ? 'pjunc' : 'merger', { x: Math.round(x0), y: Math.round(y), rot: 1 });
      const mp = (p: number) => mergePort(p, fluid);
      if (prev) link(prev, { node: m, port: mp(0) }, rate, fluid);
      else { link(ins[idx].end, { node: m, port: mp(0) }, ins[idx].rate, fluid); idx++; }
      for (const p of [2, 1]) if (idx < ins.length) { link(ins[idx].end, { node: m, port: mp(p) }, ins[idx].rate, fluid); idx++; }
      prev = { node: m, port: mp(3) };
      y += fluid ? 6 : 4;
    }
    return { end: prev!, y: y - (fluid ? 6 : 4) };
  }

  function portY(n: NodeEntity, port: number) {
    const p = ports(n)[port];
    const [, fy] = footprint(n);
    return n.y + (p ? p.t * fy : fy / 2);
  }

  return { nodes, edges, blocks };
}

export function newLine(factoryId: string, name: string, color: string): LineEntity {
  return { id: uid(), type: 'line', factoryId, name, color, v: 0 };
}

export const LINE_COLORS = ['#fa9549', '#5fb0ff', '#7ad37a', '#e66a9a', '#c79bff', '#ffd35c', '#4fd1c5', '#ff7b6b', '#9aa7ff', '#b5e35c'];

/** Für Tests/Fallback: Gebäude-Grundfläche eines Rezepts. */
export const recipeFootprint = (recipe: string) => { const b = BUILDINGS[recipeDef(recipe)?.b ?? '']; return b ? [b.l, b.w] : [8, 8]; };
