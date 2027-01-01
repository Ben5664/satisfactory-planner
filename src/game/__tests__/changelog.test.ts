import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Doc } from '../../model/doc';
import type { Entity, FactoryEntity, LineEntity, NodeEntity, SettingsEntity } from '../../model/types';
import { Recorder, matches, type LogEntry, type LogGone } from '../changelog';
import { changeText, headline, rows } from '../../ui/logText';

(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame ??= () => 0;
const node = (id: string, p: Partial<NodeEntity> = {}): NodeEntity => ({ id, type: 'node', v: 0, factoryId: 'F', kind: 'machine', building: 'Desc_ConstructorMk1_C', recipe: 'Recipe_IronPlate_C', clock: 1, sloops: 0, x: 0, y: 0, ...p });
const factory = (id = 'F', name = 'Stahlwerk'): FactoryEntity => ({ id, type: 'factory', v: 0, name });

/** Welt mit Inhalt und laufendem Verlauf; `log` = gespeicherter Stand wie auf dem Server */
function world(...start: Entity[]) {
  const d = new Doc(), log = new Map<string, LogEntry>();
  d.userId = 'ben';
  d.load(start);
  const r = new Recorder(() => ({ by: 'ben', n: 'Ben' }), (id) => d.get(id), (e: LogEntry | LogGone) => { if ('gone' in e) log.delete(e.id); else log.set(e.id, e); });
  d.onLocal = (e, at, why) => r.record(e, at, why);
  d.onRemote = (ids) => r.touched(ids);
  return { d, r, all: () => { r.flush(); return [...log.values()].sort((a, b) => a.v - b.v); } };
}
const wait = (min: number) => vi.advanceTimersByTime(min * 60000);

describe('Änderungsverlauf', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2027-01-01T12:00:00Z')); });

  it('hält fest, wer was von welchem auf welchen Wert geändert hat', () => {
    const w = world(factory(), node('a'));
    w.d.patch<NodeEntity>('a', { clock: 1.5 });
    const [e] = w.all();
    expect(e).toMatchObject({ by: 'ben', f: 'F', fn: 'Stahlwerk' });
    expect(headline(e)).toBe('Konstruktor · Eisenplatte: Taktrate 100 % → 150 %');
    expect(matches(e, { id: 'a' })).toBe(true);
    expect(matches(e, { id: 'b' })).toBe(false);
  });

  it('fasst einige Minuten Arbeit zusammen und beginnt nach einer Pause neu', () => {
    const w = world(factory(), node('a'));
    w.d.patch<NodeEntity>('a', { clock: 1.5 });
    wait(1);
    w.d.patch<NodeEntity>('a', { clock: 2 });
    expect(w.all().map(headline)).toEqual(['Konstruktor · Eisenplatte: Taktrate 100 % → 200 %']);
    wait(3);
    w.d.patch<NodeEntity>('a', { clock: 1 });
    expect(w.all()).toHaveLength(2);
  });

  it('Rückgängig gleich danach hinterlässt keinen Eintrag, auch wenn er schon gespeichert war', () => {
    const w = world(factory(), node('a'));
    w.d.patch<NodeEntity>('a', { clock: 1.5 });
    expect(w.all()).toHaveLength(1);
    w.d.undo();
    expect(w.all()).toHaveLength(0);
  });

  it('schreibt Änderungen anderer nicht mir zu', () => {
    const w = world(factory(), node('a'));
    w.d.patch<NodeEntity>('a', { clock: 1.5 });
    const a = w.d.get<NodeEntity>('a')!;
    w.d.apply([{ t: 'put', e: a }], true); // eigenes Echo vom Server
    w.d.apply([{ t: 'put', e: { ...a, clock: 2, v: a.v + 1, by: 'felix' } }], true);
    wait(0.1);
    w.d.patch<NodeEntity>('a', { clock: 2.5 });
    expect(w.all().map(headline)).toEqual(['Konstruktor · Eisenplatte: Taktrate 100 % → 150 %', 'Konstruktor · Eisenplatte: Taktrate 200 % → 250 %']);
  });

  it('gleiche Gebäude stehen zusammen, die Überschrift zählt', () => {
    const w = world(factory(), ...['a', 'b', 'c'].map((i) => node(i)));
    w.d.batch(() => {
      for (const i of ['a', 'b', 'c']) w.d.patch<NodeEntity>(i, { recipe: 'Recipe_IronRod_C' });
      w.d.put(node('n', { kind: 'splitter', building: undefined, recipe: undefined }));
      w.d.put({ id: 'e', type: 'edge', v: 0, factoryId: 'F', from: 'a', to: 'n', fp: 1, tp: 0 });
    });
    const [e] = w.all();
    expect(headline(e)).toBe('3 Gebäude geändert · 1 Gebäude, 1 Band hinzugefügt');
    expect(rows(e).map(changeText)[0]).toBe('3× Konstruktor: Rezept Eisenplatte → Eisenstange');
  });

  it('Verschieben, Linien, Freischaltungen und Namen', () => {
    const line: LineEntity = { id: 'L', type: 'line', v: 0, factoryId: 'F', name: 'Platten', color: '#fff' };
    const w = world(factory(), line, node('a'), { id: 'settings', type: 'settings', v: 0, alts: [] } as SettingsEntity);
    w.d.patch<NodeEntity>('a', { x: 8, y: 8, lineId: 'L' });
    w.d.patch<FactoryEntity>('F', { name: 'Gießerei', order: 5, gx: 10, mx: 3, my: 4 });
    w.d.patch<SettingsEntity>('settings', { alts: ['Recipe_Alternate_Coal_2_C'] });
    const texts = w.all().flatMap((e) => e.c.map(changeText));
    expect(texts).toContain('Konstruktor · Eisenplatte: verschoben, Linie „Platten“');
    expect(texts).toContain('Fabrik „Stahlwerk“: Name „Stahlwerk“ → „Gießerei“');
    expect(texts.some((x) => x.startsWith('Einstellungen: freigeschaltet: '))).toBe(true);
  });

  it('reine Darstellung und festgehaltene Kartenlage sind keine Änderung', () => {
    const w = world(factory());
    w.d.patch<FactoryEntity>('F', { order: 5, gx: 10, gy: 2, mx: 3, my: 4 });
    expect(w.all()).toHaveLength(0);
    w.d.patch<FactoryEntity>('F', { mx: 100 });
    expect(w.all().map(headline)).toEqual(['Fabrik „Stahlwerk“: auf der Karte verschoben']);
  });

  it('gelöschte Fabrik ist eine Zeile, Importe zählen nur', () => {
    const w = world(factory(), node('a'), node('b'));
    w.d.deleteFactory('F');
    expect(w.all().map(headline)).toEqual(['Fabrik „Stahlwerk“: gelöscht (mit 2 Gebäuden)']);
    w.d.because('import', 'welt.json', () => w.d.commit([factory('G', 'Neu'), node('x', { factoryId: 'G' })].map((e) => ({ t: 'put' as const, e }))));
    const e = w.all().find((x) => x.w)!;
    expect(headline(e)).toBe('Datei importiert (welt.json) · 1 Fabrik, 1 Gebäude hinzugefügt');
    expect(e.c.every((c) => !c.ids)).toBe(true);
  });
});
