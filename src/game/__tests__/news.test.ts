import { beforeEach, describe, expect, it } from 'vitest';
import { hasUnreadNews, markNewsRead, NEWS, newsVersion } from '../../news';

class Store {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
}
let s: Storage;
beforeEach(() => { s = new Store() as unknown as Storage; });

describe('Neuigkeiten', () => {
  it('Tage und Uhrzeiten absteigend, gültig und ohne Doppelte; Texte in beiden Sprachen', () => {
    const dates = NEWS.map((d) => d.date);
    expect(dates).toEqual([...new Set(dates)].sort().reverse());
    for (const d of NEWS) {
      expect(new Date(d.date + 'T12:00Z').toISOString().slice(0, 10)).toBe(d.date);
      expect(d.items.length).toBeGreaterThan(0);
      expect(new Set(d.items.map((i) => i.de[0])).size).toBe(d.items.length);
      const times = d.items.map((i) => i.at);
      expect(times).toEqual([...times].sort().reverse());
      for (const i of d.items) { expect(i.at).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/); expect(i.by.trim()).not.toBe(''); }
      for (const i of d.items) for (const x of [...i.de, ...i.en]) expect(x.trim()).not.toBe('');
    }
  });
  it('Punkt: nicht beim ersten Besuch, aber für alle, die den Planer schon kennen', () => {
    expect(hasUnreadNews(s)).toBe(false);
    s = new Store() as unknown as Storage; s.setItem('sp.name', 'Ben');
    expect(hasUnreadNews(s)).toBe(true);
    markNewsRead(s);
    expect(hasUnreadNews(s)).toBe(false);
  });
  it('Neuer Eintrag am selben oder an einem neuen Tag ändert den Stand', () => {
    s.setItem('sp.news', 'alt');
    expect(hasUnreadNews(s)).toBe(true);
    const [top, ...rest] = NEWS;
    expect(newsVersion([{ ...top, items: [top.items[0], ...top.items] }, ...rest])).not.toBe(newsVersion());
    expect(newsVersion([{ date: '2099-01-01', items: [top.items[0]] }, ...NEWS])).not.toBe(newsVersion());
  });
});
