import { useUI, type WorldInfo } from '../state/ui';
import { resetOverview } from '../state/overview';
import { openWorld, closeWorld, getMe } from '../sync/session';
import { doc } from '../model/doc';
import { uid, type Entity, type FactoryEntity } from '../model/types';
import { t } from '../i18n';
import { getLang } from '../game/data';
import { clearLocalLog, listLocalWorlds, saveLocalWorlds } from '../sync/local';
import { clearOutbox } from '../sync/outbox';
import { deleteBackupsOf, startBackups, stopBackups } from '../sync/backup';
import { deleteRemoteWorld, remoteFactoryCount, supabase } from '../sync/supabase';
import { askConfirm } from '../state/ask';
import { forgetPlace, pausePlaces, restorePlace } from '../state/navigation';

export async function openWorldUI(w: WorldInfo, userId?: string) {
  pausePlaces();
  useUI.getState().set({ world: w, view: 'plan', focusLine: null });
  localStorage.setItem('sp.last', JSON.stringify({ ...w, userId }));
  if (!(await openWorld(w.kind, w.id, { userId, name: getMe().name, readOnly: w.role === 'viewer' }))) return;
  startBackups(w);
  if (!doc.factories().length && !doc.readOnly) {
    const f: FactoryEntity = { id: uid(), type: 'factory', name: `${t('factory')} 1`, order: Date.now(), v: 0 };
    doc.put(f);
    useUI.getState().setFactory(f.id);
  }
  restorePlace(w.id);
}

/** Schon einmal geöffnete Welt wieder öffnen (Neuladen, Vorwärts im Browser) */
export function reopenWorld(w: WorldInfo) {
  if (w.kind === 'local') openWorldUI(w);
  else supabase?.auth.getSession().then(({ data }) => { if (data.session) openWorldUI(w, data.session.user.id); });
}

export function leaveWorld() {
  pausePlaces();
  stopBackups();
  closeWorld();
  resetOverview();
  localStorage.removeItem('sp.last');
  useUI.getState().set({ world: null, factoryId: null, selection: new Set(), peers: [] });
}

const fmtDate = (iso?: string) => iso
  ? new Date(iso).toLocaleString(getLang() === 'de' ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '?';
export { fmtDate as worldDate };

/**
 * Welt nach Rückfrage endgültig löschen (lokal oder online).
 * Gibt true zurück, wenn gelöscht wurde; wirft bei Fehlern.
 */
export async function deleteWorldUI(w: WorldInfo & { created?: string }): Promise<boolean> {
  let n = 0;
  if (w.kind === 'local') {
    try { n = (JSON.parse(localStorage.getItem('sp.world.' + w.id) || '[]') as Entity[]).filter((e) => e.type === 'factory').length; } catch { n = 0; }
    if (useUI.getState().world?.id === w.id) n = doc.factories().length;
  } else {
    n = await remoteFactoryCount(w.id);
  }
  const fac = `${n} ${n === 1 ? t('factory') : t('factories')}`;
  const info = [w.created ? fmtDate(w.created) : '', getLang() === 'de' ? fac : fac.toLowerCase()].filter(Boolean).join(', ');
  const msg = t('deleteWorldConfirm').replace('{name}', w.name).replace('{info}', info);
  if (!(await askConfirm(msg, t('deleteWorld')))) return false;
  // Erst schließen, damit der lokale Speicher die Welt nicht wieder zurückschreibt
  if (useUI.getState().world?.id === w.id) { stopBackups(false); leaveWorld(); }
  if (w.kind === 'local') {
    localStorage.removeItem('sp.world.' + w.id);
    clearLocalLog(w.id);
    saveLocalWorlds(listLocalWorlds().filter((x) => x.id !== w.id));
  } else if (!(await deleteRemoteWorld(w.id))) {
    throw new Error(t('deleteWorldDenied'));
  }
  clearOutbox(w.id);
  forgetPlace(w.id);
  await deleteBackupsOf(w).catch(() => {});
  try { if (JSON.parse(localStorage.getItem('sp.last') || 'null')?.id === w.id) localStorage.removeItem('sp.last'); } catch { /* egal */ }
  return true;
}
