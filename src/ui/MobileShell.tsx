import { useEffect, useLayoutEffect, type ReactNode } from 'react';
import { useUI, type Sheet, type View } from '../state/ui';
import { doc } from '../model/doc';
import type { EdgeEntity, NodeEntity } from '../model/types';
import { t } from '../i18n';
import { factoryResult } from '../game/calc';
import { buildingName, fmt } from '../game/data';
import { nodeBuilding } from '../game/geometry';
import { liveRun } from '../state/liveRun';
import { useDocRev } from './hooks';
import { canvasRef } from './CanvasPane';
import { fitCompact } from './CompactView';
import { Icon, BrandMark } from './Icon';
import { Inspector, nodeLabel } from './Inspector';
import { groupName } from './BulkEdit';
import { groupNodes } from '../game/bulk';
import { RoutePanel } from './Routes';
import { RailPanel } from './RailPlan';
import { RailDock, RailTabs, startTrains } from './RailMobile';
import { railRun, useRail } from '../state/rail';
import { railWorld } from '../game/rail/net';
import { Sidebar } from './Sidebar';
import { LangSwitch } from './TopBar';
import { NewsDot } from './News';
import { leaveWorld } from './worldActions';

/**
 * Mobile Ansicht (Handy): dieselben Bausteine wie am PC, nur anders angeordnet. Der Plan füllt den Bildschirm, Listen,
 * Palette und Inspektor liegen als Blatt darüber, die Reiter stehen unten in Daumenreichweite.
 */

const VIEWS: [View, string, () => string][] = [
  ['plan', 'flow', () => t('plan')], ['global', 'world', () => t('global')], ['rail', 'track', () => t('rail')], ['overview', 'chart', () => t('overview')],
  ['recipes', 'unlock', () => t('mUnlocks')], ['world', 'users', () => t('mWorld')],
];

/** Eingabefelder übernehmen ihren Wert beim Verlassen. iOS verlässt sie beim Tippen auf einen Knopf nicht von selbst. */
const commitInput = () => { const a = document.activeElement; if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement) a.blur(); };

function closeSheet() {
  commitInput();
  const ui = useUI.getState();
  ui.set({ sheet: null, ...(ui.sheet === 'routes' ? { routeId: null } : {}) });
}
const openSheet = (sheet: Sheet) => { commitInput(); useUI.getState().set({ sheet, place: null }); };

export function MobileTop() {
  useDocRev();
  const ui = useUI();
  const plan = ui.view === 'plan', rail = ui.view === 'rail', trains = useRail((s) => s.live);
  const f = ui.factoryId ? doc.get(ui.factoryId) : undefined;
  const title = plan ? (f?.type === 'factory' ? f.name : t('factories')) : t(ui.view);
  return (
    <header className="m-top">
      <button className="m-title" onClick={() => openSheet(plan ? 'lists' : 'more')}>
        <BrandMark size={24} />
        <span><small><i className={'m-dot ' + ui.status} />{ui.world?.name}{doc.readOnly && ` · ${t('readOnly')}`}</small><b>{title}{plan && <Icon name="chevD" size={13} />}</b></span>
      </button>
      {(plan || (rail && trains === 'off')) && !doc.readOnly && <>
        <button className="m-ic" aria-label={t('undo')} onClick={() => doc.undo()}><Icon name="undo" size={20} /></button>
        <button className="m-ic" aria-label={t('redo')} onClick={() => doc.redo()}><Icon name="redo" size={20} /></button>
      </>}
      {plan && (ui.live === 'off'
        ? <button className="m-ic go" aria-label={t('simStart')} disabled={!ui.factoryId || !doc.nodes(ui.factoryId).size} onClick={() => liveRun.start()}><Icon name="play" size={20} /></button>
        : <button className="m-ic stop" aria-label={t('simStop')} onClick={() => liveRun.stop()}><Icon name="stop" size={20} /></button>)}
      {rail && (trains === 'off'
        ? <button className="m-ic go" aria-label={t('simStart')} disabled={!railWorld(doc).runs.some((r) => r.ok && r.route.count > 0)} onClick={startTrains}><Icon name="play" size={20} /></button>
        : <button className="m-ic stop" aria-label={t('simStop')} onClick={() => railRun.stop()}><Icon name="stop" size={20} /></button>)}
      <button className="m-ic" aria-label={t('mMore')} onClick={() => openSheet('more')}><Icon name="more" size={20} /></button>
    </header>
  );
}

export function MobileChrome() {
  const view = useUI((s) => s.view), sheet = useUI((s) => s.sheet), routeId = useUI((s) => s.routeId), place = useUI((s) => s.place);
  const set = useUI((s) => s.set), setView = useUI((s) => s.setView);

  useEffect(() => { set({ sheet: view === 'global' && useUI.getState().routeId ? 'routes' : null }); }, [view, set]);
  // Route im Gesamtplan angetippt: ihr Blatt öffnen
  useEffect(() => { if (routeId && useUI.getState().view === 'global') set({ sheet: 'routes' }); }, [routeId, set]);
  // Gebäude gewählt: Platz für den Plan machen
  useEffect(() => { if (place) set({ sheet: null, multi: false }); }, [place, set]);
  // Wieder am PC (Fenster breiter gezogen): dort gibt es keine Blätter
  useEffect(() => () => set({ sheet: null, multi: false, connectFrom: null }), [set]);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      const a = document.activeElement;
      if (a && a !== e.target && !(e.target as Element).closest?.('input, textarea, select, label') && !a.closest('.picker')) commitInput();
    };
    document.addEventListener('click', h, true);
    return () => document.removeEventListener('click', h, true);
  }, []);

  return (
    <>
      <div className="m-dock">
        {view === 'plan' && <SelectionBar />}
        {view === 'plan' && <PlanTools />}
        {view === 'rail' && <RailDock />}
      </div>
      <nav className="m-nav">
        {VIEWS.map(([v, icon, label]) => (
          <button key={v} className={view === v ? 'on' : ''} aria-current={view === v ? 'page' : undefined} onClick={() => { closeSheet(); setView(v); }}><Icon name={icon} size={20} /><span>{label()}</span>{v === 'world' && <NewsDot />}</button>
        ))}
      </nav>
      {sheet === 'lists' && <SheetBox title={t('mFactories')} modal><Sidebar part="lists" onPick={closeSheet} /></SheetBox>}
      {sheet === 'build' && <SheetBox title={t('mBuild')} modal><Sidebar part="build" /></SheetBox>}
      {sheet === 'details' && view === 'plan' && <Details />}
      {sheet === 'routes' && view === 'global' && <SheetBox title={t('routes')}><RoutePanel /></SheetBox>}
      {sheet === 'rail' && view === 'rail' && <SheetBox title={t('rlPlanBtn')} head={<RailTabs />}><RailPanel /></SheetBox>}
      {sheet === 'more' && <More />}
      <Toast />
      {view === 'plan' && !sheet && <FirstHelp />}
    </>
  );
}

/** Blatt von unten (quer: von rechts). `modal`: Tippen daneben schließt; sonst bleibt der Plan dahinter bedienbar. */
function SheetBox({ title, head, modal, children }: { title: string; head?: ReactNode; modal?: boolean; children: ReactNode }) {
  return (
    <>
      {modal && <div className="sheet-back" onClick={closeSheet} />}
      <section className={'sheet' + (modal ? ' tall' : '')} role="dialog" aria-label={title}>
        <header>{head ?? <h2>{title}</h2>}<button className="m-ic" aria-label={t('close')} onClick={closeSheet}><Icon name="close" size={20} /></button></header>
        {children}
      </section>
    </>
  );
}

function PlanTools() {
  useDocRev();
  const ui = useUI();
  const compact = ui.planMode === 'compact';
  const tool = (icon: string, label: string, f: () => void, on = false) => (
    <button className={on ? 'on' : ''} aria-pressed={on} onClick={f}><Icon name={icon} size={20} /><span>{label}</span></button>
  );
  return (
    <div className="m-tools">
      {tool('layers', t('mFactories'), () => openSheet('lists'))}
      {!doc.readOnly && ui.factoryId && tool('plus', t('mBuild'), () => openSheet('build'), !!ui.place)}
      {tool('select', t('mMulti'), () => ui.set({ multi: !ui.multi, place: null, connectFrom: null }), ui.multi)}
      {tool('fit', t('mFit'), () => (compact ? fitCompact() : canvasRef.current?.fit()))}
      {tool('sliders', t('mDetails'), () => (ui.sheet === 'details' ? closeSheet() : openSheet('details')))}
    </div>
  );
}

/** Leiste über den Werkzeugen: was ausgewählt ist und was sich damit tun lässt */
function SelectionBar() {
  useDocRev();
  const sel = useUI((s) => s.selection), fid = useUI((s) => s.factoryId), place = useUI((s) => s.place), planMode = useUI((s) => s.planMode);
  if (!fid || !sel.size || place) return null;
  const nodes = doc.nodes(fid), edges = doc.edges(fid);
  const ns = [...sel].map((id) => nodes.get(id)).filter((n): n is NodeEntity => !!n);
  const es = [...sel].map((id) => edges.get(id)).filter((e): e is EdgeEntity => !!e);
  if (!ns.length && !es.length) return null;
  const fr = factoryResult(doc, fid);
  let title: string, sub: ReactNode = '';
  if (ns.length === 1 && !es.length) {
    const n = ns[0], iss = fr.nodes.get(n.id)?.issues.length || 0;
    title = nodeLabel(n);
    sub = n.kind === 'machine' && !n.recipe ? <em>{t('mPickRecipe')}</em> : iss ? <em className="bad">{iss} {t('issues')}</em> : n.kind === 'machine' ? buildingName(nodeBuilding(n) || '') : t('mDetails');
  } else if (es.length === 1 && !ns.length) {
    const s = fr.edges.get(es[0].id);
    title = `${s?.fluid ? t('pipeLabel') : t('beltLabel')} Mk.${s?.tier ?? es[0].tier ?? '?'}`;
    sub = s ? `${fmt(s.flow)} / ${fmt(s.cap)}/min` : '';
  } else {
    const groups = groupNodes(ns);
    title = groups.length === 1 ? `${ns.length}× ${groupName(groups[0])}` : `${ns.length} ${t('buildings')}`;
    sub = `${es.length} ${t('belts')}`;
  }
  const c = canvasRef.current, ro = doc.readOnly;
  const act = (icon: string, label: string, f: () => void, cls = '') => <button className={'m-ic ' + cls} aria-label={label} onClick={f}><Icon name={icon} size={20} /></button>;
  return (
    <div className="m-sel">
      <button className="m-sel-t" onClick={() => openSheet('details')}><b>{title}</b><small>{sub}</small></button>
      {planMode === 'compact' && ns.length > 0 && act('focus', t('mShowDetail'), () => {
        localStorage.setItem('sp.planMode', 'detail');
        useUI.getState().set({ planMode: 'detail' });
        setTimeout(() => canvasRef.current?.fit(new Set(ns.map((n) => n.id))), 50);
      })}
      {!ro && ns.length > 0 && act('restart', t('mRotate'), () => c?.rotate())}
      {!ro && ns.length > 0 && act('copy', t('mDuplicate'), () => c?.duplicate())}
      {!ro && act('trash', t('delete'), () => c?.deleteSelection(), 'danger')}
      {act('close', t('mDeselect'), () => useUI.getState().select([]))}
    </div>
  );
}

/** Inspektor als Blatt; das Ausgewählte rückt in den Teil des Plans, der noch zu sehen ist */
function Details() {
  const sel = useUI((s) => s.selection);
  useLayoutEffect(() => {
    const c = document.querySelector('.canvas-wrap canvas')?.getBoundingClientRect();
    const s = document.querySelector('.sheet')?.getBoundingClientRect();
    if (!c?.width || !s || !sel.size) return;
    const side = s.left > c.left + 40; // quer: Blatt rechts
    canvasRef.current?.reveal(sel, side ? s.left - c.left : c.width, side ? c.height : s.top - c.top);
  }, [sel]);
  return <SheetBox title={t('mDetails')}><Inspector /></SheetBox>;
}

const HELP = [['hand', 'mHelpPan'], ['focus', 'mHelpTap'], ['flow', 'mHelpConnect'], ['more', 'mHelpHold'], ['fit', 'mHelpDouble'], ['world', 'mHelpGlobal']] as const;
const HelpList = ({ n = HELP.length }: { n?: number }) => <ul className="m-help">{HELP.slice(0, n).map(([icon, k]) => <li key={k}><Icon name={icon} size={18} />{t(k)}</li>)}</ul>;

/** Einmalige Einführung in die Fingerbedienung */
function FirstHelp() {
  const show = useUI((s) => s.touchHelp);
  if (!show) return null;
  return (
    <div className="m-first" role="dialog" aria-label={t('mHelp')}>
      <h3>{t('mHelp')}</h3>
      <HelpList n={4} />
      <button className="primary" onClick={() => { localStorage.setItem('sp.touchHelp', '1'); useUI.getState().set({ touchHelp: false }); }}>{t('mHelpOk')}</button>
    </div>
  );
}

function More() {
  const ui = useUI();
  const plan = ui.view === 'plan';
  return (
    <SheetBox title={ui.world?.name || t('mMore')} modal>
      <div className="m-more">
        <div className="m-peers">
          <span className={'status ' + ui.status}>{ui.world?.kind === 'local' ? t('local') : ui.status === 'online' ? t('online') : ui.status === 'connecting' ? t('connecting') : ui.status === 'error' ? t('error') : t('offline')}</span>
          {ui.peers.map((p, i) => <span key={p.id} className="m-peer"><i style={{ background: p.color }} />{p.name}{i === 0 ? ` (${t('you')})` : ''}</span>)}
        </div>
        {plan && <>
          <h4>{t('mView')}</h4>
          <div className="seg">
            {(['detail', 'compact'] as const).map((m) => (
              <button key={m} className={ui.planMode === m ? 'on' : ''} onClick={() => { localStorage.setItem('sp.planMode', m); if (m === 'compact' && ui.live !== 'off') liveRun.stop(); ui.set({ planMode: m, sheet: null }); }}>{t(m === 'detail' ? 'planDetail' : 'planCompact')}</button>
            ))}
          </div>
          <label className="check"><input type="checkbox" checked={ui.snap8} onChange={(e) => ui.set({ snap8: e.target.checked })} /> {t('mSnap8')}</label>
          <label className="check"><input type="checkbox" checked={ui.anim} onChange={(e) => { localStorage.setItem('sp.anim', e.target.checked ? '1' : '0'); ui.set({ anim: e.target.checked }); }} /> {t('mAnim')}</label>
        </>}
        <h4>{t('mHelp')}</h4>
        <HelpList />
        <div className="m-more-foot"><LangSwitch /><button onClick={() => { ui.set({ sheet: null }); leaveWorld(); }}><Icon name="export" /> {t('switchWorld')}</button></div>
      </div>
    </SheetBox>
  );
}

/** Meldungen, die am PC in der Kopfzeile stehen. Hinweise verschwinden von selbst, Fehler bleiben bis zum Antippen. */
function Toast() {
  const msg = useUI((s) => s.statusMsg), status = useUI((s) => s.status), setStatus = useUI((s) => s.setStatus);
  useEffect(() => {
    if (!msg || status === 'error') return;
    const h = setTimeout(() => setStatus(status), 4500);
    return () => clearTimeout(h);
  }, [msg, status, setStatus]);
  return msg ? <button className="m-toast" role="status" onClick={() => setStatus(status)}>{msg}</button> : null;
}
