import { useState } from 'react';
import { itemColor } from '../game/data';
import { iconUrl } from './icons';

/** Transparentes Spiel-Symbol eines Items/Gebäudes; ohne Symbol (z. B. Strom) der farbige Punkt wie bisher */
export function ItemIcon({ id, size = 18, fallback }: { id?: string; size?: number; fallback?: string }) {
  const [err, setErr] = useState(false);
  const url = iconUrl(id);
  if (!url || err) return <i className="dot" style={{ background: fallback ?? itemColor(id) }} />;
  return <img className="gicon" src={url} width={size} height={size} alt="" loading="lazy" draggable={false} onError={() => setErr(true)} />;
}
