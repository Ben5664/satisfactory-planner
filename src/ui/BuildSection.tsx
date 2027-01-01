import { useMemo, type ReactNode } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { doc } from '../model/doc';
import type { FactoryEntity } from '../model/types';
import { useUI } from '../state/ui';
import { t, fmtDuration } from '../i18n';
import { buildPlan, markBuilt, type BuildGroup, type BuildPlan } from '../game/build';
import { freeRates } from '../game/goals';
import { mergeRates, type Rates } from '../game/calc';
import type { WorldOverview } from '../game/overview';
import { buildingName, fmt, itemName, RECIPES, recipeName } from '../game/data';
import { canvasRef } from './CanvasPane';
import { Bar, Empty, OpenPlan, Part, Row, StatusMark } from './ovParts';

/** Bauen: je Fabrik, die noch nicht steht, das Material und eine Checkliste zum Abhaken */
export function BuildSection({ w }: { w: WorldOverview }) {
  // w ändert sich mit jeder Änderung am Dokument
  const rows = useMemo(() => w.factories.filter((r) => r.f.status !== 'built').map((r) => ({ f: r.f, p: buildPlan(doc, r.f.id) })).filter((r) => r.p.total), [w]);
  const rates = useMemo(() => freeRates(w, false), [w]);
  const all = useMemo(() => rows.reduce<Rates>((a, r) => mergeRates(a, r.p.left), {}), [rows]);
  const sum = (k: 'done' | 'total') => rows.reduce((a, r) => a + r.p[k], 0);
  if (!rows.length) return <Empty>{t('bdNone')}</Empty>;
  return (
    <>
      <p className="muted small ov-hint">{t('bdHint')}</p>
      {rows.length > 1 && (
        <Row id="build-all" cls="c-build" head={<><ItemIcon id="Desc_ConstructorMk1_C" /><span className="ov-name"><b>{t('bdAll')}</b></span><Bar part={sum('done') / sum('total')} /><span className="num">{sum('done')} / {sum('total')}</span></>}>
          {() => <Materials left={all} rates={rates} />}
        </Row>
      )}
      {rows.map(({ f, p }) => (
        <Row key={f.id} id={f.id} cls="c-build" head={<>
          <StatusMark f={f} /><span className="ov-name"><b>{f.name}</b></span><Bar part={p.done / p.total} /><span className="num">{p.done} / {p.total}</span>
        </>}>{() => <FactoryBuild f={f} p={p} rates={rates} />}</Row>
      ))}
      <p className="muted small ov-scope">{t('bdNote')}</p>
    </>
  );
}

function FactoryBuild({ f, p, rates }: { f: FactoryEntity; p: BuildPlan; rates: Rates }) {
  const full = p.done === p.total;
  return (
    <>
      {full ? <div className="okmsg"><Icon name="check" /> {t('bdDone')}</div> : <Part title={t('bdMaterial')}><Materials left={p.left} rates={rates} /></Part>}
      <Part title={t('bdChecklist')}><div className="bd-list">{p.groups.map((g) => <Line key={g.key} g={g} f={f} />)}</div></Part>
      <div className="btnrow">
        <OpenPlan f={f.id} />
        {!doc.readOnly && <button className={full ? 'primary' : ''} onClick={() => doc.patch<FactoryEntity>(f.id, { status: 'built' })}><Icon name="check" /> {t('bdMarkBuilt')}</button>}
      </div>
    </>
  );
}

function Materials({ left, rates }: { left: Rates; rates: Rates }) {
  const list = Object.entries(left).sort((a, b) => b[1] - a[1]);
  return (
    <div className="bd-mat">
      {list.map(([it, n]) => (
        <div key={it}>
          <ItemIcon id={it} size={22} /><span className="grow">{itemName(it)}</span><b>{fmt(n, 0)}</b>
          <small className="muted">{rates[it] ? `${fmt(rates[it])}/min · ${fmtDuration(n / rates[it] / 60, fmt)}` : t('bdNoSupply')}</small>
        </div>
      ))}
    </div>
  );
}

const whatName = (g: BuildGroup) => (!g.what ? '' : RECIPES[g.what] ? recipeName(g.what) : itemName(g.what));

function Line({ g, f }: { g: BuildGroup; f: FactoryEntity }) {
  const n = g.ids.length, done = n - g.open.length, icon: ReactNode = g.building ? <ItemIcon id={g.building} size={22} /> : <Icon name={g.kind === 'pipe' ? 'route' : 'forward'} size={22} />;
  const set = (ids: string[], on: boolean) => markBuilt(doc, f.id, ids, on);
  const show = () => {
    const ids = new Set(g.open.length ? g.open : g.ids), ui = useUI.getState();
    ui.set({ view: 'plan', planMode: 'detail', focusLine: null });
    ui.setFactory(f.id);
    ui.select(ids);
    const nodes = new Set([...ids].flatMap((id) => { const e = doc.get(id); return e?.type === 'edge' ? [e.from, e.to] : [id]; }));
    setTimeout(() => canvasRef.current?.fit(nodes), 60);
  };
  const shut = new Set(g.open), last = [...g.ids].reverse().find((id) => !shut.has(id));
  return (
    <div className={'bd-line' + (done === n ? ' full' : '')}>
      {icon}
      <span className="bd-name"><b>{g.building ? buildingName(g.building) : `${t(g.kind === 'pipe' ? 'pipeLabel' : 'beltLabel')} Mk.${g.tier}`}</b><small>{g.building ? whatName(g) : `${fmt(g.length, 0)} m`}</small></span>
      <button className="icon" title={t('bdShow')} aria-label={t('bdShow')} onClick={show}><Icon name="focus" /></button>
      <span className="bd-step">
        <button className="icon" disabled={doc.readOnly || !done} aria-label={t('bdLess')} onClick={() => last && set([last], false)}>−</button>
        <span>{done} / {n}</span>
        <button className="icon" disabled={doc.readOnly || done === n} aria-label={t('bdMore')} onClick={() => set(g.open.slice(0, 1), true)}>+</button>
      </span>
      <input type="checkbox" disabled={doc.readOnly} checked={done === n} aria-label={t('bdTick')} title={t('bdTick')} onChange={(e) => set(g.ids, e.target.checked)} />
    </div>
  );
}
