import { useEffect, useState } from 'react';
import { doc } from '../model/doc';
import type { NodeEntity } from '../model/types';
import { useUI } from '../state/ui';
import { useDocRev } from './hooks';
import { t } from '../i18n';
import { BUILDINGS, RECIPES, fmt, itemName, itemColor, buildingName, shardsFor, recipeName } from '../game/data';
import { factoryResult, groupStats, type GroupStats, type Rates } from '../game/calc';
import { Picker } from './Picker';
import { extractorOptions, fuelOptions, generatorOptions, itemOptions, recipeOptions, resourceOptions } from './options';
import { canvasRef } from './CanvasPane';
import { createLineFromSelection } from './lineActions';

export function NumberField({ value, onCommit, min, max, step, disabled, suffix }: {
  value: number; onCommit(v: number): void; min?: number; max?: number; step?: number; disabled?: boolean; suffix?: string;
}) {
  const [s, setS] = useState(String(value));
  useEffect(() => setS(String(+value.toFixed(4))), [value]);
  const commit = () => {
    let v = parseFloat(s.replace(',', '.'));
    if (!isFinite(v)) { setS(String(value)); return; }
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    if (v !== value) onCommit(v); else setS(String(+value.toFixed(4)));
  };
  return (
    <span className="numfield">
      <input value={s} disabled={disabled} inputMode="decimal" step={step}
        onChange={(e) => setS(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      {suffix && <small>{suffix}</small>}
    </span>
  );
}

export function RateList({ rates, empty, title }: { rates: Rates; empty?: string; title?: string }) {
  const entries = Object.entries(rates).filter(([, v]) => v > 1e-3).sort((a, b) => b[1] - a[1]);
  return (
    <div className="ratelist">
      {title && <h4>{title}</h4>}
      {!entries.length && <div className="muted">{empty || '–'}</div>}
      {entries.map(([it, v]) => (
        <div key={it} className="rate"><i className="dot" style={{ background: itemColor(it) }} /><span>{itemName(it)}</span><b>{fmt(v)}</b></div>
      ))}
    </div>
  );
}

export function StatsBlock({ s }: { s: GroupStats }) {
  const machines = Object.entries(s.machines).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <div className="kpis">
        <div><small>{t('powerUse')}</small><b>{fmt(s.power)} MW</b></div>
        {s.gen > 0 && <div><small>{t('powerGen')}</small><b>{fmt(s.gen)} MW</b></div>}
        <div><small>{t('shards')}</small><b>{s.shards}</b></div>
        <div><small>{t('sloops')}</small><b>{s.sloops}</b></div>
      </div>
      {s.bottleneck > 0 && <div className="warn">⚠ {s.bottleneck}× {t('bottleneck')}</div>}
      <RateList title={t('outputsLabel')} rates={s.outputs} />
      <RateList title={t('inputsLabel')} rates={s.inputs} />
      {Object.keys(s.raw).length > 0 && <RateList title={t('raw')} rates={s.raw} />}
      <h4>{t('machineList')}</h4>
      {machines.map(([b, c]) => <div key={b} className="rate"><span>{buildingName(b)}</span><b>{c}</b></div>)}
    </>
  );
}

export function Inspector() {
  useDocRev();
  const sel = useUI((s) => s.selection);
  const factoryId = useUI((s) => s.factoryId);
  if (!factoryId) return <aside className="inspector" />;
  const nodes = doc.nodes(factoryId);
  const selected = [...sel].map((id) => nodes.get(id)).filter(Boolean) as NodeEntity[];
  if (selected.length === 1) return <aside className="inspector"><NodeEditor n={selected[0]} /></aside>;
  if (selected.length > 1) {
    const ids = new Set(selected.map((n) => n.id));
    const s = groupStats(doc, factoryId, (n) => ids.has(n.id));
    return (
      <aside className="inspector">
        <h3>{selected.length} {t('selected')}</h3>
        {!doc.readOnly && (
          <div className="field">
            <label>{t('assignLine')}</label>
            <LineSelect factoryId={factoryId} value={undefined} onChange={(lineId) => doc.commit(selected.map((n) => ({ t: 'put', e: { ...n, lineId } })))} />
            <div className="btnrow">
              <button onClick={() => createLineFromSelection(factoryId)}>{t('newLineFromSel')}</button>
              <button onClick={() => canvasRef.current?.duplicate()}>{t('duplicate')}</button>
              <button className="danger" onClick={() => { doc.deleteNodes(factoryId, ids); useUI.getState().select([]); }}>{t('delete')}</button>
            </div>
          </div>
        )}
        <StatsBlock s={s} />
      </aside>
    );
  }
  const fac = doc.get(factoryId);
  const s = groupStats(doc, factoryId, () => true);
  return (
    <aside className="inspector">
      <h3>{fac && 'name' in fac ? fac.name : ''}</h3>
      <StatsBlock s={s} />
    </aside>
  );
}

function LineSelect({ factoryId, value, onChange }: { factoryId: string; value: string | null | undefined; onChange(v: string | null): void }) {
  const lines = doc.lines(factoryId);
  return (
    <select value={value ?? ''} disabled={doc.readOnly} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{value === undefined ? '…' : t('none')}</option>
      {lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
    </select>
  );
}

function NodeEditor({ n }: { n: NodeEntity }) {
  const ro = doc.readOnly;
  const p = (patch: Partial<NodeEntity>) => doc.patch<NodeEntity>(n.id, patch);
  const r = factoryResult(doc, n.factoryId).nodes.get(n.id);
  const alts = new Set(doc.settings().alts);
  const b = n.kind === 'machine' ? (n.recipe ? RECIPES[n.recipe]?.b : undefined) : n.building;
  const bdef = b ? BUILDINGS[b] : undefined;
  const hasClock = n.kind === 'machine' || n.kind === 'extractor' || n.kind === 'generator';
  const edges = [...doc.edges(n.factoryId).values()].filter((e) => e.from === n.id || e.to === n.id);
  const nodes = doc.nodes(n.factoryId);
  const flows = factoryResult(doc, n.factoryId).edges;

  return (
    <div>
      <h3>{t(n.kind)}</h3>
      {n.kind === 'machine' && (
        <div className="field"><label>{t('recipe')}</label>
          <Picker disabled={ro} value={n.recipe} options={recipeOptions(alts, n.recipe)} onChange={(recipe) => p({ recipe })} />
          {n.recipe && <RecipeLine id={n.recipe} />}
        </div>
      )}
      {n.kind === 'extractor' && (
        <>
          <div className="field"><label>{t('building')}</label>
            <Picker disabled={ro} value={n.building} options={extractorOptions()} onChange={(building) => p({ building, item: BUILDINGS[building].res?.includes(n.item!) ? n.item : BUILDINGS[building].res?.[0] })} />
          </div>
          <div className="field"><label>{t('raw')}</label>
            <Picker disabled={ro} value={n.item} options={resourceOptions(n.building!)} onChange={(item) => p({ item })} />
          </div>
          {!bdef?.noPurity && (
            <div className="field"><label>{t('purity')}</label>
              <div className="seg">{(['impure', 'normal', 'pure'] as const).map((k) => (
                <button key={k} disabled={ro} className={(n.purity || 'normal') === k ? 'on' : ''} onClick={() => p({ purity: k })}>{t(k)}</button>
              ))}</div>
            </div>
          )}
        </>
      )}
      {n.kind === 'generator' && (
        <>
          <div className="field"><label>{t('building')}</label>
            <Picker disabled={ro} value={n.building} options={generatorOptions()} onChange={(building) => p({ building, item: BUILDINGS[building].fuel?.[0] })} />
          </div>
          {!!bdef?.fuel?.length && (
            <div className="field"><label>{t('fuel')}</label>
              <Picker disabled={ro} value={n.item} options={fuelOptions(n.building!)} onChange={(item) => p({ item })} />
            </div>
          )}
          {!bdef?.fuel?.length && (
            <div className="field"><label>{t('purity')}</label>
              <div className="seg">{(['impure', 'normal', 'pure'] as const).map((k) => (
                <button key={k} disabled={ro} className={(n.purity || 'normal') === k ? 'on' : ''} onClick={() => p({ purity: k })}>{t(k)}</button>
              ))}</div>
            </div>
          )}
        </>
      )}
      {(n.kind === 'source' || n.kind === 'sink') && (
        <>
          <div className="field"><label>{t('item')}</label>
            <Picker disabled={ro} value={n.item} options={itemOptions(true)} onChange={(item) => p({ item })} />
          </div>
          <div className="field"><label>{n.kind === 'sink' ? t('sinkRate') : t('rate')}</label>
            <NumberField disabled={ro} value={n.rate || 0} min={0} onCommit={(rate) => p({ rate })} />
          </div>
        </>
      )}
      {(n.kind === 'note' || n.kind === 'source' || n.kind === 'sink') && (
        <div className="field"><label>{t('label')}</label>
          {n.kind === 'note' ? (
            <textarea rows={5} disabled={ro} defaultValue={n.label || ''} key={n.id + n.v}
              onBlur={(e) => { if (e.target.value !== (n.label || '')) p({ label: e.target.value || undefined }); }} />
          ) : (
            <input disabled={ro} defaultValue={n.label && !['raw', 'input', 'target', 'surplus'].includes(n.label) ? n.label : ''} key={n.id + n.v}
              onBlur={(e) => { if (e.target.value !== (n.label || '')) p({ label: e.target.value || undefined }); }} />
          )}
        </div>
      )}
      {hasClock && (
        <div className="grid2">
          <div className="field"><label>{t('count')}</label>
            <NumberField disabled={ro} value={n.count} min={0} step={1} onCommit={(v) => p({ count: Math.round(v) })} />
          </div>
          <div className="field"><label>{t('clock')}</label>
            <NumberField disabled={ro} value={+(n.clock * 100).toFixed(4)} min={1} max={250} onCommit={(v) => p({ clock: v / 100 })} suffix={shardsFor(n.clock) ? `${shardsFor(n.clock)} ◆` : undefined} />
          </div>
          {n.kind === 'machine' && bdef && bdef.sl > 0 && (
            <div className="field"><label>{t('sloops')} (max {bdef.sl})</label>
              <NumberField disabled={ro} value={n.sloops || 0} min={0} max={bdef.sl} step={1} onCommit={(v) => p({ sloops: Math.round(v) })} />
            </div>
          )}
          <div className="field"><label>{t('perRow')}</label>
            <NumberField disabled={ro} value={n.cols || 1} min={1} max={200} step={1} onCommit={(v) => p({ cols: Math.round(v) })} />
          </div>
        </div>
      )}
      <div className="field"><label>{t('line')}</label>
        <LineSelect factoryId={n.factoryId} value={n.lineId ?? null} onChange={(lineId) => p({ lineId })} />
      </div>
      {!ro && (
        <div className="btnrow">
          {hasClock && <button onClick={() => canvasRef.current?.rotate()}>{t('rotate')}</button>}
          <button onClick={() => canvasRef.current?.duplicate()}>{t('duplicate')}</button>
          <button className="danger" onClick={() => { doc.deleteNodes(n.factoryId, [n.id]); useUI.getState().select([]); }}>{t('delete')}</button>
        </div>
      )}
      {r && (
        <>
          <div className="kpis">
            {r.power > 0 && <div><small>{t('powerUse')}</small><b>{fmt(r.power)} MW</b></div>}
            {r.gen > 0 && <div><small>{t('powerGen')}</small><b>{fmt(r.gen)} MW</b></div>}
            {(n.kind === 'machine' || n.kind === 'generator') && <div><small>{t('efficiency')}</small><b className={r.eff < 0.999 ? 'bad' : ''}>{fmt(r.eff * 100, 1)}%</b></div>}
          </div>
          <IOTable title={t('inputsLabel')} nom={r.nomIn} act={r.got} ext={r.ext} kind="in" sink={n.kind === 'sink'} />
          <IOTable title={t('outputsLabel')} nom={r.nomOut} act={r.out} sent={r.sent} kind="out" />
        </>
      )}
      <h4>{t('connections')}</h4>
      {!edges.length && <div className="muted">–</div>}
      {edges.map((e) => {
        const other = nodes.get(e.from === n.id ? e.to : e.from);
        return (
          <div key={e.id} className="rate edge">
            <i className="dot" style={{ background: itemColor(e.item) }} />
            <span title={itemName(e.item)}>{e.from === n.id ? '→' : '←'} {other ? nodeLabel(other) : '?'}</span>
            <b>{fmt(flows.get(e.id) || 0)}</b>
            {!ro && <button className="x" title={t('delete')} onClick={() => doc.del([e.id])}>×</button>}
          </div>
        );
      })}
    </div>
  );
}

function nodeLabel(n: NodeEntity) {
  if (n.kind === 'machine') return n.recipe ? recipeName(n.recipe) : '?';
  if (n.kind === 'note') return n.label || t('note');
  return (n.item ? itemName(n.item) : '?') + ` (${t(n.kind)})`;
}

function RecipeLine({ id }: { id: string }) {
  const r = RECIPES[id];
  const per = 60 / r.t;
  return (
    <div className="recipe-line">
      {r.in.map(([it, a]) => <span key={it}>{fmt(a * per)} {itemName(it)}</span>)}
      <span className="arrow">→</span>
      {r.out.map(([it, a]) => <span key={it}>{fmt(a * per)} {itemName(it)}</span>)}
      <small>{buildingName(r.b)} · {r.t}s</small>
    </div>
  );
}

function IOTable({ title, nom, act, sent, ext, kind, sink }: { title: string; nom: Rates; act: Rates; sent?: Rates; ext?: Rates; kind: 'in' | 'out'; sink?: boolean }) {
  const keys = new Set([...Object.keys(nom), ...(sink ? Object.keys(act) : [])]);
  if (!keys.size) return null;
  return (
    <div className="ratelist">
      <h4>{title}</h4>
      {[...keys].map((it) => {
        const need = nom[it] || 0, got = act[it] || 0;
        const short = kind === 'in' && need > 0 && got < need - 1e-6;
        const over = kind === 'out' && sent && got - (sent[it] || 0) > 1e-6;
        return (
          <div key={it} className={'rate' + (short ? ' bad' : '')}>
            <i className="dot" style={{ background: itemColor(it) }} />
            <span>{itemName(it)}</span>
            <b>{fmt(got)}{kind === 'in' && need > 0 ? ` / ${fmt(need)}` : ''}</b>
            {ext?.[it] !== undefined && <small className="muted" title={t('extHint')}>{t('external')}</small>}
            {over && <small className="warnc" title={t('overflow')}>+{fmt(got - (sent![it] || 0))}</small>}
          </div>
        );
      })}
    </div>
  );
}
