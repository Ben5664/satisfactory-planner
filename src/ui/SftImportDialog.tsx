import { useState } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { doc } from '../model/doc';
import { uid, SETTINGS_ID, type FactoryEntity, type FactoryStatus, type SettingsEntity } from '../model/types';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { parseSft, type SftPlan } from '../game/sftImport';
import { buildFromPlan, LINE_COLORS, newLine } from '../game/layout';
import { belowExisting } from '../game/hub';
import { fmt, itemName, recipeUnlocked, unlockSet, maxBelt, maxPipe, RECIPES } from '../game/data';
import { worldMilestones } from '../game/progress';
import { STATUSES, STATUS_STYLE, statusLabel } from './factoryStatus';
import { canvasRef } from './CanvasPane';

/** Pläne aus satisfactorytools.com (.sft) als Fabriken übernehmen */
export function SftImportDialog() {
  const ui = useUI();
  const close = () => ui.set({ sftOpen: false });
  const [plans, setPlans] = useState<SftPlan[] | null>(null);
  const [err, setErr] = useState('');
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [target, setTarget] = useState<'new' | 'current'>('new');
  const [status, setStatus] = useState<FactoryStatus | ''>('concept');
  const [takeAlts, setTakeAlts] = useState(true);
  const [asLine, setAsLine] = useState(true);
  const set = doc.settings();
  const ms = worldMilestones(doc);

  const load = async (f: File) => {
    setErr(''); setPlans(null);
    try {
      const ps = await parseSft(await f.text());
      setPlans(ps);
      setSel(new Set(ps.map((_, i) => i).filter((i) => ps[i].plan.ok)));
    } catch (e) { setErr((e as Error).message || String(e)); }
  };

  const chosen = plans ? [...sel].sort((a, b) => a - b).map((i) => plans[i]).filter((p) => p.plan.ok) : [];
  // Rezepte, die in dieser Welt (noch) nicht freigeschaltet sind – mit übernommenen Alternativen
  const unlocked = unlockSet({ ...set, alts: takeAlts ? [...new Set([...set.alts, ...chosen.flatMap((p) => p.recipes.filter((r) => RECIPES[r]?.alt))])] : set.alts });
  const locked = (p: SftPlan) => p.recipes.filter((r) => !recipeUnlocked(r, ms, unlocked));

  const run = () => {
    if (!chosen.length || doc.readOnly) return;
    const ids: string[] = [];
    let fid = ui.factoryId;
    doc.batch(() => {
      if (takeAlts) {
        const alts = [...new Set([...set.alts, ...chosen.flatMap((p) => p.recipes.filter((r) => RECIPES[r]?.alt))])];
        if (alts.length !== set.alts.length) doc.put({ ...set, alts, id: SETTINGS_ID, type: 'settings' } as SettingsEntity);
      }
      const used = new Set(doc.lines().map((l) => l.color));
      chosen.forEach((p, k) => {
        if (target === 'new' || !fid) {
          const placed = doc.factories().filter((x) => x.gx !== undefined && x.gy !== undefined);
          const f: FactoryEntity = { id: uid(), type: 'factory', name: p.name, order: Date.now() + k, v: 0, status: status || undefined, notes: t('sftNote') };
          if (placed.length) { f.gx = Math.min(...placed.map((x) => x.gx!)) + k * 290; f.gy = Math.max(...placed.map((x) => x.gy!)) + 300; }
          doc.put(f);
          fid = f.id;
        }
        const color = LINE_COLORS.find((c) => !used.has(c)) || LINE_COLORS[k % LINE_COLORS.length];
        used.add(color);
        const line = asLine ? newLine(fid!, p.name, color) : null;
        if (line) doc.put(line);
        const at = belowExisting(doc, fid!);
        const { nodes, edges } = buildFromPlan(p.plan, {
          factoryId: fid!, lineId: line?.id ?? null, maxClock: p.maxClock, originX: at.x, originY: at.y,
          targets: p.targets, beltMax: maxBelt(ms), pipeMax: maxPipe(ms), ms,
        });
        doc.commit([...nodes, ...edges].map((e) => ({ t: 'put' as const, e })));
        ids.push(...nodes.map((n) => n.id));
      });
    });
    close();
    if (fid) { ui.setFactory(fid); ui.setView('plan'); setTimeout(() => canvasRef.current?.fit(new Set(ids.filter((id) => doc.nodes(fid!).has(id)))), 80); }
  };

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal sft-dialog">
        <header><h2><Icon name="import" size={18} /> {t('sftImport')}</h2><button className="x" onClick={close}>×</button></header>
        <div className="sft-body">
          <p className="muted small">{t('sftHint')}</p>
          <label className="button primary">{t('sftChoose')}<input type="file" accept=".sft,.json,text/plain,application/json" hidden onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} /></label>
          {err && <div className="warn">{err}</div>}
          {plans && (
            <>
              <h4>{t('sftPlans')} ({plans.length})</h4>
              <ul className="sft-plans">
                {plans.map((p, i) => {
                  const lk = locked(p);
                  const machines = p.plan.recipes.reduce((s, r) => s + Math.ceil(r.machines / p.maxClock - 1e-6), 0);
                  return (
                    <li key={i}>
                      <label className="check">
                        <input type="checkbox" disabled={!p.plan.ok} checked={sel.has(i)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(i); else n.delete(i); setSel(n); }} />
                        <b>{p.name}</b>
                      </label>
                      <div className="small sft-meta">
                        {p.targets.map((x) => <span key={x.item}><ItemIcon id={x.item} /> {fmt(x.rate)}/min {itemName(x.item)}</span>)}
                        <span className="muted">· {machines} {t('machines')}</span>
                        {p.overclocked && <span className="muted">· {t('sftOverclock')} {fmt(p.maxClock * 100)} %</span>}
                      </div>
                      {!p.plan.ok && <div className="warn small">{p.plan.message}</div>}
                      {lk.length > 0 && <div className="issue warn small">{t('sftLocked')}: {lk.map((r) => RECIPES[r]?.de || r).join(', ')}</div>}
                      {p.warnings.map((w, k) => <div key={k} className="muted small">{w}</div>)}
                    </li>
                  );
                })}
              </ul>
              <div className="field"><label>{t('sftTarget')}</label>
                <div className="seg">
                  <button className={target === 'new' ? 'on' : ''} onClick={() => setTarget('new')}>{t('sftNewFactory')}</button>
                  <button className={target === 'current' ? 'on' : ''} disabled={!ui.factoryId} onClick={() => setTarget('current')}>{t('sftCurrent')}</button>
                </div>
              </div>
              {target === 'new' && (
                <div className="field-row"><label>{t('buildStatus')}</label>
                  <select value={status} onChange={(e) => setStatus(e.target.value as FactoryStatus | '')}>
                    <option value="">{t('stNoneShort')}</option>
                    {STATUSES.map((s) => <option key={s} value={s}>{STATUS_STYLE[s].icon} {statusLabel(s)}</option>)}
                  </select>
                </div>
              )}
              <label className="check"><input type="checkbox" checked={takeAlts} onChange={(e) => setTakeAlts(e.target.checked)} /> {t('sftTakeAlts')}</label>
              <label className="check"><input type="checkbox" checked={asLine} onChange={(e) => setAsLine(e.target.checked)} /> {t('asLine')}</label>
              <div className="btnrow">
                <button className="primary" disabled={!chosen.length || doc.readOnly} onClick={run}>{t('sftDo')} ({chosen.length})</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
