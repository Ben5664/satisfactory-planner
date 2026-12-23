import { describe, it, expect, beforeAll } from 'vitest';
import { Doc } from '../../model/doc';
import { defaultBoxPos, moveFactory } from '../../model/factoryOrder';
import type { FactoryEntity } from '../../model/types';

beforeAll(() => { (globalThis as unknown as { requestAnimationFrame: (cb: () => void) => void }).requestAnimationFrame = (cb) => setTimeout(cb, 0); });

const make = (orders: (number | undefined)[], placed = true) => {
  const d = new Doc();
  d.load(orders.map((order, i): FactoryEntity => ({ id: 'ABCDE'[i], type: 'factory', name: 'ABCDE'[i], order, v: 1, ...(placed ? { gx: i, gy: i } : {}) })));
  return d;
};
const seq = (d: Doc) => d.factories().map((f) => f.id).join('');

describe('Reihenfolge der Fabriken', () => {
  it('verschiebt nach oben, unten, an Anfang und Ende', () => {
    for (const [id, to, want] of [['D', 1, 'ADBC'], ['A', 2, 'BCAD'], ['C', 0, 'CABD'], ['B', 3, 'ACDB'], ['B', 1, 'ABCD']] as const) {
      const d = make([10, 20, 30, 40]);
      moveFactory(d, id, to);
      expect(seq(d)).toBe(want);
    }
  });

  it('ändert nur die verschobene Fabrik und lässt sich rückgängig machen', () => {
    const d = make([10, 20, 30, 40]);
    const sent: string[] = [];
    d.setSender((ops) => ops.forEach((o) => sent.push(o.t === 'put' ? o.e.id : o.id)));
    moveFactory(d, 'D', 1);
    expect(sent).toEqual(['D']);
    d.undo();
    expect(seq(d)).toBe('ABCD');
  });

  it('kommt mit fehlenden, gleichen und beliebig eng liegenden Werten zurecht', () => {
    const d = make([undefined, undefined, undefined, 5, 5]);
    moveFactory(d, 'E', 1);
    expect(seq(d)).toBe('AEBCD');
    const now = Date.now(), e = make([now, now + 1, now + 2]);
    for (let i = 0; i < 100; i++) {
      const last = e.factories()[2].id;
      const want = seq(e)[0] + last + seq(e)[1];
      moveFactory(e, last, 1);
      expect(seq(e)).toBe(want);
    }
  });

  it('lässt Kästen ohne feste Position im Gesamtplan stehen', () => {
    const d = make([10, 20, 30], false);
    moveFactory(d, 'C', 0);
    expect(d.get<FactoryEntity>('A')).toMatchObject({ gx: defaultBoxPos(0).x, gy: defaultBoxPos(0).y });
    expect(d.get<FactoryEntity>('C')).toMatchObject({ gx: defaultBoxPos(2).x, gy: defaultBoxPos(2).y });
  });

  it('Betrachter können nicht umsortieren', () => {
    const d = make([10, 20]);
    d.readOnly = true;
    moveFactory(d, 'B', 0);
    expect(seq(d)).toBe('AB');
  });
});
