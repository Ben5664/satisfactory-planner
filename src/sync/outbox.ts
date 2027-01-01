/**
 * Postausgang: Änderungen, die der Server noch nicht bestätigt hat, liegen zusätzlich im Browser. Geht die Seite während
 * einer Störung zu, werden sie beim nächsten Öffnen der Welt nachgesendet. Jedes Fenster hat seinen eigenen Eintrag.
 */
const PREFIX = 'sp.outbox.';
export interface OutRow { id: string; updated_at: number }

/** Speichern; eine leere Liste entfernt den Eintrag. false = Browser-Speicher voll. */
export function saveOutbox(worldId: string, session: string, rows: OutRow[]): boolean {
  const k = `${PREFIX}${worldId}.${session}`;
  try { if (rows.length) localStorage.setItem(k, JSON.stringify(rows)); else localStorage.removeItem(k); return true; } catch { return false; }
}

const keys = (worldId: string) => {
  const out: string[] = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(`${PREFIX}${worldId}.`)) out.push(k); }
  return out;
};

/** Liegengebliebenes aller Fenster, je Objekt die neueste Fassung. `done` räumt die gelesenen Einträge weg. */
export function readOutbox<T extends OutRow>(worldId: string): { rows: T[]; done(): void } {
  const ks = keys(worldId), by = new Map<string, T>();
  for (const k of ks) {
    try {
      for (const r of JSON.parse(localStorage.getItem(k) || '[]') as T[]) { const o = by.get(r.id); if (!o || o.updated_at <= r.updated_at) by.set(r.id, r); }
    } catch { /* unlesbarer Eintrag */ }
  }
  return { rows: [...by.values()], done: () => { for (const k of ks) localStorage.removeItem(k); } };
}

export const clearOutbox = (worldId: string) => { for (const k of keys(worldId)) localStorage.removeItem(k); };
