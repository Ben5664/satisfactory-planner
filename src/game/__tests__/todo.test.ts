import { describe, expect, it } from 'vitest';
import { Doc } from '../../model/doc';
import type { Entity, TodoEntity } from '../../model/types';
import { worldOverview } from '../overview';
import { summarize, type Edit } from '../changelog';
import { changeText } from '../../ui/logText';

(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame ??= () => 0;
const todo = (id: string, order: number, p: Partial<TodoEntity> = {}): TodoEntity => ({ id, type: 'todo', v: 1, factoryId: 'F', text: id, order, ...p });
const world = () => {
  const d = new Doc();
  d.load([{ id: 'F', type: 'factory', name: 'F', v: 1 }, { id: 'G', type: 'factory', name: 'G', v: 1 }, todo('b', 2), todo('a', 1), todo('c', 0, { done: true }), todo('g', 1, { factoryId: 'G' })] as Entity[]);
  return d;
};

describe('To-dos einer Fabrik', () => {
  it('offene zuerst, in der Reihenfolge des Eintragens, nur die der Fabrik', () => {
    expect(world().todos('F').map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });
  it('stehen offen in der Übersicht, auch bei Fabriken ohne Status', () => {
    const w = worldOverview(world());
    expect(w.todos).toBe(3);
    expect(w.factories.map((r) => r.todos.map((x) => x.id))).toEqual([['a', 'b'], ['g']]);
  });
  it('lösen keine neue Berechnung der Fabrik aus', () => {
    const d = world(), rev = d.factoryRev.get('F'), all = d.rev;
    d.patch<TodoEntity>('a', { done: true });
    d.del(['b']);
    expect(d.factoryRev.get('F')).toBe(rev);
    expect(d.rev).toBeGreaterThan(all);
  });
  it('verschwinden mit der Fabrik und kommen mit Rückgängig zurück', () => {
    const d = world();
    d.deleteFactory('F');
    expect(d.todos('F')).toEqual([]);
    expect(d.todos('G')).toHaveLength(1);
    d.undo();
    expect(d.todos('F')).toHaveLength(3);
  });
  it('stehen lesbar im Änderungsverlauf', () => {
    const text = (...e: Edit[]) => summarize(e, () => undefined).map(changeText);
    const a = todo('a', 1, { text: 'Strom anschließen' });
    expect(text({ after: a })).toEqual(['To-do „Strom anschließen“: hinzugefügt']);
    expect(text({ before: a, after: { ...a, done: true } })).toEqual(['To-do „Strom anschließen“: erledigt']);
    expect(text({ before: { ...a, done: true }, after: a })).toEqual(['To-do „Strom anschließen“: wieder offen']);
    expect(text({ before: a, after: { ...a, text: 'Strom prüfen' } })).toEqual(['To-do: Text „Strom anschließen“ → „Strom prüfen“']);
  });
});
