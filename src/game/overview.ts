import type { Doc } from '../model/doc';
import type { FactoryEntity, FactoryStatus, LineEntity, TodoEntity } from '../model/types';
import { routePower } from './transport';
import { factoryResult, groupStats, mergeRates, type GroupStats, type Rates } from './calc';
import type { Issue } from './sim';

export interface FactoryRow { f: FactoryEntity; s: GroupStats; issues: Issue[]; /** offene To-dos */ todos: TodoEntity[]; counts: boolean }
export interface LineRow { l: LineEntity; f: FactoryEntity; s: GroupStats; counts: boolean }
/** Ein Item über alle gezählten Fabriken; net = was die Fabriken abgeben minus was sie von außen brauchen */
export interface ItemRow { id: string; raw: number; inputs: number; produced: number; consumed: number; outputs: number; net: number }

export interface WorldOverview {
  factories: FactoryRow[];
  lines: LineRow[];
  items: ItemRow[];
  machines: { id: string; n: number }[];
  /** Summen; zählen wie `items` und `machines` nur Fabriken, die im Spiel schon stehen (Ben) */
  /** Strom der Züge (Höchstwert), in `power` enthalten */
  trains: number;
  power: number; gen: number; shards: number; sloops: number; bottleneck: number; machineCount: number; lineCount: number; built: number;
  /** Probleme aller Fabriken, auch der geplanten */
  issues: number;
  /** Offene To-dos aller Fabriken, auch der geplanten */
  todos: number;
}

/**
 * Strom der Züge nach Umsetzung. Eine Route zählt wie ihr am wenigsten fertiger Halt: Der Zug fährt erst, wenn alle
 * angefahrenen Fabriken stehen.
 */
export function trainPower(d: Doc): Map<FactoryStatus | 'none', { min: number; max: number }> {
  const rank = ['built', 'building', 'concept', 'none'] as const;
  const out = new Map<FactoryStatus | 'none', { min: number; max: number }>();
  for (const r of d.routes()) {
    const p = routePower(r);
    if (!p.max) continue;
    const k = rank[Math.max(...r.stops.map((s) => rank.indexOf(d.get<FactoryEntity>(s.factoryId)?.status ?? 'none')))];
    const sum = out.get(k) ?? { min: 0, max: 0 };
    out.set(k, { min: sum.min + p.min, max: sum.max + p.max });
  }
  return out;
}

export const sumCounts = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);

export function worldOverview(d: Doc): WorldOverview {
  const o: WorldOverview = { factories: [], lines: [], items: [], machines: [], trains: 0, power: 0, gen: 0, shards: 0, sloops: 0, bottleneck: 0, machineCount: 0, lineCount: 0, built: 0, issues: 0, todos: 0 };
  const raw: Rates = {}, inputs: Rates = {}, outputs: Rates = {}, produced: Rates = {}, consumed: Rates = {}, machines: Record<string, number> = {};
  for (const f of d.factories()) {
    const s = groupStats(d, f.id, () => true);
    const counts = f.status === 'built';
    const issues = factoryResult(d, f.id).issues;
    const todos = d.todos(f.id).filter((x) => !x.done);
    o.factories.push({ f, s, issues, todos, counts });
    o.issues += issues.length; o.todos += todos.length;
    if (counts) {
      o.built++;
      o.power += s.power; o.gen += s.gen; o.shards += s.shards; o.sloops += s.sloops; o.bottleneck += s.bottleneck;
      mergeRates(raw, s.raw); mergeRates(inputs, s.inputs); mergeRates(outputs, s.outputs); mergeRates(produced, s.produced); mergeRates(consumed, s.consumed);
      for (const b in s.machines) machines[b] = (machines[b] || 0) + s.machines[b];
    }
    // Linien gesammelt in einem Durchlauf
    const byLine = new Map<string, Set<string>>();
    for (const n of d.nodes(f.id).values()) if (n.lineId) (byLine.get(n.lineId) || byLine.set(n.lineId, new Set()).get(n.lineId)!).add(n.id);
    for (const l of d.lines(f.id)) {
      const set = byLine.get(l.id);
      o.lines.push({ l, f, s: groupStats(d, f.id, (n) => !!set?.has(n.id)), counts });
      if (counts) o.lineCount++;
    }
  }
  for (const id of new Set([raw, inputs, outputs, produced, consumed].flatMap((r) => Object.keys(r)))) {
    const v = (r: Rates) => r[id] || 0;
    const net = v(outputs) - v(inputs);
    o.items.push({ id, raw: v(raw), inputs: v(inputs), produced: v(produced), consumed: v(consumed), outputs: v(outputs), net: Math.abs(net) < 0.01 ? 0 : net });
  }
  o.machines = Object.entries(machines).map(([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n);
  o.trains = trainPower(d).get('built')?.max ?? 0;
  o.power += o.trains;
  o.machineCount = sumCounts(machines);
  return o;
}
