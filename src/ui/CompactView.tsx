import { useEffect, useMemo, useRef, useState } from 'react';
import { doc } from '../model/doc';
import { useUI } from '../state/ui';
import { useDocRev } from './hooks';
import { t } from '../i18n';
import { factoryResult } from '../game/calc';
import { compactGraph, labelText, BOX_W, type CGraph, type CGroup, type CLink } from '../game/compact';
import { buildingName, fmt, itemColor, itemName } from '../game/data';
import { planRecipeName, recipeDef, isPowerItem, POWER_COLOR } from '../game/power';
import { stationName } from './Routes';
import { useGestures } from './useGestures';
import { canvasRef } from './CanvasPane';
import type { NodeEntity } from '../model/types';
import { iconUrl } from './icons';

/**
 * Kompaktansicht einer Fabrik als Flussdiagramm (wie bei satisfactorytools.com):
 * je Rezept ein Kasten „N× Gebäude“ mit den Taktraten, Rohstoffe links, Ausgänge rechts,
 * Pfeile je Item mit Menge pro Minute. Lager je Inhalt; Splitter/Merger tauchen nicht auf.
 * Die Pfeile laufen zwischen den Kästen hindurch (Hilfspunkte im Layout, siehe compact.ts).
 */

interface Cam { x: number; y: number; z: number }

const KIND_COL: Record<CGroup['kind'], { head: string; body: string; text: string }> = {
  machine: { head: '#f0a03c', body: '#25221e', text: '#1b1206' },
  generator: { head: '#ffd35c', body: '#262520', text: '#1b1206' },
  extractor: { head: '#8a96a8', body: '#202429', text: '#14171b' },
  source: { head: '#6c7a8c', body: '#202429', text: '#f0f2f5' },
  station: { head: '#6c7a8c', body: '#202429', text: '#f0f2f5' },
  sink: { head: '#4caf6a', body: '#1d261f', text: '#0e1a11' },
  byproduct: { head: '#a0703c', body: '#27211b', text: '#1b1206' },
  awesome: { head: '#4caf6a', body: '#1d261f', text: '#0e1a11' },
  depot: { head: '#b06cc4', body: '#251f29', text: '#190d1d' },
  storage: { head: '#4f9fc4', body: '#1c252b', text: '#0c161c' },
  other: { head: '#7d8590', body: '#202429', text: '#14171b' },
};

const icon = iconUrl;
const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const pct = (c: number) => `${fmt(c * 100, 2)} %`;
const linkColor = (id: string) => (isPowerItem(id) ? POWER_COLOR : itemColor(id));

function title(g: CGroup): string {
  switch (g.kind) {
    case 'machine': return g.recipe ? planRecipeName(g.recipe) : buildingName(g.building || '');
    case 'extractor': return g.item ? itemName(g.item) : buildingName(g.building || '');
    case 'generator': return buildingName(g.building || '') + (g.item ? ` (${itemName(g.item)})` : '');
    case 'source': case 'sink': case 'byproduct': return g.item ? itemName(g.item) : '—';
    case 'awesome': return t('cAwesome');
    case 'depot': return t('cDepot');
    case 'storage': return g.label || (g.item ? itemName(g.item) : buildingName(g.building || ''));
    case 'station': { const n = doc.get<NodeEntity>(g.nodes[0]); return n ? stationName(n) : t('cStation'); }
    default: return buildingName(g.building || '') || '—';
  }
}

/** Großes Symbol links im Kasten: Hauptprodukt, Rohstoff oder Gebäude */
function mainIcon(g: CGroup): string | undefined {
  switch (g.kind) {
    case 'machine': { const out = g.recipe ? recipeDef(g.recipe)?.out[0]?.[0] : undefined; return icon(out && !isPowerItem(out) ? out : g.building); }
    case 'extractor': case 'source': case 'sink': case 'byproduct': return icon(g.item);
    case 'storage': return icon(g.item || g.building);
    default: return icon(g.building);
  }
}

function subtitle(g: CGroup): { left: string; right: string; bIcon?: string; line2?: string } {
  const inn = sum(g.in), out = sum(g.out);
  const many = { left: `${fmt(g.count)}× ${buildingName(g.building || '')}`, bIcon: icon(g.building) };
  switch (g.kind) {
    case 'machine': {
      const main = g.recipe ? recipeDef(g.recipe)?.out[0]?.[0] : undefined;
      return { ...many, right: main && g.out[main] ? `${fmt(g.out[main])} /min` : '' };
    }
    case 'extractor': return { ...many, right: `${fmt(out)} /min` };
    case 'generator': return { ...many, right: '' };
    case 'source': return { left: t('cSource'), right: `${fmt(out)} /min` };
    case 'sink': return { left: t('cSink'), right: `${fmt(inn)} /min` };
    case 'byproduct': return { left: t('cByproduct'), right: `${fmt(inn)} /min` };
    case 'depot': return { ...many, right: `${fmt(inn)} /min` };
    case 'storage': return { ...many, right: '', line2: out > 1e-6 ? `${fmt(inn)} → ${fmt(out)} /min` : `${fmt(inn)} /min` };
    case 'awesome': return { left: '', right: `${fmt(inn)} /min` };
    case 'station': return { left: `${fmt(inn)} → ${fmt(out)} /min`, right: '' };
    default: return { left: `${fmt(g.count)}×`, right: '' };
  }
}

/** SVG-Pfad eines Pfeils: waagerecht aus dem Quellkasten, durch die Hilfspunkte, waagerecht in den Zielkasten */
function pathOf(l: CLink, a: CGroup, b: CGroup): string {
  const x1 = a.x + BOX_W, x2 = b.x;
  if (l.back) {
    const yl = l.label.y;
    return `M${x1},${l.y1} C${x1 + 60},${l.y1} ${x1 + 60},${yl} ${x1 + 16},${yl} L${x2 - 16},${yl} C${x2 - 60},${yl} ${x2 - 60},${l.y2} ${x2},${l.y2}`;
  }
  let d = `M${x1},${l.y1}`, px = x1, py = l.y1;
  for (const [xi, xo, y] of l.way) {
    const dx = (xi - px) / 2;
    d += ` C${px + dx},${py} ${xi - dx},${y} ${xi},${y}`;
    if (xo > xi) d += ` L${xo},${y}`;
    px = xo; py = y;
  }
  const dx = (x2 - px) / 2;
  return d + ` C${px + dx},${py} ${x2 - dx},${l.y2} ${x2},${l.y2}`;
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

  const graph: CGraph = useMemo(() => {
    if (!fid || !doc.factories().some((f) => f.id === fid)) return { groups: [], links: [], w: 0, h: 0 };
    return compactGraph(doc, fid, factoryResult(doc, fid), focusLine ? (n) => n.lineId === focusLine : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, fid, focusLine]);
  const byKey = useMemo(() => new Map(graph.groups.map((g) => [g.key, g])), [graph]);

  const fit = () => {
    const el = ref.current;
    if (!el || !graph.groups.length) return;
    const r = el.getBoundingClientRect();
    const x0 = -40, y0 = -40, x1 = graph.w + 40, y1 = graph.h + 60;
    // Lesbar bleiben: lieber links beginnen und verschieben lassen als winzig zeichnen
    const z = Math.max(0.75, Math.min(1.3, r.width / (x1 - x0), r.height / (y1 - y0)));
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
  const near = (k: string) => focus.has(k) || graph.links.some((l) => (focus.has(l.from) && l.to === k) || (focus.has(l.to) && l.from === k));
  const pick = (g: CGroup, add: boolean) => useUI.getState().select(g.nodes, add);
  const showInDetail = (g: CGroup) => {
    useUI.getState().set({ planMode: 'detail', selection: new Set(g.nodes) });
    localStorage.setItem('sp.planMode', 'detail');
    // Zeichenfläche ist erst nach dem Umschalten wieder sichtbar und hat ihre Größe
    setTimeout(() => canvasRef.current?.fit(new Set(g.nodes)), 50);
  };

  // Finger: Tippen wählt aus (bei Mehrfachauswahl dazu), Doppeltippen zeigt im Detailplan, zwei Finger zoomen
  const pan = useRef({ sx: 0, sy: 0, cx: 0, cy: 0 });
  const groupAt = (el: Element) => byKey.get(el.closest('[data-group]')?.getAttribute('data-group') || '');
  const tap = (_x: number, _y: number, el: Element) => {
    const g = groupAt(el), multi = useUI.getState().multi;
    if (g) pick(g, multi); else if (!multi) useUI.getState().select([]);
  };
  useGestures(ref, {
    tap,
    doubleTap: (x, y, el) => { const g = groupAt(el); if (g && !useUI.getState().multi) showInDetail(g); else tap(x, y, el); },
    dragStart: (x, y) => { pan.current = { sx: x, sy: y, cx: cam.x, cy: cam.y }; },
    dragMove: (x, y) => { const p = pan.current; setCam((c) => ({ ...c, x: p.cx + x - p.sx, y: p.cy + y - p.sy })); },
    dragEnd: () => {},
    dragCancel: () => {},
    pinch: (cx, cy, f, dx, dy) => {
      const r = ref.current!.getBoundingClientRect(), mx = cx - r.left, my = cy - r.top;
      setCam((c) => {
        const z = Math.max(0.1, Math.min(3, c.z * f));
        return { z, x: mx - ((mx - dx - c.x) / c.z) * z, y: my - ((my - dy - c.y) / c.z) * z };
      });
    },
  }, !!fid);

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
            <path d={`M ${40 * cam.z} 0 L 0 0 0 ${40 * cam.z}`} fill="none" stroke="#212429" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#cv-grid)" />
        <g transform={`translate(${cam.x},${cam.y}) scale(${cam.z})`}>
          {graph.links.map((l) => {
            const a = byKey.get(l.from)!, b = byKey.get(l.to)!;
            const on = focus.has(l.from) || focus.has(l.to);
            const col = linkColor(l.item);
            return (
              <g key={l.from + '|' + l.to + '|' + l.item} opacity={focus.size > 0 && !on ? 0.15 : 1} className="cv-link">
                <path d={pathOf(l, a, b)} stroke={col} strokeWidth={on ? 3 : 2} fill="none" opacity={0.9} />
                <path d={`M${b.x - 8},${l.y2 - 4.5} L${b.x},${l.y2} L${b.x - 8},${l.y2 + 4.5} Z`} fill={col} />
              </g>
            );
          })}
          {graph.links.map((l) => {
            const on = focus.has(l.from) || focus.has(l.to);
            const col = linkColor(l.item);
            const { name, rate } = labelText(l.item, l.rate);
            const { x, y, w } = l.label;
            const ic = icon(l.item);
            return (
              <g key={'L' + l.from + '|' + l.to + '|' + l.item} transform={`translate(${x},${y})`} opacity={focus.size > 0 && !on ? 0.2 : 1} className="cv-link">
                <title>{`${isPowerItem(l.item) ? t('cPower') : itemName(l.item)}: ${fmt(l.rate)} /min`}</title>
                <rect x={-w / 2} y={-15} width={w} height={30} rx={2} fill="#0b0d0f" stroke={col} strokeOpacity={0.7} />
                {ic ? <image href={ic} x={-w / 2 + 5} y={-11} width={22} height={22} /> : <text x={-w / 2 + 16} y={5} textAnchor="middle" fill={col} className="cv-lrate">⚡</text>}
                <text x={-w / 2 + 31} y={-2} className="cv-lname">{name}</text>
                <text x={-w / 2 + 31} y={11} className="cv-lrate">{rate}</text>
              </g>
            );
          })}
          {graph.groups.map((g) => {
            const kc = KIND_COL[g.kind];
            const sel = selGroups.has(g.key);
            const bad = g.issues > 0 || g.eff < 0.999;
            const st = subtitle(g);
            const ic = mainIcon(g);
            const showClocks = g.kind === 'machine' || g.kind === 'generator' || g.kind === 'extractor';
            const tx = ic ? 56 : 10;
            return (
              <g key={g.key} transform={`translate(${g.x},${g.y})`} className="cv-box" data-group={g.key} opacity={focus.size > 0 && !near(g.key) ? 0.4 : 1}
                onPointerDown={(e) => { e.stopPropagation(); pick(g, e.shiftKey || e.ctrlKey || e.metaKey); }}
                onDoubleClick={(e) => { e.stopPropagation(); showInDetail(g); }}
                onPointerEnter={() => setHover(g.key)} onPointerLeave={() => setHover(null)}>
                <title>{`${title(g)} · ${g.nodes.length} ${t('cBuildingsTip')}`}</title>
                <rect width={BOX_W} height={g.h} rx={3} fill={kc.body} stroke={sel ? '#fff' : bad ? '#e5534b' : kc.head} strokeWidth={sel ? 2.5 : bad ? 2 : 1.2} />
                <path d={`M0,3 a3,3 0 0 1 3,-3 h${BOX_W - 6} a3,3 0 0 1 3,3 v19 h-${BOX_W} Z`} fill={kc.head} />
                <text x={10} y={15.5} className="cv-title" fill={kc.text}>{clip(title(g), 34)}</text>
                {ic && <><rect x={8} y={28} width={40} height={40} rx={2} fill="#ffffff0d" /><image href={ic} x={10} y={30} width={36} height={36} /></>}
                {st.bIcon && <image href={st.bIcon} x={tx} y={28} width={16} height={16} />}
                <text x={tx + (st.bIcon ? 19 : 0)} y={40} className="cv-sub">{clip(st.left, st.right ? (st.bIcon ? 16 : 20) : 30)}</text>
                {st.right && <text x={BOX_W - 10} y={40} textAnchor="end" className="cv-sub cv-num">{st.right}</text>}
                {st.line2 && <text x={tx} y={57} className="cv-clock">{st.line2}</text>}
                {showClocks && g.clocks.slice(0, 3).map(([c, n], i) => (
                  <text key={c} x={tx} y={56 + i * 14} className="cv-clock">
                    {i === 2 && g.clocks.length > 3 ? `+ ${g.clocks.length - 2} …` : `${fmt(n)} @ ${pct(c)}`}
                  </text>
                ))}
                {bad && <text x={BOX_W - 10} y={showClocks ? 56 : 58} textAnchor="end" className="cv-bad">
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
