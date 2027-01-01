import { useReducer } from 'react';
import { useUI, type View } from '../state/ui';
import { t } from '../i18n';
import { getLang, setLang } from '../game/data';
import { doc } from '../model/doc';
import { leaveWorld } from './worldActions';
import { canvasRef } from './CanvasPane';
import { fitCompact } from './CompactView';
import { Icon, BrandMark } from './Icon';
import { liveRun } from '../state/liveRun';
import { NewsDot } from './News';

export function LangSwitch() {
  const [, force] = useReducer((x) => x + 1, 0);
  return (
    <div className="seg small">
      {(['de', 'en'] as const).map((l) => (
        <button key={l} className={getLang() === l ? 'on' : ''} onClick={() => { setLang(l); force(); location.reload(); }}>{l.toUpperCase()}</button>
      ))}
    </div>
  );
}

export function TopBar() {
  const ui = useUI();
  const tabs: View[] = ['plan', 'global', 'rail', 'overview', 'recipes', 'world'];
  const statusTxt = ui.status === 'online' ? t('online') : ui.status === 'connecting' ? t('connecting') : ui.status === 'error' ? t('error') : t('offline');
  return (
    <header className="topbar">
      <button className="brand" title={t('switchWorld')} onClick={leaveWorld}><BrandMark /><span className="brand-text"><small>{t('appName')}</small><b>{ui.world?.name}</b></span></button>
      <nav className="tabs">
        {tabs.map((v) => <button key={v} className={ui.view === v ? 'on' : ''} onClick={() => ui.setView(v)}>{t(v)}{v === 'world' && <NewsDot />}</button>)}
      </nav>
      {ui.view === 'plan' && (
        <div className="tools">
          {ui.live === 'off'
            ? <button className="sim-start" title={t('simStartHint')} disabled={!ui.factoryId || !doc.nodes(ui.factoryId).size} onClick={() => liveRun.start()}><Icon name="play" /> {t('simStart')}</button>
            : <button className="sim-start on" onClick={() => liveRun.stop()}><Icon name="stop" /> {t('simStop')}</button>}
          <div className="seg small" title={t('planModeHint')}>
            {(['detail', 'compact'] as const).map((m) => (
              <button key={m} className={ui.planMode === m ? 'on' : ''} onClick={() => { localStorage.setItem('sp.planMode', m); if (m === 'compact' && ui.live !== 'off') liveRun.stop(); ui.set({ planMode: m }); }}>{t(m === 'detail' ? 'planDetail' : 'planCompact')}</button>
            ))}
          </div>
          <button title={t('undo') + ' (Strg+Z)'} disabled={doc.readOnly} onClick={() => doc.undo()}><Icon name="undo" /></button>
          <button title={t('redo') + ' (Strg+Y)'} disabled={doc.readOnly} onClick={() => doc.redo()}><Icon name="redo" /></button>
          <button title={t('fit')} onClick={() => (ui.planMode === 'compact' ? fitCompact() : canvasRef.current?.fit())}><Icon name="fit" /></button>
          {ui.planMode === 'detail' && <label className="check" title={t('snap8')}><input type="checkbox" checked={ui.snap8} onChange={(e) => ui.set({ snap8: e.target.checked })} /> 8 m</label>}
          <label className="check" title={t('animation')}><input type="checkbox" checked={ui.anim} onChange={(e) => { localStorage.setItem('sp.anim', e.target.checked ? '1' : '0'); ui.set({ anim: e.target.checked }); }} /> <Icon name="play" size={13} /></label>
        </div>
      )}
      <div className="grow" />
      {doc.readOnly && <span className="pill">{t('readOnly')}</span>}
      {ui.statusMsg && <span className={'status-msg ' + ui.status} title={ui.statusMsg} onClick={() => ui.setStatus(ui.status)}>{ui.statusMsg}</span>}
      <div className="peers">
        {ui.peers.map((p, i) => (
          <span key={p.id} className="peer" style={{ background: p.color }} title={p.name + (i === 0 ? ` (${t('you')})` : '')}>{p.name.slice(0, 2).toUpperCase()}</span>
        ))}
      </div>
      <span className={'status ' + ui.status} title={ui.statusMsg || ''}>{ui.world?.kind === 'local' ? t('local') : statusTxt}</span>
      <LangSwitch />
    </header>
  );
}
