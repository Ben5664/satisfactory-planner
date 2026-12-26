import { useEffect, useState } from 'react';

const show = (v: number | undefined) => (v === undefined ? '' : String(+v.toFixed(4)));

/** Zahlenfeld, übernimmt beim Verlassen oder mit Enter. value = undefined: noch kein gemeinsamer Wert (mehrere Gebäude), das Feld bleibt leer. */
export function NumberField({ value, onCommit, min, max, step, disabled, suffix, placeholder }: {
  value: number | undefined; onCommit(v: number): void; min?: number; max?: number; step?: number; disabled?: boolean; suffix?: string; placeholder?: string;
}) {
  const [s, setS] = useState(show(value));
  useEffect(() => setS(show(value)), [value]);
  const commit = () => {
    let v = parseFloat(s.replace(',', '.'));
    if (!isFinite(v)) { setS(show(value)); return; }
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    if (v !== value) onCommit(v); else setS(show(value));
  };
  return (
    <span className="numfield">
      <input value={s} disabled={disabled} inputMode="decimal" step={step} placeholder={placeholder}
        onChange={(e) => setS(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      {suffix && <small>{suffix}</small>}
    </span>
  );
}
