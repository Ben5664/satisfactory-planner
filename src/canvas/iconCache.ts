import { iconUrl } from '../ui/icons';

/**
 * Spiel-Symbole für die Zeichenfläche: werden beim ersten Bedarf geladen; sobald eins da ist,
 * zeichnen alle angemeldeten Zeichenflächen neu.
 */
const cache = new Map<string, HTMLImageElement | null>();
const listeners = new Set<() => void>();
let pending = 0;

export function onIconLoad(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Fertig geladenes Bild oder undefined (lädt dann im Hintergrund) */
export function iconImg(id?: string): HTMLImageElement | undefined {
  if (!id) return undefined;
  const c = cache.get(id);
  if (c !== undefined) return c && c.complete && c.naturalWidth ? c : undefined;
  const url = iconUrl(id);
  if (!url || typeof Image === 'undefined') { cache.set(id, null); return undefined; }
  const img = new Image();
  cache.set(id, img);
  pending++;
  const done = () => { pending--; for (const l of listeners) l(); };
  img.onload = done;
  img.onerror = () => { cache.set(id, null); done(); };
  img.src = url;
  return undefined;
}

export const iconsPending = () => pending;
