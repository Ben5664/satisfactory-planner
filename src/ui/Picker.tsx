import { useEffect, useMemo, useRef, useState } from 'react';
import { ItemIcon } from './ItemIcon';
import { t } from '../i18n';

export interface Option { value: string; label: string; sub?: string; color?: string; /** Item/Gebäude für das Spiel-Symbol */ icon?: string }

/** Durchsuchbare Auswahl, schnell auch bei vielen Einträgen. */
export function Picker({ value, options, onChange, placeholder, autoFocus, disabled }: {
  value: string | undefined; options: Option[]; onChange(v: string): void; placeholder?: string; autoFocus?: boolean; disabled?: boolean;
}) {
  const [open, setOpen] = useState(!!autoFocus);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? options.filter((o) => o.label.toLowerCase().includes(s) || o.sub?.toLowerCase().includes(s)) : options;
    return list.slice(0, 200);
  }, [q, options]);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);
  const pick = (v: string) => { onChange(v); setOpen(false); setQ(''); };
  return (
    <div className={'picker' + (open ? ' open' : '')} ref={ref}>
      {open ? (
        <input
          autoFocus
          value={q}
          placeholder={current?.label || placeholder || t('search')}
          onChange={(e) => { setQ(e.target.value); setHi(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { setHi((h) => Math.min(filtered.length - 1, h + 1)); e.preventDefault(); }
            else if (e.key === 'ArrowUp') { setHi((h) => Math.max(0, h - 1)); e.preventDefault(); }
            else if (e.key === 'Enter' && filtered[hi]) pick(filtered[hi].value);
            else if (e.key === 'Escape') setOpen(false);
          }}
        />
      ) : (
        <button className="picker-btn" disabled={disabled} onClick={() => setOpen(true)} type="button">
          {current ? <>{current.icon ? <ItemIcon id={current.icon} fallback={current.color} /> : current.color && <i className="dot" style={{ background: current.color }} />}{current.label}</> : <span className="muted">{placeholder || '…'}</span>}
        </button>
      )}
      {open && (
        <div className="picker-list">
          {filtered.map((o, i) => (
            <div key={o.value} className={'picker-opt' + (i === hi ? ' hi' : '') + (o.value === value ? ' cur' : '')}
              onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(o.value); }}>
              {o.icon ? <ItemIcon id={o.icon} fallback={o.color} /> : o.color && <i className="dot" style={{ background: o.color }} />}
              <span>{o.label}</span>{o.sub && <small>{o.sub}</small>}
            </div>
          ))}
          {!filtered.length && <div className="picker-opt muted">–</div>}
        </div>
      )}
    </div>
  );
}
