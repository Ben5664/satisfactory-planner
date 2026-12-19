import { useMemo, useState } from 'react';
import { doc } from '../model/doc';
import { uid, type FactoryEntity } from '../model/types';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { Picker } from './Picker';
import { itemOptions } from './options';
import { itemName, itemColor, MAX_TIER, buildingName, buildingAvailable, unlockSet } from '../game/data';
import { SMART_SPLITTER } from '../game/geometry';
import { buildHub, belowExisting, hubCandidates, hubItemOk, hubItems, hubLinks, sinkable, HUB_BLOCK } from '../game/hub';

/**
 * Zentrallager anlegen oder erweitern: Items auswählen (Vorschläge aus den Fabriken), Layout bauen,
 * noch freie Ein-/Ausgänge der Fabriken im Gesamtplan anschließen.
 */
export function HubDialog() {
  const ui = useUI();
  const close = () => ui.set({ hubOpen: false });
  const hubs = doc.factories().filter((f) => f.hub);
  const [target, setTarget] = useState<string>(hubs[0]?.id ?? 'new');
  const hubId = target === 'new' ? undefined : target;
  const [name, setName] = useState(t('hubDefaultName'));
  const tier = doc.settings().tier ?? MAX_TIER;
  const smart = buildingAvailable(SMART_SPLITTER, tier, unlockSet(doc.settings()));
  const canOver = tier >= 2 && smart;
  const [overflow, setOverflow] = useState(true);
  const [autoLink, setAutoLink] = useState(true);
  const have = useMemo(() => (hubId ? hubItems(doc, hubId) : new Set<string>()), [hubId]);
  const cands = useMemo(() => hubCandidates(doc, hubId).filter((c) => !have.has(c.item)), [hubId, have]);
  const [extra, setExtra] = useState<string[]>([]);
  const [sel, setSel] = useState<Set<string>>(() => new Set(hubCandidates(doc, hubs[0]?.id).filter((c) => c.producers.length).map((c) => c.item)));
  const fname = (id: string) => doc.get<FactoryEntity>(id)?.name || '?';
  const toggle = (it: string) => { const s = new Set(sel); if (s.has(it)) s.delete(it); else s.add(it); setSel(s); };
  const items = [...sel].filter((it) => !have.has(it));
  const nOver = overflow && canOver ? items.filter(sinkable).length : 0;
  const nSinks = Math.ceil(nOver / HUB_BLOCK);
  const nLinks = autoLink ? cands.filter((c) => sel.has(c.item)).reduce((a, c) => a + c.producers.length + c.consumers.length, 0) : 0;
  const opts = useMemo(() => itemOptions().filter((o) => hubItemOk(o.value)), []);

  const create = () => {
    if (!items.length || doc.readOnly) return;
    let fid = hubId;
    doc.batch(() => {
      if (!fid) {
        const f: FactoryEntity = { id: uid(), type: 'factory', name: name.trim() || t('hubDefaultName'), hub: true, status: 'concept', notes: t('hubNotes'), order: Date.now(), v: 0 };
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
      const { nodes, edges } = buildHub({ factoryId: fid, items, tier, overflow, smart, originX: at.x, originY: at.y });
      const links = autoLink ? hubLinks(doc, fid, items) : [];
      doc.commit([...nodes, ...edges, ...links].map((e) => ({ t: 'put' as const, e })));
    });
    close();
    ui.setFactory(fid!);
    ui.setView('global');
  };

  const row = (it: string, sub?: string) => (
    <label key={it} className="hub-item">
      <input type="checkbox" checked={sel.has(it)} onChange={() => toggle(it)} />
      <i className="dot" style={{ background: itemColor(it) }} />
      <span className="grow">{itemName(it)}{sub && <small className="muted"> · {sub}</small>}</span>
      {overflow && canOver && !sinkable(it) && <small className="muted" title={t('hubNoSinkHint')}>{t('hubNoSink')}</small>}
    </label>
  );

  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal hub-dialog">
        <header><h2>🏬 {t('hubTitle')}</h2><button className="x" onClick={close}>×</button></header>
        <div className="hub-body">
          <p className="muted small">{t('hubIntro')}</p>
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
              c.consumers.length ? `${t('needs')}: ${c.consumers.map(fname).join(', ')}` : '',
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
          <label className="check" title={t('hubOverflowHint')}>
            <input type="checkbox" disabled={!canOver} checked={overflow && canOver} onChange={(e) => setOverflow(e.target.checked)} /> {t('hubOverflow')}
            {tier < 2 && <small className="muted"> ({t('lockedFrom')} 2)</small>}
          </label>
          {tier >= 2 && !smart && <div className="warn small">{t('hubNoSmart')} <button className="link" onClick={() => { close(); ui.setView('recipes'); }}>{t('change')}</button></div>}
          <label className="check" title={t('hubLinkHint')}>
            <input type="checkbox" checked={autoLink} onChange={(e) => setAutoLink(e.target.checked)} /> {t('hubLink')}
          </label>
          </div>
          <div className="muted small">
            {t('hubSummary').replace('{rows}', String(items.length)).replace('{box}', buildingName(tier >= 4 ? 'Desc_StorageContainerMk2_C' : 'Desc_StorageContainerMk1_C'))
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
