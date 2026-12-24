/**
 * Fingergesten für die Zeichenflächen (Detailplan, Gesamtplan, Kompaktansicht): Tippen, Doppeltippen, langes Drücken,
 * Ziehen mit einem Finger, Zoomen und Verschieben mit zwei Fingern. Maus und Stift laufen nicht hierüber, sie behalten
 * ihre bisherige Bedienung.
 */
export interface GestureHandlers {
  tap(x: number, y: number, target: Element): void;
  /** Zweites Tippen kurz nach dem ersten an derselben Stelle (`tap` kam für das erste schon) */
  doubleTap(x: number, y: number, target: Element): void;
  longPress?(x: number, y: number, target: Element): void;
  /** Finger bewegt sich; x/y = wo er aufgesetzt hat */
  dragStart(x: number, y: number, target: Element): void;
  dragMove(x: number, y: number): void;
  dragEnd(x: number, y: number): void;
  /** Abgebrochen, z. B. weil ein zweiter Finger dazukam: nichts übernehmen */
  dragCancel(): void;
  /** Zwei Finger: Mittelpunkt, Zoomfaktor und Verschiebung seit dem letzten Aufruf */
  pinch(cx: number, cy: number, factor: number, dx: number, dy: number): void;
}

/** Bis zu dieser Strecke (px) gilt es als Tippen; langes Drücken und Doppeltippen in ms */
export const SLOP = 9, LONG_MS = 480, DOUBLE_MS = 320, DOUBLE_DIST = 30;

type Pt = { x: number; y: number };

export function attachGestures(el: HTMLElement | SVGElement, get: () => GestureHandlers): () => void {
  const pts = new Map<number, Pt>();
  /** press = Finger liegt still, drag = zieht, pinch = zwei Finger, rest = Geste vorbei, Finger noch unten */
  let state: 'idle' | 'press' | 'drag' | 'pinch' | 'rest' = 'idle';
  let start: Pt = { x: 0, y: 0 }, target: Element = el;
  let timer = 0;
  let last: (Pt & { t: number }) | null = null;
  let pin = { x: 0, y: 0, d: 1 };

  const two = () => {
    const [a, b] = [...pts.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  const stopTimer = () => { clearTimeout(timer); timer = 0; };
  const reset = () => { stopTimer(); if (state === 'drag') get().dragCancel(); pts.clear(); state = 'idle'; };

  const down = (ev: Event) => {
    const e = ev as PointerEvent;
    if (e.pointerType !== 'touch') return;
    e.stopPropagation();
    // Neuer erster Finger: Reste einer verlorenen Geste verwerfen
    if (e.isPrimary && pts.size) reset();
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) {
      // Offene Auswahllisten und Menüs schließen sich über mousedown; Eingaben übernehmen ihren Wert beim Verlassen
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      (document.activeElement as HTMLElement | null)?.blur?.();
      state = 'press';
      start = { x: e.clientX, y: e.clientY };
      target = e.target as Element;
      stopTimer();
      timer = window.setTimeout(() => {
        const h = get();
        if (state !== 'press' || !h.longPress) return;
        state = 'rest'; last = null;
        h.longPress(start.x, start.y, target);
      }, LONG_MS);
    } else if (pts.size === 2) {
      stopTimer();
      if (state === 'drag') get().dragCancel();
      state = 'pinch'; last = null;
      pin = two();
    }
  };

  const move = (e: PointerEvent) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (state === 'press') {
      if (Math.hypot(p.x - start.x, p.y - start.y) <= SLOP) return;
      stopTimer();
      state = 'drag'; last = null;
      get().dragStart(start.x, start.y, target);
    }
    if (state === 'drag') get().dragMove(p.x, p.y);
    else if (state === 'pinch' && pts.size >= 2) {
      const n = two();
      get().pinch(n.x, n.y, n.d / pin.d, n.x - pin.x, n.y - pin.y);
      pin = n;
    }
  };

  const up = (e: PointerEvent) => {
    if (!pts.delete(e.pointerId)) return;
    stopTimer();
    const x = e.clientX, y = e.clientY, was = state;
    // Nach dem Zoomen erst wieder reagieren, wenn alle Finger weg sind, sonst springt die Ansicht
    state = pts.size ? 'rest' : 'idle';
    if (was === 'drag') get().dragEnd(x, y);
    else if (was === 'press') {
      const now = e.timeStamp;
      if (last && now - last.t < DOUBLE_MS && Math.hypot(x - last.x, y - last.y) < DOUBLE_DIST) { last = null; get().doubleTap(x, y, target); }
      else { last = { x, y, t: now }; get().tap(x, y, target); }
    }
  };

  const cancel = (e: PointerEvent) => {
    if (!pts.delete(e.pointerId)) return;
    stopTimer();
    if (state === 'drag') get().dragCancel();
    state = pts.size ? 'rest' : 'idle';
  };

  // Der Browser schickt nach dem Tippen Mausereignisse an die Stelle hinterher. Die träfen Knöpfe, die durch das Tippen
  // gerade erst dort erschienen sind (z. B. „Löschen“ in der Auswahl-Leiste).
  // Dasselbe beim Bewegen: Sonst wertet Chrome schnelles Wischen als Scrollen mit Schwung und verschluckt den nächsten Tipp.
  const noNative = (e: Event) => { if (e.cancelable) e.preventDefault(); };
  /** Zeigerereignisse des Fingers nicht zusätzlich an die Maus-Bedienung geben */
  const mute = (e: Event) => { if ((e as PointerEvent).pointerType === 'touch') e.stopPropagation(); };
  const muted = ['pointermove', 'pointerup', 'pointercancel', 'pointerover', 'pointerout'];

  el.addEventListener('pointerdown', down);
  el.addEventListener('touchmove', noNative, { passive: false });
  el.addEventListener('touchend', noNative, { passive: false });
  for (const k of muted) el.addEventListener(k, mute);
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('blur', reset);
  return () => {
    stopTimer();
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('touchmove', noNative);
    el.removeEventListener('touchend', noNative);
    for (const k of muted) el.removeEventListener(k, mute);
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('blur', reset);
  };
}
