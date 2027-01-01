import { describe, expect, it } from 'vitest';
import { LiveSim } from '../live';
import { simulate, type Rates } from '../sim';
import { MERGER, PRIO_MERGER, PROG_SPLITTER, SMART_SPLITTER, splitRules } from '../geometry';
import { buildingAvailable, ALL_MILESTONES, BUILDINGS, MAM_BUILDING, unlockSet } from '../data';
import type { EdgeEntity, NodeEntity } from '../../model/types';

let seq = 0;
const node = (p: Partial<NodeEntity>): NodeEntity => ({ id: `n${seq++}`, type: 'node', factoryId: 'f', v: 0, clock: 1, sloops: 0, x: 0, y: 0, rot: 0, ...p } as NodeEntity);
const edge = (a: NodeEntity, fp: number, b: NodeEntity, tp: number, tier = 6): EdgeEntity => ({ id: `e${seq++}`, type: 'edge', factoryId: 'f', v: 0, from: a.id, to: b.id, fp, tp, tier });
const map = <T extends { id: string }>(l: T[]) => new Map(l.map((x) => [x.id, x]));
const A = 'Desc_IronPlate_C', B = 'Desc_IronRod_C', C = 'Desc_Wire_C';

/** Gemischte Ware (fester Anteil je Item) auf einen Splitter mit Regeln; je Ausgang ein Ziel. tiers: Bandstufe je Ausgang, 0 = nicht verbunden */
function split(mix: Rates, rules: NodeEntity['rules'], tiers = [6, 6, 6], building = SMART_SPLITTER) {
  const st = node({ kind: 'station', building: 'Desc_TruckStation_C', mode: 'unload' });
  const sp = node({ kind: 'splitter', building, rules, x: 60 });
  const outs = [1, 2, 3].map((i) => node({ kind: 'sink', x: 1500, y: i * 20 }));
  const nodes = [st, sp, ...outs], rate = Object.values(mix).reduce((a, b) => a + b, 0);
  const first = 3; // erster Bandausgang der Lkw-Station
  const edges = [edge(st, first, sp, 0), ...outs.flatMap((o, i) => (tiers[i] ? [edge(sp, i + 1, o, 0, tiers[i])] : []))];
  const o = { blockOut: true, extIn: false, stations: new Map([[st.id, { mix: Object.fromEntries(Object.entries(mix).map(([k, v]) => [k, v / rate])), rate }]]) };
  const s = simulate(map(nodes), map(edges), o), live = new LiveSim(map(nodes), map(edges), o);
  live.run(1500); // lange Bänder: Der Anteil je Item wird an dem gemessen, was gerade darauf liegt
  const read = (r: typeof s) => outs.map((x) => Object.fromEntries(Object.entries(r.nodes.get(x.id)!.in).filter(([, v]) => v > 0.5).map(([k, v]) => [k, v])));
  return { steady: read(s), live: read(live.snapshot()), issues: s.issues.map((i) => `${i.kind}:${i.item}`) };
}
function expectBoth(r: ReturnType<typeof split>, want: Rates[]) {
  for (const [name, got, tol] of [['steady', r.steady, 0.1], ['live', r.live, 4]] as const) want.forEach((w, i) => {
    expect(Object.keys(got[i]).sort(), `${name} Ausgang ${i + 1}`).toEqual(Object.keys(w).sort());
    for (const it in w) expect(Math.abs(got[i][it] - w[it]), `${name} Ausgang ${i + 1} ${it}: ${got[i][it]} statt ${w[it]}`).toBeLessThan(tol);
  });
}

describe('Splitter mit Item-Regeln', () => {
  it('sortiert nach Item', () => expectBoth(split({ [A]: 60, [B]: 120 }, [A, B, 'none']), [{ [A]: 60 }, { [B]: 120 }, {}]));
  it('Überlauf bekommt nur, was nicht passt', () => expectBoth(split({ [A]: 60, [B]: 120 }, [A, B, 'overflow'], [6, 1, 6]), [{ [A]: 60 }, { [B]: 60 }, { [B]: 60 }]));
  it('ohne Überlauf hält das volle Item alles auf', () => expectBoth(split({ [A]: 60, [B]: 120 }, [A, B, 'none'], [6, 1, 6]), [{ [A]: 30 }, { [B]: 60 }, {}]));
  it('Nicht definiert nimmt alles ohne eigene Regel', () => expectBoth(split({ [A]: 60, [B]: 60, [C]: 60 }, [A, 'rest', 'none']), [{ [A]: 60 }, { [B]: 60, [C]: 60 }, {}]));
  it('Beliebig teilt sich ein Item mit dessen eigener Regel', () => expectBoth(split({ [A]: 60, [B]: 60 }, ['any', A, 'none']), [{ [A]: 30, [B]: 60 }, { [A]: 30 }, {}]));
  it('Item nur mit Überlauf-Ausgang', () => expectBoth(split({ [A]: 60, [B]: 60 }, [A, 'overflow', 'none']), [{ [A]: 60 }, { [B]: 60 }, {}]));
  it('kein Ausgang: Splitter staut und das wird gemeldet', () => {
    const r = split({ [A]: 60, [B]: 60 }, [A, 'none', 'none']);
    expectBoth(r, [{}, {}, {}]);
    expect(r.issues).toContain('noExit:' + B);
  });
  it('Regel an einem unverbundenen Ausgang zählt als definiert', () => {
    const r = split({ [A]: 60, [B]: 60 }, ['rest', A, 'none'], [6, 0, 0]);
    expect(r.steady[0]).toEqual({});
    expect(r.issues).toContain('noExit:' + A);
  });
  it('Programmierbarer Splitter: mehrere Regeln je Ausgang', () => {
    const r = split({ [A]: 60, [B]: 60, [C]: 60 }, [[A, B], C, 'none'], undefined, PROG_SPLITTER);
    expectBoth(r, [{ [A]: 60, [B]: 60 }, { [C]: 60 }, {}]);
    expect(r.issues.filter((i) => i.startsWith('noExit'))).toEqual([]);
    // Nach dem Tausch gegen den Intelligenten gilt die erste Regel
    expect(splitRules(node({ kind: 'splitter', building: SMART_SPLITTER, rules: [[A, B]] }), 1)).toEqual([A]);
  });
});

describe('Prioritätsfusion', () => {
  const merge = (rates: number[], prios: number[] | undefined, tier: number, building = PRIO_MERGER) => {
    const src = rates.map((rate, i) => node({ kind: 'source', item: [A, B, C][i], rate, y: i * 20 }));
    const m = node({ kind: 'merger', building, prios, x: 40 }), out = node({ kind: 'sink', x: 80 });
    const edges = [...src.map((s, i) => edge(s, 0, m, i)), edge(m, 3, out, 0, tier)], nodes = [...src, m, out], o = { blockOut: true, extIn: false };
    const live = new LiveSim(map(nodes), map(edges), o);
    live.run(900);
    return [simulate(map(nodes), map(edges), o), live.snapshot()].map((r) => edges.slice(0, rates.length).map((e) => Math.round(r.edges.get(e.id)!.flow)));
  };
  const near = (got: number[][], want: number[]) => got.forEach((g, i) => want.forEach((w, k) => expect(Math.abs(g[k] - w), `${i ? 'live' : 'steady'} ${g}`).toBeLessThanOrEqual(i ? 4 : 0)));
  it('leert den höchsten Eingang zuerst', () => near(merge([100, 100], [3, 1, 1], 2), [100, 20]));
  it('alle drei Stufen der Reihe nach', () => near(merge([50, 50, 50], [1, 3, 2], 2), [20, 50, 50]));
  it('gleich hohe teilen sich den Rest', () => near(merge([60, 100, 100], [3, 1, 1], 2), [60, 30, 30]));
  it('ohne Einstellung wie ein Fusionator', () => expect(merge([100, 100], undefined, 2)).toEqual(merge([100, 100], undefined, 2, MERGER)));
  it('der hohe Eingang nutzt nur, was er braucht', () => near(merge([40, 40], [3, 1, 1], 2), [40, 40]));
});

describe('Freischalten und Baukosten', () => {
  it('beide gelten erst nach der Forschung', () => {
    for (const b of [PROG_SPLITTER, PRIO_MERGER]) {
      expect(buildingAvailable(b, ALL_MILESTONES, unlockSet({ alts: [] }))).toBe(false);
      expect(buildingAvailable(b, ALL_MILESTONES, unlockSet({ alts: [], research: [MAM_BUILDING[b]] }))).toBe(true);
      expect(BUILDINGS[b].c).toHaveLength(3);
    }
  });
});
