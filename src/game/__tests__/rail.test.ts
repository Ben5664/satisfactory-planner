import { describe, expect, it } from 'vitest';
import { Doc } from '../../model/doc';
import type { NodeEntity, RouteEntity } from '../../model/types';
import { biarc, arcsAt, arcsLen, chop, dubins, norm, toPoint, MIN_RADIUS } from '../rail/geo';
import { RailDraft, RailNet, obstacles, placeFactories, runRoutes, worldHalts } from '../rail/net';
import { autoTrack, type TrackOptions } from '../rail/plan';
import { autoSignals, checkRails } from '../rail/signals';
import { RailSim, estimateTrip, trainNeed } from '../rail/sim';
import { EMPTY_PLATFORM, FREIGHT_PLATFORM, TRAIN_STATION } from '../transport';

globalThis.requestAnimationFrame ??= ((f: () => void) => { f(); return 0; }) as never;

/** Fabrik mit einem Zughalt (Bahnhof + n Plattformen) an der Weltposition x/y, Fahrtrichtung rot × 90° */
function station(d: Doc, id: string, x: number, y: number, rot = 0, n = 3) {
  d.put({ id, type: 'factory', name: id, v: 0, mx: x, my: y, mr: rot });
  const base = { type: 'node', factoryId: id, v: 0, kind: 'station', clock: 1, sloops: 0, y: 0 } as const;
  d.put({ ...base, id: id + 'S', building: TRAIN_STATION, x: 0 } as NodeEntity);
  for (let k = 1; k <= n; k++) d.put({ ...base, id: `${id}P${k}`, building: k === n ? EMPTY_PLATFORM : FREIGHT_PLATFORM, mode: 'load', x: -16 * k } as NodeEntity);
}
const route = (id: string, stops: string[], count = 1, p: Partial<RouteEntity> = {}): RouteEntity => ({
  id, type: 'route', v: 0, name: id, vehicle: 'train', count, cars: 3, fluidCars: 0, locos: 1, roundTrip: 300, color: '#fff', stops: stops.map((s) => ({ factoryId: s, node: s + 'S' })), ...p,
});

function build(d: Doc, opt: Partial<TrackOptions> = {}, signals = true) {
  const placed = placeFactories(d), halts = worldHalts(d, placed), draft = new RailDraft(halts, d);
  const track = autoTrack(draft, d.routes(), obstacles(d, placed), { mode: 'ring', radius: 40, ...opt });
  const sig = signals ? autoSignals(draft, d.routes()) : null;
  const net = new RailNet(draft), runs = runRoutes(net, d.routes());
  return { draft, net, runs, track, sig, issues: checkRails(net, runs) };
}
const simulate = (b: ReturnType<typeof build>, min: number) => { const s = new RailSim(b.net, b.runs); for (let i = 0; i < min; i++) s.run(60, 1e9); return s; };

describe('Gleisgeometrie', () => {
  it('Dubins-Wege treffen das Ziel mit dem verlangten Radius', () => {
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 200; i++) {
      const p = { x: rnd() * 500, y: rnd() * 500, a: rnd() * 6 - 3 }, q = { x: rnd() * 500, y: rnd() * 500, a: rnd() * 6 - 3 };
      const ws = dubins(p, q, 40);
      expect(ws.length).toBeGreaterThan(0);
      for (const w of ws) {
        const e = arcsAt(w, arcsLen(w));
        expect(Math.hypot(e.x - q.x, e.y - q.y)).toBeLessThan(0.1);
        expect(Math.abs(norm(e.a - q.a))).toBeLessThan(0.01);
      }
      const b = biarc(p, q), e = arcsAt(b, arcsLen(b));
      expect(Math.hypot(e.x - q.x, e.y - q.y)).toBeLessThan(0.1);
      expect(Math.abs(norm(e.a - q.a))).toBeLessThan(0.01);
      const t = toPoint(p, q.x, q.y, 40);
      if (t.length) { const z = arcsAt(t, arcsLen(t)); expect(Math.hypot(z.x - q.x, z.y - q.y)).toBeLessThan(0.1); }
      for (const c of chop(ws[0])) expect(Math.abs(c.k * c.len)).toBeLessThan(Math.PI / 2 + 0.01);
    }
  });

  it('Teilen eines Gleises ändert den Verlauf nicht, und Zusammenfügen stellt es wieder her', () => {
    const d = new RailDraft(new Map());
    const a = d.joint({ x: 0, y: 0, a: 0 }), b = d.joint({ x: 80, y: 30, a: 0 });
    const r = d.rail(a, 1, b, -1), arcs = d.arcs(r)!, L = arcsLen(arcs);
    const want = arcsAt(arcs, 20), c = d.split(r.id, 20, true)!;
    expect(Math.hypot(d.pose(c.joint)!.x - want.x, d.pose(c.joint)!.y - want.y)).toBeLessThan(0.01);
    expect([...d.rails.values()].reduce((s, x) => s + arcsLen(d.arcs(x)!), 0)).toBeCloseTo(L, 2);
    const n = d.rails.size;
    d.mergeCuts();
    expect(d.rails.size).toBe(n - 1);
    expect([...d.rails.values()].reduce((s, x) => s + arcsLen(d.arcs(x)!), 0)).toBeCloseTo(L, 2);
  });
});

describe('Bahnhöfe im Streckenplan', () => {
  it('liegen mit der Fabrik an der richtigen Stelle, auch gedreht', () => {
    const d = new Doc();
    station(d, 'A', 100, 200, 0); station(d, 'B', 1000, 200, 1);
    const h = worldHalts(d);
    expect(h.get('AS')!.len).toBe(64);
    expect(h.get('AS')!.outP).toMatchObject({ x: 116, y: 217 });
    expect(h.get('AS')!.inP).toMatchObject({ x: 52, y: 217 });
    // 90° im Uhrzeigersinn: Fahrtrichtung nach Süden
    expect(h.get('BS')!.outP.x).toBeCloseTo(1000 - 17); expect(h.get('BS')!.outP.y).toBeCloseTo(216);
  });

  it('noch nicht hingelegte Fabriken überdecken sich nicht', () => {
    const d = new Doc();
    for (const id of ['A', 'B', 'C']) { station(d, id, 0, 0); d.patch(id, { mx: undefined, my: undefined, gx: 10, gy: 10 }); }
    const bs = [...placeFactories(d).values()].map((p) => p.box);
    for (const a of bs) for (const b of bs) if (a !== b) expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1).toBe(false);
  });
});

describe('Strecke und Signale automatisch', () => {
  it('zwei Bahnhöfe, ein Zug: Strecke im Kreis ohne Fehler', () => {
    const d = new Doc();
    station(d, 'A', 0, 0); station(d, 'B', 800, 300, 2); d.put(route('R', ['A', 'B']));
    const b = build(d);
    expect(b.runs[0].ok).toBe(true);
    expect(b.issues.filter((i) => i.err)).toEqual([]);
    for (const r of b.net.rails) expect(r.r).toBeGreaterThan(MIN_RADIUS);
    const trip = estimateTrip(b.net, b.runs[0])!;
    expect(trip).toBeGreaterThan(b.net.length(b.runs[0].legs.flat() as never) / 33.4 + 2 * 27);
    expect(trip).toBeLessThan(400);
  });

  it('vor Weichen stehen Pfadsignale, vor Bahnhöfen Blocksignale', () => {
    const d = new Doc();
    station(d, 'A', 0, 0); station(d, 'B', 900, 0); station(d, 'C', 900, 900, 2); station(d, 'D', 0, 900, 2);
    d.put(route('R1', ['A', 'C'], 2)); d.put(route('R2', ['B', 'D'], 2));
    const b = build(d);
    expect(b.track.bypass).toBe(true);
    expect(b.sig!.path).toBeGreaterThan(0);
    expect(b.issues.filter((i) => i.err)).toEqual([]);
    for (const j of b.net.joints) for (const m of [1, -1] as const) if (j.sig[m]) {
      const into = (m > 0 ? j.plus : j.minus)[0], bl = b.net.rails[into].block;
      if (b.net.rails.some((r) => r.station && r.block === bl)) expect(j.sig[m]!.kind).toBe('block');
    }
    const s = simulate(b, 90);
    expect(s.crashes).toEqual([]);
    expect(s.trains.every((t) => t.laps >= 3)).toBe(true);
  });

  it('zweimal signalisieren ergibt dasselbe Netz', () => {
    const d = new Doc();
    station(d, 'A', 0, 0); station(d, 'B', 900, 0); station(d, 'C', 900, 900, 2);
    d.put(route('R1', ['A', 'C'], 2)); d.put(route('R2', ['B', 'C'], 1));
    const b = build(d), n = b.draft.rails.size, again = autoSignals(b.draft, d.routes());
    expect(b.draft.rails.size).toBe(n);
    expect(again).toEqual(b.sig);
  });

  it('ohne Signale stoßen mehrere Züge auf einer Kreuzung oder am Bahnhof zusammen', () => {
    const d = new Doc();
    station(d, 'A', 0, 0); station(d, 'B', 800, 300, 2); d.put(route('R', ['A', 'B'], 3));
    const b = build(d, {}, false);
    expect(b.issues.some((i) => i.kind === 'noSignals')).toBe(true);
    expect(simulate(b, 30).crashes.length).toBeGreaterThan(0);
  });

  it.each([11, 23])('zufällige Netze (%i): alle Züge fahren, kein Zusammenstoß, kein Stillstand', (start) => {
    let seed = start; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, pick = (n: number) => Math.floor(rnd() * n);
    const bad: string[] = [];
    for (let run = 0; run < 6; run++) {
      const d = new Doc(), n = 2 + pick(4), ids = Array.from({ length: n }, (_, i) => String.fromCharCode(65 + i));
      ids.forEach((id, i) => station(d, id, (i % 3) * (500 + pick(4) * 100) + pick(10) * 8, Math.floor(i / 3) * 700 + pick(20) * 8, pick(4), 3 + pick(2)));
      for (let k = 0; k < 1 + pick(3); k++) {
        const s = [...ids].sort(() => rnd() - 0.5).slice(0, 2 + pick(Math.min(2, n - 1)));
        d.put(route('R' + k, s, 1 + pick(2)));
      }
      for (const mode of ['ring', 'direct'] as const) {
        const b = build(d, { mode }), tag = `${run} ${mode}`;
        const errs = b.issues.filter((i) => i.err);
        if (errs.length) bad.push(`${tag}: ${errs.map((e) => e.kind).join(',')}`);
        const s = simulate(b, 40);
        if (s.crashes.length) bad.push(`${tag}: Zusammenstoß`);
        const idle = s.trains.filter((t) => t.laps < 1);
        if (idle.length) bad.push(`${tag}: ${idle.length}/${s.trains.length} ohne Runde (${idle.map((t) => t.state).join(',')}) deadlock=${s.deadlock}`);
      }
    }
    expect(bad).toEqual([]);
  }, 60000);
});

describe('Güter von Hand', () => {
  it('kommen in der eingetragenen Menge an, und zu viele verlangen mehr Züge', () => {
    const d = new Doc(); station(d, 'A', 0, 0); station(d, 'B', 900, 300, 2);
    const good = (rate: number) => [{ item: 'Desc_IronIngot_C', rate, from: 0, to: 1 }];
    d.put(route('R', ['A', 'B'], 1, { goods: good(120) }));
    const b = build(d), trip = estimateTrip(b.net, b.runs[0])!, s = simulate(b, 60);
    const got = s.delivered.get('R')!.Desc_IronIngot_C;
    expect(got / 60).toBeGreaterThan(105);
    expect(got / 60).toBeLessThan(121);
    expect(trainNeed(d.routes()[0], b.runs[0], trip).trains).toBe(1);
    const many = trainNeed({ ...d.routes()[0], goods: good(20000) }, b.runs[0], trip);
    expect(many.util).toBeGreaterThan(1);
    expect(many.trains).toBeGreaterThan(1);
  });
});
