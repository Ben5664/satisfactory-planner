import { useEffect, useSyncExternalStore } from 'react';
import { t, type TKey } from '../i18n';

/** Handy hochkant (und schmale Fenster) oder Handy quer. Muss zur Abfrage in mobile.css passen. */
export const MOBILE_QUERY = '(max-width: 820px), (max-height: 500px) and (pointer: coarse)';
/** Finger als Haupteingabe (Handy, Tablet) */
const TOUCH_QUERY = '(pointer: coarse)';

function useMedia(q: string) {
  return useSyncExternalStore((cb) => {
    const m = window.matchMedia(q);
    m.addEventListener('change', cb);
    return () => m.removeEventListener('change', cb);
  }, () => window.matchMedia(q).matches);
}

export const useMobile = () => useMedia(MOBILE_QUERY);
export const useTouch = () => useMedia(TOUCH_QUERY);
export const isMobile = () => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches;

/**
 * Sichtbare Höhe als --app-h/--app-top: Auf dem iPhone legt sich die Bildschirmtastatur über die Seite, ohne sie zu
 * verkleinern; Leisten und Eingabefelder am unteren Rand wären sonst verdeckt.
 */
export function useVisibleHeight(on: boolean) {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!on || !vv) return;
    const st = document.documentElement.style;
    const set = () => {
      if (Math.abs(vv.scale - 1) > 0.02) return; // Seite ist vergrößert: Höhe so lassen
      st.setProperty('--app-h', `${Math.round(vv.height)}px`);
      st.setProperty('--app-top', `${Math.round(vv.offsetTop)}px`);
    };
    set();
    vv.addEventListener('resize', set);
    vv.addEventListener('scroll', set);
    return () => {
      vv.removeEventListener('resize', set); vv.removeEventListener('scroll', set);
      st.removeProperty('--app-h'); st.removeProperty('--app-top');
    };
  }, [on]);
}

/** Beschriftung ohne Tastenkürzel wie „(R)“ oder „(Strg+D)“, wenn mobil keine Tastatur da ist */
export const tk = (k: TKey) => (isMobile() ? t(k).replace(/ \((?:[A-Z]|(?:Strg|Ctrl)\+[A-Z])\)$/, '') : t(k));
