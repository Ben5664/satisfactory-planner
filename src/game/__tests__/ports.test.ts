import { describe, it, expect } from 'vitest';
import { portPos, ports } from '../geometry';
import type { NodeEntity } from '../../model/types';

const machine = (building: string, rot = 0): NodeEntity =>
  ({ id: 'm', type: 'node', factoryId: 'f', v: 0, kind: 'machine', building, clock: 1, sloops: 0, x: 0, y: 0, rot } as NodeEntity);

/** Anschlüsse einer Seite in Flussrichtung von links nach rechts: B = Band, R = Rohr. */
function order(n: NodeEntity, out: boolean): string {
  const ps = ports(n);
  const front = portPos(n, ps.findIndex((p) => p.out));
  // Rechts der Flussrichtung (y zeigt im Plan nach unten)
  const right = [-front.dy, front.dx];
  return ps.map((p, i) => ({ p, pos: portPos(n, i) }))
    .filter(({ p }) => p.out === out)
    .map(({ p, pos }) => ({ c: p.fluid ? 'R' : 'B', d: pos.x * right[0] + pos.y * right[1] }))
    .sort((a, b) => a.d - b.d).map(({ c }) => c).join('');
}

describe('Lage der Band- und Rohranschlüsse wie im Spiel', () => {
  // Quelle: Satisfactory Schematics v0.4.0 (Anschlusspositionen aus den Spieldateien)
  describe.each([
    ['Raffinerie', 'Desc_OilRefinery_C', 'RB', 'RB'],
    ['Quantenkodierer', 'Desc_QuantumEncoder_C', 'RBBB', 'RB'],
    ['Mixer', 'Desc_Blender_C', 'BBRR', 'BR'],
    ['Konverter', 'Desc_Converter_C', 'BB', 'BR'],
    ['Teilchenbeschleuniger', 'Desc_HadronCollider_C', 'BBR', 'B'],
  ])('%s', (_name, building, ins, outs) => {
    it.each([0, 1, 2, 3])('Drehung %i', (rot) => {
      expect(order(machine(building, rot), false)).toBe(ins);
      expect(order(machine(building, rot), true)).toBe(outs);
    });
  });

  it('Reihenfolge der Indizes bleibt erst Bänder, dann Rohre (bestehende Verbindungen passen weiter)', () => {
    const kinds = (b: string) => ports(machine(b)).map((p) => (p.out ? 'o' : 'i') + (p.fluid ? 'R' : 'B')).join(' ');
    expect(kinds('Desc_OilRefinery_C')).toBe('iB iR oB oR');
    expect(kinds('Desc_QuantumEncoder_C')).toBe('iB iB iB iR oB oR');
  });
});
