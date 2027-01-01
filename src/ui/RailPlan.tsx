import { useEffect, useReducer, useRef, useState } from 'react';
import { askConfirm } from '../state/ask';
import { doc } from '../model/doc';
import type { FactoryEntity, RouteEntity, RouteGood } from '../model/types';
import { RailCanvas } from '../canvas/railView';
import { RAIL_SPEEDS, addStation, changeSignal, clearSignals, clearTrack, deleteRailSel, fmtDist, moveFactory, planSignals, planTrack, railRun, rotateFactory, useRail, type RailTab, type RailTool } from '../state/rail';
import { MAX_PIECE, MIN_RADIUS } from '../game/rail/geo';
import { railWorld, trainLength, type RailWorld, type RouteRun } from '../game/rail/net';
import { checkRails, type RailIssue } from '../game/rail/signals';
import { estimateTrip, trainNeed, type SimTrain, type TrainState } from '../game/rail/sim';
import { worldFlow, type RouteFlow } from '../game/calc';
import { VEHICLES, fmtTrip, isLiquid } from '../game/transport';
import { fmt, itemName } from '../game/data';
import { t, type TKey } from '../i18n';
import { useUI } from '../state/ui';
import { useDocRev } from './hooks';
import { tk, useMobile } from './useMobile';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { Picker } from './Picker';
import { itemOptions } from './options';
import { NumberField } from './Inspector';
import { RouteEditor, newRoute, stationName } from './Routes';

/**
 * Streckenplan: Gleise zwischen den Bahnhöfen der Fabriken, Block- und Pfadsignale, fahrende Züge.
 * Strecke und Signale lassen sich automatisch planen oder von Hand zeichnen.
 */

export const railRef: { current: RailCanvas | null } = { current: null };

const TOOLS: [RailTool, string, TKey, TKey][] = [
  ['select', 'hand', 'rlSelect', 'rlSelectHint'], ['track', 'track', 'rlTrack', 'rlTrackHint'], ['block', 'sigBlock', 'rlBlock', 'rlBlockHint'], ['path', 'sigPath', 'rlPath', 'rlPathHint'], ['erase', 'trash', 'rlErase', 'rlEraseHint'],
];

export function RailPlan() {
  useDocRev();
  const el = useRef<HTMLCanvasElement>(null);
  const { tool, bg, blocks, live, set } = useRail();
  const mobile = useMobile(), ro = doc.readOnly, w = railWorld(doc);
  useEffect(() => { const c = new RailCanvas(el.current!); railRef.current = c; return () => { c.destroy(); railRef.current = null; }; }, []);
  const hint = TOOLS.find((x) => x[0] === tool)![3];
  return (
    <div className="rplan">
      <div className="canvas-wrap">
        <canvas ref={el} tabIndex={0} aria-label={t('rail')} />
        <div className="rl-top">
          <div className="rl-tools">
            {!mobile && !ro && live === 'off' && (
              <div className="seg rl-seg">
                {TOOLS.map(([k, icon, label, h]) => <button key={k} className={tool === k ? 'on' : ''} title={t(h)} aria-label={t(label)} aria-pressed={tool === k} onClick={() => set({ tool: k, msg: null })}><Icon name={icon} /><span>{t(label)}</span></button>)}
              </div>
            )}
            <div className="seg small" title={t('rlBgHint')}>
              {(['map', 'grid'] as const).map((b) => <button key={b} className={bg === b ? 'on' : ''} onClick={() => set({ bg: b })}>{t(b === 'map' ? 'rlMap' : 'rlGrid')}</button>)}
            </div>
            <button aria-label={t('mFit')} onClick={() => railRef.current?.fit()} title="F"><Icon name="fit" /><span className="rl-lbl">{t('fit').replace(' (F)', '')}</span></button>
            <button className={blocks ? 'on' : ''} aria-label={t('rlBlocks')} aria-pressed={blocks} title={t('rlBlocksHint')} onClick={() => set({ blocks: !blocks })}><Icon name="layers" /><span className="rl-lbl">{t('rlBlocks')}</span></button>
            {!mobile && !ro && <button title={t('undo')} aria-label={t('undo')} onClick={() => doc.undo()}><Icon name="undo" /></button>}
            {!mobile && !ro && <button title={t('redo')} aria-label={t('redo')} onClick={() => doc.redo()}><Icon name="redo" /></button>}
            {!mobile && live === 'off' && <button className="sim-start" disabled={!w.runs.some((r) => r.ok && r.route.count > 0)} title={t('rlSimHint')} onClick={() => railRun.start()}><Icon name="play" /> {t('simStart')}</button>}
          </div>
          <TrainBar />
          <Message />
        </div>
        {!w.halts.size && (
          <div className="canvas-empty rl-empty">
            <p>{t('rlEmpty')}</p>
            {!ro && <button className="primary" onClick={() => { const c = railRef.current!.center(); addStation(c.x, c.y); railRef.current!.near(c.x, c.y); }}>＋ {t('rlAddStation')}</button>}
          </div>
        )}
        {!mobile && <div className={'canvas-hint' + (bg === 'map' ? ' on-map' : '')}>{t(hint)}</div>}
      </div>
      {!mobile && <RailPanel />}
    </div>
  );
}

function Message() {
  const msg = useRail((s) => s.msg), set = useRail((s) => s.set);
  return msg ? <div className={'rl-msg' + (msg.bad ? ' bad' : '')} role="status"><span>{msg.text}</span><button className="icon" aria-label={t('close')} onClick={() => set({ msg: null })}><Icon name="close" /></button></div> : null;
}

/** Rendert neu, solange Züge fahren */
export function useTrainTick() {
  const live = useRail((s) => s.live), [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { if (live === 'off') return; const h = window.setInterval(force, 300); return () => clearInterval(h); }, [live]);
  return live;
}

export const TRAIN_STATE: Record<TrainState, TKey> = { run: 'rlRun', dock: 'rlDock', signal: 'rlWait', enter: 'rlEnter', crash: 'rlCrash' };
const clock = (sec: number) => { const s = Math.floor(sec), p = (n: number) => String(n).padStart(2, '0'); return `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; };

function TrainBar() {
  const live = useTrainTick(), speed = useRail((s) => s.speed), set = useRail((s) => s.set), sim = railRun.sim, mobile = useMobile();
  if (live === 'off') return null;
  const n = (st: TrainState) => sim?.trains.filter((x) => x.state === st).length || 0;
  return (
    <>
      <div className="sim-bar rl-sim" role="toolbar" aria-label={t('simulation')}>
        {!mobile && <>{live === 'run' ? <button onClick={() => set({ live: 'pause' })}><Icon name="pause" /> {t('simPause')}</button> : <button className="on" onClick={() => set({ live: 'run' })}><Icon name="play" /> {t('simResume')}</button>}
        <button onClick={() => railRun.start()}><Icon name="restart" /> {t('simRestart')}</button>
        <button onClick={() => railRun.stop()}><Icon name="stop" /> {t('simStop')}</button>
        <div className="seg small" title={t('simSpeed')}>{RAIL_SPEEDS.map((v) => <button key={v} className={speed === v ? 'on' : ''} onClick={() => set({ speed: v })}>{v}×</button>)}</div></>}
        <span className="sim-time" title={t('simTimeHint')}>{clock(sim?.time || 0)}</span>
        <span className="sim-counts">
          {([['run', 'run'], ['dock', 'run'], ['signal', 'full'], ['enter', 'wait'], ['crash', 'off']] as const).map(([st, cls]) => n(st) > 0 && <span key={st} className={'sim-count ' + cls}><i /><b>{n(st)}</b> {t(TRAIN_STATE[st])}</span>)}
        </span>
      </div>
      {!!sim?.crashes.length && <div className="rl-msg bad"><span>{t('rlCrashMsg')}</span></div>}
      {sim?.deadlock && !sim.crashes.length && <div className="rl-msg bad"><span>{t('rlDeadlock')}</span></div>}
    </>
  );
}

/* ───────────── Seitenleiste ───────────── */

/** Welcher Abschnitt gerade gilt: „Auswahl“ und „Unterwegs“ gibt es nur, solange etwas ausgewählt ist oder Züge fahren */
export function useRailTab(): [RailTab, RailTab[]] {
  const { tab, sel, live } = useRail();
  const tabs: RailTab[] = [...(sel && sel.k !== 'train' ? ['sel' as const] : []), ...(live !== 'off' ? ['live' as const] : doc.readOnly ? [] : ['auto' as const]), 'net', 'trains'];
  return [tabs.includes(tab) ? tab : tabs.find((x) => x !== 'sel')!, tabs];
}

/** Am Handy das Blatt schließen, damit das Ergebnis zu sehen ist; `then` läuft, wenn die Fläche frei ist */
function toCanvas(then?: () => void) {
  if (useUI.getState().sheet === 'rail') useUI.getState().set({ sheet: null });
  if (then) requestAnimationFrame(() => requestAnimationFrame(then));
}

export function RailPanel() {
  useDocRev();
  // Am Handy zeigt das Blatt je einen Abschnitt, umgeschaltet über die Reiter in seinem Kopf
  const mobile = useMobile(), [tab] = useRailTab(), show = (x: RailTab) => !mobile || tab === x;
  const { opt, setOpt, sel, live } = useRail(), ro = doc.readOnly, w = railWorld(doc);
  const issues = checkRails(w.net, w.runs);
  const built = w.net.rails.filter((r) => !r.station), len = built.reduce((l, r) => l + r.len, 0);
  const sig = [...doc.rsignals.values()], trains = w.runs.length;
  const confirmReplace = async () => !built.length || opt.keep || askConfirm(t('rlReplace'), t('rlPlanTrack'));
  return (
    <aside className="inspector gplan-routes rl-panel">
      {live !== 'off' && show('live') && <LiveTrains />}
      {sel && sel.k !== 'train' && show('sel') && <Selected w={w} />}
      {!ro && live === 'off' && show('auto') && (
        <section>
          <h3>{t('rlAuto')}</h3>
          <p className="muted small">{t(trains ? 'rlAutoRoutes' : w.halts.size < 2 ? 'rlAutoFew' : 'rlAutoAll').replace('{n}', String(w.halts.size))}</p>
          <div className="field"><label>{t('rlMode')}</label>
            <div className="seg">{(['ring', 'direct'] as const).map((m) => <button key={m} className={opt.mode === m ? 'on' : ''} onClick={() => setOpt({ mode: m })}>{t(m === 'ring' ? 'rlRing' : 'rlDirect')}</button>)}</div>
            <div className="muted small">{t(opt.mode === 'ring' ? 'rlRingHint' : 'rlDirectHint')}</div>
          </div>
          <div className="grid2">
            <div className="field"><label>{t('rlRadius')}</label><NumberField value={opt.radius} min={MIN_RADIUS + 3} max={300} step={8} suffix="m" onCommit={(v) => setOpt({ radius: v })} /></div>
            <div className="field"><label title={t('rlSpacingHint')}>{t('rlSpacing')}</label><NumberField value={opt.spacing} min={50} max={2000} step={50} suffix="m" onCommit={(v) => setOpt({ spacing: v })} /></div>
          </div>
          {opt.mode === 'ring' && (
            <div className="field"><label title={t('rlBypassHint')}>{t('rlBypass')}</label>
              <select value={opt.bypass} title={t('rlBypassHint')} onChange={(e) => setOpt({ bypass: e.target.value as 'auto' })}>
                <option value="auto">{t('rlBypassAuto')}</option><option value="on">{t('rlBypassOn')}</option><option value="off">{t('rlBypassOff')}</option>
              </select>
            </div>
          )}
          <label className="check"><input type="checkbox" checked={opt.signals} onChange={(e) => setOpt({ signals: e.target.checked })} /> {t('rlWithSignals')}</label>
          {!!built.length && <label className="check"><input type="checkbox" checked={opt.keep} onChange={(e) => setOpt({ keep: e.target.checked, ...(e.target.checked ? { mode: 'direct' as const } : {}) })} /> {t('rlKeep')}</label>}
          <div className="btnrow">
            <button className="primary" disabled={w.halts.size < 2} onClick={async () => { if (await confirmReplace()) { planTrack(); toCanvas(() => railRef.current?.fit()); } }}>{t('rlPlanTrack')}</button>
            <button disabled={!built.length} title={t('rlPlanSignalsHint')} onClick={() => { planSignals(); toCanvas(); }}><Icon name="sigPath" /> {t('rlPlanSignals')}</button>
          </div>
        </section>
      )}
      {show('net') && <section>
        <h3>{t('rlNet')}</h3>
        <div className="kpis">
          <div><small>{t('rlLength')}</small><b>{fmtDist(len)}</b></div>
          <div><small>{t('rlStations')}</small><b>{w.halts.size}</b></div>
          <div><small>{t('rlBlockSig')}</small><b>{sig.filter((s) => s.kind === 'block').length}</b></div>
          <div><small>{t('rlPathSig')}</small><b>{sig.filter((s) => s.kind === 'path').length}</b></div>
        </div>
        {built.length > 0 && (issues.length ? <div className="rl-issues">{issues.slice(0, 12).map((i, k) => <button key={k} className={'issue' + (i.err ? '' : ' warn')} onClick={() => i.at && railRef.current?.focus(i.at.x, i.at.y)}>{railIssueText(i, w)}</button>)}{issues.length > 12 && <div className="muted small">+{issues.length - 12}</div>}</div>
          : <div className="muted small">✓ {t(trains ? 'rlAllGood' : 'rlGoodNoRoutes')}</div>)}
        {!ro && (
          <div className="btnrow">
            <button onClick={() => { const c = railRef.current!.center(); addStation(c.x, c.y); railRef.current!.near(c.x, c.y); }} title={t('rlAddStationHint')}>＋ {t('rlAddStation')}</button>
            {!!sig.length && <button onClick={clearSignals}>{t('rlClearSignals')}</button>}
            {!!built.length && <button className="danger" onClick={async () => { if (await askConfirm(t('rlClearConfirm'), t('rlClear'))) clearTrack(); }}>{t('rlClear')}</button>}
          </div>
        )}
      </section>}
      {show('trains') && <TrainRoutes w={w} />}
    </aside>
  );
}

function railIssueText(i: RailIssue, w: RailWorld): string {
  const st = (id?: string) => { const h = id ? w.halts.get(id) : undefined; return h ? `${doc.get<FactoryEntity>(h.factoryId)?.name} · ${stationName(h.node)}` : '?'; };
  return t(`rlI_${i.kind}` as TKey).replace('{name}', i.name || '').replace('{a}', st(i.a)).replace('{b}', st(i.b)).replace('{n}', i.n !== undefined ? fmt(i.n, 0) : '');
}

function Selected({ w }: { w: RailWorld }) {
  const { sel, set } = useRail(), ro = doc.readOnly;
  if (!sel) return null;
  const close = <button className="icon" aria-label={t('close')} onClick={() => set({ sel: null })}><Icon name="close" /></button>;
  const del = !ro && <div className="btnrow"><button className="danger" onClick={deleteRailSel}><Icon name="trash" /> {t('delete')}</button></div>;
  if (sel.k === 'factory') {
    const p = w.placed.get(sel.id);
    if (!p) return null;
    return (
      <section>
        <header className="ov-head"><h3>{p.f.name}</h3>{close}</header>
        <div className="grid2">
          <div className="field"><label title={t('rlCoordHint')}>X</label><NumberField disabled={ro} value={p.x} suffix="m" onCommit={(v) => moveFactory(p.f.id, v, p.y)} /></div>
          <div className="field"><label title={t('rlCoordHint')}>Y</label><NumberField disabled={ro} value={p.y} suffix="m" onCommit={(v) => moveFactory(p.f.id, p.x, v)} /></div>
        </div>
        <div className="muted small">{t('rlCoordHint')}</div>
        <div className="btnrow">
          {!ro && <button onClick={() => rotateFactory(p.f.id)}><Icon name="restart" /> {tk('rlRotate')}</button>}
          <button onClick={() => { const ui = useUI.getState(); ui.setFactory(p.f.id); ui.setView('plan'); }}>↗ {t('openFactory')}</button>
        </div>
      </section>
    );
  }
  if (sel.k === 'signal') {
    const s = doc.rsignals.get(sel.id);
    if (!s) return null;
    const change = (p: Parameters<typeof changeSignal>[1]) => changeSignal(s.id, p);
    return (
      <section>
        <header className="ov-head"><h3>{t(s.kind === 'block' ? 'rlBlock' : 'rlPath')}</h3>{close}</header>
        <div className="seg">{(['block', 'path'] as const).map((k) => <button key={k} disabled={ro} className={s.kind === k ? 'on' : ''} onClick={() => change({ kind: k })}>{t(k === 'block' ? 'rlBlock' : 'rlPath')}</button>)}</div>
        <p className="muted small">{t(s.kind === 'block' ? 'rlBlockWhat' : 'rlPathWhat')}</p>
        {!ro && <div className="btnrow"><button onClick={() => change({ dir: -s.dir as 1 | -1 })}><Icon name="redo" /> {t('rlFlip')}</button><button className="danger" onClick={deleteRailSel}><Icon name="trash" /> {t('delete')}</button></div>}
      </section>
    );
  }
  if (sel.k === 'rail') {
    const r = w.net.rails[w.net.railOf.get(sel.id) ?? -1];
    if (!r) return null;
    return (
      <section>
        <header className="ov-head"><h3>{t('rlTrack')}</h3>{close}</header>
        <div className="kpis">
          <div><small>{t('rlLength')}</small><b>{fmtDist(r.len)}</b></div>
          <div><small>{t('rlRadius')}</small><b className={r.r < MIN_RADIUS ? 'bad' : ''}>{r.r > 5000 ? t('rlStraight') : `${fmt(r.r, 0)} m`}</b></div>
        </div>
        {r.len > MAX_PIECE && <div className="muted small">{t('rlPieces').replace('{n}', String(Math.ceil(r.len / MAX_PIECE)))}</div>}
        {del}
      </section>
    );
  }
  return <section><header className="ov-head"><h3>{t('rlJoint')}</h3>{close}</header><p className="muted small">{t('rlJointHint')}</p>{del}</section>;
}

/* ───────────── Zugrouten und Güter ───────────── */

function TrainRoutes({ w }: { w: RailWorld }) {
  const routeId = useUI((s) => s.routeId), setUI = useUI((s) => s.set), ro = doc.readOnly;
  const routes = doc.routes().filter((r) => r.vehicle === 'train'), r = routes.find((x) => x.id === routeId), wf = worldFlow(doc);
  return (
    <section>
      <header className="ov-head"><h3>{t('rlTrains')}</h3>{!ro && <button onClick={() => setUI({ routeId: newRoute('train').id })}>＋ {t('newRoute')}</button>}</header>
      {!routes.length && <div className="muted small">{t('rlNoRoutes')}</div>}
      <ul className="list compact">
        {routes.map((x) => {
          const run = w.runs.find((q) => q.route.id === x.id)!;
          return (
            <li key={x.id} className={x.id === routeId ? 'on' : ''} onClick={() => setUI({ routeId: x.id === routeId ? null : x.id })}>
              <i className="dot" style={{ background: x.color }} /><span className="grow"><ItemIcon id={VEHICLES.train.img} size={16} />{x.name}</span>
              <small className={run.ok ? 'muted' : 'bad'}>{x.count}× · {run.ok ? fmtDist(run.legs.reduce((l, g) => l + w.net.length(g!), 0)) : t(run.stops.length < 2 ? 'rlFewStops' : 'rlNoWay')}</small>
            </li>
          );
        })}
      </ul>
      {r && <TripInfo key={'i' + r.id} r={r} run={w.runs.find((q) => q.route.id === r.id)!} w={w} rf={wf.routes.get(r.id)} />}
      {r && <Goods key={'g' + r.id} r={r} />}
      {r && <RouteEditor key={r.id} r={r} rf={wf.routes.get(r.id)} />}
    </section>
  );
}

/** Fahrzeit auf der geplanten Strecke und ob die Züge für die Güter reichen */
function TripInfo({ r, run, w, rf }: { r: RouteEntity; run: RouteRun; w: RailWorld; rf?: RouteFlow }) {
  const [trip, setTrip] = useState<number | null | undefined>(undefined);
  // Eine Runde durchrechnen dauert ein paar Millisekunden: nur, wenn sich am Plan etwas ändert
  useEffect(() => { const h = setTimeout(() => setTrip(estimateTrip(w.net, run)), 30); return () => clearTimeout(h); }, [w, run]);
  if (!run.ok) return null;
  const need = trip ? trainNeed(r, run, trip, rf) : null;
  return (
    <div className="rl-trip">
      <div className="kpis">
        <div><small>{t('rlTrip')}</small><b>{trip ? `${fmtTrip(trip)} min` : '…'}</b></div>
        <div><small>{t('utilization')}</small><b className={need && need.util > 1.005 ? 'bad' : ''}>{need ? (isFinite(need.util) ? `${fmt(need.util * 100, 0)} %` : t('rlNoCar')) : '…'}</b></div>
      </div>
      {need && need.util > 1.005 && isFinite(need.trains) && (
        <div className="fix"><span>{t('rlNeedTrains').replace('{n}', String(need.trains))}</span>{!doc.readOnly && <button onClick={() => doc.patch<RouteEntity>(r.id, { count: need.trains })}>{t('apply')}</button>}</div>
      )}
      {!!trip && Math.abs(trip - r.roundTrip) > 5 && !doc.readOnly && (
        <div className="fix"><span>{t('rlTripDiff').replace('{a}', fmtTrip(r.roundTrip))}</span><button onClick={() => doc.patch<RouteEntity>(r.id, { roundTrip: trip })}>{t('apply')}</button></div>
      )}
      <div className="muted small">{t('rlTripHint').replace('{n}', String(trainLength(r)))}</div>
    </div>
  );
}

/** Güter, die von Hand auf die Route eingetragen sind */
function Goods({ r }: { r: RouteEntity }) {
  const ro = doc.readOnly, goods = r.goods || [];
  const name = (i: number) => { const s = r.stops[i], n = s && doc.nodes(s.factoryId).get(s.node); return s ? `${i + 1}. ${doc.get<FactoryEntity>(s.factoryId)?.name || '?'}${n?.label ? ` · ${n.label}` : ''}` : '?'; };
  const put = (g: RouteGood[]) => doc.patch<RouteEntity>(r.id, { goods: g.length ? g : undefined });
  const edit = (i: number, p: Partial<RouteGood>) => put(goods.map((g, k) => (k === i ? { ...g, ...p } : g)));
  const sel = (i: number, k: 'from' | 'to') => <select disabled={ro} aria-label={t(k === 'from' ? 'load' : 'unload')} value={goods[i][k]} onChange={(e) => edit(i, { [k]: +e.target.value })}>{r.stops.map((_, s) => <option key={s} value={s} disabled={s === goods[i][k === 'from' ? 'to' : 'from']}>{name(s)}</option>)}</select>;
  return (
    <div className="rl-goods">
      <h4>{t('rlGoods')}</h4>
      <div className="muted small">{t('rlGoodsHint')}</div>
      {goods.map((g, i) => (
        <div key={i} className="rl-good">
          <div className="rl-good-top">
            <Picker value={g.item} options={itemOptions(true)} disabled={ro} onChange={(item) => edit(i, { item })} />
            <NumberField disabled={ro} value={g.rate} min={0} suffix={isLiquid(g.item) ? 'm³/min' : '/min'} onCommit={(rate) => edit(i, { rate })} />
            {!ro && <button className="icon" aria-label={t('delete')} onClick={() => put(goods.filter((_, k) => k !== i))}><Icon name="close" /></button>}
          </div>
          <label><span>⬆ {t('load')}</span>{sel(i, 'from')}</label>
          <label><span>⬇ {t('unload')}</span>{sel(i, 'to')}</label>
        </div>
      ))}
      {!ro && (r.stops.length > 1
        ? <Picker key={goods.length} value={undefined} options={itemOptions(true)} placeholder={'＋ ' + t('rlAddGood')} onChange={(item) => put([...goods, { item, rate: 60, from: 0, to: 1 }])} />
        : <div className="muted small">{t('routeNeedsStops')}</div>)}
    </div>
  );
}

/* ───────────── Züge während der Simulation ───────────── */

function LiveTrains() {
  useTrainTick();
  const { sel, set } = useRail(), sim = railRun.sim;
  if (!sim) return null;
  const cargo = (x: SimTrain) => Object.entries(x.cargo).filter(([, v]) => v >= 1).sort((a, b) => b[1] - a[1]);
  const stop = (x: SimTrain) => { const s = x.route.stops[x.loop.run.stopIdx[x.next]]; return doc.get<FactoryEntity>(s?.factoryId)?.name || '?'; };
  const delivered = [...sim.delivered].map(([id, g]) => ({ r: doc.get<RouteEntity>(id), g: Object.entries(g).filter(([, v]) => v >= 1) })).filter((x) => x.r && x.g.length);
  return (
    <section>
      <h3>{t('rlLive')}</h3>
      <div className="rl-trains">
        {sim.trains.map((x) => (
          <button key={x.id} className={'rl-train ' + x.state + (sel?.id === x.id ? ' on' : '')} onClick={() => { set({ sel: { k: 'train', id: x.id } }); if (x.state !== 'enter') { const p = sim.pose(x); railRef.current?.focus(p.x, p.y, 220); } }}>
            <span className="rl-train-h"><i className="dot" style={{ background: x.route.color }} /><b>{x.route.name} {x.no}</b><small>{t(TRAIN_STATE[x.state])}{x.state === 'run' && ` ${Math.round(x.v * 3.6)} km/h`}{x.state === 'signal' && ` ${Math.round(x.stuck)} s`}</small></span>
            <small className="muted">{x.state === 'dock' ? t('rlAt') : t('rlTo')} {stop(x)}{x.lap ? ` · ${t('rlLap')} ${fmtTrip(x.lap)}` : ''}</small>
            {cargo(x).length > 0 && <span className="rchips">{cargo(x).slice(0, 5).map(([it, v]) => <span key={it} className="rchip" title={itemName(it)}><ItemIcon id={it} />{fmt(v, 0)}</span>)}</span>}
          </button>
        ))}
      </div>
      {delivered.length > 0 && <><h4>{t('rlDelivered')}</h4>{delivered.map(({ r, g }) => <div key={r!.id} className="small"><i className="dot" style={{ background: r!.color }} />{r!.name} <span className="rchips">{g.map(([it, v]) => <span key={it} className="rchip" title={itemName(it)}><ItemIcon id={it} />{fmt(v, 0)} <small className="muted">({fmt((v / sim.time) * 60)}/min)</small></span>)}</span></div>)}</>}
    </section>
  );
}
