import { useState } from 'react';
import { Icon } from './Icon';
import { LegalFooter } from './Legal';
import { NewsDot } from './News';
import { doc } from '../model/doc';
import type { Entity } from '../model/types';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { getMe, setMyName } from '../sync/session';
import { backupBefore } from '../sync/backup';
import { Backups, downloadWorld } from './Backups';
import { Members } from './Members';
import { WorldHistory } from './History';
import { deleteWorldUI } from './worldActions';

export function WorldPanel() {
  const ui = useUI();
  const w = ui.world!;
  const [name, setName] = useState(getMe().name);
  const [err, setErr] = useState('');

  const exportJson = () => downloadWorld(w.name, doc.snapshot());
  const importJson = async (f: File) => {
    try {
      const data = JSON.parse(await f.text());
      const ents = (data.entities || data) as Entity[];
      if (!Array.isArray(ents)) throw new Error('invalid');
      await backupBefore();
      doc.because('import', f.name, () => doc.commit(ents.filter((e) => e && e.id && e.type && (e.type as string) !== 'log').map((e) => ({ t: 'put' as const, e }))));
      ui.setFactory(doc.factories()[0]?.id ?? null);
    } catch (e) { setErr(String(e)); }
  };

  return (
    <div className="world-view">
      <h2>{w.name}</h2>
      <p className="muted">{w.kind === 'local' ? t('localHint') : `${t('online')} · ${t(w.role)}`}</p>
      <a className="news-link" href="#neuigkeiten"><Icon name="bulb" /> {t('newsLink')}<NewsDot /></a>
      {err && <div className="warn">{err}</div>}

      <section className="panel">
        <h3>{t('wpPlayer')}</h3>
        <div className="field"><label>{t('name')}</label>
          <div className="row"><input value={name} onChange={(e) => setName(e.target.value)} /><button onClick={() => setMyName(name.trim() || 'Pionier')}>OK</button></div>
        </div>
      </section>

      <section className="panel">
        <h3>{t('wpData')}</h3>
        <p className="muted small">{t('wpDataHint')}</p>
        <div className="btnrow">
          <button onClick={exportJson}><Icon name="export" /> {t('exportJson')}</button>
          {!doc.readOnly && (
            <label className="button"><Icon name="import" /> {t('importJson')}<input type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} /></label>
          )}
          {!doc.readOnly && <button onClick={() => useUI.getState().set({ sftOpen: true })}><Icon name="import" /> {t('sftImport')}</button>}
        </div>
      </section>

      <Backups w={w} />
      {w.kind === 'supabase' && <Members w={w} />}
      <WorldHistory />

      {w.role === 'owner' && (
        <section className="panel danger-zone">
          <h3>{t('wpDanger')}</h3>
          <p className="muted small">{t('wpDangerHint')}</p>
          <button className="danger" onClick={async () => {
            try { await deleteWorldUI(w); } catch (e) { setErr(String((e as Error).message || e)); }
          }}><Icon name="trash" /> {t('deleteWorld')}</button>
        </section>
      )}
      <LegalFooter />
    </div>
  );
}
