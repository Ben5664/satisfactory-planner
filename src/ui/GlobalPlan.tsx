import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { doc } from '../model/doc';
import { defaultBoxPos } from '../model/factoryOrder';
import { uid, type FactoryEntity, type FactoryLinkEntity, type FactoryStatus } from '../model/types';
import { useUI } from '../state/ui';
import { useDocRev } from './hooks';
import { t } from '../i18n';
import { factoryIO, factoryResult, worldFlow, baseResult, stopCargo, takeItems } from '../game/calc';
import { isStopStation, VEHICLES } from '../game/transport';
import { trainPower } from '../game/overview';
import { useGestures } from './useGestures';
import { useMobile } from './useMobile';
import { RoutePanel, stationName, stopNode } from './Routes';
import type { NodeEntity } from '../model/types';
import { fmt, itemColor, itemName } from '../game/data';
import { iconUrl } from './icons';
import { STATUSES, STATUS_STYLE, StatusSelect, statusLabel, statusHint } from './factoryStatus';

/**
 * Gesamtplan: jede Fabrik ist ein Kasten. Links die Zulieferungen der Fabrik, rechts ihre
 * Ausgänge. Ein Ausgang lässt sich mit einer Zulieferung (gleiches Item) einer anderen Fabrik
 * verbinden; die Lieferung wird mitsimuliert. Doppelklick öffnet die Fabrik.
 */

const W = 250, HEAD = 46, ROW = 22;
interface Port { item: string; rate: number; y: number }
interface StationRow { n: NodeEntity; y: number; load: number; unload: number; icon: string }
interface Box { f: FactoryEntity; x: number; y: number; h: number; ins: Port[]; outs: Port[]; stations: StationRow[]; main?: string }
interface Cam { x: number; y: number; z: number }
type Drag =
  | { k: 'move'; id: string; sx: number; sy: number; ox: number; oy: number; dx: number; dy: number }
  | { k: 'pan'; sx: number; sy: number; cx: number; cy: number }
  | { k: 'link'; from: string; item: string; ax: number; ay: number; wx: number; wy: number };

let savedCam: Cam | null = null;
let fitted = false;

export function GlobalPlan() {
  const rev = useDocRev();
  const ui = useUI();
  const ref = useRef<SVGSVGElement>(null);
  const mobile = useMobile();
  const [cam, setCam] = useState<Cam>(() => savedCam || { x: 40, y: 40, z: 1 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [selLink, setSelLink] = useState<string | null>(null);
  const ro = doc.readOnly;
  useEffect(() => { savedCam = cam; }, [cam]);

  const { boxes, byId } = useMemo(() => {
    const fs = doc.factories();
    const boxes: Box[] = [];
    fs.forEach((f, i) => {
      const io = factoryIO(doc, f.id, baseResult(doc, f.id));
      const res = factoryResult(doc, f.id);
      const outIO = factoryIO(doc, f.id, res);
      const inItems = new Set<string>(), outItems = new Set<string>();
      for (const n of doc.nodes(f.id).values()) {
        if (n.kind === 'source' && n.item) inItems.add(n.item);
        if (n.kind === 'sink' && n.item) outItems.add(n.item);
      }
      const take = takeItems(doc, f.id);
      const ins = [...inItems].sort((a, b) => itemName(a).localeCompare(itemName(b))).map((item, k) => ({ item, rate: take.has(item) ? 0 : io.dem[item] || 0, y: HEAD + 10 + k * ROW + ROW / 2 }));
      // Eingänge oben (Anschluss links), Ausgänge darunter (Anschluss rechts) – jede Zeile volle Breite
      const outs = [...outItems].sort((a, b) => itemName(a).localeCompare(itemName(b))).map((item, k) => ({ item, rate: outIO.sup[item] || 0, y: HEAD + 10 + (ins.length + k) * ROW + ROW / 2 + (ins.length ? 6 : 0) }));
      // Haltestationen (Bahnhof, Drohnenlandeplatz, Lkw-Station) mit Lade-/Entlademenge
      const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
      const loaded: Record<string, number> = {};
      const io0 = HEAD + 10 + (ins.length + outs.length) * ROW + (ins.length && outs.length ? 6 : 0) + (ins.length || outs.length ? 6 : 0);
      const stations: StationRow[] = [...doc.nodes(f.id).values()].filter(isStopStation)
        .sort((a, b) => stationName(a).localeCompare(stationName(b)))
        .map((n, k) => {
          let load = 0, unload = 0;
          for (const c of stopCargo(doc, { factoryId: f.id, node: n.id })) {
            const nr = res.nodes.get(c.node.id);
            if (!nr) continue;
            if (c.load) { load += sum(nr.in); for (const it in nr.in) loaded[it] = (loaded[it] || 0) + nr.in[it]; }
            if (c.unload) unload += sum(nr.out);
          }
          const icon = Object.values(VEHICLES).find((v) => v.station === n.building)?.img || n.building || '';
          return { n, y: io0 + k * ROW + ROW / 2, load, unload, icon };
        });
      const rows = ins.length + outs.length + stations.length;
      const h = HEAD + 14 + Math.max(1, rows) * ROW + (ins.length && outs.length ? 6 : 0) + (stations.length && (ins.length || outs.length) ? 6 : 0);
      // Hauptprodukt (größter Ausgang) als Symbol im Kopf; Lager zeigen ihr eigenes Zeichen
      const surplus = new Set([...doc.nodes(f.id).values()].filter((n) => n.kind === 'sink' && n.label === 'surplus' && n.item).map((n) => n.item!));
      // Was per Zug/Drohne/Lkw abfährt, zählt wie ein Ausgang
      const cands = [...outs.map((o) => ({ item: o.item, rate: o.rate })), ...Object.entries(loaded).map(([item, rate]) => ({ item, rate }))];
      const main = f.hub ? undefined : cands.sort((a, b) => +surplus.has(a.item) - +surplus.has(b.item) || b.rate - a.rate)[0]?.item;
      boxes.push({ f, x: f.gx ?? defaultBoxPos(i).x, y: f.gy ?? defaultBoxPos(i).y, h, ins, outs, stations, main });
    });
    return { boxes, byId: new Map(boxes.map((b) => [b.f.id, b])) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev]);

  const wf = useMemo(() => worldFlow(doc), [rev]);
  const links = useMemo(() => doc.flinks(), [rev]);
  const routes = useMemo(() => doc.routes(), [rev]);

  const pos = (b: Box) => (drag?.k === 'move' && drag.id === b.f.id ? { x: drag.ox + drag.dx, y: drag.oy + drag.dy } : { x: b.x, y: b.y });
  const toWorld = (cx: number, cy: number) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: (cx - r.left - cam.x) / cam.z, y: (cy - r.top - cam.y) / cam.z };
  };

  const fit = () => {
    if (!boxes.length || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    // Mobile Ansicht: Platz für die Knöpfe oben lassen, dafür seitlich weniger Rand
    const top = mobile ? (ref.current.parentElement?.querySelector('.gplan-tools')?.getBoundingClientRect().height ?? 0) : 0;
    const px = mobile ? 24 : 60, h = r.height - top;
    const x0 = Math.min(...boxes.map((b) => b.x)) - px, y0 = Math.min(...boxes.map((b) => b.y)) - 40;
    const x1 = Math.max(...boxes.map((b) => b.x + W)) + px, y1 = Math.max(...boxes.map((b) => b.y + b.h)) + 40;
    const z = Math.max(0.2, Math.min(1.2, r.width / (x1 - x0), h / (y1 - y0)));
    setCam({ z, x: (r.width - (x1 - x0) * z) / 2 - x0 * z, y: top + (h - (y1 - y0) * z) / 2 - y0 * z });
  };
  useEffect(() => { if (!fitted) { fitted = true; fit(); } /* nur beim ersten Öffnen */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selLink && !ro) { doc.del([selLink]); setSelLink(null); }
      if (e.key === 'f' || e.key === 'F') fit();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const onWheel = (e: React.WheelEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const z = Math.max(0.15, Math.min(3, cam.z * Math.exp(-e.deltaY * 0.0015)));
    setCam({ z, x: mx - ((mx - cam.x) / cam.z) * z, y: my - ((my - cam.y) / cam.z) * z });
  };

  const down = (e: React.PointerEvent, target?: { box?: Box; out?: Port }) => {
    if (e.button === 1 || e.button === 2 || !target?.box) {
      setDrag({ k: 'pan', sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y });
      if (!target?.box) { setSel(null); setSelLink(null); }
      return;
    }
    e.stopPropagation();
    const b = target.box;
    setSel(b.f.id); setSelLink(null);
    if (ro) return;
    if (target.out) {
      const w = toWorld(e.clientX, e.clientY);
      setDrag({ k: 'link', from: b.f.id, item: target.out.item, ax: b.x + W, ay: b.y + target.out.y, wx: w.x, wy: w.y });
    } else setDrag({ k: 'move', id: b.f.id, sx: e.clientX, sy: e.clientY, ox: b.x, oy: b.y, dx: 0, dy: 0 });
  };
  /** Laufendes Ziehen auf die neue Stelle nachführen (Maus und Finger) */
  const dragTo = (d: Drag, x: number, y: number): Drag => {
    if (d.k === 'pan') { setCam({ ...cam, x: d.cx + x - d.sx, y: d.cy + y - d.sy }); return d; }
    let next: Drag;
    if (d.k === 'move') next = { ...d, dx: (x - d.sx) / cam.z, dy: (y - d.sy) / cam.z };
    else { const w = toWorld(x, y); next = { ...d, wx: w.x, wy: w.y }; }
    setDrag(next);
    return next;
  };
  const move = (e: React.PointerEvent) => { if (drag) dragTo(drag, e.clientX, e.clientY); };
  /** Zulieferung (Eingang) unter dem Mauszeiger */
  const inPortAt = (wx: number, wy: number) => {
    for (const b of boxes) {
      if (wx < b.x - 30 || wx > b.x + W || wy < b.y || wy > b.y + b.h) continue;
      for (const p of b.ins) if (Math.abs(wy - (b.y + p.y)) <= ROW / 2) return { box: b, port: p };
      return { box: b, port: undefined };
    }
    return null;
  };
  /** Verbindung vom Ausgang einer Fabrik zu der Fabrik an dieser Stelle anlegen */
  const linkTo = (from: string, item: string, wx: number, wy: number) => {
    const hit = inPortAt(wx, wy);
    if (!hit || hit.box.f.id === from) return;
    const port = hit.port?.item === item ? hit.port : hit.box.ins.find((p) => p.item === item);
    if (!port) { useUI.getState().setStatus(useUI.getState().status, `${hit.box.f.name}: ${t('noMatchingItem')} (${itemName(item)})`); return; }
    if (links.some((l) => l.from === from && l.to === hit.box.f.id && l.item === item)) return;
    const l: FactoryLinkEntity = { id: uid(), type: 'flink', from, to: hit.box.f.id, item, v: 0 };
    doc.put(l);
    setSelLink(l.id);
  };
  const up = () => finish(drag);
  const finish = (d: Drag | null) => {
    setDrag(null);
    if (!d) return;
    if (d.k === 'move' && Math.hypot(d.dx, d.dy) > 1) {
      doc.patch<FactoryEntity>(d.id, { gx: Math.round(d.ox + d.dx), gy: Math.round(d.oy + d.dy) });
    } else if (d.k === 'link') linkTo(d.from, d.item, d.wx, d.wy);
  };
  const open = (id: string) => { ui.setFactory(id); ui.setView('plan'); };

  // ---- Finger: Tippen wählt aus, nur Ausgewähltes lässt sich ziehen, alles andere schiebt die Ansicht ----
  /** Angetippter Ausgang, der auf die Zielfabrik wartet */
  const [linkFrom, setLinkFrom] = useState<{ from: string; item: string } | null>(null);
  const touchDrag = useRef<Drag | null>(null);
  const idAt = (el: Element, key: 'box' | 'link' | 'route') => el.closest(`[data-${key}]`)?.getAttribute(`data-${key}`) ?? undefined;
  /** Ausgang in der Zeile unter dem Finger (auch zwischen Name und Menge, wo kein Element liegt) */
  const outAt = (b: Box | undefined, x: number, y: number) => {
    if (!b) return undefined;
    const w = toWorld(x, y);
    return b.outs.map((p) => ({ p, d: Math.abs(w.y - b.y - p.y) })).filter((o) => o.d <= ROW / 2 + 2).sort((a, c) => a.d - c.d)[0]?.p;
  };
  const tap = (x: number, y: number, el: Element) => {
    const id = idAt(el, 'box'), out = outAt(byId.get(id || ''), x, y)?.item, link = idAt(el, 'link'), route = idAt(el, 'route');
    if (linkFrom) {
      const w = toWorld(x, y);
      setLinkFrom(null);
      if (id !== linkFrom.from) linkTo(linkFrom.from, linkFrom.item, w.x, w.y);
      return;
    }
    if (id && out && id === sel && !ro) { setLinkFrom({ from: id, item: out }); return; }
    setSel(id ?? null); setSelLink(id ? null : link ?? null);
    if (!id && !link && route) ui.set({ routeId: route });
  };
  useGestures(ref, {
    tap,
    doubleTap: (x, y, el) => { const id = idAt(el, 'box'); if (id && !linkFrom) open(id); else tap(x, y, el); },
    dragStart: (x, y, el) => {
      const b = byId.get(idAt(el, 'box') || '');
      // Rechte Hälfte der Zeile zieht eine Verbindung, der Rest verschiebt die Fabrik
      const port = b && toWorld(x, y).x > b.x + W / 2 ? outAt(b, x, y) : undefined;
      let d: Drag = { k: 'pan', sx: x, sy: y, cx: cam.x, cy: cam.y };
      if (b && b.f.id === sel && !ro) {
        const w = toWorld(x, y);
        d = port ? { k: 'link', from: b.f.id, item: port.item, ax: b.x + W, ay: b.y + port.y, wx: w.x, wy: w.y } : { k: 'move', id: b.f.id, sx: x, sy: y, ox: b.x, oy: b.y, dx: 0, dy: 0 };
        setLinkFrom(null);
      }
      touchDrag.current = d;
      setDrag(d);
    },
    dragMove: (x, y) => { if (touchDrag.current) touchDrag.current = dragTo(touchDrag.current, x, y); },
    dragEnd: () => { finish(touchDrag.current); touchDrag.current = null; },
    dragCancel: () => { touchDrag.current = null; setDrag(null); },
    pinch: (cx, cy, f, dx, dy) => {
      const r = ref.current!.getBoundingClientRect(), mx = cx - r.left, my = cy - r.top;
      setCam((c) => {
        const z = Math.max(0.15, Math.min(3, c.z * f));
        return { z, x: mx - ((mx - dx - c.x) / c.z) * z, y: my - ((my - dy - c.y) / c.z) * z };
      });
    },
  });

  const curve = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = Math.max(50, Math.abs(x2 - x1) / 2);
    return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
  };
  const sl = selLink ? links.find((l) => l.id === selLink) : undefined;
  const slFlow = sl ? wf.links.get(sl.id) : undefined;

  return (
    <div className="gplan">
      <svg ref={ref} className="gplan-svg" onWheel={onWheel} onPointerDown={(e) => down(e)} onPointerMove={move} onPointerUp={up} onPointerLeave={up}
        onContextMenu={(e) => e.preventDefault()}>
        <defs>
          <pattern id="gp-grid" width={40 * cam.z} height={40 * cam.z} patternUnits="userSpaceOnUse" x={cam.x} y={cam.y}>
            <path d={`M ${40 * cam.z} 0 L 0 0 0 ${40 * cam.z}`} fill="none" stroke="#22262c" strokeWidth="1" />
          </pattern>
          {/* „In Aufbau“: Baustellen-Streifen im Kopf der Karte */}
          <pattern id="gp-build" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="12" fill="rgba(242,176,78,.16)" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#gp-grid)" />
        <g transform={`translate(${cam.x},${cam.y}) scale(${cam.z})`}>
          {/* Routen (Zug, Drohne, Lkw): geschlossener Linienzug durch die Halte, unter den Karten */}
          {routes.map((r, ri) => {
            const pts: { x: number; y: number; b: Box }[] = [];
            for (const s of r.stops) {
              const b = byId.get(s.factoryId);
              const n = stopNode(r, s);
              if (!b || !n) continue;
              const p = pos(b);
              const row = b.stations.find((q) => q.n.id === n.id);
              pts.push({ x: p.x + W / 2, y: p.y + (row ? row.y : b.h / 2), b });
            }
            if (pts.length < 2) return null;
            const rf = wf.routes.get(r.id);
            const on = ui.routeId === r.id;
            const bad = !!rf && (rf.full || Object.keys(rf.unwanted).length > 0);
            const off = (ri % 5 - 2) * 7;
            const segs = pts.map((a, i) => {
              const b = pts[(i + 1) % pts.length];
              if (a.b === b.b) return null;
              const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1;
              const nx = -dy / L * off, ny = dx / L * off;
              // Sichtbarer Teil zwischen den Karten (Linie läuft unter den Karten durch)
              const pa = pos(a.b), pb = pos(b.b);
              const t0 = exitT(a.x + nx, a.y + ny, dx, dy, pa.x, pa.y, W, a.b.h);
              const t1 = 1 - exitT(b.x + nx, b.y + ny, -dx, -dy, pb.x, pb.y, W, b.b.h);
              const leg = rf?.legs[i];
              const amt = leg ? Object.values(leg).reduce((x, y) => x + y, 0) : 0;
              return { x1: a.x + nx, y1: a.y + ny, x2: b.x + nx, y2: b.y + ny, amt, i, ang: Math.atan2(dy, dx), t0, t1 };
            }).filter((x): x is NonNullable<typeof x> => !!x);
            return (
              <g key={r.id} className="gp-route" data-route={r.id} opacity={ui.routeId && !on ? 0.45 : 1}
                onPointerDown={(e) => { e.stopPropagation(); ui.set({ routeId: r.id }); setSel(null); setSelLink(null); }}>
                {segs.map((g) => (
                  <g key={g.i}>
                    <line x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} stroke="transparent" strokeWidth={14} />
                    <line x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} stroke={r.color} strokeWidth={on ? 6 : 4} strokeDasharray="14 6" strokeLinecap="round" />
                    {/* Fahrtrichtung: Pfeile entlang des sichtbaren Abschnitts */}
                    {(() => {
                      const len = Math.hypot(g.x2 - g.x1, g.y2 - g.y1) * Math.max(0, g.t1 - g.t0);
                      const n = Math.max(1, Math.min(6, Math.floor(len / 150)));
                      return Array.from({ length: n }, (_, k) => {
                        const f = g.t0 + (g.t1 - g.t0) * ((k + 0.5) / n) * 0.999;
                        if (n === 1 && g === segs[0]) return null;
                        const x = g.x1 + (g.x2 - g.x1) * f, y = g.y1 + (g.y2 - g.y1) * f;
                        return <path key={k} d="M-7,-7 L7,0 L-7,7 L-3,0 Z" fill={r.color} stroke="#0b0d0f" strokeWidth={1} transform={`translate(${x},${y}) rotate(${(g.ang * 180) / Math.PI})`} />;
                      });
                    })()}
                  </g>
                ))}
                {segs.map((g) => {
                  // Beschriftung in der Mitte des Abschnitts: Fahrzeug, Fahrtrichtung, Ladung pro Minute
                  // Leicht versetzt (je Route anders), damit Hin- und Rückweg und parallele Routen nicht übereinander liegen
                  // Leere Abschnitte (z. B. Rückfahrt) ohne Schild, außer dem ersten mit dem Namen der Route
                  if (g !== segs[0] && g.amt <= 1e-6) return null;
                  const f = g.t1 > g.t0 + 0.05 ? g.t0 + (g.t1 - g.t0) * (g === segs[0] ? 0.5 : 0.3 + (ri % 3) * 0.15) : 0.5;
                  const mx = g.x1 + (g.x2 - g.x1) * f, my = g.y1 + (g.y2 - g.y1) * f;
                  const label = `${g === segs[0] ? r.name + ' · ' : ''}${fmt(g.amt)}/min`;
                  // Ladung als Symbole (höchstens 4, größte Mengen zuerst)
                  const leg = rf?.legs[g.i] || {};
                  const cargo = Object.keys(leg).filter((k) => leg[k] > 1e-6 && iconUrl(k)).sort((a, b) => leg[b] - leg[a]).slice(0, 4);
                  const iw = cargo.length * 18 + 22;
                  const w = label.length * 6.4 + 22 + iw;
                  return (
                    <g key={'l' + g.i} transform={`translate(${mx},${my})`}>
                      <title>{Object.keys(leg).filter((k) => leg[k] > 1e-6).map((k) => `${itemName(k)} ${fmt(leg[k])}/min`).join('\n')}</title>
                      <rect x={-w / 2} y={-11} width={w} height={22} rx={2} fill="#0b0d0f" stroke={bad ? 'var(--bad)' : r.color} strokeWidth={on ? 2 : 1} />
                      <image href={iconUrl(VEHICLES[r.vehicle].img)} x={-w / 2 + 4} y={-10} width={20} height={20} />
                      {cargo.map((k, j) => <image key={k} href={iconUrl(k)} x={-w / 2 + 28 + j * 18} y={-8} width={16} height={16} />)}
                      <text textAnchor="middle" x={iw / 2} y={4} className="gp-lbl" fill={bad ? '#ffb0b0' : '#e6e8eb'}>{label}</text>
                      <path d="M-4,-4 L4,0 L-4,4 Z" fill={r.color} transform={`translate(${w / 2 + 8},0) rotate(${(g.ang * 180) / Math.PI})`} />
                    </g>
                  );
                })}
              </g>
            );
          })}
          {/* Verbindungen */}
          {links.map((l) => {
            const a = byId.get(l.from), b = byId.get(l.to);
            if (!a || !b) return null;
            const pa = pos(a), pb = pos(b);
            const op = a.outs.find((p) => p.item === l.item), ip = b.ins.find((p) => p.item === l.item);
            const x1 = pa.x + W, y1 = pa.y + (op ? op.y : HEAD / 2), x2 = pb.x, y2 = pb.y + (ip ? ip.y : HEAD / 2);
            const f = wf.links.get(l.id);
            const short = !op || !ip || (!!f && f.flow < f.want * 0.999 - 1e-6);
            const col = short ? 'var(--bad)' : itemColor(l.item);
            // Lieferungen von oder an reine Konzepte blasser
            const plan = a.f.status === 'concept' || b.f.status === 'concept';
            const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
            const label = f ? `${fmt(f.flow)} / ${fmt(f.want)}` : '–';
            const lic = iconUrl(l.item);
            const lw = label.length * 6.8 + 16 + (lic ? 20 : 0);
            return (
              <g key={l.id} className="gp-link" data-link={l.id} onPointerDown={(e) => { e.stopPropagation(); setSelLink(l.id); setSel(null); }}>
                <path d={curve(x1, y1, x2, y2)} stroke="transparent" strokeWidth={14} fill="none" />
                <path d={curve(x1, y1, x2, y2)} stroke={col} strokeWidth={selLink === l.id ? 5 : 3} fill="none" strokeDasharray={short ? '7 5' : undefined} opacity={plan && selLink !== l.id ? 0.45 : 0.9} />
                <g transform={`translate(${mx},${my})`}>
                  <title>{itemName(l.item)}</title>
                  <rect x={-lw / 2} y={-12} width={lw} height={24} rx={2} fill="#0b0d0f" stroke={selLink === l.id ? 'var(--accent)' : col} />
                  {lic && <image href={lic} x={-lw / 2 + 4} y={-9} width={18} height={18} />}
                  <text textAnchor="middle" x={lic ? 10 : 0} y={4} className="gp-lbl" fill={short ? '#ffb0b0' : '#e6e8eb'}>{label}</text>
                </g>
              </g>
            );
          })}
          {drag?.k === 'link' && <path d={curve(drag.ax, drag.ay, drag.wx, drag.wy)} stroke={itemColor(drag.item)} strokeWidth={3} strokeDasharray="6 4" fill="none" />}
          {/* Fabriken */}
          {boxes.map((b) => {
            const p = pos(b);
            const res = factoryResult(doc, b.f.id);
            const nIssues = res.issues.length;
            const short = res.issues.some((i) => i.kind === 'supplyShort');
            const ins = wf.ins.get(b.f.id) || {};
            const statusCol = !nIssues ? 'var(--good)' : short ? 'var(--bad)' : '#f2c14e';
            const linkedOut = new Set(links.filter((l) => l.from === b.f.id).map((l) => l.item));
            const pull = drag?.k === 'link' ? drag : linkFrom;
            const target = !!pull && pull.from !== b.f.id && b.ins.some((q) => q.item === pull.item);
            // Stand der Umsetzung: aufgebaut = fester Rahmen, im Aufbau = Baustellen-Streifen, Konzept = gestrichelt und durchscheinend
            const st = b.f.status, ss = st ? STATUS_STYLE[st] : undefined, concept = st === 'concept';
            const stLabel = st ? `${ss!.icon} ${statusLabel(st)}` : '';
            const pw = Math.round(stLabel.length * 6.3 + 16);
            const headFill = concept ? 'rgba(40,44,52,.55)' : 'var(--panel2)';
            const mainIc = iconUrl(b.f.hub ? (b.f.hubMode === 'store' ? 'Desc_StorageContainerMk2_C' : 'Desc_StorageContainerMk1_C') : b.main);
            const tx = mainIc ? 46 : 12;
            return (
              <g key={b.f.id} transform={`translate(${p.x},${p.y})`} className="gp-box" data-box={b.f.id} opacity={concept && sel !== b.f.id ? 0.85 : 1} onPointerDown={(e) => down(e, { box: { ...b, ...p } })} onDoubleClick={() => open(b.f.id)}>
                <rect width={W} height={b.h} rx={3} fill={concept ? 'rgba(30,33,38,.55)' : 'var(--panel)'}
                  stroke={sel === b.f.id ? 'var(--accent)' : target ? '#7ad37a' : short ? 'var(--bad)' : ss ? ss.col : 'var(--line)'}
                  strokeWidth={sel === b.f.id || target ? 2 : ss ? 1.6 : 1.2} strokeDasharray={concept ? '8 5' : undefined} />
                <rect x={0.8} y={0.8} width={W - 1.6} height={HEAD - 0.8} rx={2.5} fill={headFill} />
                <rect x={0.8} y={HEAD - 8} width={W - 1.6} height={8} fill={headFill} />
                {st === 'building' && <rect x={0.8} y={0.8} width={W - 1.6} height={HEAD - 0.8} rx={2.5} fill="url(#gp-build)" />}
                {mainIc && <image href={mainIc} x={8} y={7} width={32} height={32}>{b.main && <title>{itemName(b.main)}</title>}</image>}
                <text x={tx} y={19} className="gp-title">{clipText(b.f.name, (st ? (b.f.hub ? 15 : 17) : 26) - (mainIc ? 4 : 0))}</text>
                {st && (
                  <g transform={`translate(${W - pw - 8},6)`}>
                    <title>{statusHint(st)}</title>
                    <rect width={pw} height={18} rx={2} fill={ss!.bg} stroke={ss!.col} strokeOpacity={0.5} />
                    <text x={pw / 2} y={13} textAnchor="middle" className="gp-status" fill={ss!.col}>{stLabel}</text>
                  </g>
                )}
                <text x={tx} y={36} className="gp-sub" fill={statusCol}>
                  {!nIssues ? '✓ ' + t('ok') : `⚠ ${nIssues} ${t('issues')}`}
                  {/* Strom: Verbrauch (−) und Erzeugung (+) */}
                  <tspan fill="var(--muted)">{`  ·  −${fmt(res.power)} MW`}<title>{t('powerUse')}</title></tspan>
                  {res.gen > 1e-6 && <tspan fill="var(--good)">{`  ·  +${fmt(res.gen)} MW`}<title>{t('powerGen')}</title></tspan>}
                </text>
                {b.ins.length > 0 && b.outs.length > 0 && <line x1={10} x2={W - 10} y1={b.outs[0].y - ROW / 2 - 3} y2={b.outs[0].y - ROW / 2 - 3} stroke="var(--line)" />}
                {!b.ins.length && !b.outs.length && !b.stations.length && <text x={W / 2} y={HEAD + 25} textAnchor="middle" className="gp-sub" fill="var(--muted)">{t('noIO')}</text>}
                {b.ins.map((q) => {
                  const st = ins[q.item];
                  const bad = st && st.got < st.want * 0.999 - 1e-6;
                  return (
                    <g key={'i' + q.item}>
                      <circle cx={0} cy={q.y} r={5.5} fill={st ? itemColor(q.item) : '#15171b'} stroke={itemColor(q.item)} strokeWidth={2} />
                      {iconUrl(q.item) && <image href={iconUrl(q.item)} x={12} y={q.y - 9} width={18} height={18} opacity={st ? 1 : 0.6} />}
                      <text x={iconUrl(q.item) ? 34 : 14} y={q.y + 4} className="gp-port" fill={bad ? '#ffb0b0' : st ? '#e6e8eb' : 'var(--muted)'}>{clipText(itemName(q.item), 20)}</text>
                      <text x={W - 14} y={q.y + 4} textAnchor="end" className="gp-port gp-num" fill={bad ? '#ffb0b0' : st ? '#e6e8eb' : 'var(--muted)'}>{st ? `${fmt(st.got)} / ${fmt(st.want)}` : fmt(q.rate)}</text>
                    </g>
                  );
                })}
                {b.stations.length > 0 && (b.ins.length > 0 || b.outs.length > 0) && <line x1={10} x2={W - 10} y1={b.stations[0].y - ROW / 2 - 3} y2={b.stations[0].y - ROW / 2 - 3} stroke="var(--line)" />}
                {b.stations.map((q) => {
                  const rs = routes.filter((r) => r.stops.some((s) => s.factoryId === b.f.id && s.node === q.n.id));
                  // Haltnummer je Route (1 = erster Halt), damit Reihenfolge und Richtung ablesbar sind
                  const nums = rs.flatMap((r) => r.stops.map((s, i) => (s.factoryId === b.f.id && s.node === q.n.id ? { r, i: i + 1 } : null)).filter((x): x is { r: typeof r; i: number } => !!x));
                  return (
                    <g key={'s' + q.n.id}>
                      <title>{stationName(q.n) + (rs.length ? ' – ' + rs.map((r) => r.name).join(', ') : ' – ' + t('noRouteYet'))}</title>
                      <image href={iconUrl(q.icon)} x={12} y={q.y - 9} width={18} height={18} /><text x={34} y={q.y + 4} className="gp-port" fill={rs.length ? '#e6e8eb' : 'var(--muted)'}>{clipText(stationName(q.n), 17)}</text>
                      {nums.slice(0, 3).map((x, k) => (
                        <g key={x.r.id + x.i} transform={`translate(${W - 128 + k * 19},${q.y})`}>
                          <title>{`${x.r.name} · ${t('stopOf').replace('{a}', String(x.i)).replace('{b}', String(x.r.stops.length))}`}</title>
                          <rect x={-8} y={-8} width={16} height={16} rx={1} fill={x.r.color} />
                          <text x={0} y={4} textAnchor="middle" className="gp-stopno">{x.i}</text>
                        </g>
                      ))}
                      <text x={W - 14} y={q.y + 4} textAnchor="end" className="gp-st" fill="var(--muted)">
                        {q.load > 1e-6 && <tspan fill="#e6e8eb">⬆{fmt(q.load)}</tspan>}
                        {q.unload > 1e-6 && <tspan fill="#e6e8eb" dx={q.load > 1e-6 ? 6 : 0}>⬇{fmt(q.unload)}</tspan>}
                        {q.load <= 1e-6 && q.unload <= 1e-6 && '–'}
                      </text>
                    </g>
                  );
                })}
                {b.outs.map((q) => (
                  <g key={'o' + q.item} className={ro ? '' : 'gp-out'} onPointerDown={(e) => down(e, { box: { ...b, ...p }, out: q })}>
                    <circle cx={W} cy={q.y} r={9} fill="transparent" />
                    {linkFrom?.from === b.f.id && linkFrom.item === q.item && <circle cx={W} cy={q.y} r={11} fill="none" stroke="#7ad37a" strokeWidth={3} />}
                    <circle cx={W} cy={q.y} r={5.5} fill={linkedOut.has(q.item) ? itemColor(q.item) : '#15171b'} stroke={itemColor(q.item)} strokeWidth={2} />
                    {iconUrl(q.item) && <image href={iconUrl(q.item)} x={12} y={q.y - 9} width={18} height={18} />}
                    <text x={iconUrl(q.item) ? 34 : 14} y={q.y + 4} className="gp-port" fill="#e6e8eb">{clipText(itemName(q.item), 20)}</text>
                    <text x={W - 14} y={q.y + 4} textAnchor="end" className="gp-port gp-num" fill="#e6e8eb">{fmt(q.rate)}</text>
                  </g>
                ))}
              </g>
            );
          })}
        </g>
      </svg>
      <div className="gplan-tools">
        <button onClick={fit} title="F"><Icon name="fit" /> {t('fit').replace(' (F)', '')}</button>
        {mobile && <button onClick={() => ui.set({ sheet: 'routes' })}><Icon name="route" /> {t('routes')}</button>}
        {!ro && <button onClick={() => ui.set({ hubOpen: true })} title={t('hubButtonHint')}><ItemIcon id="Desc_StorageContainerMk2_C" size={16} /> {t('hubButton')}</button>}
        {(() => {
          // Strom je Stand der Umsetzung: aufgebaut zuerst (das läuft ingame), dann Baustellen, Konzepte, ohne Status;
          // am Ende die Bilanz, wenn alles fertig wäre
          const groups = new Map<string, { use: number; gen: number; n: number }>(), trains = trainPower(doc);
          let use = 0, gen = 0;
          for (const b of boxes) {
            const r = factoryResult(doc, b.f.id), k = b.f.status ?? 'none';
            const g = groups.get(k) || groups.set(k, { use: 0, gen: 0, n: 0 }).get(k)!;
            g.use += r.power; g.gen += r.gen; g.n++; use += r.power; gen += r.gen;
          }
          for (const [k, p] of trains) { const g = groups.get(k); if (g) { g.use += p.max; use += p.max; } }
          const bal = (g: { use: number; gen: number }) => { const v = g.gen - g.use; return <b className={v < -1e-6 ? 'bad' : 'good'}>{v >= 0 ? '+' : '−'}{fmt(Math.abs(v))} MW</b>; };
          const keys = ([...STATUSES, 'none'] as const).filter((k) => groups.has(k));
          return (
            <span className="gplan-power">
              ⚡
              {keys.map((k) => {
                const g = groups.get(k)!, ss = k === 'none' ? undefined : STATUS_STYLE[k];
                return (
                  <span key={k} className="gp-pgroup" title={`${g.n} ${g.n === 1 ? t('factory') : t('factories')} · ${t('powerGen')} +${fmt(g.gen)} MW · ${t('powerUse')} −${fmt(g.use)} MW${trains.get(k) ? ` (${t('trainsMax')} ${fmt(trains.get(k)!.max)} MW)` : ''}`}>
                    <span className="fstatus small" style={ss ? { color: ss.col, background: ss.bg } : undefined}>{ss ? `${ss.icon} ${statusLabel(k as FactoryStatus)}` : t('stNoneShort')}</span>
                    {g.gen > 1e-6 ? <><span className="good">+{fmt(g.gen)}</span> <span>−{fmt(g.use)}</span> = {bal(g)}</> : bal(g)}
                  </span>
                );
              })}
              {keys.length > 1 && <span className="gp-pgroup gp-ptotal" title={t('powerAllHint')}>{t('powerAll')} {bal({ use, gen })}</span>}
            </span>
          );
        })()}
        <span className="gplan-sel">
        {sel && <button onClick={() => open(sel)}>↗ {t('openFactory')}</button>}
        {sel && byId.get(sel) && <label className="gplan-status">{t('buildStatus')} <StatusSelect f={byId.get(sel)!.f} /></label>}
        {sl && (
          <span className="gplan-link">
            <i className="dot" style={{ background: itemColor(sl.item) }} />
            {itemName(sl.item)}: {byId.get(sl.from)?.f.name} → {byId.get(sl.to)?.f.name}
            {slFlow && <b className={slFlow.flow < slFlow.want * 0.999 - 1e-6 ? 'bad' : ''}> {fmt(slFlow.flow)} / {fmt(slFlow.want)} /min</b>}
            {!ro && <button className="danger" onClick={() => { doc.del([sl.id]); setSelLink(null); }}>{t('linkDelete')}</button>}
          </span>
        )}
        </span>
      </div>
      {linkFrom && (
        <div className="touch-bar"><Icon name="flow" /><span>{itemName(linkFrom.item)}: {t('mLinkHint')}</span><button onClick={() => setLinkFrom(null)}>{t('cancel')}</button></div>
      )}
      <div className="canvas-hint">{boxes.some((b) => b.ins.length || b.outs.length) ? t('globalHint') : t('globalEmpty')}</div>
      {!mobile && <RoutePanel />}
    </div>
  );
}

/** Anteil t (0–1) der Strecke (x,y)+(dx,dy)·t, an dem sie das Rechteck verlässt, in dem sie beginnt */
function exitT(x: number, y: number, dx: number, dy: number, rx: number, ry: number, rw: number, rh: number) {
  let t = Infinity;
  if (dx > 1e-9) t = Math.min(t, (rx + rw - x) / dx); else if (dx < -1e-9) t = Math.min(t, (rx - x) / dx);
  if (dy > 1e-9) t = Math.min(t, (ry + rh - y) / dy); else if (dy < -1e-9) t = Math.min(t, (ry - y) / dy);
  return isFinite(t) ? Math.max(0, Math.min(1, t)) : 0;
}

function clipText(s: string, n: number) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }
