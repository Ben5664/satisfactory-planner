import { doc } from '../model/doc';
import type { FactoryEntity, FactoryStatus } from '../model/types';
import { t, type TKey } from '../i18n';

/** Stand der Umsetzung einer Fabrik: Reihenfolge wie im Spielverlauf, Farbe und Zeichen für Karte und Listen. */
export const STATUSES: FactoryStatus[] = ['built', 'building', 'concept'];
export const STATUS_STYLE: Record<FactoryStatus, { icon: string; col: string; bg: string }> = {
  built: { icon: '✓', col: '#7ad37a', bg: 'rgba(122,211,122,.16)' },
  building: { icon: '⚒', col: '#f2b04e', bg: 'rgba(242,176,78,.18)' },
  concept: { icon: '✎', col: '#8ab8ff', bg: 'rgba(138,184,255,.16)' },
};
export const statusLabel = (s: FactoryStatus) => t(('st_' + s) as TKey);
export const statusHint = (s: FactoryStatus) => t(('stHint_' + s) as TKey);

export function StatusPill({ s, small }: { s?: FactoryStatus; small?: boolean }) {
  if (!s) return null;
  const st = STATUS_STYLE[s];
  return (
    <span className={'fstatus' + (small ? ' small' : '')} style={{ color: st.col, background: st.bg }} title={statusHint(s)}>
      {st.icon} {statusLabel(s)}
    </span>
  );
}

export function StatusSelect({ f }: { f: FactoryEntity }) {
  return (
    <select className="fstatus-select" value={f.status ?? ''} disabled={doc.readOnly} title={f.status ? statusHint(f.status) : undefined}
      style={f.status ? { color: STATUS_STYLE[f.status].col } : undefined}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => doc.patch<FactoryEntity>(f.id, { status: (e.target.value || undefined) as FactoryStatus | undefined })}>
      <option value="">{t('stNone')}</option>
      {STATUSES.map((s) => <option key={s} value={s}>{STATUS_STYLE[s].icon} {statusLabel(s)}</option>)}
    </select>
  );
}
