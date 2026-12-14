import { useUI, type WorldInfo } from '../state/ui';
import { openWorld, closeWorld, getMe } from '../sync/session';
import { doc } from '../model/doc';
import { uid, type FactoryEntity } from '../model/types';
import { t } from '../i18n';

export async function openWorldUI(w: WorldInfo, userId?: string) {
  useUI.getState().set({ world: w, view: 'plan', focusLine: null });
  localStorage.setItem('sp.last', JSON.stringify({ ...w, userId }));
  await openWorld(w.kind, w.id, { userId, name: getMe().name, readOnly: w.role === 'viewer' });
  if (!doc.factories().length && !doc.readOnly) {
    const f: FactoryEntity = { id: uid(), type: 'factory', name: `${t('factory')} 1`, order: Date.now(), v: 0 };
    doc.put(f);
    useUI.getState().setFactory(f.id);
  }
}

export function leaveWorld() {
  closeWorld();
  localStorage.removeItem('sp.last');
  useUI.getState().set({ world: null, factoryId: null, selection: new Set(), peers: [] });
}
