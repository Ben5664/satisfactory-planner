import { useEffect, useMemo, useRef, useState } from 'react';
import { doc } from '../model/doc';
import { useUI } from '../state/ui';
import { useDocRev } from './hooks';
import { t } from '../i18n';
import { factoryResult } from '../game/calc';
import { compactGraph, BOX_W, type CGroup, type CLink } from '../game/compact';
import { buildingName, fmt, itemColor, itemName } from '../game/data';
import { planRecipeName, recipeDef, isPowerItem, POWER_COLOR } from '../game/power';
import { stationName } from './Routes';
import { canvasRef } from './CanvasPane';
import type { NodeEntity } from '../model/types';

/**
 * Kompaktansicht einer Fabrik als Flussdiagramm (wie bei satisfactorytools.com):
 * je Rezept ein Kasten „N× Gebäude“ mit den Taktraten, Rohstoffe links, Ausgänge rechts,
 * Pfeile je Item mit Menge pro Minute. Splitter/Merger/Lager tauchen nicht auf.
 */

interface Cam { x: number; y: number; z: number }

const KIND_COL: Record<CGroup['kind'], { head: string; body: string; text: string }> = {
  machine: { head: '#f0a03c', body: '#2a2520', text: '#1b1206' },
  generator: { head: '#ffd35c', body: '#2a2820', text: '#1b1206' },
  extractor: { head: '#8a96a8', body: '#22262c', text: '#14171b' },
  source: { head: '#6c7a8c', body: '#22262c', text: '#f0f2f5' },
  station: { head: '#6c7a8c', body: '#22262c', text: '#f0f2f5' },
  sink: { head: '#4caf6a', body: '#1f2a22', text: '#0e1a11' },
  byproduct: { head: '#a0703c', body: '#2a231c', text: '#1b1206' },
  awesome: { head: '#4caf6a', body: '#1f2a22', text: '#0e1a11' },
  other: { head: '#7d8590', body: '#22262c', text: '#14171b' },
};

const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const pct = (c: number) => `${fmt(c * 100, 2)} %`;
const itemLabel = (id: string) => (isPowerItem(id) ? t('cPower') : itemName(id));
const linkColor = (id: string) => (isPowerItem(id) ? POWER_COLOR : itemColor(id));

function title(g: CGroup): string {
  switch (g.kind) {
    case 'machine': return g.recipe ? planRecipeName(g.recipe) : buildingName(g.building || '');
    case 'extractor': return g.item ? itemName(g.item) : buildingName(g.building || '');
    case 'generator': return buildingName(g.building || '') + (g.item ? ` (${itemName(g.item)})` : '');
    case 'source': case 'sink': case 'byproduct': return g.item ? itemName(g.item) : '—';
    case 'awesome': return t('cAwesome');
    case 'station': { const n = doc.get<NodeEntity>(g.nodes[0]); return n ? stationName(n) : t('cStation'); }
    default: return buildingName(g.building || '') || '—';
  }
}

function subtitle(g: CGroup): { left: string; right: string } {
  const inn = sum(g.in), out = sum(g.out);
  switch (g.kind) {
    case 'machine': {
      const main = g.recipe ? recipeDef(g.recipe)?.out[0]?.[0] : undefined;
      return { left: `${fmt(g.count)}× ${buildingName(g.building || '')}`, right: main && g.out[main] ? `${fmt(g.out[main])} /min` : '' };
    }
    case 'extractor': return { left: `${fmt(g.count)}× ${buildingName(g.building || '')}`, right: `${fmt(out)} /min` };
    case 'generator': return { left: `${fmt(g.count)}× ${buildingName(g.building || '')}`, right: '' };
    case 'source': return { left: t('cSource'), right: `${fmt(out)} /min` };
    case 'sink': return { left: t('cSink'), right: `${fmt(inn)} /min` };
    case 'byproduct': return { left: t('cByproduct'), right: `${fmt(inn)} /min` };
    case 'awesome': return { left: '', right: `${fmt(inn)} /min` };
    case 'station': return { left: `${fmt(inn)} → ${fmt(out)} /min`, right: '' };
    default: return { left: `${fmt(g.count)}×`, right: '' };
  }
}

/** Von außen (Werkzeugleiste) „Ansicht anpassen“ auslösen */
let fitFn: (() => void) | null = null;
export const fitCompact = () => fitFn?.();

const camByKey = new Map<string, Cam>();
const fitted = new Set<string>();

export function CompactView() {
  const rev = useDocRev();
  const fid = useUI((s) => s.factoryId);
  const focusLine = useUI((s) => s.focusLine);
  const selection = useUI((s) => s.selection);
  const ref = useRef<SVGSVGElement>(null);
  const camKey = `${fid}|${focusLine || ''}`;
  const [cam, setCam] = useState<Cam>(() => camByKey.get(camKey) || { x: 40, y: 40, z: 1 });
  const [drag, setDrag] = useState<{ sx: number; sy: number; cx: number; cy: number; moved: boolean } | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  useEffect(() => { camByKey.set(camKey, cam); }, [cam, camKey]);

  const graph = useMemo(() => {
    if (!fid || !doc.factories().some((f) => f.id === fid)) return { groups: [], links: [] } as { groups: CGroup[]; links: CLink[] };
    const res = factoryResult(doc, fid);
    return compactGraph(doc, fid, res, focusLine ? (n) => n.lineId === focusLine : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, fid, focusLine]);
  const byKey = useMemo(() => new Map(graph.groups.map((g) => [g.key, g])), [graph]);

  // Anschlusspunkte: je Kasten links die eingehenden, rechts die ausgehenden Pfeile, nach Lage der Gegenseite sortiert
  const ports = useMemo(() => {
    const outY = new Map<CLink, number>(), inY = new Map<CLink, number>();
    const spread = (g: CGroup, ls: CLink[], other: (l: CLink) => CGroup, m: Map<CLink, number>) => {
      ls.sort((a, b) => other(a).y + other(a).h / 2 - (other(b).y + other(b).h / 2) || a.item.localeCompare(b.item));
      const top = g.y + 10, span = g.h - 20;
      ls.forEach((l, i) => m.set(l, top + (span * (i + 1)) / (ls.length + 1)));
    };
    for (const g of graph.groups) {
      spread(g, graph.links.filter((l) => l.from === g.key), (l) => byKey.get(l.to)!, outY);
      spread(g, graph.links.filter((l) => l.to === g.key), (l) => byKey.get(l.from)!, inY);
    }
    return { outY, inY };
  }, [graph, byKey]);

  const fit = () => {
    const el = ref.current;
    if (!el || !graph.groups.length) return;
    const r = el.getBoundingClientRect();
    const x0 = Math.min(...graph.groups.map((g) => g.x)) - 40, y0 = Math.min(...graph.groups.map((g) => g.y)) - 50;
    const x1 = Math.max(...graph.groups.map((g) => g.x + BOX_W)) + 40, y1 = Math.max(...graph.groups.map((g) => g.y + g.h)) + 80;
    // Lesbar bleiben: lieber links beginnen und verschieben lassen als winzig zeichnen
    const zf = Math.min(1.3, r.width / (x1 - x0), r.height / (y1 - y0));
    const z = Math.max(0.75, zf);
    const x = (x1 - x0) * z > r.width ? -x0 * z : (r.width - (x1 - x0) * z) / 2 - x0 * z;
    const y = (y1 - y0) * z > r.height ? -y0 * z : (r.height - (y1 - y0) * z) / 2 - y0 * z;
    setCam({ z, x, y });
  };
  fitFn = fit;
  useEffect(() => () => { fitFn = null; }, []);
  // Beim ersten Öffnen einer Fabrik/Linie alles zeigen, sonst die letzte Ansicht
  useEffect(() => {
    const saved = camByKey.get(camKey);
    if (saved && fitted.has(camKey)) setCam(saved);
    else if (graph.groups.length) { fitted.add(camKey); fit(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camKey, graph.groups.length > 0]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select') || useUI.getState().plannerOpen) return;
      if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey) fit();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const onWheel = (e: React.WheelEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const z = Math.max(0.1, Math.min(3, cam.z * Math.exp(-e.deltaY * 0.0015)));
    setCam({ z, x: mx - ((mx - cam.x) / cam.z) * z, y: my - ((my - cam.y) / cam.z) * z });
  };

  const selGroups = new Set(graph.groups.filter((g) => g.nodes.some((id) => selection.has(id))).map((g) => g.key));
  const focus = hover ? new Set([hover]) : selGroups;
  const pick = (g: CGroup, add: boolean) => useUI.getState().select(g.nodes, add);
  const showInDetail = (g: CGroup) => {
    useUI.getState().set({ planMode: 'detail', selection: new Set(g.nodes) });
    localStorage.setItem('sp.planMode', 'detail');
    // Zeichenfläche ist erst nach dem Umschalten wieder sichtbar und hat ihre Größe
    setTimeout(() => canvasRef.current?.fit(new Set(g.nodes)), 50);
  };

  const curve = (x1: number, y1: number, x2: number, y2: number, a: CGroup, b: CGroup) => {
    if (x2 > x1 + 20) {
      const dx = Math.max(40, (x2 - x1) / 2);
      return { d: `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 };
    }
    // Rücklauf (z. B. Wasser-Recycling): unter beiden Kästen zurück
    const yb = Math.max(a.y + a.h, b.y + b.h) + 36;
    return { d: `M${x1},${y1} C${x1 + 70},${y1} ${x1 + 70},${yb} ${x1},${yb} L${x2},${yb} C${x2 - 70},${yb} ${x2 - 70},${y2} ${x2},${y2}`, mx: (x1 + x2) / 2, my: yb };
  };

  // Pfeile und Beschriftungen; überlappende Beschriftungen werden nach unten geschoben
  const linkGeo = useMemo(() => {
    const geo = graph.links.map((l) => {
      const a = byKey.get(l.from)!, b = byKey.get(l.to)!;
      const x1 = a.x + BOX_W, y1 = ports.outY.get(l)!, x2 = b.x, y2 = ports.inY.get(l)!;
      const c = curve(x1, y1, x2, y2, a, b);
      const name = clip(itemLabel(l.item), 20), rate = `${fmt(l.rate)} /min`;
      const w = Math.max(name.length, rate.length) * 6.3 + 22;
      return { l, x2, y2, d: c.d, lx: c.mx, ly: c.my, w, name, rate };
    });
    const placed: typeof geo = [];
    for (const g of [...geo].sort((a, b) => a.ly - b.ly)) {
      for (let i = 0; i < 20; i++) {
        const hit = placed.find((p) => Math.abs(p.lx - g.lx) < (p.w + g.w) / 2 + 4 && Math.abs(p.ly - g.ly) < 33);
        if (!hit) break;
        g.ly = hit.ly + 33;
      }
      placed.push(g);
    }
    return geo;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, ports]);

  if (!fid) return <div className="cview"><div className="canvas-empty">{t('noFactory')}</div></div>;
  return (
    <div className="cview">
      <svg ref={ref} className="gplan-svg" onWheel={onWheel}
        onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); setDrag({ sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y, moved: false }); }}
        onPointerMove={(e) => { if (drag) { const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy; if (Math.abs(dx) + Math.abs(dy) > 3 || drag.moved) { setDrag({ ...drag, moved: true }); setCam({ ...cam, x: drag.cx + dx, y: drag.cy + dy }); } } }}
        onPointerUp={() => { if (drag && !drag.moved) useUI.getState().select([]); setDrag(null); }}
        onContextMenu={(e) => e.preventDefault()}>
        <defs>
          <pattern id="cv-grid" width={40 * cam.z} height={40 * cam.z} patternUnits="userSpaceOnUse" x={cam.x} y={cam.y}>
            <path d={`M ${40 * cam.z} 0 L 0 0 0 ${40 * cam.z}`} fill="none" stroke="#22262c" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#cv-grid)" />
        <g transform={`translate(${cam.x},${cam.y}) scale(${cam.z})`}>
          {linkGeo.map(({ l, x2, y2, d, lx, ly, w, name, rate }) => {
            const on = focus.has(l.from) || focus.has(l.to);
            const dim = focus.size > 0 && !on;
            const col = linkColor(l.item);
            return (
              <g key={l.from + '|' + l.to + '|' + l.item} opacity={dim ? 0.18 : 1} className="cv-link">
                <path d={d} stroke={col} strokeWidth={on ? 3.2 : 2.2} fill="none" opacity={0.85} />
                <path d={`M${x2 - 7},${y2 - 4} L${x2},${y2} L${x2 - 7},${y2 + 4} Z`} fill={col} />
                <g transform={`translate(${lx},${ly})`}>
                  <rect x={-w / 2} y={-15} width={w} height={30} rx={5} fill="#15171a" stroke={col} strokeOpacity={0.6} />
                  <circle cx={-w / 2 + 9} cy={-5} r={3.5} fill={col} />
                  <text x={-w / 2 + 17} y={-1.5} className="cv-lname">{name}</text>
                  <text x={-w / 2 + 17} y={11} className="cv-lrate">{rate}</text>
                </g>
              </g>
            );
          })}
          {graph.groups.map((g) => {
            const kc = KIND_COL[g.kind];
            const sel = selGroups.has(g.key);
            const bad = g.issues > 0 || g.eff < 0.999;
            const st = subtitle(g);
            const dim = focus.size > 0 && !focus.has(g.key) && !graph.links.some((l) => (focus.has(l.from) && l.to === g.key) || (focus.has(l.to) && l.from === g.key));
            const showClocks = g.kind === 'machine' || g.kind === 'generator' || g.kind === 'extractor';
            return (
              <g key={g.key} transform={`translate(${g.x},${g.y})`} className="cv-box" opacity={dim ? 0.45 : 1}
                onPointerDown={(e) => { e.stopPropagation(); pick(g, e.shiftKey || e.ctrlKey || e.metaKey); }}
                onDoubleClick={(e) => { e.stopPropagation(); showInDetail(g); }}
                onPointerEnter={() => setHover(g.key)} onPointerLeave={() => setHover(null)}>
                <title>{g.nodes.length} {t('cBuildingsTip')}</title>
                <rect width={BOX_W} height={g.h} rx={7} fill={kc.body} stroke={sel ? '#fff' : bad ? '#e5534b' : kc.head} strokeWidth={sel ? 2.5 : bad ? 2 : 1.2} />
                <path d={`M0,7 a7,7 0 0 1 7,-7 h${BOX_W - 14} a7,7 0 0 1 7,7 v15 h-${BOX_W} Z`} fill={kc.head} />
                <text x={10} y={15.5} className="cv-title" fill={kc.text}>{clip(title(g), 32)}</text>
                <text x={10} y={38} className="cv-sub">{clip(st.left, st.right ? 24 : 34)}</text>
                {st.right && <text x={BOX_W - 10} y={38} textAnchor="end" className="cv-sub cv-num">{st.right}</text>}
                {showClocks && g.clocks.slice(0, 3).map(([c, n], i) => (
                  <text key={c} x={10} y={54 + i * 14} className="cv-clock">
                    {i === 2 && g.clocks.length > 3 ? `+ ${g.clocks.length - 2} …` : `${fmt(n)} @ ${pct(c)}`}
                  </text>
                ))}
                {bad && <text x={BOX_W - 10} y={showClocks ? 54 : 38} textAnchor="end" className="cv-bad">
                  {g.eff < 0.999 ? `${t('cRuns')} ${fmt(g.eff * 100, 0)} %` : `${g.issues} ${t('cIssues')}`}
                </text>}
              </g>
            );
          })}
        </g>
      </svg>
      {!graph.groups.length && <div className="canvas-empty">{t('compactEmpty')}</div>}
      <div className="canvas-hint">{t('compactHint')}</div>
    </div>
  );
}
