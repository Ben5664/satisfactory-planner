import { useMemo, useState } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { StatusPill } from './factoryStatus';
import { doc } from '../model/doc';
import type { FactoryStatus } from '../model/types';
import { useUI } from '../state/ui';
import { useDocRev } from './hooks';
import { t } from '../i18n';
import { groupStats, mergeRates, type GroupStats, type Rates } from '../game/calc';
import { fmt, itemName, buildingName } from '../game/data';
import { canvasRef } from './CanvasPane';
import { factoryResult } from '../game/calc';
import { IssueList } from './Inspector';

function Chips({ rates, max = 4 }: { rates: Rates; max?: number }) {
  const e = Object.entries(rates).filter(([, v]) => v > 1e-3).sort((a, b) => b[1] - a[1]);
  return (
    <span className="chips">
      {e.slice(0, max).map(([it, v]) => (
        <span key={it} className="chip" title={itemName(it)}><ItemIcon id={it} />{itemName(it)} <b>{fmt(v)}</b></span>
      ))}
      {e.length > max && <span className="chip muted" title={e.slice(max).map(([it, v]) => `${itemName(it)} ${fmt(v)}`).join('\n')}>+{e.length - max}</span>}
    </span>
  );
}

export function Overview() {
  const rev = useDocRev();
  const ui = useUI();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'name' | 'power' | 'factory'>('factory');

  const data = useMemo(() => {
    const factories = doc.factories();
    const rows: { id: string; name: string; color: string; factoryId: string; factory: string; status?: FactoryStatus; s: GroupStats }[] = [];
    const facStats: { id: string; name: string; status?: FactoryStatus; s: GroupStats }[] = [];
    const world = { power: 0, gen: 0, shards: 0, sloops: 0, raw: {} as Rates, inputs: {} as Rates, outputs: {} as Rates, produced: {} as Rates, consumed: {} as Rates, machines: {} as Record<string, number>, lines: 0, bottleneck: 0, built: 0, total: factories.length };
    for (const f of factories) {
      const fs = groupStats(doc, f.id, () => true);
      facStats.push({ id: f.id, name: f.name, status: f.status, s: fs });
      // Statistik: nur Fabriken, die ingame schon stehen (Ben). Konzepte und Baustellen werden nur aufgelistet.
      const counts = f.status === 'built';
      if (counts) world.built++;
      if (counts) {
      world.power += fs.power; world.gen += fs.gen; world.shards += fs.shards; world.sloops += fs.sloops; world.bottleneck += fs.bottleneck;
      mergeRates(world.raw, fs.raw); mergeRates(world.outputs, fs.outputs); mergeRates(world.inputs, fs.inputs); mergeRates(world.produced, fs.produced); mergeRates(world.consumed, fs.consumed);
      for (const [b, c] of Object.entries(fs.machines)) world.machines[b] = (world.machines[b] || 0) + c;
      }
      // Linien gesammelt in einem Durchlauf
      const byLine = new Map<string, Set<string>>();
      for (const n of doc.nodes(f.id).values()) if (n.lineId) (byLine.get(n.lineId) || byLine.set(n.lineId, new Set()).get(n.lineId)!).add(n.id);
      for (const l of doc.lines(f.id)) {
        const set = byLine.get(l.id) || new Set();
        rows.push({ id: l.id, name: l.name, color: l.color, factoryId: f.id, factory: f.name, status: f.status, s: groupStats(doc, f.id, (n) => set.has(n.id)) });
        if (counts) world.lines++;
      }
    }
    return { rows, facStats, world };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev]);

  const s = q.trim().toLowerCase();
  const rows = data.rows
    .filter((r) => !s || r.name.toLowerCase().includes(s) || r.factory.toLowerCase().includes(s) || Object.keys(r.s.outputs).some((it) => itemName(it).toLowerCase().includes(s)))
    .sort((a, b) => sort === 'power' ? b.s.power - a.s.power : sort === 'name' ? a.name.localeCompare(b.name) : a.factory.localeCompare(b.factory) || a.name.localeCompare(b.name));

  const go = (factoryId: string, lineId: string | null) => {
    ui.set({ view: 'plan', focusLine: lineId });
    ui.setFactory(factoryId);
    setTimeout(() => {
      const ids = new Set([...doc.nodes(factoryId).values()].filter((n) => !lineId || n.lineId === lineId).map((n) => n.id));
      canvasRef.current?.fit(ids);
    }, 60);
  };

  const w = data.world;
  const balance = w.gen - w.power;
  return (
    <div className="overview">
      <section className="cards">
        <div className="card"><small>{t('powerUse')}</small><b>{fmt(w.power)} MW</b></div>
        <div className="card"><small>{t('powerGen')}</small><b>{fmt(w.gen)} MW</b></div>
        <div className={'card ' + (balance < 0 ? 'bad' : 'good')}><small>{t('balance')}</small><b>{balance >= 0 ? '+' : ''}{fmt(balance)} MW</b></div>
        <div className="card"><small>{t('lines')}</small><b>{w.lines}</b></div>
        <div className="card"><small>{t('machines')}</small><b>{Object.values(w.machines).reduce((a, b) => a + b, 0)}</b></div>
        <div className="card"><small>{t('shards')} / {t('sloops')}</small><b>{w.shards} / {w.sloops}</b></div>
        <div className={'card ' + (w.bottleneck ? 'bad' : '')}><small>{t('bottleneck')}</small><b>{w.bottleneck}</b></div>
      </section>
      <div className="muted small ov-scope">
        {w.built ? t('statsBuiltOnly').replace('{n}', String(w.built)).replace('{m}', String(w.total)) : t('statsNoneBuilt')}
      </div>

      <section>
        <header className="ov-head">
          <h2>{t('lineOverview')}</h2>
          <input placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="factory">{t('factory')}</option><option value="name">Name</option><option value="power">{t('power')}</option>
          </select>
        </header>
        <table className="tbl big">
          <thead><tr><th>{t('line')}</th><th>{t('factory')}</th><th>{t('outputsLabel')}</th><th>{t('inputsLabel')}</th><th className="num">{t('power')}</th><th className="num">{t('machines')}</th><th>{t('status')}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} onClick={() => go(r.factoryId, r.id)} className={'click' + (r.status === 'built' ? '' : ' notcounted')} title={r.status === 'built' ? undefined : t('notCounted')}>
                <td><i className="swatch" style={{ background: r.color }} /> {r.name}</td>
                <td className="muted" data-l={t('factory')}>{r.factory} <StatusPill s={r.status} small /></td>
                <td data-l={t('outputsLabel')}><Chips rates={r.s.outputs} /></td>
                <td data-l={t('inputsLabel')}><Chips rates={mergeRates({ ...r.s.inputs }, r.s.raw)} max={3} /></td>
                <td className="num" data-l={t('power')}>{fmt(r.s.power)} MW</td>
                <td className="num" data-l={t('machines')}>{Object.values(r.s.machines).reduce((a, b) => a + b, 0)}</td>
                <td data-l={t('status')}>{r.s.bottleneck ? <span className="pill bad">{t('bottleneck')}</span> : r.s.nodeCount ? <span className="pill good">{t('ok')}</span> : <span className="pill">–</span>}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="muted">{t('noLines')}</td></tr>}
          </tbody>
        </table>
      </section>

      <section>
        <h2>{t('factoryOverview')}</h2>
        <table className="tbl big">
          <thead><tr><th>{t('factory')}</th><th>{t('outputsLabel')}</th><th>{t('inputsLabel')}</th><th className="num">{t('powerUse')}</th><th className="num">{t('powerGen')}</th><th>{t('status')}</th></tr></thead>
          <tbody>
            {data.facStats.map((f) => (
              <tr key={f.id} className={'click' + (f.status === 'built' ? '' : ' notcounted')} title={f.status === 'built' ? undefined : t('notCounted')} onClick={() => go(f.id, null)}>
                <td>{f.name} <StatusPill s={f.status} small /></td>
                <td data-l={t('outputsLabel')}><Chips rates={f.s.outputs} /></td>
                <td data-l={t('inputsLabel')}><Chips rates={mergeRates({ ...f.s.inputs }, f.s.raw)} max={3} /></td>
                <td className="num" data-l={t('powerUse')}>{fmt(f.s.power)} MW</td>
                <td className="num" data-l={t('powerGen')}>{fmt(f.s.gen)} MW</td>
                <td data-l={t('status')}>{f.s.bottleneck ? <span className="pill bad">{f.s.bottleneck}</span> : <span className="pill good">{t('ok')}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>{t('issues')}</h2>
        {data.facStats.every((f) => !factoryResult(doc, f.id).issues.length) && <div className="okmsg"><Icon name="check" /> {t('noIssues')}</div>}
        {data.facStats.filter((f) => factoryResult(doc, f.id).issues.length).map((f) => (
          <div key={f.id} className="ov-issues">
            <h4>{f.name} <small className="muted">({factoryResult(doc, f.id).issues.length})</small></h4>
            <IssueList issues={factoryResult(doc, f.id).issues} max={8} factoryId={f.id} />
          </div>
        ))}
      </section>

      <section>
        <h2>{t('itemBalance')}</h2>
        <table className="tbl big">
          <thead><tr><th>{t('item')}</th><th className="num">{t('raw')} / {t('inputsLabel')}</th><th className="num">{t('produced')}</th><th className="num">{t('consumed')}</th><th className="num">{t('outputsLabel')}</th></tr></thead>
          <tbody>
            {[...new Set([...Object.keys(w.produced), ...Object.keys(w.consumed), ...Object.keys(w.inputs), ...Object.keys(w.outputs)])]
              .sort((a, b) => itemName(a).localeCompare(itemName(b)))
              .map((it) => (
                <tr key={it}>
                  <td><ItemIcon id={it} /> {itemName(it)}</td>
                  <td className="num" data-l={`${t('raw')} / ${t('inputsLabel')}`}>{fmt((w.raw[it] || 0) + (w.inputs[it] || 0))}</td>
                  <td className="num" data-l={t('produced')}>{fmt(w.produced[it] || 0)}</td>
                  <td className="num" data-l={t('consumed')}>{fmt(w.consumed[it] || 0)}</td>
                  <td className="num" data-l={t('outputsLabel')}>{fmt(w.outputs[it] || 0)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </section>

      <section className="cols3">
        <div><h3>{t('raw')}</h3><Chips rates={w.raw} max={50} /></div>
        <div><h3>{t('outputsLabel')}</h3><Chips rates={w.outputs} max={50} /></div>
        <div><h3>{t('machineList')}</h3>
          {Object.entries(w.machines).sort((a, b) => b[1] - a[1]).map(([b, c]) => <div key={b} className="rate"><span>{buildingName(b)}</span><b>{c}</b></div>)}
        </div>
      </section>
    </div>
  );
}
