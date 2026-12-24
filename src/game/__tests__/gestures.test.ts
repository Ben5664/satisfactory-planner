import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachGestures, LONG_MS } from '../../canvas/gestures';

/** Zeigerereignis wie im Browser; auf der Fläche ausgelöst kommt es auch beim Fenster an */
const pointer = (type: string, pointerId: number, clientX: number, clientY: number, pointerType: string, timeStamp: number) => {
  const e = new Event(type);
  for (const [k, v] of Object.entries({ pointerId, clientX, clientY, pointerType, timeStamp, isPrimary: pointerId === 1 })) Object.defineProperty(e, k, { value: v });
  return e;
};

describe('Fingergesten', () => {
  let el: EventTarget, log: string[], off: () => void, now: number;
  const send = (type: string, id: number, x: number, y: number, pt = 'touch') => {
    const make = () => pointer(type, id, x, y, pt, now);
    if (type !== 'pointerdown') window.dispatchEvent(make());
    el.dispatchEvent(make());
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms) }));
    vi.stubGlobal('document', { activeElement: null });
    vi.stubGlobal('MouseEvent', Event);
    el = new EventTarget(); log = []; now = 1000;
    const h = {
      tap: () => log.push('tap'), doubleTap: () => log.push('double'), longPress: () => log.push('long'),
      dragStart: (x: number, y: number) => log.push(`start ${x},${y}`), dragMove: (x: number, y: number) => log.push(`move ${x},${y}`),
      dragEnd: () => log.push('end'), dragCancel: () => log.push('cancel'),
      pinch: (_x: number, _y: number, f: number) => log.push(`pinch ${f}`),
    };
    off = attachGestures(el as HTMLElement, () => h as never);
  });
  afterEach(() => { off(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('unterscheidet Tippen, Doppeltippen und zwei einzelne Tipper', () => {
    const tap = (x: number) => { send('pointerdown', 1, x, 10); send('pointerup', 1, x + 3, 10); };
    tap(10); now += 150; tap(12); now += 150; tap(12); now += 100; tap(200);
    expect(log).toEqual(['tap', 'double', 'tap', 'tap']);
  });
  it('zieht ab der Aufsetzstelle, wackelnde Finger ziehen nicht', () => {
    send('pointerdown', 1, 10, 10); send('pointermove', 1, 14, 10); expect(log).toEqual([]);
    send('pointermove', 1, 40, 10); send('pointerup', 1, 40, 10);
    expect(log).toEqual(['start 10,10', 'move 40,10', 'end']);
  });
  it('langes Drücken löst danach weder Tippen noch Ziehen aus', () => {
    send('pointerdown', 1, 10, 10); vi.advanceTimersByTime(LONG_MS + 10);
    send('pointermove', 1, 80, 80); send('pointerup', 1, 80, 80);
    expect(log).toEqual(['long']);
  });
  it('zweiter Finger bricht das Ziehen ab und zoomt; der übrige Finger verschiebt nichts', () => {
    send('pointerdown', 1, 0, 0); send('pointermove', 1, 100, 0);
    send('pointerdown', 2, 200, 0); send('pointermove', 2, 300, 0);
    send('pointerup', 2, 300, 0); send('pointermove', 1, 50, 0); send('pointerup', 1, 50, 0);
    expect(log).toEqual(['start 0,0', 'move 100,0', 'cancel', 'pinch 2']);
  });
  it('vom System abgebrochenes Ziehen übernimmt nichts, die Maus läuft nicht über die Gesten', () => {
    send('pointerdown', 1, 0, 0); send('pointermove', 1, 100, 0); send('pointercancel', 1, 100, 0);
    expect(log).toEqual(['start 0,0', 'move 100,0', 'cancel']);
    log.length = 0;
    send('pointerdown', 1, 0, 0, 'mouse'); send('pointermove', 1, 90, 0, 'mouse'); send('pointerup', 1, 90, 0, 'mouse');
    expect(log).toEqual([]);
  });
});
