import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { STATUS_STYLE, statusHint, statusLabel } from './factoryStatus';
import { doc } from '../model/doc';
import type { FactoryEntity, TodoEntity } from '../model/types';
import { useUI } from '../state/ui';
import { useOverview, type OvTab } from '../state/overview';
import { t } from '../i18n';
import type { Rates } from '../game/calc';
import { fmt, itemName } from '../game/data';
import { canvasRef } from './CanvasPane';
import { isMobile } from './useMobile';

/** Gemeinsame Bausteine der Übersicht: aufklappbare Zeilen und Gruppen, Suche, Filter */

export const byRate = (r: Rates) => Object.entries(r).filter(([, v]) => v > 1e-3).sort((a, b) => b[1] - a[1]);

export function goPlan(factoryId: string, lineId: string | null) {
  const ui = useUI.getState();
  ui.set({ view: 'plan', focusLine: lineId });
  ui.setFactory(factoryId);
  setTimeout(() => {
    const ids = new Set([...doc.nodes(factoryId).values()].filter((n) => !lineId || n.lineId === lineId).map((n) => n.id));
    canvasRef.current?.fit(ids);
  }, 60);
}

/** Zur Fabrik eines To-dos: Es steht dort in den Details (am Handy im Blatt, das der Wechsel der Ansicht erst schließt) */
export function goTodo(x: TodoEntity) {
  const ui = useUI.getState();
  goPlan(x.factoryId, null);
  ui.set({ todoId: x.id });
  if (isMobile()) setTimeout(() => ui.set({ sheet: 'details' }), 60);
  setTimeout(() => { if (useUI.getState().todoId === x.id) ui.set({ todoId: null }); }, 2500);
}

/** Bereich öffnen; `open` klappt dort gleich einen Eintrag auf */
export const goTab = (tab: OvTab, open: string | null = null, more: Parameters<ReturnType<typeof useOverview.getState>['set']>[0] = {}) =>
  useOverview.getState().set({ tab, open, q: '', status: 'all', itemFilter: 'all', ...more });

export function Chips({ rates, max = 99 }: { rates: Rates; max?: number }) {
  const e = byRate(rates);
  if (!e.length) return <span className="muted">–</span>;
  return (
    <span className="chips">
      {e.slice(0, max).map(([it, v]) => <span key={it} className="chip" title={itemName(it)}><ItemIcon id={it} />{itemName(it)} <b>{fmt(v)}</b></span>)}
      {e.length > max && <span className="chip muted" title={e.slice(max).map(([it, v]) => `${itemName(it)} ${fmt(v)}`).join('\n')}>+{e.length - max}</span>}
    </span>
  );
}

export const StatusMark = ({ f }: { f: FactoryEntity }) => f.status
  ? <i className="ov-mark" style={{ color: STATUS_STYLE[f.status].col, background: STATUS_STYLE[f.status].bg }} title={`${statusLabel(f.status)}: ${statusHint(f.status)}`}>{STATUS_STYLE[f.status].icon}</i>
  : <i className="ov-mark" title={t('stNone')}>–</i>;

/** Zeile, die sich aufklappen lässt. `cls` bestimmt die Spalten, `side` steht links neben der Zeile (eigener Haken). */
export function Row({ id, cls, dim, side, head, children }: { id: string; cls: string; dim?: boolean; side?: ReactNode; head: ReactNode; children: () => ReactNode }) {
  const open = useOverview((s) => s.open === id);
  const ref = useRef<HTMLDivElement>(null);
  // Von einer Kachel oder aus einem anderen Bereich hierher gesprungen: Zeile ins Bild holen
  useEffect(() => { if (useOverview.getState().open === id) ref.current?.scrollIntoView({ block: 'nearest' }); }, [id]);
  return (
    <div ref={ref} className={'ov-row' + (open ? ' open' : '')}>
      <div className={side ? 'ov-side' : undefined}>{side}<button className={'ov-sum ' + cls + (dim ? ' dim' : '')} title={dim ? t('notCounted') : undefined} aria-expanded={open} onClick={() => useOverview.getState().set({ open: open ? null : id })}>
        {head}<Icon name="chevD" className="ov-chev" />
      </button></div>
      {open && <div className="ov-det">{children()}</div>}
    </div>
  );
}

/** Gruppe mit Überschrift, die ihre Zeilen ein- und ausklappt */
export function Fold({ id, mark, title, info, open, children }: { id: string; mark?: ReactNode; title: ReactNode; info: ReactNode; open: boolean; children: () => ReactNode }) {
  const own = useOverview((s) => s.groups[id]);
  const on = own ?? open;
  return (
    <section className="ov-group">
      <button className={'ov-ghead' + (on ? ' on' : '')} aria-expanded={on} onClick={() => useOverview.getState().set({ groups: { ...useOverview.getState().groups, [id]: !on } })}>
        <Icon name="chevR" className="ov-gchev" />{mark}<b>{title}</b><span className="ov-ginfo">{info}</span>
      </button>
      {on && children()}
    </section>
  );
}
/** Zeilen einer Fabrik unter ihrem Namen */
export const Group = ({ f, ...p }: { id: string; f: FactoryEntity; info: ReactNode; open: boolean; children: () => ReactNode }) => <Fold mark={<StatusMark f={f} />} title={f.name} {...p} />;

export const Facts = ({ list }: { list: [string, ReactNode][] }) => <dl className="ov-facts">{list.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
export const Part = ({ title, children }: { title: string; children: ReactNode }) => <div className="ov-part"><h4>{title}</h4>{children}</div>;
export const OpenPlan = ({ f, line }: { f: string; line?: string }) => <button className="primary" onClick={() => goPlan(f, line ?? null)}><Icon name="flow" /> {t('ovOpenPlan')}</button>;
export const Empty = ({ children }: { children: ReactNode }) => <p className="muted ov-empty">{children}</p>;

export function Search() {
  const q = useOverview((s) => s.q), set = useOverview((s) => s.set);
  return <input className="ov-search" type="search" placeholder={t('search')} aria-label={t('search')} value={q} onChange={(e) => set({ q: e.target.value })} />;
}
export function Sort<T extends string>({ value, opts, onPick }: { value: T; opts: [T, string][]; onPick: (v: T) => void }) {
  return <select className="ov-sort" aria-label={t('ovSort')} title={t('ovSort')} value={value} onChange={(e) => onPick(e.target.value as T)}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
}
export function Filter<T extends string>({ value, opts, onPick }: { value: T; opts: [T, string, number][]; onPick: (v: T) => void }) {
  return <div className="seg ov-filter">{opts.map(([v, l, n]) => <button key={v} className={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => onPick(v)}>{l} <small>{n}</small></button>)}</div>;
}
/** Fortschrittsbalken, 0–1 */
export const Bar = ({ part }: { part: number }) => <span className="ov-bar" role="progressbar" aria-valuenow={Math.round(part * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.min(100, part * 100)}%` }} /></span>;
