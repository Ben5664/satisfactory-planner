import { useUI } from '../state/ui';
import { doc } from '../model/doc';
import { t } from '../i18n';
import { Icon } from './Icon';
import { useMobile, useTouch } from './useMobile';

/** Touch-Bedienung über dem Plan: zeigt, was ein Tippen gerade bewirkt (Platzieren, Verbinden, Mehrfachauswahl), und beendet es. */
export function TouchBar() {
  const touch = useTouch(), mobile = useMobile();
  const place = useUI((s) => s.place), from = useUI((s) => s.connectFrom), multi = useUI((s) => s.multi);
  const set = useUI((s) => s.set);
  if (!touch && !mobile) return null;
  if (place && !doc.readOnly) return (
    <div className="touch-bar">
      <span>{t('mPlaceHint')}</span>
      <button onClick={() => set({ place: { ...place, rot: (place.rot + 1) % 4 } })}><Icon name="restart" /> {t('mRotate')}</button>
      <button className="primary" onClick={() => set({ place: null })}>{t('mDone')}</button>
    </div>
  );
  if (from) return (
    <div className="touch-bar">
      <Icon name="flow" /><span>{t('mConnectHint')}</span>
      <button onClick={() => set({ connectFrom: null })}>{t('cancel')}</button>
    </div>
  );
  if (multi) return (
    <div className="touch-bar">
      <span>{t('mMultiOn')}</span>
      <button className="primary" onClick={() => set({ multi: false })}>{t('mDone')}</button>
    </div>
  );
  // Tablet mit der Oberfläche vom PC: Mehrfachauswahl gibt es sonst nur mit Tastatur
  if (!mobile) return (
    <div className="touch-bar idle"><button title={t('mMultiHint')} onClick={() => set({ multi: true })}><Icon name="select" /> {t('mMulti')}</button></div>
  );
  return null;
}
