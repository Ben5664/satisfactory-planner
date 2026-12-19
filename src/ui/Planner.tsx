import { useMemo, useState } from 'react';
import { doc } from '../model/doc';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { Picker } from './Picker';
import { itemOptions, targetOptions } from './options';
import { NumberField } from './Inspector';
import { solvePlan, type PlanResult } from '../game/solver';
import { buildFromPlan, LINE_COLORS, newLine } from '../game/layout';
import { BUILDINGS, BELTS, PIPES, fmt, itemName, buildingName, itemColor, machinePower, FOUNDATION, MAX_TIER, maxBelt, maxPipe, extractorFor, extractRate, buildingUnlocked, isFluid, unlockSet, type Purity } from '../game/data';
import { footprint, PRESSURIZER } from '../game/geometry';
import { canvasRef } from './CanvasPane';
import { recipeDef, planRecipeName, targetName, isPowerItem, isGenRecipe, genRecipe, genRecipeFor } from '../game/power';

interface Row { item: string; rate: number }

export function Planner() {
  const ui = useUI();
  const [targets, setTargets] = useState<Row[]>(() => [ui.plannerPreset || { item: '', rate: 60 }]);
  const [inputs, setInputs] = useState<Row[]>([]);
  const [objective, setObjective] = useState<'resources' | 'power' | 'buildings'>('resources');
  const [maxClock, setMaxClock] = useState(100);
  const [purity, setPurity] = useState<Purity>(() => (localStorage.getItem('sp.purity') as Purity) || 'normal');
  const [miner, setMiner] = useState('');
  const [asLine, setAsLine] = useState(true);
  const [lineName, setLineName] = useState('');
  const [res, setRes] = useState<PlanResult | null>(null);
  const alts = doc.settings().alts;
  const tier = doc.settings().tier ?? MAX_TIER;
  const opts = useMemo(() => targetOptions(tier), [tier]);
  const bmax = maxBelt(tier), pmax = maxPipe(tier);
  const close = () => ui.set({ plannerOpen: false, plannerPreset: undefined, plannerAt: undefined });

  const calc = () => {
    setRes(solvePlan({ targets, inputs, alts: unlockSet(doc.settings()), objective, tier }));
  };

  const insert = () => {
    if (!res?.ok || !ui.factoryId) return;
    const fid = ui.factoryId;
    const name = lineName.trim() || targets.filter((x) => x.item).map((x) => targetName(x.item)).join(', ');
    const used = new Set(doc.lines().map((l) => l.color));
    const line = asLine ? newLine(fid, name, LINE_COLORS.find((c) => !used.has(c)) || LINE_COLORS[0]) : null;
    // Unterhalb der bestehenden Knoten platzieren
    let ox = 0, oy = 0;
    if (ui.plannerAt) { ox = Math.round(ui.plannerAt.x / FOUNDATION) * FOUNDATION; oy = Math.round(ui.plannerAt.y / FOUNDATION) * FOUNDATION; }
    else {
      let maxY = -Infinity, minX = Infinity;
      for (const n of doc.nodes(fid).values()) { maxY = Math.max(maxY, n.y + footprint(n)[1]); minX = Math.min(minX, n.x); }
      if (isFinite(maxY)) { oy = Math.ceil((maxY + FOUNDATION * 4) / FOUNDATION) * FOUNDATION; ox = Math.floor(minX / FOUNDATION) * FOUNDATION; }
    }
    const { nodes, edges } = buildFromPlan(res, { factoryId: fid, lineId: line?.id ?? null, maxClock: maxClock / 100, originX: ox, originY: oy, targets, beltMax: bmax, pipeMax: pmax, tier, purity, miner: miner || undefined });
    doc.batch(() => {
      if (line) doc.put(line);
      doc.commit([...nodes, ...edges].map((e) => ({ t: 'put' as const, e })));
    });
    close();
    const ids = new Set(nodes.map((n) => n.id));
    ui.select(ids);
    setTimeout(() => canvasRef.current?.fit(ids), 50);
  };

  const power = res?.recipes.reduce((s, r) => {
    const m = Math.ceil(r.machines / (maxClock / 100) - 1e-6);
    return s + machinePower(recipeDef(r.recipe)!.b, r.machines / m, 0, r.recipe) * m;
  }, 0) || 0;
  /** Abbaugebäude wie beim Bauen: so wenige wie möglich, Taktrate passend (inkl. Quellenkompressoren). */
  const extractors = (it: string, v: number) => {
    const b = extractorFor(it, tier, miner || undefined);
    if (!b) return { b, n: 0, power: 0 };
    const per100 = extractRate(b, purity);
    const cap = Math.min(per100 * (maxClock / 100), isFluid(it) ? PIPES[pmax - 1] : BELTS[bmax - 1]);
    const n = cap > 0 ? Math.ceil(v / cap - 1e-6) : 0;
    let p = n ? machinePower(b, v / n / per100, 0) * n : 0;
    if (BUILDINGS[b].well) p += Math.ceil(n / 8) * machinePower(PRESSURIZER, 1, 0);
    return { b, n, power: p };
  };
  const minePower = res?.ok ? Object.entries(res.mined).reduce((s, [it, v]) => s + extractors(it, v).power, 0) : 0;
  const use = power + minePower;
  // Generatoren: Leistung wächst linear mit der Taktrate
  const gen = res?.recipes.reduce((s, r) => s + (genRecipe(r.recipe)?.out[0][1] || 0) * r.machines, 0) || 0;

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal planner">
        <header><h2>✨ {t('planner')}</h2><button className="x" onClick={close}>×</button></header>
        <div className="planner-body">
          <section>
            <h4>{t('targets')}</h4>
            <Rows rows={targets} setRows={setTargets} opts={opts} />
            <h4>{t('inputs')}</h4>
            <Rows rows={inputs} setRows={setInputs} opts={itemOptions(true)} allowEmpty />
            <div className="grid2">
              <div className="field"><label>{t('objective')}</label>
                <select value={objective} onChange={(e) => setObjective(e.target.value as typeof objective)}>
                  <option value="resources">{t('objResources')}</option>
                  <option value="power">{t('objPower')}</option>
                  <option value="buildings">{t('objBuildings')}</option>
                </select>
              </div>
              <div className="field"><label>{t('maxClock')}</label>
                <select value={maxClock} onChange={(e) => setMaxClock(+e.target.value)}>
                  {[100, 150, 200, 250].map((c) => <option key={c} value={c}>{c}%{c > 100 ? ` (${(c - 100) / 50} ◆)` : ''}</option>)}
                </select>
              </div>
            </div>
            <div className="grid2">
              <div className="field"><label>{t('nodePurity')}</label>
                <select value={purity} onChange={(e) => { setPurity(e.target.value as Purity); localStorage.setItem('sp.purity', e.target.value); }}>
                  {(['impure', 'normal', 'pure'] as const).map((k) => <option key={k} value={k}>{t(k)}</option>)}
                </select>
              </div>
              <div className="field"><label>Miner</label>
                <select value={miner} onChange={(e) => setMiner(e.target.value)}>
                  <option value="">Auto ({buildingName(extractorFor('Desc_OreIron_C', tier) || '')})</option>
                  {['Desc_MinerMk1_C', 'Desc_MinerMk2_C', 'Desc_MinerMk3_C'].filter((b) => buildingUnlocked(b, tier)).map((b) => <option key={b} value={b}>{buildingName(b)}</option>)}
                </select>
              </div>
            </div>
            <div className="muted small">
              {t('tier')} {tier} · {t('tierInfo').replace('{b}', String(bmax)).replace('{p}', String(pmax))} · {alts.length} {t('altUnlocked')} · <button className="link" onClick={() => { close(); ui.setView('recipes'); }}>{t('change')}</button>
            </div>
            <div className="muted small">{t('planBuildHint')}</div>
            <label className="check"><input type="checkbox" checked={asLine} onChange={(e) => setAsLine(e.target.checked)} /> {t('asLine')}</label>
            {asLine && <input placeholder={t('lineName')} value={lineName} onChange={(e) => setLineName(e.target.value)} />}
            <div className="btnrow">
              <button className="primary" onClick={calc}>{t('calculate')}</button>
              <button className="primary" disabled={!res?.ok || doc.readOnly || !ui.factoryId} onClick={insert}>{t('buildIt')}</button>
            </div>
          </section>
          <section className="planner-result">
            {!res && <div className="muted">{t('calculate')} …</div>}
            {res && !res.ok && <div className="warn">{res.message}</div>}
            {res?.ok && (
              <>
                <div className="kpis">
                  <div><small>{t('machines')}</small><b>{res.recipes.reduce((s, r) => s + Math.ceil(r.machines / (maxClock / 100) - 1e-6), 0)}</b></div>
                  <div title={`${t('machines')} ${fmt(power)} MW · ${t('resultRaw')} ${fmt(minePower)} MW`}><small>{gen > 0 ? t('powerUse') : t('power')}</small><b>{gen > 0 ? '−' : ''}{fmt(use)} MW</b></div>
                  {gen > 0 && <div><small>{t('powerGen')}</small><b className="good">+{fmt(gen)} MW</b></div>}
                  {gen > 0 && <div><small>{t('balance')}</small><b className={gen >= use ? 'good' : 'bad'}>{gen >= use ? '+' : '−'}{fmt(Math.abs(gen - use))} MW</b></div>}
                </div>
                <h4>{t('resultMachines')}</h4>
                <table className="tbl">
                  <tbody>
                    {[...res.recipes].sort((a, b) => +isGenRecipe(b.recipe) - +isGenRecipe(a.recipe) || recipeDef(a.recipe)!.b.localeCompare(recipeDef(b.recipe)!.b)).map((r) => {
                      const m = Math.ceil(r.machines / (maxClock / 100) - 1e-6);
                      const def = recipeDef(r.recipe)!;
                      return (
                        <tr key={r.recipe}>
                          <td>{isGenRecipe(r.recipe) && '⚡ '}{planRecipeName(r.recipe)}{def.alt && <span className="tag">ALT</span>}{isGenRecipe(r.recipe) && <small className="muted"> · +{fmt(def.out[0][1] * r.machines)} MW</small>}</td>
                          <td className="muted">{buildingName(def.b)}</td>
                          <td className="num">{m}× @ {fmt((r.machines / m) * 100, 2)}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <h4>{t('resultRaw')}</h4>
                {Object.entries(res.mined).map(([it, v]) => {
                  const { b, n } = extractors(it, v);
                  return (
                    <div key={it} className="rate"><i className="dot" style={{ background: itemColor(it) }} /><span>{itemName(it)}{b && <small className="muted"> · ≈{n}× {buildingName(b)}{BUILDINGS[b].noPurity ? '' : ` (${t(purity)})`}</small>}</span><b>{fmt(v)}</b></div>
                  );
                })}
                {Object.entries(res.inputsUsed).map(([it, v]) => (
                  <div key={it} className="rate"><i className="dot" style={{ background: itemColor(it) }} /><span>{itemName(it)}<small className="muted"> · {t('source')}</small></span><b>{fmt(v)}</b></div>
                ))}
                {Object.keys(res.surplus).length > 0 && <h4>{t('resultSurplus')}</h4>}
                {Object.entries(res.surplus).map(([it, v]) => (
                  <div key={it} className="rate"><i className="dot" style={{ background: itemColor(it) }} /><span>{itemName(it)}</span><b>{fmt(v)}</b></div>
                ))}
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

/** Wechsel zwischen Item und Strom: Menge auf eine sinnvolle Einheit setzen (Strom: ein Generator). */
function switchRate(prev: Row, item: string): number {
  if (isPowerItem(item) === isPowerItem(prev.item)) return prev.rate;
  return isPowerItem(item) ? genRecipe(genRecipeFor(item))?.out[0][1] ?? prev.rate : 60;
}

function Rows({ rows, setRows, opts, allowEmpty }: { rows: Row[]; setRows(r: Row[]): void; opts: ReturnType<typeof itemOptions>; allowEmpty?: boolean }) {
  return (
    <div className="rows">
      {rows.map((r, i) => (
        <div key={i} className="row">
          <Picker value={r.item} options={opts} placeholder={t('item')} onChange={(item) => setRows(rows.map((x, j) => (j === i ? { ...x, item, rate: switchRate(x, item) } : x)))} />
          <NumberField value={r.rate} min={0} onCommit={(rate) => setRows(rows.map((x, j) => (j === i ? { ...x, rate } : x)))} suffix={isPowerItem(r.item) ? 'MW' : '/min'} />
          {(allowEmpty || rows.length > 1) && <button className="x" onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>}
        </div>
      ))}
      <button className="link" onClick={() => setRows([...rows, { item: '', rate: 60 }])}>{t('addRow')}</button>
    </div>
  );
}
