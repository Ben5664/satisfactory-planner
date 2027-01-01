import { useMemo, useState } from 'react';
import { ItemIcon } from './ItemIcon';
import { doc } from '../model/doc';
import { uid, type FactoryEntity } from '../model/types';
import { useUI } from '../state/ui';
import { t, fmtDuration } from '../i18n';
import { Picker } from './Picker';
import { itemOptions, needText } from './options';
import { goUnlocks } from '../state/overview';
import { itemName, BUILDINGS, buildingName, buildingAvailable, buildingUnlocked, unlockSet, fmt } from '../game/data';
import { worldMilestones } from '../game/progress';
import { factoryIO, factoryResult } from '../game/calc';
import { AWESOME, SMART_SPLITTER } from '../game/geometry';
import { buildHub, belowExisting, hubCandidates, hubItemOk, hubItems, hubLinks, sinkable, HUB_BLOCK, hubMode, hubContainer, containerCap, containersFor, producerRate, type HubMode } from '../game/hub';

/**
 * Zentrallager anlegen oder erweitern: Design wählen (Endlager oder Verteilungslager), Items auswählen
 * (Vorschläge aus den Fabriken), Layout bauen, noch freie Ein-/Ausgänge der Fabriken im Gesamtplan anschließen.
 */
export function HubDialog() {
  const ui = useUI();
  const close = () => ui.set({ hubOpen: false });
  const hubs = doc.factories().filter((f) => f.hub);
  const [target, setTarget] = useState<string>(hubs[0]?.id ?? 'new');
  const hubId = target === 'new' ? undefined : target;
  const [newMode, setNewMode] = useState<HubMode>('store');
  const mode: HubMode = hubId ? hubMode(doc.get<FactoryEntity>(hubId)) : newMode;
  const store = mode === 'store';
  const [name, setName] = useState(t('hubDefaultName'));
  const ms = worldMilestones(doc);
  const smart = buildingAvailable(SMART_SPLITTER, ms, unlockSet(doc.settings()));
  const sinkOk = buildingUnlocked(AWESOME, ms), canOver = sinkOk && smart;
  // Endlager: Überlauf nur auf Wunsch; Verteilungslager: Überlauf ist Standard
  const [overflowDist, setOverflowDist] = useState(true);
  const [overflowStore, setOverflowStore] = useState(false);
  const overflow = store ? overflowStore : overflowDist;
  const setOverflow = store ? setOverflowStore : setOverflowDist;
  const [autoLink, setAutoLink] = useState(true);
  const [useHours, setUseHours] = useState(false);
  const [hours, setHours] = useState(24);
  const have = useMemo(() => (hubId ? hubItems(doc, hubId) : new Set<string>()), [hubId]);
  // Endlager nimmt nur an: Vorschläge sind Items, die Fabriken ausgeben
  const cands = useMemo(() => hubCandidates(doc, hubId).filter((c) => !have.has(c.item) && (!store || c.producers.length)), [hubId, have, store]);
  /** heutige Liefermenge je Item aus den Fabriken mit freiem Ausgang */
  const rates = useMemo(() => {
    const io = new Map<string, Record<string, number>>();
    const sup = (f: string) => { if (!io.has(f)) io.set(f, factoryIO(doc, f, factoryResult(doc, f)).sup); return io.get(f)!; };
    const m = new Map<string, number>();
    for (const c of cands) m.set(c.item, producerRate(c, sup));
    return m;
  }, [cands]);
  const box = hubContainer(ms);
  const boxesFor = (it: string) => (useHours ? containersFor(it, rates.get(it) || 0, hours, ms) : 1);
  const [extra, setExtra] = useState<string[]>([]);
  const [sel, setSel] = useState<Set<string>>(() => new Set(hubCandidates(doc, hubs[0]?.id).filter((c) => c.producers.length).map((c) => c.item)));
  const fname = (id: string) => doc.get<FactoryEntity>(id)?.name || '?';
  const toggle = (it: string) => { const s = new Set(sel); if (s.has(it)) s.delete(it); else s.add(it); setSel(s); };
  const items = [...sel].filter((it) => !have.has(it));
  const nOver = overflow && canOver ? items.filter(sinkable).length : 0;
  const nSinks = Math.ceil(nOver / HUB_BLOCK);
  const nLinks = autoLink ? cands.filter((c) => sel.has(c.item)).reduce((a, c) => a + c.producers.length + (store ? 0 : c.consumers.length), 0) : 0;
  const nBoxes = items.reduce((a, it) => a + (store ? boxesFor(it) : 1), 0);
  const opts = useMemo(() => itemOptions().filter((o) => hubItemOk(o.value)), []);

  const create = () => {
    if (!items.length || doc.readOnly) return;
    let fid = hubId;
    doc.batch(() => {
      if (!fid) {
        const f: FactoryEntity = { id: uid(), type: 'factory', name: name.trim() || t('hubDefaultName'), hub: true, hubMode: mode, status: 'concept', notes: t(store ? 'hubStoreNotes' : 'hubNotes'), order: Date.now(), v: 0 };
        // Im Gesamtplan mittig unter die bestehenden Fabriken (Lieferanten links, Abnehmer rechts erreichbar)
        const placed = doc.factories().filter((x) => x.gx !== undefined && x.gy !== undefined);
        if (placed.length) {
          const xs = placed.map((x) => x.gx!), ys = placed.map((x) => x.gy!);
          f.gx = Math.round((Math.min(...xs) + Math.max(...xs)) / 2); f.gy = Math.max(...ys) + 320;
        }
        doc.put(f);
        fid = f.id;
      }
      const at = belowExisting(doc, fid);
      const boxes = store ? Object.fromEntries(items.map((it) => [it, boxesFor(it)])) : undefined;
      const { nodes, edges } = buildHub({ factoryId: fid, mode, boxes, items, ms, overflow, smart, originX: at.x, originY: at.y });
      const links = autoLink ? hubLinks(doc, fid, items, mode) : [];
      doc.commit([...nodes, ...edges, ...links].map((e) => ({ t: 'put' as const, e })));
    });
    close();
    ui.setFactory(fid!);
    ui.setView('global');
  };

  const fillInfo = (it: string) => {
    const r = rates.get(it) || 0;
    const n = boxesFor(it);
    const parts = [];
    if (r > 0) parts.push(`${fmt(r)}${t('perMin')}`);
    if (n > 1) parts.push(t('hubBoxes').replace('{n}', String(n)));
    if (r > 0) parts.push(t('hubFullIn').replace('{t}', fmtDuration((n * containerCap(box, it)) / r / 60, fmt)));
    return parts.join(' · ');
  };
  const row = (it: string, sub?: string) => (
    <label key={it} className="hub-item">
      <input type="checkbox" checked={sel.has(it)} onChange={() => toggle(it)} />
      <ItemIcon id={it} />
      <span className="grow">{itemName(it)}{sub && <small className="muted"> · {sub}</small>}</span>
      {store && sel.has(it) && <small className="muted">{fillInfo(it)}</small>}
      {overflow && canOver && !sinkable(it) && <small className="muted" title={t('hubNoSinkHint')}>{t('hubNoSink')}</small>}
    </label>
  );

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal hub-dialog">
        <header><h2><ItemIcon id="Desc_StorageContainerMk2_C" size={22} /> {t('hubTitle')}</h2><button className="x" onClick={close}>×</button></header>
        <div className="hub-body">
          <div className="field"><label>{t('hubDesign')}</label>
            <div className="seg">
              {(['store', 'dist'] as const).map((m) => (
                <button key={m} className={mode === m ? 'on' : ''} disabled={!!hubId && mode !== m} title={t(m === 'store' ? 'hubStoreHint' : 'hubDistHint')}
                  onClick={() => setNewMode(m)}>{m === 'store' ? t('hubStore') : t('hubDist')}</button>
              ))}
            </div>
          </div>
          <p className="muted small">{t(store ? 'hubStoreIntro' : 'hubIntro')}</p>
          <div className="grid2">
            <div className="field"><label>{t('hubTarget')}</label>
              <select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="new">{t('hubNew')}</option>
                {hubs.map((h) => <option key={h.id} value={h.id}>{t('hubExtend')}: {h.name}</option>)}
              </select>
            </div>
            {target === 'new' && (
              <div className="field"><label>{t('factoryName')}</label>
                <input value={name} onChange={(e) => setName(e.target.value)} />
              </div>
            )}
          </div>
          <h4>{t('hubSuggest')}</h4>
          {!cands.length && <div className="muted small">{t('hubNoCands')}</div>}
          <div className="hub-list">
            {cands.map((c) => row(c.item, [
              c.producers.length ? `${t('delivers')}: ${c.producers.map(fname).join(', ')}` : '',
              c.consumers.length && !store ? `${t('needs')}: ${c.consumers.map(fname).join(', ')}` : '',
            ].filter(Boolean).join(' · ')))}
            {extra.filter((it) => !cands.some((c) => c.item === it)).map((it) => row(it, t('hubManual')))}
          </div>
          <div className="field"><label>{t('hubAddItem')}</label>
            <Picker value={undefined} options={opts} placeholder={t('search')} onChange={(it) => {
              if (have.has(it)) return;
              if (!extra.includes(it)) setExtra([...extra, it]);
              setSel(new Set([...sel, it]));
            }} />
          </div>
          <div className="hub-opts">
          {store && (
            <label className="check hub-hours" title={t('hubRuntimeHint')}>
              <input type="checkbox" checked={useHours} onChange={(e) => setUseHours(e.target.checked)} /> {t('hubRuntime')}
              <input type="number" min={1} step={1} value={hours} disabled={!useHours} onChange={(e) => setHours(Math.max(1, +e.target.value || 1))} /> {t('hours')}
            </label>
          )}
          <label className="check" title={t(store ? 'hubStoreOverflowHint' : 'hubOverflowHint')}>
            <input type="checkbox" disabled={!canOver} checked={overflow && canOver} onChange={(e) => setOverflow(e.target.checked)} /> {t(store ? 'hubStoreOverflow' : 'hubOverflow')}
            {!sinkOk && <small className="muted"> ({needText(BUILDINGS[AWESOME].m!)})</small>}
          </label>
          {sinkOk && !smart && <div className="warn small">{t('hubNoSmart')} <button className="link" onClick={() => { close(); goUnlocks('mam'); }}>{t('change')}</button></div>}
          <label className="check" title={t(store ? 'hubStoreLinkHint' : 'hubLinkHint')}>
            <input type="checkbox" checked={autoLink} onChange={(e) => setAutoLink(e.target.checked)} /> {t(store ? 'hubStoreLink' : 'hubLink')}
          </label>
          </div>
          <div className="muted small">
            {t(store ? 'hubSummaryStore' : 'hubSummary').replace('{rows}', String(items.length)).replace('{boxes}', String(nBoxes)).replace('{box}', buildingName(box))
              .replace('{sinks}', String(nSinks)).replace('{links}', String(nLinks))}
          </div>
          <div className="btnrow">
            <button onClick={close}>{t('cancel')}</button>
            <button className="primary" disabled={!items.length || doc.readOnly} onClick={create}>{hubId ? t('hubDoExtend') : t('hubDoCreate')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
