import { describe, expect, it } from 'vitest';
import { Doc } from '../../model/doc';
import type { Entity } from '../../model/types';
import { expired, restoreOps, type BackupMeta } from '../../sync/backup';

(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame ??= () => 0;
const fac = (id: string, name = id) => ({ id, type: 'factory', v: 0, name, order: 1 }) as Entity;

describe('Sicherungen', () => {
  it('Zurückholen stellt Geändertes und Gelöschtes her, entfernt Neues und ist ein Rückgängig-Schritt', () => {
    const d = new Doc();
    d.commit(['a', 'b', 'c'].map((i) => ({ t: 'put' as const, e: fac(i) })));
    const saved = JSON.parse(JSON.stringify(d.snapshot())) as Entity[];
    d.patch('a', { name: 'neu' } as Partial<Entity>); d.del(['b']); d.put(fac('x'));
    const ops = restoreOps(d, saved);
    expect(ops).toHaveLength(3); // c ist unverändert
    d.commit(ops);
    expect(d.factories().map((f) => f.name)).toEqual(['a', 'b', 'c']);
    d.undo();
    expect(d.factories().map((f) => f.name).sort()).toEqual(['c', 'neu', 'x']);
  });
  it('erkennt Gleiches trotz anderer Feldreihenfolge', () => {
    const d = new Doc();
    d.put(fac('a'));
    expect(restoreOps(d, [{ order: 1, name: 'a', v: 5, type: 'factory', id: 'a' } as Entity])).toEqual([]);
  });
  it('dünnt aus: neueste 6, eine je Stunde, eine je Tag, von Hand bleibt', () => {
    const now = Date.UTC(2027, 0, 20, 12), min = 60000;
    const list = Array.from({ length: 30 * 24 * 6 }, (_, i): BackupMeta => ({ id: String(i), world: 'w', at: now - i * 10 * min, kind: 'auto', factories: 1, buildings: 1, sig: '' }));
    const old: BackupMeta = { ...list[0], id: 'hand', kind: 'manual', at: now - 300 * 24 * 60 * min };
    const gone = new Set(expired([...list, old], now).map((b) => b.id));
    const kept = list.filter((b) => !gone.has(b.id));
    expect(gone.has('hand')).toBe(false);
    expect(kept.slice(0, 6).map((b) => b.id)).toEqual(['0', '1', '2', '3', '4', '5']);
    expect(kept.length).toBeGreaterThan(35); expect(kept.length).toBeLessThan(48);
    expect(now - kept[kept.length - 1].at).toBeGreaterThan(13 * 24 * 60 * min);
  });
});
