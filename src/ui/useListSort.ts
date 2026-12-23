import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';

/** Maus/Stift: ab dieser Strecke (px) wird gezogen. Finger: so lange (ms) halten, damit Scrollen möglich bleibt. */
const START_DIST = 5, HOLD_MS = 300, EDGE = 36;

interface Sort { id: string; from: number; to: number; dy: number; h: number }

/**
 * Einträge einer senkrechten Liste durch Festhalten und Ziehen umsortieren. Die Liste selbst ändert sich erst beim
 * Loslassen (`onMove`), vorher werden die Zeilen nur verschoben gezeichnet. Esc bricht ab.
 */
export function useListSort(ids: string[], onMove: (id: string, to: number) => void, enabled: boolean) {
  const listRef = useRef<HTMLUListElement>(null);
  const [sort, setSort] = useState<Sort | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const move = useRef(onMove);
  useEffect(() => { move.current = onMove; });

  // Liste ändert sich während des Ziehens (z. B. löscht ein Mitspieler eine Fabrik): abbrechen statt falsch ablegen
  const key = ids.join();
  useEffect(() => () => stop.current?.(), [key, enabled]);

  const start = (id: string, e: ReactPointerEvent<HTMLLIElement>) => {
    if (!enabled || e.button !== 0 || !e.isPrimary || (e.target as HTMLElement).closest('input, button')) return;
    const list = listRef.current;
    const from = ids.indexOf(id);
    if (!list || from < 0) return;
    stop.current?.();
    const scroller = list.closest<HTMLElement>('.sidebar');
    const pid = e.pointerId, touch = e.pointerType === 'touch';
    const x0 = e.clientX, y0 = e.clientY, s0 = scroller?.scrollTop ?? 0;
    let y = y0, active = false, raf = 0, hold = 0, cur: Sort = { id, from, to: from, dy: 0, h: 0 };
    let rows: { top: number; h: number }[] = [];

    const update = () => {
      const last = rows[rows.length - 1], own = rows[from];
      const raw = y - y0 + (scroller?.scrollTop ?? 0) - s0;
      const dy = Math.max(rows[0].top - own.top, Math.min(last.top + last.h - own.top - own.h, raw));
      // Zielplatz: so viele andere Zeilen liegen mit ihrer Mitte über der gezogenen Kante
      const to = rows.filter((r, i) => i !== from && (i < from ? own.top + dy >= r.top + r.h / 2 : own.top + own.h + dy > r.top + r.h / 2)).length;
      cur = { id, from, to, dy, h: own.h };
      setSort(cur);
    };
    const autoScroll = () => {
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        const d = y < r.top + EDGE ? y - r.top - EDGE : y > r.bottom - EDGE ? y - r.bottom + EDGE : 0;
        const before = scroller.scrollTop;
        if (d) scroller.scrollTop += Math.max(-12, Math.min(12, d / 3));
        if (scroller.scrollTop !== before) update();
      }
      raf = requestAnimationFrame(autoScroll);
    };
    const begin = () => {
      active = true;
      rows = [...list.children].map((c) => ({ top: (c as HTMLElement).offsetTop, h: (c as HTMLElement).offsetHeight }));
      document.body.classList.add('list-sorting');
      update();
      raf = requestAnimationFrame(autoScroll);
    };
    const end = () => {
      clearTimeout(hold); cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', end);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('touchmove', onTouch);
      window.removeEventListener('contextmenu', onMenu, true);
      document.body.classList.remove('list-sorting');
      stop.current = null;
      if (active) {
        // Der Klick nach dem Loslassen soll die Fabrik nicht auch noch öffnen
        const eat = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault(); };
        window.addEventListener('click', eat, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', eat, true), 0);
      }
      setSort(null);
    };
    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      y = ev.clientY;
      if (active) { update(); return; }
      const dist = Math.hypot(ev.clientX - x0, y - y0);
      if (touch) { if (dist > 10) end(); } else if (dist > START_DIST) begin();
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      const done = active && cur.to !== cur.from;
      end();
      if (done) move.current(id, cur.to);
    };
    const onCancel = (ev: PointerEvent) => { if (ev.pointerId === pid) end(); };
    const onKey = (ev: KeyboardEvent) => { if (active && ev.key === 'Escape') { ev.stopPropagation(); end(); } };
    const onTouch = (ev: TouchEvent) => { if (active) ev.preventDefault(); };
    const onMenu = (ev: Event) => { if (active) ev.preventDefault(); };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', end);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('touchmove', onTouch, { passive: false });
    window.addEventListener('contextmenu', onMenu, true);
    if (touch) hold = window.setTimeout(begin, HOLD_MS);
    stop.current = end;
  };

  const style = (i: number): CSSProperties | undefined => {
    if (!sort) return undefined;
    if (i === sort.from) return { transform: `translateY(${sort.dy}px)` };
    const shift = i > sort.from && i <= sort.to ? -sort.h : i < sort.from && i >= sort.to ? sort.h : 0;
    return { transform: `translateY(${shift}px)` };
  };

  return { listRef, sortingId: sort?.id ?? null, start, style };
}
