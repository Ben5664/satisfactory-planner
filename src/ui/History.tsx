import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { doc } from '../model/doc';
import type { Entity, FactoryEntity } from '../model/types';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { getLang } from '../game/data';
import { lastTouched, matches, type LogEntry, type LogQuery } from '../game/changelog';
import { readLog, watchLog } from '../sync/session';
import { listMembers } from '../sync/supabase';
import { actionText, changeText, headline, rows } from './logText';
import { canvasRef } from './CanvasPane';
import { useDocRev } from './hooks';

/** Änderungsverlauf: ganze Welt unter „Welt & Team“, je Fabrik und je Gebäude, Band, Linie oder Route in den Details */

let members: { world: string; list: Promise<Map<string, string>> } | null = null;
/** Namen der Mitglieder, einmal je Welt geladen */
function useNames(): Map<string, string> {
  const w = useUI((s) => s.world);
  const [names, setNames] = useState<Map<string, string>>(() => new Map());
  useEffect(() => {
    if (w?.kind !== 'supabase') return;
    let on = true;
    if (members?.world !== w.id) {
      const mine = (members = { world: w.id, list: listMembers(w.id).then((l) => new Map(l.filter((m) => m.display_name).map((m) => [m.user_id, m.display_name!]))) });
      // Beim nächsten Mal neu versuchen
      mine.list.catch(() => { if (members === mine) members = null; });
    }
    members!.list.then((m) => { if (on) setNames(m); }).catch(() => {});
    return () => { on = false; };
  }, [w]);
  return names;
}
/** In einer lokalen Welt gibt es nur eine Person: dort ohne Namen */
const personOf = (names: Map<string, string>, by?: string, stored?: string) => (!by || by === 'local' ? '' : names.get(by) || stored || t('lgFormer'));

const locale = () => (getLang() === 'de' ? 'de-DE' : 'en-GB');
const timeOf = (v: number) => new Date(v).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
function dayOf(v: number): string {
  const d = new Date(v), day = new Date();
  if (d.toDateString() === day.toDateString()) return t('lgToday');
  day.setDate(day.getDate() - 1);
  return d.toDateString() === day.toDateString() ? t('lgYesterday') : d.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Mitten im Satz: „heute 18:02“ */
const when = (v: number) => { const d = dayOf(v); return `${d[0].toLowerCase()}${d.slice(1)} ${timeOf(v)}`; };

/** Einträge laden und bei neuen Änderungen mitführen */
function useLog(q: Omit<LogQuery, 'before'>) {
  const { id, factory, by, limit } = q;
  const [list, setList] = useState<LogEntry[] | null>(null);
  const [more, setMore] = useState(false);
  const [bad, setBad] = useState(false);
  const run = useRef(0);
  const load = useCallback(async (before?: number) => {
    const mine = before ? run.current : ++run.current;
    setBad(false);
    try {
      const got = await readLog({ id, factory, by, before, limit });
      if (mine !== run.current) return;
      setList((old) => { const ids = new Set(got.map((e) => e.id)); return before ? [...(old || []).filter((e) => !ids.has(e.id)), ...got] : got; });
      setMore(got.length >= limit);
    } catch { if (mine === run.current) setBad(true); }
  }, [id, factory, by, limit]);
  useEffect(() => {
    setList(null);
    void load();
    return watchLog((e) => setList((old) => {
      if (!old) return old;
      const rest = old.filter((x) => x.id !== e.id);
      return 'gone' in e || !matches(e, { id, factory, by }) ? rest : [e, ...rest].sort((a, b) => b.v - a.v);
    }));
  }, [load, id, factory, by]);
  return { list, more, bad, load };
}

function showInPlan(e: LogEntry, ids: string[]) {
  const ui = useUI.getState();
  ui.set({ view: 'plan', focusLine: null, sheet: null });
  ui.setFactory(e.f!);
  ui.select(ids);
  const fit = new Set<string>();
  for (const id of ids) { const x = doc.get(id); if (x?.type === 'node') fit.add(id); else if (x?.type === 'edge') { fit.add(x.from); fit.add(x.to); } }
  setTimeout(() => canvasRef.current?.fit(fit), 60);
}

const ROWS = 12;
function Entry({ e, who, part, world }: { e: LogEntry; who: string; /** nur dieses Objekt */ part?: string; /** mit Fabrikname und Sprung in den Plan */ world?: boolean }) {
  const [open, setOpen] = useState(false);
  const time = e.v - e.at >= 60000 && !part ? `${timeOf(e.at)}–${timeOf(e.v)}` : timeOf(e.v);
  const f = e.f ? doc.get<FactoryEntity>(e.f) : undefined;
  const list = part ? e.c.filter((c) => c.ids?.includes(part)) : rows(e);
  const head = (text: string) => (
    <>
      <span className="lg-top"><span className="lg-time">{time}</span>{who && <b>{who}</b>}{world && <span className="muted">{e.f ? f?.name || e.fn : t('lgWorld')}</span>}</span>
      <span className="lg-text">{text}</span>
    </>
  );
  if (part) return <li><div className="lg-sum">{head(list.map(actionText).join(', '))}</div></li>;
  const ids = world && f ? e.c.flatMap((c) => (c.t === 'node' || c.t === 'edge' ? c.ids || [] : [])).filter((id) => doc.get(id)) : [];
  // Eine einzelne Änderung steht schon vollständig in der Zeile
  if (list.length < 2 && !ids.length) return <li><div className="lg-sum">{head(headline(e))}</div></li>;
  return (
    <li className={open ? 'open' : ''}>
      <button className="lg-sum" aria-expanded={open} onClick={() => setOpen(!open)}>{head(headline(e))}<Icon name="chevD" className="ov-chev" /></button>
      {open && (
        <div className="lg-det">
          {list.length > 1 && <ul>{list.slice(0, ROWS).map((c, i) => <li key={i}>{changeText(c)}</li>)}{list.length > ROWS && <li className="muted">{t('lgMoreRows').replace('{n}', String(list.length - ROWS))}</li>}</ul>}
          {ids.length > 0 && <button onClick={() => showInPlan(e, ids)}><Icon name="focus" /> {t('lgShow')}</button>}
        </div>
      )}
    </li>
  );
}

function List({ q, names, empty, world, short, onAll }: { q: Omit<LogQuery, 'before'>; names: Map<string, string>; empty: string; world?: boolean; /** nur so viele zeigen, bis man alles sehen will */ short?: number; onAll?(): void }) {
  const { list, more, bad, load } = useLog(q);
  if (bad && !list) return <div className="warn">{t('lgFail')} <button className="link" onClick={() => void load()}>{t('lgRetry')}</button></div>;
  if (!list) return <p className="muted small">…</p>;
  if (!list.length) return <p className="muted small">{empty}</p>;
  const shown = short ? list.slice(0, short) : list;
  const out: ReactNode[] = [];
  let day = '';
  for (const e of shown) {
    const d = dayOf(e.v);
    if (d !== day) out.push(<li key={'d' + d} className="lg-day">{d}</li>);
    day = d;
    out.push(<Entry key={e.id} e={e} who={personOf(names, e.by, e.n)} part={q.id} world={world} />);
  }
  return (
    <>
      <ul className="lg-list">{out}</ul>
      {bad && <div className="warn">{t('lgFail')}</div>}
      {short ? (list.length > short || more) && <button className="link" onClick={onAll}>{t('lgAll')}</button>
        : more && <button className="link" onClick={() => void load(list[list.length - 1].v)}>{t('lgMore')}</button>}
    </>
  );
}

/** Eine Zeile mit der letzten Änderung, der Verlauf klappt darunter auf */
function Foldout({ last, q }: { last: { v: number; by?: string } | null; q: Omit<LogQuery, 'before'> }) {
  const [open, setOpen] = useState(false);
  const names = useNames();
  const who = personOf(names, last?.by);
  return (
    <section className="lg-fold">
      <button className={'lg-head' + (open ? ' on' : '')} aria-expanded={open} title={t('lgTitle')} onClick={() => setOpen(!open)}>
        <Icon name="clock" /><span>{last ? <>{t('lgLast')}: {who && <><b>{who}</b>, </>}{when(last.v)}</> : t('lgTitle')}</span><Icon name="chevD" className="ov-chev" />
      </button>
      {open && <List q={q} names={names} empty={t('lgNoneHere')} />}
    </section>
  );
}

/** Gebäude, Band, Linie oder Route */
export const PartHistory = ({ e }: { e: Entity }) => <Foldout last={lastTouched([e])} q={{ id: e.id, limit: 20 }} />;

export function FactoryHistory({ factoryId }: { factoryId: string }) {
  const rev = useDocRev();
  const last = useMemo(() => {
    const f = doc.get(factoryId);
    return lastTouched([...(f ? [f] : []), ...doc.nodes(factoryId).values(), ...doc.edges(factoryId).values(), ...doc.lines(factoryId), ...doc.todos(factoryId)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factoryId, rev]);
  return <Foldout last={last} q={{ factory: factoryId, limit: 20 }} />;
}

/** Verlauf der ganzen Welt: erst die neuesten Einträge, auf Wunsch alles mit Filter */
export function WorldHistory() {
  const w = useUI((s) => s.world);
  const names = useNames();
  const [all, setAll] = useState(false);
  const [by, setBy] = useState('');
  const [factory, setFactory] = useState('');
  const people = [...names].sort((a, b) => a[1].localeCompare(b[1]));
  return (
    <section className="panel">
      <h3>{t('lgTitle')}</h3>
      <p className="muted small">{t(w?.kind === 'local' ? 'lgHintLocal' : 'lgHint')}</p>
      {all && (
        <div className="lg-filter">
          {people.length > 1 && <select value={by} aria-label={t('lgEveryone')} onChange={(e) => setBy(e.target.value)}><option value="">{t('lgEveryone')}</option>{people.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>}
          <select value={factory} aria-label={t('lgEverywhere')} onChange={(e) => setFactory(e.target.value)}><option value="">{t('lgEverywhere')}</option>{doc.factories().map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
        </div>
      )}
      <List q={{ by: by || undefined, factory: factory || undefined, limit: 30 }} names={names} empty={t(by || factory ? 'lgNoMatch' : 'lgNone')} world short={all ? undefined : 4} onAll={() => setAll(true)} />
    </section>
  );
}
