import { useEffect, useRef, type ReactNode } from 'react';
import { doc } from '../model/doc';
import { RAIL_SPEEDS, changeSignal, deleteRailSel, fmtDist, railRun, rotateFactory, useRail, type RailTab, type RailTool } from '../state/rail';
import { railWorld } from '../game/rail/net';
import { fmt } from '../game/data';
import { t, type TKey } from '../i18n';
import { useUI } from '../state/ui';
import { useDocRev } from './hooks';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { TRAIN_STATE, railRef, useRailTab, useTrainTick } from './RailPlan';

/** Streckenplan am Handy: Werkzeuge und Simulation unten in Daumenreichweite, darüber die Leiste zum Ausgewählten */

const TOOLS: [RailTool, string, TKey, TKey | null][] = [
  ['select', 'hand', 'rlSelect', null], ['track', 'track', 'rlTrack', 'rlmTrack'], ['block', 'sigBlock', 'rlBlock', 'rlmBlock'], ['path', 'sigPath', 'rlPath', 'rlmPath'], ['erase', 'trash', 'rlErase', 'rlmErase'],
];

export function openRail(tab?: RailTab) {
  if (tab) useRail.getState().set({ tab });
  useUI.getState().set({ sheet: 'rail' });
}
export function startTrains() {
  useUI.getState().set({ sheet: null });
  useRail.getState().set({ sel: null, tab: 'live' });
  railRun.start();
}

export function RailDock() {
  useDocRev();
  const { tool, live, speed, msg, set } = useRail(), sheet = useUI((s) => s.sheet), ro = doc.readOnly;
  // Erfolgsmeldungen räumen sich selbst weg, sie verdecken sonst die Karte
  useEffect(() => { if (!msg || msg.bad) return; const h = setTimeout(() => set({ msg: null }), 5000); return () => clearTimeout(h); }, [msg, set]);
  // Das Blatt verdeckt die untere Hälfte: das Gleisnetz rückt so lange nach oben
  const open = sheet === 'rail', was = useRef(false);
  useEffect(() => { if (open !== was.current) { was.current = open; railRef.current?.sheet(open, useRail.getState().tab === 'sel'); } }, [open]);
  const btn = (key: string, icon: string, label: string, f: () => void, on = false, cls = '') => <button key={key} className={(on ? 'on ' : '') + cls} aria-pressed={on} onClick={f}><Icon name={icon} size={20} /><span>{label}</span></button>;
  const toggle = (tab: RailTab) => (sheet === 'rail' ? useUI.getState().set({ sheet: null }) : openRail(tab));
  return (
    <>
      <RailBar />
      {live !== 'off' ? (
        <div className="m-tools">
          {live === 'run' ? btn('p', 'pause', t('simPause'), () => set({ live: 'pause' })) : btn('p', 'play', t('simResume'), () => set({ live: 'run' }), true)}
          {btn('s', 'forward', `${t('rlmSpeed')} ${speed}×`, () => set({ speed: RAIL_SPEEDS[(RAIL_SPEEDS.indexOf(speed) + 1) % RAIL_SPEEDS.length] }))}
          {btn('r', 'restart', t('simRestart'), () => railRun.start())}
          {btn('t', 'sliders', t('rlmTrains'), () => toggle('live'), sheet === 'rail')}
          {btn('x', 'stop', t('simStop'), () => railRun.stop(), false, 'stop')}
        </div>
      ) : (
        <div className="m-tools">
          {!ro && TOOLS.map(([k, icon, label]) => btn(k, icon, t(label), () => { useUI.getState().set({ sheet: null }); set({ tool: tool === k ? 'select' : k, sel: null, msg: null }); }, tool === k))}
          {btn('plan', 'sliders', t(ro ? 'mDetails' : 'rlPlanBtn'), () => toggle('auto'), sheet === 'rail', 'plan')}
        </div>
      )}
    </>
  );
}

/** Leiste über den Werkzeugen: was ausgewählt ist und was sich damit tun lässt, sonst der nächste Schritt des Werkzeugs */
function RailBar() {
  useDocRev();
  useTrainTick();
  const { sel, tool, laying, set } = useRail(), ro = doc.readOnly, w = railWorld(doc);
  const act = (icon: string, label: string, f: () => void, cls = '') => <button className={'m-ic ' + cls} aria-label={label} onClick={f}><Icon name={icon} size={20} /></button>;
  const bar = (title: ReactNode, sub: ReactNode, actions: ReactNode, open?: () => void) => (
    <div className="m-sel">
      <button className="m-sel-t" disabled={!open} onClick={open}><b>{title}</b><small>{sub}</small></button>
      {actions}
    </div>
  );
  const drop = act('close', t('mDeselect'), () => set({ sel: null })), del = !ro && act('trash', t('delete'), deleteRailSel, 'danger'), info = () => openRail('sel');

  if (tool === 'track') return bar(t('rlTrack'), t(laying ? 'rlmTrackNext' : 'rlmTrack'), <button className="primary rl-done" onClick={() => (laying ? railRef.current?.finish() : set({ tool: 'select' }))}>{t('rlmDone')}</button>);
  if (sel?.k === 'factory') {
    const p = w.placed.get(sel.id);
    if (p) return bar(p.f.name, ro ? `X ${Math.round(p.x)} · Y ${Math.round(p.y)}` : t('rlmDrag'), <>{!ro && act('restart', t('mRotate'), () => rotateFactory(p.f.id))}{act('sliders', t('mDetails'), info)}{drop}</>, info);
  }
  if (sel?.k === 'signal') {
    const s = doc.rsignals.get(sel.id);
    if (s) return bar(t(s.kind === 'block' ? 'rlBlock' : 'rlPath'), t(s.kind === 'block' ? 'rlmBlockWhat' : 'rlmPathWhat'), <>
      {!ro && act(s.kind === 'block' ? 'sigPath' : 'sigBlock', t(s.kind === 'block' ? 'rlPath' : 'rlBlock'), () => changeSignal(s.id, { kind: s.kind === 'block' ? 'path' : 'block' }))}
      {!ro && act('flip', t('rlFlip'), () => changeSignal(s.id, { dir: -s.dir as 1 | -1 }))}{del}{drop}</>, info);
  }
  if (sel?.k === 'rail') {
    const r = w.net.rails[w.net.railOf.get(sel.id) ?? -1];
    if (r) return bar(t('rlTrack'), `${fmtDist(r.len)} · ${r.r > 5000 ? t('rlStraight') : `${t('rlRadius')} ${fmt(r.r, 0)} m`}`, <>{del}{drop}</>, info);
  }
  if (sel?.k === 'joint') return bar(t('rlJoint'), t('rlmDragJoint'), <>{del}{drop}</>, info);
  if (sel?.k === 'train') {
    const x = railRun.sim?.trains.find((q) => q.id === sel.id);
    if (x) return bar(`${x.route.name} ${x.no}`, <>{t(TRAIN_STATE[x.state])}{x.state === 'run' && ` ${Math.round(x.v * 3.6)} km/h`}{Object.entries(x.cargo).filter(([, v]) => v >= 1).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([it, v]) => <span key={it} className="rl-cargo"><ItemIcon id={it} size={15} />{fmt(v, 0)}</span>)}</>, <>{x.state !== 'enter' && act('focus', t('rlmShow'), () => { const p = railRun.sim!.pose(x); railRef.current?.focus(p.x, p.y, 220); })}{drop}</>, () => openRail('live'));
  }
  const hint = TOOLS.find((q) => q[0] === tool)!;
  return hint[3] ? bar(t(hint[2]), t(hint[3]), <button className="primary rl-done" onClick={() => set({ tool: 'select' })}>{t('rlmDone')}</button>) : null;
}

const TAB: Record<RailTab, TKey> = { sel: 'rlmSel', live: 'rlmLive', auto: 'rlmAuto', net: 'rlNet', trains: 'rlmGoods' };
export function RailTabs() {
  const [tab, tabs] = useRailTab(), set = useRail((s) => s.set);
  return <div className="rl-tabs" role="tablist">{tabs.map((k) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => set({ tab: k })}>{t(TAB[k])}</button>)}</div>;
}
