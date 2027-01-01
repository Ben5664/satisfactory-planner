import { useEffect, useState } from 'react';
import { askConfirm } from '../state/ask';
import { Icon } from './Icon';
import { doc } from '../model/doc';
import type { Entity } from '../model/types';
import { useUI, type WorldInfo } from '../state/ui';
import { t } from '../i18n';
import { backupBefore, deleteBackup, listBackups, makeBackup, readBackup, restoreOps, watchBackups, type BackupMeta } from '../sync/backup';
import { worldDate } from './worldActions';

/** Welt als Datei herunterladen */
export function downloadWorld(name: string, entities: Entity[]) {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ app: 'satisfactory-planner', version: 1, world: name, entities }, null, 1)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name.replace(/[^\w-]+/g, '_')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const SHORT = 6;

/** Sicherungen dieser Welt in diesem Browser: ansehen, zurückholen, herunterladen */
export function Backups({ w }: { w: WorldInfo }) {
  const [list, setList] = useState<BackupMeta[] | null>(null);
  const [all, setAll] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const load = () => listBackups(w).then(setList);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load().catch(() => { setList([]); setMsg({ text: t('bkUnavailable'), bad: true }); }); return watchBackups(() => void load()); }, [w.id]);
  const run = (f: () => Promise<string | void>) => async () => {
    try { const text = await f(); setMsg(text ? { text } : null); await load(); } catch (e) { setMsg({ text: String((e as Error).message || e), bad: true }); }
  };
  const when = (b: BackupMeta) => worldDate(new Date(b.at).toISOString());
  const restore = (b: BackupMeta) => run(async () => {
    if (!(await askConfirm(t('bkConfirm').replace('{date}', when(b)), t('bkRestore'), false))) return;
    const ents = await readBackup(b.id);
    await backupBefore();
    doc.because('restore', when(b), () => doc.commit(restoreOps(doc, ents)));
    const ui = useUI.getState();
    if (!ui.factoryId || !doc.get(ui.factoryId)) ui.setFactory(doc.factories()[0]?.id ?? null);
    return t('bkRestored').replace('{date}', when(b));
  });
  return (
    <section className="panel">
      <h3>{t('bkTitle')}</h3>
      <p className="muted small">{t('bkHint')}</p>
      {msg && <div className={msg.bad ? 'warn' : 'okmsg'}>{msg.text}</div>}
      <div className="btnrow"><button onClick={run(async () => { await makeBackup(w, 'manual'); return t('bkSaved'); })}><Icon name="plus" /> {t('bkNow')}</button></div>
      <ul className="bk-list">
        {(all ? list : list?.slice(0, SHORT))?.map((b) => (
          <li key={b.id}>
            <span className="grow"><b>{when(b)}</b><small className="muted block">{t(b.kind === 'manual' ? 'bkManual' : b.kind === 'before' ? 'bkBefore' : 'bkAuto')} · {b.factories} {t(b.factories === 1 ? 'factory' : 'factories')} · {b.buildings} {t('buildings')}</small></span>
            {!doc.readOnly && <button onClick={restore(b)}><Icon name="undo" /> {t('bkRestore')}</button>}
            <button className="icon" title={t('exportJson')} aria-label={t('exportJson')} onClick={run(async () => downloadWorld(w.name, await readBackup(b.id)))}><Icon name="export" /></button>
            <button className="icon" title={t('delete')} aria-label={t('delete')} onClick={run(async () => { if (await askConfirm(t('bkDelete').replace('{date}', when(b)), t('delete'))) await deleteBackup(b.id); })}><Icon name="trash" /></button>
          </li>
        ))}
      </ul>
      {list?.length === 0 && !msg && <p className="muted small">{t('bkNone')}</p>}
      {list && list.length > SHORT && !all && <button className="link" onClick={() => setAll(true)}>{t('bkAll').replace('{n}', String(list.length))}</button>}
    </section>
  );
}
