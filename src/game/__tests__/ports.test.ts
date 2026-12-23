import { describe, it, expect } from 'vitest';
import { portPos, ports } from '../geometry';
import type { NodeEntity } from '../../model/types';

const refinery = (rot: number): NodeEntity =>
  ({ id: 'r', type: 'node', factoryId: 'f', v: 0, kind: 'machine', building: 'Desc_OilRefinery_C', clock: 1, sloops: 0, x: 0, y: 0, rot } as NodeEntity);

describe('Anschlüsse der Raffinerie wie im Spiel', () => {
  it('Reihenfolge der Indizes bleibt Band, Rohr (bestehende Verbindungen passen weiter)', () => {
    expect(ports(refinery(0)).map((p) => [p.out, p.fluid])).toEqual([[false, false], [false, true], [true, false], [true, true]]);
  });

  it.each([0, 1, 2, 3])('Rohre liegen in Flussrichtung links, Bänder rechts (Drehung %i)', (rot) => {
    const n = refinery(rot);
    const front = portPos(n, 2);
    // Rechts der Flussrichtung (y zeigt im Plan nach unten)
    const right = [-front.dy, front.dx];
    for (const [belt, pipe] of [[0, 1], [2, 3]]) {
      const b = portPos(n, belt), p = portPos(n, pipe);
      expect((b.x - p.x) * right[0] + (b.y - p.y) * right[1]).toBeGreaterThan(0);
    }
  });
});
