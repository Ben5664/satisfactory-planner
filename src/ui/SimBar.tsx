import { useEffect, useReducer } from 'react';
import { useUI } from '../state/ui';
import { liveRun, LIVE_SPEEDS } from '../state/liveRun';
import { t, liveText, fmtDuration } from '../i18n';
import { fmt, itemName } from '../game/data';
import type { Buffer, LiveState } from '../game/live';
import { factoryResult, type SimResult } from '../game/calc';
import { doc } from '../model/doc';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { canvasRef } from './CanvasPane';

/** Rendert neu, solange die Simulation läuft (Uhr, Zähler, Puffer). */
function useLiveTick() {
  const live = useUI((s) => s.live);
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    if (live === 'off') return;
    force();
    const h = window.setInterval(force, 250);
    return () => clearInterval(h);
  }, [live]);
  return live;
}

/** Werte für den Inspektor: im Zeitablauf der gemessene Stand, sonst der Dauerzustand */
export function useShownResult(factoryId: string): SimResult {
  const live = useLiveTick();
  return (live !== 'off' && liveRun.snap) || factoryResult(doc, factoryId);
}

const clock = (sec: number) => {
  const s = Math.floor(sec), p = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
};

/** Steuerung der laufenden Simulation über dem Plan: Pause, Neustart, Beenden, Geschwindigkeit, Zustand der Gebäude */
export function SimBar() {
  const live = useLiveTick();
  const speed = useUI((s) => s.liveSpeed);
  const sim = liveRun.sim;
  if (live === 'off' || !sim) return null;
  const set = useUI.getState().set;
  const c = sim.counts(), st = sim.stores();
  const show = (ids: string[]) => { useUI.getState().select(ids); canvasRef.current?.fit(new Set(ids)); };
  const slow = live === 'run' && liveRun.actual > 0 && liveRun.actual < speed * 0.8;
  const states: [LiveState, string][] = [['run', t('simRunning')], ['wait', t('simWaiting')], ['full', t('simFull')], ['off', t('simOff')]];
  return (
    <div className="sim-bar" role="toolbar" aria-label={t('simulation')}>
      {live === 'run'
        ? <button onClick={() => set({ live: 'pause' })}><Icon name="pause" /> {t('simPause')}</button>
        : <button className="on" onClick={() => set({ live: 'run' })}><Icon name="play" /> {t('simResume')}</button>}
      <button title={t('simRestartHint')} onClick={() => liveRun.start()}><Icon name="restart" /> {t('simRestart')}</button>
      <button className="danger" onClick={() => liveRun.stop()}><Icon name="stop" /> {t('simStop')}</button>
      <div className="seg small" title={t('simSpeed')}>
        {LIVE_SPEEDS.map((v) => <button key={v} className={speed === v ? 'on' : ''} onClick={() => set({ liveSpeed: v })}>{v}×</button>)}
      </div>
      <span className="sim-time" title={t('simTimeHint')}>{clock(sim.time)}{slow && <small title={t('simSlowHint')}> ≈{fmt(liveRun.actual, 0)}×</small>}</span>
      <span className="sim-counts">
        {states.map(([k, label]) => c[k].length > 0 && (
          <button key={k} className={'sim-count ' + k} title={t('selectLine')} onClick={() => show(c[k])}><i /> <b>{c[k].length}</b> {label}</button>
        ))}
        {st.all.length > 0 && (
          <button className={'sim-count' + (st.full.length ? ' full' : '')} title={t('simStoresHint')} onClick={() => show(st.full.length ? st.full : st.all)}><i /> <b>{st.full.length}/{st.all.length}</b> {t('simStoresFull')}</button>
        )}
      </span>
    </div>
  );
}

function Buffers({ title, list }: { title: string; list: Buffer[] }) {
  if (!list.length) return null;
  return (
    <>
      <label>{title}</label>
      {list.map((b) => (
        <div key={b.item} className="sim-buf">
          <ItemIcon id={b.item} /><span>{itemName(b.item)}</span><b>{fmt(b.amount, 0)} / {fmt(b.cap, 0)}</b>
          <i style={{ width: `${Math.min(100, (b.amount / b.cap) * 100)}%` }} />
        </div>
      ))}
    </>
  );
}

/** Inspektor: Stand des ausgewählten Gebäudes in der laufenden Simulation */
export function LiveNodeInfo({ id }: { id: string }) {
  const live = useLiveTick();
  const l = live === 'off' ? undefined : liveRun.sim?.nodeLive(id);
  if (!l) return null;
  const active = l.state !== 'off' || l.in.length > 0;
  if (!active && !l.store.length && !l.got && l.fill === undefined) return null;
  return (
    <div className="field sim-info">
      <h4>{t('simulation')}</h4>
      {active && <div className={'sim-state ' + l.state}><i /> {liveText(l.state, l.why)}</div>}
      <Buffers title={t('simInBuf')} list={l.in} />
      <Buffers title={t('simOutBuf')} list={l.out} />
      {l.fill !== undefined && (l.store.length ? <Buffers title={t('simStored')} list={l.store} /> : <div className="muted small">{t('simEmpty')}</div>)}
      {l.full && <div className="sim-state full"><i /> {t('simStoreFull')}</div>}
      {l.fullIn !== undefined && <div className="small">{t('simFullIn')}: <b>{fmtDuration(l.fullIn, fmt)}</b></div>}
      {l.got > 0 && <div className="small">{t('simGot')}: <b>{fmt(l.got, 0)}</b></div>}
    </div>
  );
}
