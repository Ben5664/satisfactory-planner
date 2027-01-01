import { useEffect, useMemo, useState, useRef } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { doc } from '../model/doc';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { isMobile } from './useMobile';
import { Picker } from './Picker';
import { itemOptions, nodeOptions, recipeListOptions, targetOptions } from './options';
import { NumberField } from './Inspector';
import { perfectRate, ratioSuggestions, bestIn, utilAt } from '../game/ratio';
import { recipeChoices, solvePlan, solveScaled, suggestProducts, type PlanResult, type PlanRequest, type Suggestion } from '../game/solver';
import { assignNodes, nodeSupply, nodeYield, type NodeOptions, type NodeUse, type ResourceNodes } from '../game/nodes';
import { factoryResult, factoryIO, worldFlow } from '../game/calc';
import { uid, type FactoryEntity, type FactoryLinkEntity, type NodeEntity } from '../model/types';
import { buildFromPlan, enoughArea, LINE_COLORS, newLine, type BuildOptions } from '../game/layout';
import { BUILDINGS, BELTS, PIPES, fmt, itemName, recipeName, buildingName, machinePower, FOUNDATION, ALL_MILESTONES, maxBelt, maxPipe, extractorFor, extractRate, buildingUnlocked, isFluid, unlockSet, PURITY_KEYS, type Purity } from '../game/data';
import type { PackArea, PackInfo } from '../game/pack';
import { hasProgress, worldMilestones } from '../game/progress';
import { goUnlocks } from '../state/overview';
import { closePlanner } from '../state/navigation';
import { dropDraft, loadDraft, saveDraft, type DraftInput, type DraftResult, type PackInput, type Row } from '../state/plannerDraft';
import { footprint, PRESSURIZER } from '../game/geometry';
import { canvasRef } from './CanvasPane';
import { STATUS_STYLE, statusLabel } from './factoryStatus';
import { recipeDef, planRecipeName, targetName, isPowerItem, isGenRecipe, genRecipe, genRecipeFor } from '../game/power';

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

/** Was das Maximum begrenzen kann: feste Inputs und Vorkommen, mit der vorhandenen Menge */
interface Avail { item: string; rate: number; node?: boolean }
const usedOf = (p: PlanResult, a: Avail) => (a.node ? p.mined : p.inputsUsed)[a.item] || 0;
const extraOf = (p: PlanResult, a: Avail) => (a.node ? p.minedExtra : p.inputsExtra)?.[a.item] || 0;
const unitOf = (item: string) => (isPowerItem(item) ? ' MW' : '/min');

const PACK: PackInput = { on: false, w: 12, l: 12, floors: 3 };
/** Zuletzt benutzte Fläche; ob platzsparend gebaut wird, entscheidet man jedes Mal neu */
const loadPack = (): Partial<PackInput> => { try { return { ...JSON.parse(localStorage.getItem('sp.pack') || '{}'), on: false }; } catch { return {}; } };

/** „Neu beginnen“ baut das Fenster mit leeren Feldern neu auf */
export function Planner() {
  const [n, setN] = useState(0);
  const key = useUI((s) => `${s.world?.id}:${s.factoryId}`);
  return <PlannerWindow key={key + n} draftKey={key} restart={() => { dropDraft(key); useUI.getState().set({ plannerPreset: undefined }); setN(n + 1); }} />;
}

function PlannerWindow({ draftKey, restart }: { draftKey: string; restart(): void }) {
  const ui = useUI();
  const alts = doc.settings().alts;
  const ms = worldMilestones(doc);
  const sig = useMemo(() => [...ms, '', ...unlockSet(doc.settings())].sort().join(), [ms, alts]); // eslint-disable-line react-hooks/exhaustive-deps
  // Ein Aufruf mit Vorgabe (aus den Zielen oder „Problem lösen“) geht vor dem gemerkten Entwurf
  const [draft] = useState(() => (ui.plannerPreset ? null : loadDraft(draftKey, (id) => !!doc.get(id))));
  const d0 = draft?.input, r0 = draft?.result?.sig === sig ? draft.result : undefined;
  const [targets, setTargets] = useState<Row[]>(() => (ui.plannerPreset ? [ui.plannerPreset].flat() : d0?.targets ?? [{ item: '', rate: 60 }]));
  const [inputs, setInputs] = useState<Row[]>(d0?.inputs ?? []);
  const [objective, setObjective] = useState(d0?.objective ?? 'resources');
  const [maxClock, setMaxClock] = useState(d0?.maxClock ?? 100);
  const [purity, setPurity] = useState<Purity>(() => (d0?.purity ?? (localStorage.getItem('sp.purity') as Purity)) || 'normal');
  const [miner, setMiner] = useState(d0?.miner ?? '');
  const [nodes, setNodes] = useState<ResourceNodes[]>(d0?.nodes ?? []);
  const [nodeClock, setNodeClock] = useState(d0?.nodeClock ?? 100);
  const [mineOthers, setMineOthers] = useState(d0?.mineOthers ?? false);
  /** Vorkommen und Miner-Einstellungen, mit denen das Ergebnis gerechnet wurde */
  const [mineSet, setMineSet] = useState<DraftResult['mineSet']>(r0?.mineSet ?? null);
  const [ideas, setIdeas] = useState<Suggestion[] | null>(r0?.ideas ?? null);
  const [asLine, setAsLine] = useState(d0?.asLine ?? true);
  const [pack, setPackState] = useState<PackInput>(() => d0?.pack ?? { ...PACK, ...loadPack() });
  const setPack = (p: Partial<PackInput>) => { const next = { ...pack, ...p }; setPackState(next); localStorage.setItem('sp.pack', JSON.stringify({ w: next.w, l: next.l, floors: next.floors })); };
  const [lineName, setLineName] = useState(d0?.lineName ?? '');
  const [res, setRes] = useState<PlanResult | null>(r0?.res ?? null);
  /** Von Hand gewählte Rezepte: Hauptprodukt → Rezept */
  const [chosen, setChosen] = useState<Record<string, string>>(d0?.chosen ?? {});
  /** Maximieren: die gerechnete Anfrage, die gewählte Menge des ersten Max-Ziels und der Plan dafür */
  const [maxReq, setMaxReq] = useState<PlanRequest | null>(r0?.maxReq ?? null);
  const [adjRate, setAdjRate] = useState<number | null>(r0?.adjRate ?? null);
  const [adj, setAdj] = useState<PlanResult | null>(r0?.adj ?? null);
  const input: DraftInput = { targets, inputs, objective, maxClock, purity, miner, nodes, nodeClock, mineOthers, asLine, lineName, chosen, pack };
  const was = useRef(JSON.stringify(input));
  useEffect(() => {
    // Erst ab der ersten Änderung: Eine bloß geöffnete Vorgabe verdrängt den alten Entwurf nicht
    const now = JSON.stringify(input);
    if (!res && !ideas && now === was.current) return;
    was.current = '';
    saveDraft(draftKey, input, { sig, res, ideas, mineSet, maxReq, adjRate, adj });
  });
  const opts = useMemo(() => targetOptions(ms), [ms]);
  const bmax = maxBelt(ms), pmax = maxPipe(ms);
  const close = closePlanner;

  const anyMax = targets.some((x) => x.max && x.item);
  const nodeOpt: NodeOptions = { ms, miner: miner || undefined, clock: nodeClock / 100, beltMax: bmax, pipeMax: pmax };
  const anyNode = nodes.some((n) => n.item);
  const changeNodes = (next: ResourceNodes[]) => {
    // Erstes Vorkommen: Ziele, an denen noch die Vorgabe steht, auf „Maximieren“ stellen
    if (!nodes.length && next.length) setTargets(targets.map((x) => (!x.max && (!x.item || x.rate === 60) ? { ...x, max: true, rate: 1 } : x)));
    setNodes(next);
  };
  const resultTop = useRef<HTMLDivElement>(null);
  const scrollToResult = () => {
    // Mobile Ansicht: Das Ergebnis steht unter den Eingaben statt daneben
    if (isMobile()) setTimeout(() => resultTop.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  const reset = (r: PlanResult | null, req: PlanRequest | null) => {
    setRes(r);
    setMaxReq(r?.ok && r.maxT ? req : null);
    setAdjRate(null); setAdj(null);
  };
  const request = (goal: Row[], picks = chosen): PlanRequest => {
    const given = nodes.filter((n) => n.item);
    return { targets: goal, inputs, alts: unlockSet(doc.settings()), objective, ms, chosen: picks, ...(given.length ? { nodes: nodeSupply(given, nodeOpt), mineOthers } : {}) };
  };
  const calc = (goal = targets) => {
    const given = nodes.filter((n) => n.item);
    const req = request(goal);
    scrollToResult();
    setMineSet(given.length ? { nodes: given, o: nodeOpt } : null);
    if (given.length && !goal.some((x) => x.item)) { setIdeas(suggestProducts(req)); reset(null, null); return; }
    reset(solvePlan(req), req);
  };
  const suggest = () => {
    setIdeas(suggestProducts(request([])));
    scrollToResult();
    reset(null, null);
  };
  /** Rezepte geändert: sofort neu rechnen; eine angepasste Menge beim Maximieren bleibt erhalten */
  const changeRecipes = (picks: Record<string, string>) => {
    setChosen(picks);
    if (!res) return;
    const given = nodes.filter((n) => n.item);
    const req = request(targets, picks);
    const r = solvePlan(req);
    setMineSet(given.length ? { nodes: given, o: nodeOpt } : null);
    reset(r, req);
    if (adjRate !== null && r.ok && r.maxT) adjust(req, r, adjRate);
  };
  const takeIdea = (item: string) => { const goal: Row[] = [{ item, rate: 1, max: true }]; setTargets(goal); calc(goal); };
  // Erstes Maximierungsziel: daran wird die Menge angepasst (weitere Max-Ziele im Verhältnis)
  const mainOf = (req: PlanRequest | null) => {
    const goal = req?.targets.find((x) => x.max && x.item);
    return { goal, w: goal ? Math.max(0, goal.rate || 1) : 1 };
  };
  const { goal: mainMax, w: mainW } = mainOf(maxReq);
  const maxRate = res?.maxT !== undefined ? res.maxT * mainW : 0;
  const adjust = (req: PlanRequest | null, r: PlanResult | null, v: number | null) => {
    const w = mainOf(req).w, top = (r?.maxT ?? 0) * w;
    if (!req || !r || v === null || Math.abs(v - top) < 1e-6) { setAdjRate(null); setAdj(null); return; }
    setAdjRate(v);
    // Bis zum Maximum: den Max-Plan einfach verkleinern (gleiche Rezepte, Verhältnisse bleiben exakt);
    // darüber oder mit weiteren festen Zielen neu rechnen
    const onlyMax = !req.targets.some((x) => x.item && !x.max);
    setAdj(onlyMax && v <= top + 1e-9 ? scalePlan(r, v / top) : solveScaled(req, v / w));
  };
  const setAdjust = (v: number | null) => adjust(maxReq, res, v);
  /** Plan, der angezeigt und gebaut wird: angepasst oder das Ergebnis */
  const plan = adj?.ok ? adj : res;
  const buildOptions = (res: PlanResult, at: { x: number; y: number }, lineId: string | null): BuildOptions => ({
    factoryId: ui.factoryId!, lineId, maxClock: maxClock / 100, originX: at.x, originY: at.y, targets: res.targets ?? targets, beltMax: bmax, pipeMax: pmax, ms, purity,
    miner: mineSet ? mineSet.o.miner : miner || undefined, nodes: mineSet?.nodes, nodeClock: mineSet?.o.clock,
    area: pack.on ? { w: pack.w * FOUNDATION, l: pack.l * FOUNDATION, floors: pack.floors } : undefined,
  });
  // Platzsparend: schon vor dem Bauen zeigen, ob es passt, und sonst, was nötig wäre
  const space = useMemo(() => {
    if (!pack.on || !plan?.ok) return null;
    const o = buildOptions(plan, { x: 0, y: 0 }, null), info = buildFromPlan(plan, o).pack!;
    return { info, grow: info.fits ? null : enoughArea(plan, { ...o, area: o.area! }) };
  }, [pack, plan, maxClock, purity, miner, mineSet, bmax, pmax]); // eslint-disable-line react-hooks/exhaustive-deps
  const insert = () => {
    const res = plan;
    if (!res?.ok || !ui.factoryId || (space && !space.info.fits)) return;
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
    const { nodes, edges, pack: packed } = buildFromPlan(res, buildOptions(res, { x: ox, y: oy }, line?.id ?? null));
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
    dropDraft(draftKey);
    const ids = new Set(nodes.map((n) => n.id));
    // Mehrere Etagen liegen im Plan übereinander: mit der untersten anfangen, der Rest ist blass
    if (packed && packed.floors > 1) ui.set({ level: 0, selection: new Set() }); else ui.select(ids);
    setTimeout(() => canvasRef.current?.fit(ids), 50);
  };

  const power = plan?.recipes.reduce((s, r) => {
    const m = Math.ceil(r.machines / (maxClock / 100) - 1e-6);
    return s + machinePower(recipeDef(r.recipe)!.b, r.machines / m, 0, r.recipe) * m;
  }, 0) || 0;
  /** Abbaugebäude wie beim Bauen: so wenige wie möglich, Taktrate passend (inkl. Quellenkompressoren). */
  const extractors = (it: string, v: number, pur: Purity = purity) => {
    const b = extractorFor(it, ms, miner || undefined);
    if (!b) return { b, n: 0, power: 0 };
    const per100 = extractRate(b, pur);
    const cap = Math.min(per100 * (maxClock / 100), isFluid(it) ? PIPES[pmax - 1] : BELTS[bmax - 1]);
    const n = cap > 0 ? Math.ceil(v / cap - 1e-6) : 0;
    let p = n ? machinePower(b, v / n / per100, 0) * n : 0;
    if (BUILDINGS[b].well) p += Math.ceil(n / 8) * machinePower(PRESSURIZER, 1, 0);
    return { b, n, power: p };
  };
  /** Rohstoff aus angegebenen Vorkommen: welche davon mit welcher Taktrate genutzt werden */
  const nodeUse = (it: string, v: number): NodeUse[] | null => (mineSet?.nodes.some((n) => n.item === it) ? assignNodes(it, v, mineSet.nodes, mineSet.o) : null);
  const minePower = plan?.ok ? Object.entries(plan.mined).reduce((s, [it, v]) => {
    const list = nodeUse(it, v);
    if (!list) return s + extractors(it, v).power;
    const wells = list.filter((x) => BUILDINGS[x.building].well).length;
    return s + list.reduce((a, x) => a + machinePower(x.building, x.clock, 0), 0) + Math.ceil(wells / 8) * machinePower(PRESSURIZER, 1, 0);
  }, 0) : 0;
  const use = power + minePower;
  // Generatoren: Leistung wächst linear mit der Taktrate
  const gen = plan?.recipes.reduce((s, r) => s + (genRecipe(r.recipe)?.out[0][1] || 0) * r.machines, 0) || 0;

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal planner">
        <header><h2><Icon name="flow" size={18} /> {t('planner')}</h2><span className="planner-head"><button className="link" title={t('planRestartHint')} onClick={restart}>{t('planRestart')}</button><button className="x" aria-label={t('close')} onClick={close}>×</button></span></header>
        <div className="planner-body">
          <section>
            <h4>{t('targets')}</h4>
            <Rows rows={targets} setRows={setTargets} opts={opts} kind="target" />
            {anyMax && <div className="muted small">{t('maxHint')}</div>}
            <h4>{t('nodesTitle')}</h4>
            <NodeRows rows={nodes} setRows={changeNodes} o={nodeOpt} />
            {anyNode && (
              <>
                <label className="check small own" title={t('mineOthersHint')}>
                  <input type="checkbox" checked={mineOthers} onChange={(e) => setMineOthers(e.target.checked)} /> {t('mineOthers')}
                </label>
                <div className="grid2 node-opts">
                  <div className="field"><label>{t('nodeClock')}</label>
                    <select value={nodeClock} onChange={(e) => setNodeClock(+e.target.value)}>
                      {[100, 150, 200, 250].map((c) => <option key={c} value={c}>{c}%{c > 100 ? ` (${(c - 100) / 50} ◆)` : ''}</option>)}
                    </select>
                  </div>
                  <button onClick={suggest}>{t('suggest')}</button>
                </div>
              </>
            )}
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
              {(!anyNode || mineOthers) && <div className="field"><label>{t('nodePurity')}</label>
                <select value={purity} onChange={(e) => { setPurity(e.target.value as Purity); localStorage.setItem('sp.purity', e.target.value); }}>
                  {PURITY_KEYS.map((k) => <option key={k} value={k}>{t(k)}</option>)}
                </select>
              </div>}
              <div className="field"><label>Miner</label>
                <select value={miner} onChange={(e) => setMiner(e.target.value)}>
                  <option value="">Auto ({buildingName(extractorFor('Desc_OreIron_C', ms) || '')})</option>
                  {['Desc_MinerMk1_C', 'Desc_MinerMk2_C', 'Desc_MinerMk3_C'].filter((b) => buildingUnlocked(b, ms)).map((b) => <option key={b} value={b}>{buildingName(b)}</option>)}
                </select>
              </div>
            </div>
            <div className="muted small">
              {hasProgress(doc) ? `${ms.size} / ${ALL_MILESTONES.size} ${t('glMilestones')}` : t('prAll')} · {t('tierInfo').replace('{b}', String(bmax)).replace('{p}', String(pmax))} · {alts.length} {t('altUnlocked')} · <button className="link" onClick={() => { close(); goUnlocks('milestones'); }}>{t('change')}</button>
            </div>
            <div className="muted small">{t('planBuildHint')}</div>
            <label className="check" title={t('packHint')}><input type="checkbox" checked={pack.on} onChange={(e) => setPack({ on: e.target.checked })} /> {t('packOn')}</label>
            {pack.on && (
              <div className="pack-box">
                <div className="grid3">
                  <div className="field"><label>{t('packW')}</label><NumberField value={pack.w} min={1} max={200} step={1} onCommit={(v) => setPack({ w: Math.round(v) })} /></div>
                  <div className="field"><label>{t('packL')}</label><NumberField value={pack.l} min={1} max={200} step={1} onCommit={(v) => setPack({ l: Math.round(v) })} /></div>
                  <div className="field"><label>{t('packFloors')}</label><NumberField value={pack.floors} min={1} max={50} step={1} onCommit={(v) => setPack({ floors: Math.round(v) })} /></div>
                </div>
                <div className="muted small">{t('packSize').replace('{w}', String(pack.w * FOUNDATION)).replace('{l}', String(pack.l * FOUNDATION))} {t('packHint')}</div>
              </div>
            )}
            <label className="check"><input type="checkbox" checked={asLine} onChange={(e) => setAsLine(e.target.checked)} /> {t('asLine')}</label>
            {asLine && <input placeholder={t('lineName')} value={lineName} onChange={(e) => setLineName(e.target.value)} />}
            <div className="btnrow planner-btns">
              <button className="primary" onClick={() => calc()}>{t('calculate')}</button>
              <button className="primary" disabled={!plan?.ok || doc.readOnly || !ui.factoryId || !!(space && !space.info.fits)} onClick={insert}>{t('buildIt')}</button>
            </div>
          </section>
          <section className="planner-result">
            <div ref={resultTop} className="result-top" />
            {!res && !ideas && <div className="muted">{t('calculate')} …</div>}
            {!res && ideas && <Ideas list={ideas} pick={takeIdea} />}
            {res && ideas && <button className="link back" onClick={() => reset(null, null)}>← {t('backToSuggest')}</button>}
            {res && !res.ok && <div className="warn">{res.message}</div>}
            {(res || ideas) && <ChosenRecipes chosen={chosen} plan={plan} change={changeRecipes} />}
            {res?.ok && res.maxT !== undefined && mainMax && (
              <MaxBox clock={maxClock / 100} res={res} adj={adj} maxRate={maxRate} adjRate={adjRate} item={mainMax.item} avail={[...maxReq!.inputs, ...Object.entries(maxReq!.nodes || {}).map(([item, rate]) => ({ item, rate, node: true }))].filter((x) => x.item && x.rate > 0)} setAdjust={setAdjust} others={maxReq!.targets.filter((x) => x.max && x.item && x !== mainMax).map((x) => ({ item: x.item, w: Math.max(0, x.rate || 1) / mainW }))} />
            )}
            {plan?.ok && (() => { const res = plan; return (
              <>
                <div className="kpis">
                  <div><small>{t('machines')}</small><b>{res.recipes.reduce((s, r) => s + Math.ceil(r.machines / (maxClock / 100) - 1e-6), 0)}</b></div>
                  <div title={`${t('machines')} ${fmt(power)} MW · ${t('resultRaw')} ${fmt(minePower)} MW`}><small>{gen > 0 ? t('powerUse') : t('power')}</small><b>{gen > 0 ? '−' : ''}{fmt(use)} MW</b></div>
                  {gen > 0 && <div><small>{t('powerGen')}</small><b className="good">+{fmt(gen)} MW</b></div>}
                  {gen > 0 && <div><small>{t('balance')}</small><b className={gen >= use ? 'good' : 'bad'}>{gen >= use ? '+' : '−'}{fmt(Math.abs(gen - use))} MW</b></div>}
                </div>
                {space && <SpaceResult info={space.info} grow={space.grow} pack={pack} setPack={setPack} />}
                <h4>{t('resultMachines')}</h4>
                {res.recipes.some((r) => !isGenRecipe(r.recipe) && recipeChoices(request(targets), recipeDef(r.recipe)!.out[0][0]).length > 1) && <div className="muted small">{t('recipeChangeHint')}</div>}
                <table className="tbl plan-recipes">
                  <tbody>
                    {[...res.recipes].sort((a, b) => +isGenRecipe(b.recipe) - +isGenRecipe(a.recipe) || recipeDef(a.recipe)!.b.localeCompare(recipeDef(b.recipe)!.b) || itemName(recipeDef(a.recipe)!.out[0][0]).localeCompare(itemName(recipeDef(b.recipe)!.out[0][0]))).map((r) => {
                      const m = Math.ceil(r.machines / (maxClock / 100) - 1e-6);
                      const def = recipeDef(r.recipe)!;
                      const main = def.out[0][0];
                      const choices = isGenRecipe(r.recipe) ? [] : recipeChoices(request(targets), main);
                      return (
                        <tr key={r.recipe}>
                          <td>
                            {choices.length > 1
                              ? <span className={'recipe-pick' + (chosen[main] ? ' on' : '')} title={t('recipeChange')}>
                                  <Picker value={r.recipe} options={recipeListOptions(choices)} onChange={(id) => changeRecipes({ ...chosen, [main]: id })} />
                                </span>
                              : <><ItemIcon id={isGenRecipe(r.recipe) ? def.b : main} size={18} />{planRecipeName(r.recipe)}</>}
                            {def.alt && <span className="tag">ALT</span>}{isGenRecipe(r.recipe) && <small className="muted"> · +{fmt(def.out[0][1] * r.machines)} MW</small>}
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
                  const list = nodeUse(it, v);
                  if (list) return <NodeResult key={it} item={it} amount={v} list={list} have={nodeSupply(mineSet!.nodes, mineSet!.o)[it] || 0} />;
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

/** Platzsparend bauen: passt es, und wenn nicht, was würde reichen? */
function SpaceResult({ info, grow, pack, setPack }: { info: PackInfo; grow: PackArea | null; pack: PackInput; setPack(p: Partial<PackInput>): void }) {
  const fill = (s: string, v: Record<string, string | number>) => Object.entries(v).reduce((a, [k, x]) => a.replace(`{${k}}`, String(x)), s);
  const F = (m: number) => Math.ceil(m / FOUNDATION);
  if (info.fits) return (
    <div className="pack-res good"><Icon name="check" size={16} /><span>{info.floors === 1 ? t('packFits1') : fill(t('packFits'), { n: info.floors, h: (info.levels.length > 5 ? [...info.levels.slice(0, 3), '…', info.levels[info.levels.length - 1]] : info.levels).map((x) => (typeof x === 'number' ? fmt(x) : x)).join(', ') })} {fill(t('packTall'), { h: info.height })}</span></div>
  );
  const big = info.tooBig;
  return (
    <div className="pack-res bad">
      <span>{big ? fill(t('packBig'), { b: buildingName(big.building), w: F(big.w), l: F(big.l) }) : fill(t('packNo'), { w: pack.w, l: pack.l, n: info.floors, m: pack.floors })}</span>
      <div className="btnrow">
        {!big && info.floors <= 50 && <button onClick={() => setPack({ floors: info.floors })}>{fill(t('packTakeFloors'), { n: info.floors })}</button>}
        {grow && <button onClick={() => setPack({ w: F(grow.w), l: F(grow.l) })}>{fill(t('packTakeArea'), { w: F(grow.w), l: F(grow.l) })}</button>}
      </div>
    </div>
  );
}

/** Von Hand gewählte Rezepte mit Zurücknehmen; bleibt auch sichtbar, wenn der Plan damit nicht aufgeht */
function ChosenRecipes({ chosen, plan, change }: { chosen: Record<string, string>; plan: PlanResult | null; change(c: Record<string, string>): void }) {
  const list = Object.entries(chosen);
  if (!list.length) return null;
  return (
    <div className="chosen-recipes">
      <small className="muted">{t('recipesChanged')}</small>
      {list.map(([item, id]) => {
        const idle = !!plan?.ok && !plan.recipes.some((r) => r.recipe === id);
        return (
          <span key={item} className={'chip' + (idle ? ' muted' : '')}>
            <ItemIcon id={item} size={16} />{recipeName(id)}{idle && ` (${t('recipeIdle')})`}
            <button className="x" title={t('recipeAuto')} aria-label={`${t('recipeAuto')}: ${itemName(item)}`} onClick={() => change(Object.fromEntries(list.filter(([it]) => it !== item)))}>×</button>
          </span>
        );
      })}
      {list.length > 1 && <button className="link" onClick={() => change({})}>{t('recipesReset')}</button>}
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
          {kind === 'target' && r.item && (
            <span className="seg small mode" title={t('maxModeHint')}>
              <button className={r.max ? '' : 'on'} onClick={() => set(i, { max: false, rate: !r.max ? r.rate : isPowerItem(r.item) ? genRecipe(genRecipeFor(r.item))?.out[0][1] ?? 60 : 60 })}>{t('fixedAmount')}</button>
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

/** Vorhandene Vorkommen eingeben: Rohstoff, Reinheit und Anzahl; darunter, was sie fördern */
function NodeRows({ rows, setRows, o }: { rows: ResourceNodes[]; setRows(r: ResourceNodes[]): void; o: NodeOptions }) {
  const set = (i: number, p: Partial<ResourceNodes>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const opts = nodeOptions(o.ms);
  return (
    <div className="rows node-rows">
      {!rows.length && <div className="muted small">{t('nodesIntro')}</div>}
      {rows.map((n, i) => {
        const y = n.item ? nodeYield(n.item, n.purity, o) : null;
        return (
          <div key={i} className="row-wrap">
            <div className="row">
              <NumberField value={n.count} min={1} max={100} onCommit={(v) => set(i, { count: Math.max(1, Math.round(v)) })} suffix="×" />
              <Picker value={n.item} options={opts} placeholder={t('nodePick')} onChange={(item) => set(i, { item })} />
              <select value={n.purity} aria-label={t('purity')} onChange={(e) => set(i, { purity: e.target.value as Purity })}>
                {(['impure', 'normal', 'pure'] as const).map((k) => <option key={k} value={k}>{t(k)}</option>)}
              </select>
              <button className="x" onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>
            </div>
            {y?.building && (
              <div className="muted small from">
                {buildingName(y.building)} · {fmt(y.rate)}/min{n.count > 1 && <> {t('eachNode')} = <b>{fmt(y.rate * n.count)}/min</b></>}
                {y.rate < y.full - 1e-6 && <span className="warnc"> · {t('beltLimits').replace('{t}', String(isFluid(n.item) ? o.pipeMax : o.beltMax))}</span>}
              </div>
            )}
          </div>
        );
      })}
      <button className="link" onClick={() => setRows([...rows, { item: '', purity: 'normal', count: 1 }])}>{t('addNode')}</button>
    </div>
  );
}

/** Ergebnis: ein Rohstoff aus angegebenen Vorkommen, je Reinheit und Taktrate zusammengefasst */
function NodeResult({ item, amount, list, have }: { item: string; amount: number; list: NodeUse[]; have: number }) {
  const groups = new Map<string, { u: NodeUse; n: number }>();
  for (const u of list) {
    const k = `${u.purity}|${u.clock.toFixed(4)}|${!!u.extra}`;
    const g = groups.get(k);
    if (g) g.n++; else groups.set(k, { u, n: 1 });
  }
  const left = have - amount;
  return (
    <div className="rate">
      <ItemIcon id={item} />
      <span>{itemName(item)}
        {[...groups.values()].map(({ u, n }, i) => (
          <small key={i} className={'range ' + (u.extra ? 'warnc' : 'muted')}>{n}× {buildingName(u.building)} ({t(u.purity)}) @ {fmt(u.clock * 100)}% · {fmt(u.rate)}/min {t('perMachine')}{u.extra ? ` · ${t('nodeMissing')}` : ''}</small>
        ))}
        {left > 0.01 && <small className="range muted">{fmt(left)}/min {t('leftOver')}</small>}
      </span>
      <b>{fmt(amount)}</b>
    </div>
  );
}

/** Produktvorschläge aus den Vorkommen, das wertvollste zuerst */
function Ideas({ list, pick }: { list: Suggestion[]; pick(item: string): void }) {
  const [all, setAll] = useState(false);
  if (!list.length) return <div className="warn">{t('suggestNone')}</div>;
  return (
    <div className="ideas">
      <h4>{t('suggestTitle')}</h4>
      <div className="muted small">{t('suggestHint')}</div>
      {(all ? list : list.slice(0, 12)).map((s) => (
        <button key={s.item} className="idea" onClick={() => pick(s.item)}>
          <ItemIcon id={s.item} size={22} /><span className="grow">{itemName(s.item)}</span>
          <b>{fmt(s.rate)}/min</b><small className="muted">{fmt(s.points, 0)} {t('points')}</small>
        </button>
      ))}
      {!all && list.length > 12 && <button className="link" onClick={() => setAll(true)}>{t('showAll').replace('{n}', String(list.length))}</button>}
    </div>
  );
}

/** Ergebnis beim Maximieren: Höchstmenge, was sie begrenzt, und Menge zum Anpassen mit Mehr-/Minderbedarf */
function MaxBox({ res, adj, maxRate, adjRate, item, avail, setAdjust, others, clock }: {
  clock: number; res: PlanResult; adj: PlanResult | null; maxRate: number; adjRate: number | null; item: string;
  avail: Avail[]; setAdjust(v: number | null): void; others: { item: string; w: number }[];
}) {
  const cur = adjRate ?? maxRate;
  const nice = niceDown(maxRate);
  const world = (res.limitedBy || []).filter((l) => l.kind === 'world');
  const byNode = (res.limitedBy || []).filter((l) => l.kind === 'node');
  const unused = avail.filter((a) => a.node && a.rate - usedOf(res, a) > 0.01);
  const unit = unitOf(item);
  const byInput = (res.limitedBy || []).filter((l) => l.kind === 'input');
  const p = adj?.ok ? adj : res;
  // Differenzen gegenüber dem Maximum: Inputs (gegen die vorhandene Menge) und Rohstoffe
  const raws = [...new Set([...Object.keys(res.mined), ...Object.keys(p.mined)])].filter((it) => !avail.some((a) => a.node && a.item === it));
  const sign = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±') + fmt(Math.abs(v));
  return (
    <div className="maxbox">
      <div className="maxbox-head">
        <small>{t('maxResult')}</small>
        <b>{fmt(maxRate, 3)}{unit}</b> <span>{targetName(item)}</span>
        {others.map((o) => <span key={o.item} className="muted"> + {fmt(maxRate * o.w, 3)}{unitOf(o.item)} {targetName(o.item)}</span>)}
      </div>
      {byInput.length > 0 && <div className="small">{t('limitedBy')}: {byInput.map((l) => itemName(l.item)).join(', ')}</div>}
      {byNode.length > 0 && <div className="small">{t('limitedNodes')}: {byNode.map((l) => itemName(l.item)).join(', ')}</div>}
      {unused.length > 0 && <div className="small muted">{t('unusedNodes')}: {unused.map((a) => `${itemName(a.item)} (${fmt(a.rate - usedOf(res, a))}/min)`).join(', ')}</div>}
      {world.length > 0 && <div className="warn small">{t('limitedWorld')}: {world.map((l) => itemName(l.item)).join(', ')}</div>}
      <div className="row adj">
        <label>{t('adjustRate')}</label>
        <NumberField value={+cur.toFixed(4)} min={0.0001} onCommit={(v) => setAdjust(v)} suffix={unit.trim()} />
        {nice > 0 && Math.abs(nice - cur) > 1e-6 && <button onClick={() => setAdjust(nice)} title={t('roundDownHint')}>↓ {fmt(nice)}</button>}
        {adjRate !== null && <button onClick={() => setAdjust(null)}>↺ max</button>}
      </div>
      <RatioHint res={res} maxRate={maxRate} cur={cur} clock={clock} avail={avail} unit={unit} setAdjust={setAdjust} />
      {adj && !adj.ok && <div className="warn">{adj.message}</div>}
      {adj?.ok && (
        <table className="tbl delta">
          <thead><tr><th>{t('item')}</th><th className="num">{t('needed')}</th><th className="num">{t('vsMax')}</th><th className="num">{t('available')}</th></tr></thead>
          <tbody>
            {avail.map((x) => {
              const used = usedOf(adj, x), extra = extraOf(adj, x);
              const left = x.rate - used;
              return (
                <tr key={(x.node ? 'n' : 'i') + x.item}>
                  <td><ItemIcon id={x.item} /> {itemName(x.item)}{x.node && <small className="muted"> ({t('node')})</small>}</td>
                  <td className="num">{fmt(used)}</td>
                  <td className="num">{sign(used - usedOf(res, x))}</td>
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
function RatioHint({ res, maxRate, cur, clock, avail, unit, setAdjust }: {
  res: PlanResult; maxRate: number; cur: number; clock: number; avail: Avail[]; unit: string; setAdjust(v: number | null): void;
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
  const need = (R: number) => avail.filter((x) => usedOf(res, x) > 1e-6).map((x) => ({ item: x.item, v: (usedOf(res, x) / maxRate) * R, have: x.rate }));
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
          {better.map((p) => <button key={p.rate} onClick={() => setAdjust(p.rate)} title={`${p.machines} ${t('machines')} · ${needTxt(p.rate)}`}>{fmt(p.rate, 3)}{unit} · {pct(p.util)}</button>)}
        </div>
      )}
      {info.above && info.above.util > now.util + 1e-4 && (
        <div className="ratio-chips">
          <small className="muted">{t('withMoreInput')}:</small>
          <button onClick={() => setAdjust(info.above!.rate)} title={`${info.above.machines} ${t('machines')}`}>{fmt(info.above.rate, 3)}{unit} · {pct(info.above.util)}</button>
          <small className="muted">{need(info.above.rate).map((x) => `${itemName(x.item)} +${fmt(Math.max(0, x.v - x.have))}`).join(', ')}</small>
        </div>
      )}
      <div className="small">
        {info.perfect !== undefined
          ? <>{t('perfectAt')} <button className="link" onClick={() => setAdjust(info.perfect!)}><b>{fmt(info.perfect, 3)}{unit}</b></button> {t('andMultiples')} <span className="muted">({t('needs')} {needTxt(info.perfect)})</span></>
          : <span className="muted">{t('perfectNever')}</span>}
      </div>
      {open && <div className="muted small ratio-expl">{t('ratioExplain')}</div>}
    </div>
  );
}
