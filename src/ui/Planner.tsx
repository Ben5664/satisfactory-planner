import { useMemo, useState } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { doc } from '../model/doc';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { Picker } from './Picker';
import { itemOptions, targetOptions } from './options';
import { NumberField } from './Inspector';
import { perfectRate, ratioSuggestions, bestIn, utilAt } from '../game/ratio';
import { solvePlan, solveScaled, type PlanResult, type PlanRequest } from '../game/solver';
import { factoryResult, factoryIO, worldFlow } from '../game/calc';
import { uid, type FactoryEntity, type FactoryLinkEntity, type NodeEntity } from '../model/types';
import { buildFromPlan, LINE_COLORS, newLine } from '../game/layout';
import { BUILDINGS, BELTS, PIPES, fmt, itemName, buildingName, machinePower, FOUNDATION, MAX_TIER, maxBelt, maxPipe, extractorFor, extractRate, buildingUnlocked, isFluid, unlockSet, PURITY_KEYS, type Purity } from '../game/data';
import { footprint, PRESSURIZER } from '../game/geometry';
import { canvasRef } from './CanvasPane';
import { STATUS_STYLE, statusLabel } from './factoryStatus';
import { recipeDef, planRecipeName, targetName, isPowerItem, isGenRecipe, genRecipe, genRecipeFor } from '../game/power';

interface Row {
  item: string; rate: number; max?: boolean; own?: boolean;
  /** Zulieferung aus dieser Fabrik (factoryId); bei der eigenen Fabrik die vorhandene Zulieferung (node) */
  from?: string; node?: string;
}

interface SupplyItem { item: string; free: number; node?: string }
interface Supply { f: FactoryEntity; own: boolean; items: SupplyItem[] }

/**
 * Was andere Fabriken noch frei abgeben (Ausgänge minus bereits verbundene Lieferungen)
 * und was in dieser Fabrik an festen Zulieferungen noch unbenutzt ist.
 */
function supplyCandidates(fid: string): Supply[] {
  const wf = worldFlow(doc);
  const out: Supply[] = [];
  const me = doc.get<FactoryEntity>(fid);
  if (me) {
    const fr = factoryResult(doc, fid);
    const linked = new Set(doc.flinks().filter((l) => l.to === fid).map((l) => l.item));
    const items: SupplyItem[] = [];
    for (const n of doc.nodes(fid).values()) {
      if (n.kind !== 'source' || !n.item || linked.has(n.item) || !(n.rate && n.rate > 0)) continue;
      const free = n.rate - (fr.nodes.get(n.id)?.out[n.item] || 0);
      if (free > 1e-6) items.push({ item: n.item, free, node: n.id });
    }
    if (items.length) out.push({ f: me, own: true, items });
  }
  for (const f of doc.factories()) {
    if (f.id === fid) continue;
    const io = factoryIO(doc, f.id, factoryResult(doc, f.id));
    const items: SupplyItem[] = [];
    for (const [item, sup] of Object.entries(io.sup)) {
      const sent = doc.flinks().filter((l) => l.from === f.id && l.item === item).reduce((a, l) => a + (wf.links.get(l.id)?.flow || 0), 0);
      const free = sup - sent;
      if (free > 1e-6) items.push({ item, free });
    }
    if (items.length) out.push({ f, own: false, items: items.sort((a, b) => itemName(a.item).localeCompare(itemName(b.item))) });
  }
  return out;
}

/** Plan linear skalieren (alle Mengen × k) */
function scalePlan(p: PlanResult, k: number): PlanResult {
  const sc = (r: Record<string, number>) => Object.fromEntries(Object.entries(r).map(([i, v]) => [i, v * k]));
  return {
    ...p, recipes: p.recipes.map((r) => ({ ...r, machines: r.machines * k })), mined: sc(p.mined), inputsUsed: sc(p.inputsUsed),
    surplus: sc(p.surplus), targets: p.targets?.map((x) => ({ ...x, rate: x.rate * k })), inputsExtra: undefined, maxT: undefined, limitedBy: undefined,
  };
}

/** Glatte Zahl zum Abrunden: < 10 auf 0,1, sonst ganze Zahlen */
const niceDown = (v: number) => (v < 1 ? Math.floor(v * 100) / 100 : v < 10 ? Math.floor(v * 10) / 10 : Math.floor(v));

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
  /** Maximieren: die gerechnete Anfrage, die gewählte Menge des ersten Max-Ziels und der Plan dafür */
  const [maxReq, setMaxReq] = useState<PlanRequest | null>(null);
  const [adjRate, setAdjRate] = useState<number | null>(null);
  const [adj, setAdj] = useState<PlanResult | null>(null);
  const alts = doc.settings().alts;
  const tier = doc.settings().tier ?? MAX_TIER;
  const opts = useMemo(() => targetOptions(tier), [tier]);
  const bmax = maxBelt(tier), pmax = maxPipe(tier);
  const close = () => ui.set({ plannerOpen: false, plannerPreset: undefined, plannerAt: undefined });

  const anyMax = targets.some((x) => x.max && x.item);
  const calc = () => {
    const req: PlanRequest = { targets, inputs, alts: unlockSet(doc.settings()), objective, tier };
    const r = solvePlan(req);
    setRes(r);
    setMaxReq(r.ok && r.maxT ? req : null);
    setAdjRate(null); setAdj(null);
  };
  // Erstes Maximierungsziel: daran wird die Menge angepasst (weitere Max-Ziele im Verhältnis)
  const mainMax = maxReq?.targets.find((x) => x.max && x.item);
  const mainW = mainMax ? Math.max(0, mainMax.rate || 1) : 1;
  const maxRate = res?.maxT !== undefined ? res.maxT * mainW : 0;
  const setAdjust = (v: number | null) => {
    if (!maxReq || !res || v === null || Math.abs(v - maxRate) < 1e-6) { setAdjRate(null); setAdj(null); return; }
    setAdjRate(v);
    // Bis zum Maximum: den Max-Plan einfach verkleinern (gleiche Rezepte, Verhältnisse bleiben exakt);
    // darüber oder mit weiteren festen Zielen neu rechnen
    const onlyMax = !maxReq.targets.some((x) => x.item && !x.max);
    setAdj(onlyMax && v <= maxRate + 1e-9 ? scalePlan(res, v / maxRate) : solveScaled(maxReq, v / mainW));
  };
  /** Plan, der angezeigt und gebaut wird: angepasst oder das Ergebnis */
  const plan = adj?.ok ? adj : res;
  const insert = () => {
    const res = plan;
    if (!res?.ok || !ui.factoryId) return;
    const fid = ui.factoryId;
    const name = lineName.trim() || targets.filter((x) => x.item).map((x) => targetName(x.item)).join(', ');
    const built = res.targets ?? targets;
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
    const { nodes, edges } = buildFromPlan(res, { factoryId: fid, lineId: line?.id ?? null, maxClock: maxClock / 100, originX: ox, originY: oy, targets: built, beltMax: bmax, pipeMax: pmax, tier, purity, miner: miner || undefined });
    // Gewählte Zulieferungen anschließen: andere Fabriken per Verbindung im Gesamtplan,
    // vorhandene feste Zulieferungen dieser Fabrik geben die genutzte Menge ab
    const left: Record<string, number> = { ...res.inputsUsed };
    const links: FactoryLinkEntity[] = [];
    const patch: { n: NodeEntity; rate: number }[] = [];
    for (const r of inputs) {
      if (!r.item || !r.from) continue;
      const use = Math.min(r.rate, left[r.item] || 0);
      if (use <= 1e-9) continue;
      left[r.item] -= use;
      if (r.from === fid) {
        const n = r.node ? doc.nodes(fid).get(r.node) : undefined;
        if (n?.kind === 'source' && n.rate) patch.push({ n, rate: Math.max(0, n.rate - use) });
      } else if (!doc.flinks().some((l) => l.from === r.from && l.to === fid && l.item === r.item) && !links.some((l) => l.from === r.from && l.item === r.item)) {
        links.push({ id: uid(), type: 'flink', from: r.from, to: fid, item: r.item, v: 0 });
      }
    }
    const edgesOf = (id: string) => [...doc.edges(fid).values()].some((e) => e.from === id || e.to === id);
    doc.batch(() => {
      if (line) doc.put(line);
      doc.commit([...nodes, ...edges, ...links].map((e) => ({ t: 'put' as const, e })));
      for (const { n, rate } of patch) {
        if (rate <= 1e-6 && !edgesOf(n.id)) doc.del([n.id]);
        else doc.patch<NodeEntity>(n.id, { rate: +rate.toFixed(4) });
      }
    });
    close();
    const ids = new Set(nodes.map((n) => n.id));
    ui.select(ids);
    setTimeout(() => canvasRef.current?.fit(ids), 50);
  };

  const power = plan?.recipes.reduce((s, r) => {
    const m = Math.ceil(r.machines / (maxClock / 100) - 1e-6);
    return s + machinePower(recipeDef(r.recipe)!.b, r.machines / m, 0, r.recipe) * m;
  }, 0) || 0;
  /** Abbaugebäude wie beim Bauen: so wenige wie möglich, Taktrate passend (inkl. Quellenkompressoren). */
  const extractors = (it: string, v: number, pur: Purity = purity) => {
    const b = extractorFor(it, tier, miner || undefined);
    if (!b) return { b, n: 0, power: 0 };
    const per100 = extractRate(b, pur);
    const cap = Math.min(per100 * (maxClock / 100), isFluid(it) ? PIPES[pmax - 1] : BELTS[bmax - 1]);
    const n = cap > 0 ? Math.ceil(v / cap - 1e-6) : 0;
    let p = n ? machinePower(b, v / n / per100, 0) * n : 0;
    if (BUILDINGS[b].well) p += Math.ceil(n / 8) * machinePower(PRESSURIZER, 1, 0);
    return { b, n, power: p };
  };
  const minePower = plan?.ok ? Object.entries(plan.mined).reduce((s, [it, v]) => s + extractors(it, v).power, 0) : 0;
  const use = power + minePower;
  // Generatoren: Leistung wächst linear mit der Taktrate
  const gen = plan?.recipes.reduce((s, r) => s + (genRecipe(r.recipe)?.out[0][1] || 0) * r.machines, 0) || 0;

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal planner">
        <header><h2><Icon name="flow" size={18} /> {t('planner')}</h2><button className="x" onClick={close}>×</button></header>
        <div className="planner-body">
          <section>
            <h4>{t('targets')}</h4>
            <Rows rows={targets} setRows={setTargets} opts={opts} kind="target" />
            {anyMax && <div className="muted small">{t('maxHint')}</div>}
            <h4>{t('inputs')}</h4>
            <Rows rows={inputs} setRows={setInputs} opts={itemOptions(true)} allowEmpty kind="input" anyMax={anyMax} />
            {ui.factoryId && <SupplyPicker fid={ui.factoryId} rows={inputs} setRows={setInputs} />}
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
                  {PURITY_KEYS.map((k) => <option key={k} value={k}>{t(k)}</option>)}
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
              <button className="primary" disabled={!plan?.ok || doc.readOnly || !ui.factoryId} onClick={insert}>{t('buildIt')}</button>
            </div>
          </section>
          <section className="planner-result">
            {!res && <div className="muted">{t('calculate')} …</div>}
            {res && !res.ok && <div className="warn">{res.message}</div>}
            {res?.ok && res.maxT !== undefined && mainMax && (
              <MaxBox clock={maxClock / 100} res={res} adj={adj} maxRate={maxRate} adjRate={adjRate} item={mainMax.item} inputs={maxReq!.inputs} setAdjust={setAdjust} others={maxReq!.targets.filter((x) => x.max && x.item && x !== mainMax).map((x) => ({ item: x.item, w: Math.max(0, x.rate || 1) / mainW }))} />
            )}
            {plan?.ok && (() => { const res = plan; return (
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
                          <td>
                            <ItemIcon id={isGenRecipe(r.recipe) ? def.b : def.out[0][0]} size={18} />{planRecipeName(r.recipe)}{def.alt && <span className="tag">ALT</span>}{isGenRecipe(r.recipe) && <small className="muted"> · +{fmt(def.out[0][1] * r.machines)} MW</small>}
                            {/* Ausgabe je Maschine (bei der angezeigten Taktrate) und gesamt */}
                            <div className="per-machine">
                              {def.out.filter(([it]) => !isPowerItem(it)).map(([it, a]) => {
                                const per = a * (60 / def.t) * (r.machines / m);
                                return <span key={it} title={itemName(it)}><ItemIcon id={it} size={14} />{fmt(per)}/min {t('perMachine')} <b>= {fmt(per * m)}/min</b></span>;
                              })}
                              {isGenRecipe(r.recipe) && <span>{fmt(def.out[0][1] * (r.machines / m))} MW {t('perMachine')}</span>}
                            </div>
                          </td>
                          <td className="muted"><ItemIcon id={def.b} size={16} />{buildingName(def.b)}</td>
                          <td className="num">{m}× @ {fmt((r.machines / m) * 100, 2)}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <h4>{t('resultRaw')}</h4>
                {Object.entries(res.mined).map(([it, v]) => {
                  const { b, n } = extractors(it, v);
                  const varPur = purity === 'variable' && b && !BUILDINGS[b].noPurity;
                  // Variabel: Anzahl je nach Vorkommen (unrein / normal / rein)
                  const range = varPur ? (['impure', 'normal', 'pure'] as const).map((k) => `${extractors(it, v, k).n}× ${t(k).toLowerCase()}`).join(' · ') : '';
                  return (
                    <div key={it} className="rate">
                      <ItemIcon id={it} />
                      <span>{itemName(it)}{b && <small className="muted"> · ≈{n}× {buildingName(b)}{BUILDINGS[b].noPurity ? '' : ` (${t(purity)})`}{n > 0 && <> · {fmt(v / n)}/min {t('perMachine')}</>}</small>}
                        {varPur && <small className="muted range"> {t('minerRange')}: {range}</small>}
                      </span>
                      <b>{fmt(v)}</b>
                    </div>
                  );
                })}
                {Object.entries(res.inputsUsed).map(([it, v]) => (
                  <div key={it} className={'rate' + (res.inputsExtra?.[it] ? ' bad' : '')}><ItemIcon id={it} /><span>{itemName(it)}<small className="muted"> · {t('source')}</small></span><b>{fmt(v)}</b></div>
                ))}
                {Object.keys(res.surplus).length > 0 && <h4>{t('resultSurplus')}</h4>}
                {Object.entries(res.surplus).map(([it, v]) => (
                  <div key={it} className="rate"><ItemIcon id={it} /><span>{itemName(it)}</span><b>{fmt(v)}</b></div>
                ))}
              </>
            ); })()}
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

function Rows({ rows, setRows, opts, allowEmpty, kind, anyMax }: { rows: Row[]; setRows(r: Row[]): void; opts: ReturnType<typeof itemOptions>; allowEmpty?: boolean; kind: 'target' | 'input'; anyMax?: boolean }) {
  const set = (i: number, p: Partial<Row>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const nMax = rows.filter((x) => x.max).length;
  return (
    <div className="rows">
      {rows.map((r, i) => (
        <div key={i} className="row-wrap">
          <div className="row">
            <Picker value={r.item} options={opts} placeholder={t('item')} onChange={(item) => set(i, { item, rate: r.max ? r.rate : switchRate(r, item) })} />
            {r.max
              ? (nMax > 1 ? <NumberField value={r.rate} min={0.0001} onCommit={(rate) => set(i, { rate })} suffix={t('ratio')} /> : <span className="numfield max-pill">max</span>)
              : <NumberField value={r.rate} min={0} onCommit={(rate) => set(i, { rate })} suffix={isPowerItem(r.item) ? 'MW' : '/min'} />}
            {(allowEmpty || rows.length > 1) && <button className="x" onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>}
          </div>
          {kind === 'target' && r.item && !isPowerItem(r.item) && (
            <span className="seg small mode" title={t('maxModeHint')}>
              <button className={r.max ? '' : 'on'} onClick={() => set(i, { max: false, rate: r.max ? 60 : r.rate })}>{t('fixedAmount')}</button>
              <button className={r.max ? 'on' : ''} onClick={() => set(i, { max: true, rate: 1 })}>{t('maximize')}</button>
            </span>
          )}
          {kind === 'input' && r.from && <div className="muted small from">↳ {r.from === useUI.getState().factoryId ? t('fromHere') : `${t('fromFactory')} ${doc.get<FactoryEntity>(r.from)?.name || '?'}`}</div>}
          {kind === 'input' && r.item && (
            <label className="check small own" title={t('ownHint')}>
              <input type="checkbox" checked={r.own ?? !anyMax} onChange={(e) => set(i, { own: e.target.checked })} /> {t('ownMake')}
            </label>
          )}
        </div>
      ))}
      <button className="link" onClick={() => setRows([...rows, { item: '', rate: 60 }])}>{t('addRow')}</button>
    </div>
  );
}

/** Ergebnis beim Maximieren: Höchstmenge, was sie begrenzt, und Menge zum Anpassen mit Mehr-/Minderbedarf */
function MaxBox({ res, adj, maxRate, adjRate, item, inputs, setAdjust, others, clock }: {
  clock: number; res: PlanResult; adj: PlanResult | null; maxRate: number; adjRate: number | null; item: string;
  inputs: { item: string; rate: number }[]; setAdjust(v: number | null): void; others: { item: string; w: number }[];
}) {
  const cur = adjRate ?? maxRate;
  const nice = niceDown(maxRate);
  const world = (res.limitedBy || []).filter((l) => l.kind === 'world');
  const byInput = (res.limitedBy || []).filter((l) => l.kind === 'input');
  const p = adj?.ok ? adj : res;
  // Differenzen gegenüber dem Maximum: Inputs (gegen die vorhandene Menge) und Rohstoffe
  const inRows = inputs.filter((x) => x.item && x.rate > 0);
  const raws = [...new Set([...Object.keys(res.mined), ...Object.keys(p.mined)])];
  const sign = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±') + fmt(Math.abs(v));
  return (
    <div className="maxbox">
      <div className="maxbox-head">
        <small>{t('maxResult')}</small>
        <b>{fmt(maxRate, 3)}/min</b> <span>{itemName(item)}</span>
        {others.map((o) => <span key={o.item} className="muted"> + {fmt(maxRate * o.w, 3)}/min {itemName(o.item)}</span>)}
      </div>
      {byInput.length > 0 && <div className="small">{t('limitedBy')}: {byInput.map((l) => itemName(l.item)).join(', ')}</div>}
      {world.length > 0 && <div className="warn small">{t('limitedWorld')}: {world.map((l) => itemName(l.item)).join(', ')}</div>}
      <div className="row adj">
        <label>{t('adjustRate')}</label>
        <NumberField value={+cur.toFixed(4)} min={0.0001} onCommit={(v) => setAdjust(v)} suffix="/min" />
        {nice > 0 && Math.abs(nice - cur) > 1e-6 && <button onClick={() => setAdjust(nice)} title={t('roundDownHint')}>↓ {fmt(nice)}</button>}
        {adjRate !== null && <button onClick={() => setAdjust(null)}>↺ max</button>}
      </div>
      <RatioHint res={res} maxRate={maxRate} cur={cur} clock={clock} inputs={inputs} setAdjust={setAdjust} />
      {adj && !adj.ok && <div className="warn">{adj.message}</div>}
      {adj?.ok && (
        <table className="tbl delta">
          <thead><tr><th>{t('item')}</th><th className="num">{t('needed')}</th><th className="num">{t('vsMax')}</th><th className="num">{t('available')}</th></tr></thead>
          <tbody>
            {inRows.map((x) => {
              const used = adj.inputsUsed[x.item] || 0, extra = adj.inputsExtra?.[x.item] || 0;
              const left = x.rate - used;
              return (
                <tr key={'i' + x.item}>
                  <td><ItemIcon id={x.item} /> {itemName(x.item)}</td>
                  <td className="num">{fmt(used)}</td>
                  <td className="num">{sign(used - (res.inputsUsed[x.item] || 0))}</td>
                  <td className={'num ' + (extra > 1e-6 ? 'bad' : 'good')}>{extra > 1e-6 ? `${t('missing')} ${fmt(extra)}` : `${fmt(left)} ${t('leftOver')}`}</td>
                </tr>
              );
            })}
            {raws.map((it) => {
              const a = res.mined[it] || 0, b = p.mined[it] || 0;
              if (Math.abs(b - a) < 1e-6 && b < 1e-6) return null;
              return (
                <tr key={'m' + it}>
                  <td><ItemIcon id={it} /> {itemName(it)} <small className="muted">({t('resultRaw')})</small></td>
                  <td className="num">{fmt(b)}</td>
                  <td className="num">{sign(b - a)}</td>
                  <td />
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Liefernde Fabriken auswählen: je Fabrik und Ausgang ein Haken; gewählte werden zu festen Inputs */
function SupplyPicker({ fid, rows, setRows }: { fid: string; rows: Row[]; setRows(r: Row[]): void }) {
  const [open, setOpen] = useState(false);
  const cands = useMemo(() => (open ? supplyCandidates(fid) : []), [open, fid]);
  const has = (f: string, it: string) => rows.some((r) => r.from === f && r.item === it);
  const toggle = (sp: Supply, items: SupplyItem[], on: boolean) => {
    let next = rows.filter((r) => !(r.from === sp.f.id && items.some((x) => x.item === r.item)));
    if (on) {
      // leere Zeilen weglassen, dann die gewählten Zulieferungen anhängen
      next = next.filter((r) => r.item);
      for (const x of items) next.push({ item: x.item, rate: +x.free.toFixed(4), from: sp.f.id, node: x.node });
    }
    setRows(next);
  };
  return (
    <div className="supply-picker">
      <button className="link" onClick={() => setOpen(!open)}><Icon name={open ? 'chevD' : 'chevR'} size={13} /> {t('chooseSupplies')}</button>
      {open && (
        <div className="supply-list">
          {!cands.length && <div className="muted small">{t('noFreeSupply')}</div>}
          {cands.map((sp) => {
            const n = sp.items.filter((x) => has(sp.f.id, x.item)).length;
            return (
              <div key={sp.f.id} className="supply-f">
                <label className="check">
                  <input type="checkbox" checked={n === sp.items.length} ref={(el) => { if (el) el.indeterminate = n > 0 && n < sp.items.length; }}
                    onChange={(e) => toggle(sp, sp.items, e.target.checked)} />
                  <b>{sp.own ? t('fromHere') : sp.f.name}</b>
                  {sp.f.status && <span className="fstatus small" style={{ color: STATUS_STYLE[sp.f.status].col, background: STATUS_STYLE[sp.f.status].bg }}>{STATUS_STYLE[sp.f.status].icon} {statusLabel(sp.f.status)}</span>}
                </label>
                {sp.items.map((x) => (
                  <label key={x.item} className="check supply-it">
                    <input type="checkbox" checked={has(sp.f.id, x.item)} onChange={(e) => toggle(sp, [x], e.target.checked)} />
                    <ItemIcon id={x.item} />
                    <span className="grow">{itemName(x.item)}</span>
                    <small className="muted">{fmt(x.free)}/min {t('free')}</small>
                  </label>
                ))}
              </div>
            );
          })}
          <div className="muted small">{t('supplyPickHint')}</div>
        </div>
      )}
    </div>
  );
}

/**
 * Hinweis zur Auslastung: Wie voll laufen die Maschinen bei dieser Menge, bei welchen Mengen
 * laufen (fast) alle auf voller Taktrate, und was bräuchte man dafür an Input.
 */
function RatioHint({ res, maxRate, cur, clock, inputs, setAdjust }: {
  res: PlanResult; maxRate: number; cur: number; clock: number; inputs: { item: string; rate: number }[]; setAdjust(v: number | null): void;
}) {
  const [open, setOpen] = useState(false);
  const info = useMemo(() => {
    const a = res.recipes.map((r) => r.machines / maxRate);
    return { a, perfect: perfectRate(a, clock), below: ratioSuggestions(a, maxRate, clock), above: bestIn(a, maxRate, maxRate * 1.5, clock) };
  }, [res, maxRate, clock]);
  const now = utilAt(info.a, cur, clock);
  const pct = (u: number) => fmt(u * 100, 1) + ' %';
  const clockTxt = fmt(clock * 100) + ' %';
  // Input je 1/min Ziel (aus dem Max-Plan)
  const need = (R: number) => inputs.filter((x) => x.item && x.rate > 0).map((x) => ({ item: x.item, v: ((res.inputsUsed[x.item] || 0) / maxRate) * R, have: x.rate }));
  const needTxt = (R: number) => need(R).map((x) => `${fmt(x.v)} ${itemName(x.item)}`).join(', ');
  const better = info.below.filter((p) => p.util > now.util + 1e-4 && Math.abs(p.rate - cur) > 1e-6);
  return (
    <div className="ratio">
      <div className="ratio-now">
        <span>{t('utilNow')}: <b className={now.util > 0.995 ? 'good' : now.util < 0.85 ? 'warnc' : ''}>{pct(now.util)}</b> <small className="muted">({now.machines} {t('machines')}, {t('atClock')} {clockTxt})</small></span>
        <button className="link" onClick={() => setOpen(!open)}><Icon name={open ? 'chevD' : 'chevR'} size={13} /> {t('ratioHow')}</button>
      </div>
      {better.length > 0 && (
        <div className="ratio-chips">
          <small className="muted">{t('betterUtil')}:</small>
          {better.map((p) => <button key={p.rate} onClick={() => setAdjust(p.rate)} title={`${p.machines} ${t('machines')} · ${needTxt(p.rate)}`}>{fmt(p.rate, 3)}/min · {pct(p.util)}</button>)}
        </div>
      )}
      {info.above && info.above.util > now.util + 1e-4 && (
        <div className="ratio-chips">
          <small className="muted">{t('withMoreInput')}:</small>
          <button onClick={() => setAdjust(info.above!.rate)} title={`${info.above.machines} ${t('machines')}`}>{fmt(info.above.rate, 3)}/min · {pct(info.above.util)}</button>
          <small className="muted">{need(info.above.rate).map((x) => `${itemName(x.item)} +${fmt(Math.max(0, x.v - x.have))}`).join(', ')}</small>
        </div>
      )}
      <div className="small">
        {info.perfect !== undefined
          ? <>{t('perfectAt')} <button className="link" onClick={() => setAdjust(info.perfect!)}><b>{fmt(info.perfect, 3)}/min</b></button> {t('andMultiples')} <span className="muted">({t('needs')} {needTxt(info.perfect)})</span></>
          : <span className="muted">{t('perfectNever')}</span>}
      </div>
      {open && <div className="muted small ratio-expl">{t('ratioExplain')}</div>}
    </div>
  );
}
