import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Entry, Place } from '../../state/navigation';
import type { RouteEntity } from '../../model/types';

beforeAll(() => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
  vi.stubGlobal('localStorage', mem());
  vi.stubGlobal('sessionStorage', mem());
  vi.stubGlobal('requestAnimationFrame', () => 0);
});

const w = { kind: 'local', id: 'w', name: 'Welt', role: 'owner' } as const;
const at = (place: Partial<Place>, over?: boolean): Entry => ({ sp: 1, world: w, place: { view: 'plan', factoryId: 'a', ...place }, over: over || undefined });

describe('Verlauf im Browser', () => {
  it('jede Ansicht ist ein eigener Schritt, dieselbe Ansicht keiner', async () => {
    const { nextSteps } = await import('../../state/navigation');
    expect(nextSteps(null, at({}))).toEqual([{ do: 'replace', entry: at({}) }]);
    expect(nextSteps(at({}), at({}))).toEqual([]);
    expect(nextSteps(at({}), at({ view: 'global' }))).toEqual([{ do: 'push', entry: at({ view: 'global' }) }]);
    expect(nextSteps(at({}), at({ factoryId: 'b' }))).toHaveLength(1);
  });
  it('ein Blatt ist ein Schritt; Schließen nimmt ihn zurück, Wechseln ersetzt ihn', async () => {
    const { nextSteps } = await import('../../state/navigation');
    expect(nextSteps(at({}), at({}, true))).toEqual([{ do: 'push', entry: at({}, true) }]);
    expect(nextSteps(at({}, true), at({}))).toEqual([{ do: 'back' }]);
    expect(nextSteps(at({}, true), at({ factoryId: 'b' }))).toEqual([{ do: 'replace', entry: at({ factoryId: 'b' }) }]);
    expect(nextSteps(at({ view: 'recipes' }), at({}, true))).toEqual([{ do: 'push', entry: at({}) }, { do: 'push', entry: at({}, true) }]);
  });
  it('eine gelöschte Fabrik bleibt nicht im Verlauf stehen', async () => {
    const { nextSteps } = await import('../../state/navigation');
    expect(nextSteps(at({ factoryId: 'weg' }), at({}), true)).toEqual([{ do: 'replace', entry: at({}) }]);
  });
  it('gespeicherter Ort wird geprüft', async () => {
    const { validPlace } = await import('../../state/navigation');
    const has = (id: string) => id === 'a';
    expect(validPlace({ view: 'overview', factoryId: 'a', tab: 'todos' }, has, 'x')).toMatchObject({ view: 'overview', factoryId: 'a', tab: 'todos' });
    expect(validPlace({ view: 'plan', factoryId: 'weg', tab: 'quatsch' }, has, 'x')).toMatchObject({ factoryId: 'x', tab: undefined });
    expect(validPlace({ view: 'gibtsnicht' }, has, 'x')).toBeNull();
    expect(validPlace(null, has, 'x')).toBeNull();
  });
});

describe('Entwurf im automatischen Planer', () => {
  it('bleibt je Fabrik erhalten; verschwundene Zulieferungen verlieren nur ihre Herkunft', async () => {
    const { loadDraft, saveDraft, dropDraft } = await import('../../state/plannerDraft');
    const input = {
      targets: [{ item: 'Desc_IronPlate_C', rate: 40 }], inputs: [{ item: 'Desc_IronIngot_C', rate: 10, from: 'weg' }, { item: 'Desc_Cement_C', rate: 5, from: 'da' }],
      objective: 'power' as const, maxClock: 150, purity: 'pure' as const, miner: '', nodes: [], nodeClock: 100, mineOthers: false, asLine: true, lineName: 'Platten', chosen: {}, pack: { on: false, w: 12, l: 12, floors: 3 },
    };
    saveDraft('w:a', input, { sig: 's', res: null, ideas: null, mineSet: null, maxReq: null, adjRate: null, adj: null });
    const d = loadDraft('w:a', (id) => id === 'da')!;
    expect(d.input).toMatchObject({ lineName: 'Platten', objective: 'power', targets: input.targets });
    expect(d.input.inputs.map((r) => r.from)).toEqual([undefined, 'da']);
    expect(loadDraft('w:b', () => true)).toBeNull();
    dropDraft('w:a');
    expect(loadDraft('w:a', () => true)).toBeNull();
  });
});

describe('Fabrik löschen', () => {
  it('ein Rückgängig holt Fabrik und Halte zusammen zurück', async () => {
    const { Doc } = await import('../../model/doc');
    const d = new Doc();
    for (const id of ['a', 'b']) d.put({ id, type: 'factory', name: id, order: 1, v: 0 });
    d.put({ id: 'r', type: 'route', name: 'R', vehicle: 'train', count: 1, roundTrip: 300, stops: [{ factoryId: 'a' }, { factoryId: 'b' }], v: 0 } as unknown as RouteEntity);
    d.deleteFactory('a');
    expect(d.factories()).toHaveLength(1);
    expect(d.get<RouteEntity>('r')!.stops).toHaveLength(1);
    d.undo();
    expect(d.factories()).toHaveLength(2);
    expect(d.get<RouteEntity>('r')!.stops).toHaveLength(2);
    d.redo();
    expect(d.factories()).toHaveLength(1);
    expect(d.get<RouteEntity>('r')!.stops).toHaveLength(1);
  });
});
