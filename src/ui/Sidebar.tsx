import { useState } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { iconUrl } from './icons';
import { doc } from '../model/doc';
import { uid, type FactoryEntity, type LineEntity, type NodeEntity } from '../model/types';
import { nodeBuilding } from '../game/geometry';
import { useUI } from '../state/ui';
import { useDocRev } from './hooks';
import { useListSort } from './useListSort';
import { moveFactory } from '../model/factoryOrder';
import { askConfirm } from '../state/ask';
import { t } from '../i18n';
import { CATALOG, CATEGORIES } from '../game/catalog';
import { getLang, BUILDINGS, buildingUnlocked, maxBelt, maxPipe, BELTS, PIPES, MAM_BUILDING, unlockSet } from '../game/data';
import { worldMilestones } from '../game/progress';
import { needText } from './options';
import { canvasRef } from './CanvasPane';
import { groupStats } from '../game/calc';
import { StatusPill } from './factoryStatus';
import { fmt } from '../game/data';
import { LINE_COLORS } from '../game/layout';
import { TemplateList } from './Templates';
import { assignLine, createLine, dissolveLine, selectedNodeIds } from './lineActions';

/** `part`: nur Fabriken und Linien oder nur die Gebäude (mobile Ansicht); `onPick` meldet das Öffnen einer Fabrik. */
export function Sidebar({ part, onPick }: { part?: 'lists' | 'build'; onPick?(): void } = {}) {
  useDocRev();
  const ui = useUI();
  const factories = doc.factories();
  const ro = doc.readOnly;
  const [editing, setEditing] = useState<string | null>(null);

  const sort = useListSort(factories.map((f) => f.id), (id, to) => moveFactory(doc, id, to), !ro && factories.length > 1);

  const addFactory = () => {
    const f: FactoryEntity = { id: uid(), type: 'factory', name: `${t('factory')} ${factories.length + 1}`, order: Date.now(), v: 0 };
    doc.put(f);
    ui.setFactory(f.id);
    setEditing(f.id);
  };

  const fid = ui.factoryId;
  const lines = fid ? doc.lines(fid) : [];
  const [newLine, setNewLine] = useState<string | null>(null);
  const selCount = fid ? selectedNodeIds(fid).length : 0;

  return (
    <aside className="sidebar">
      {part !== 'build' && <section>
        <header><h3>{t('factories')}</h3>{!ro && <span><button className="icon" title={t('sftImportHint')} onClick={() => ui.set({ sftOpen: true })}><Icon name="import" /></button><button className="icon" title={t('hubButtonHint')} onClick={() => ui.set({ hubOpen: true })}>🏬</button><button className="icon" title={t('newFactory')} onClick={addFactory}>＋</button></span>}</header>
        <ul ref={sort.listRef} className={`list sortable${sort.sortingId ? ' sorting' : ''}`}>
          {factories.map((f, i) => (
            <li key={f.id} className={`${f.id === fid ? 'on' : ''}${f.id === sort.sortingId ? ' dragged' : ''}`} style={sort.style(i)}
              title={!ro && factories.length > 1 && editing !== f.id ? t('sortHint') : undefined}
              onPointerDown={(e) => sort.start(f.id, e)} onClick={() => { ui.setFactory(f.id); onPick?.(); }}>
              {editing === f.id ? (
                <input autoFocus defaultValue={f.name} onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => { setEditing(null); if (e.target.value.trim() && e.target.value !== f.name) doc.patch(f.id, { name: e.target.value.trim() }); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }} />
              ) : (
                <>
                  <span className="grow" onDoubleClick={() => !ro && setEditing(f.id)}>{f.hub && <ItemIcon id={f.hubMode === 'store' ? 'Desc_StorageContainerMk2_C' : 'Desc_StorageContainerMk1_C'} size={16} />}{f.name}</span>
                  <StatusPill s={f.status} small />
                  <small className="muted">{doc.nodes(f.id).size}</small>
                  {!ro && f.id === fid && (
                    <span className="actions">
                      <button className="icon" title={t('rename')} onClick={(e) => { e.stopPropagation(); setEditing(f.id); }}><Icon name="edit" /></button>
                      <button className="icon" title={t('delete')} onClick={async (e) => {
                        e.stopPropagation();
                        if (!(await askConfirm(`${f.name}: ${t('deleteConfirm')}`, t('delete'))) || !doc.get(f.id)) return;
                        doc.deleteFactory(f.id);
                        if (useUI.getState().factoryId === f.id) ui.setFactory(doc.factories()[0]?.id ?? null);
                      }}><Icon name="trash" /></button>
                    </span>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      </section>}

      {fid && part !== 'build' && (
        <section>
          <header>
            <h3>{t('lines')}</h3>
            {ui.focusLine && <button className="link" onClick={() => ui.set({ focusLine: null })}>{t('allLines')}</button>}
            {!ro && <button className="icon" title={selCount ? t('newLineFromSel') : t('newLineEmpty')} onClick={() => {
              const l = createLine(fid, selectedNodeIds(fid));
              setNewLine(l.id); ui.set({ focusLine: l.id });
            }}>＋</button>}
          </header>
          {!lines.length && <div className="muted small">{t('noLines')}</div>}
          <ul className="list">
            {lines.map((l) => <LineItem key={l.id} l={l} factoryId={fid} selCount={selCount} startEdit={newLine === l.id} onEdited={() => setNewLine(null)} />)}
          </ul>
        </section>
      )}

      {fid && !ro && part !== 'lists' && <Palette />}
    </aside>
  );
}

function LineItem({ l, factoryId, selCount, startEdit, onEdited }: { l: LineEntity; factoryId: string; selCount: number; startEdit?: boolean; onEdited?(): void }) {
  const ui = useUI();
  const [edit, setEditState] = useState(!!startEdit);
  const setEdit = (v: boolean) => { setEditState(v); if (!v) onEdited?.(); };
  const count = [...doc.nodes(factoryId).values()].reduce((a, n) => a + (n.lineId === l.id ? 1 : 0), 0);
  const s = groupStats(doc, factoryId, (n) => n.lineId === l.id);
  const main = Object.entries(s.outputs).sort((a, b) => b[1] - a[1])[0];
  const ro = doc.readOnly;
  const selectNodes = () => {
    const ids = [...doc.nodes(factoryId).values()].filter((n) => n.lineId === l.id).map((n) => n.id);
    ui.select(ids);
    canvasRef.current?.fit(new Set(ids));
  };
  return (
    <li className={ui.focusLine === l.id ? 'on' : ''} onClick={() => ui.set({ focusLine: ui.focusLine === l.id ? null : l.id })}>
      <i className="swatch" style={{ background: l.color }} onClick={(e) => {
        e.stopPropagation();
        if (!ro) doc.patch(l.id, { color: LINE_COLORS[(LINE_COLORS.indexOf(l.color) + 1) % LINE_COLORS.length] });
      }} />
      {edit ? (
        <input autoFocus defaultValue={l.name} onFocus={(e) => e.target.select()} onClick={(e) => e.stopPropagation()}
          onBlur={(e) => { setEdit(false); if (e.target.value.trim()) doc.patch(l.id, { name: e.target.value.trim() }); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }} />
      ) : (
        <span className="grow" onDoubleClick={() => !ro && setEdit(true)}>
          {l.name}
          <small className="muted block">{count} {t('buildingsShort')}{main ? ` · ${fmt(main[1])}/min` : ''} · {s.gen > 0 ? `−${fmt(s.power)} · +${fmt(s.gen)}` : fmt(s.power)} MW{s.bottleneck ? ' · !' : ''}</small>
        </span>
      )}
      <span className="actions">
        {!ro && selCount > 0 && <button className="icon" title={t('addSelToLine').replace('{n}', String(selCount))} onClick={(e) => { e.stopPropagation(); assignLine(factoryId, selectedNodeIds(factoryId), l.id); }}>＋</button>}
        <button className="icon" title={t('goTo')} onClick={(e) => { e.stopPropagation(); selectNodes(); }}><Icon name="focus" /></button>
        {!ro && <button className="icon" title={t('rename')} onClick={(e) => { e.stopPropagation(); setEdit(true); }}><Icon name="edit" /></button>}
        {!ro && <button className="icon" title={t('dissolveLine')} onClick={async (e) => {
          e.stopPropagation();
          if (!(await askConfirm(`${l.name}: ${t('dissolveConfirm')}`, t('dissolveLine')))) return;
          dissolveLine(factoryId, l.id);
        }}><Icon name="trash" /></button>}
      </span>
    </li>
  );
}

function Palette() {
  const ui = useUI();
  const [open, setOpen] = useState<Record<string, boolean>>(() => JSON.parse(localStorage.getItem('sp.palette') || '{"production":true,"logistics":true}'));
  const ms = worldMilestones(doc);
  const toggle = (id: string) => { const o = { ...open, [id]: !open[id] }; setOpen(o); localStorage.setItem('sp.palette', JSON.stringify(o)); };
  const bmax = maxBelt(ms), pmax = maxPipe(ms);
  const setTier = (k: 'beltTier' | 'pipeTier', v: number) => { localStorage.setItem('sp.' + k, String(v)); ui.set({ [k]: v } as never); };
  return (
    <section className="palette-sec">
      <button className="primary wide" onClick={() => ui.set({ plannerOpen: true, plannerAt: undefined })}><Icon name="flow" size={16} /> {t('autoPlan')}</button>
      <div className="tierpick">
        <small>{t('newBelts')}</small>
        <div className="seg mini">{BELTS.map((c, i) => (
          <button key={i} disabled={i + 1 > bmax} title={`${c}/min`} className={Math.min(ui.beltTier, bmax) === i + 1 ? 'on' : ''} onClick={() => setTier('beltTier', i + 1)}>{i + 1}</button>
        ))}</div>
        <small>{t('newPipes')}</small>
        <div className="seg mini">{PIPES.map((c, i) => (
          <button key={i} disabled={i + 1 > pmax} title={`${c} m³/min`} className={Math.min(ui.pipeTier, pmax) === i + 1 ? 'on' : ''} onClick={() => setTier('pipeTier', i + 1)}>{i + 1}</button>
        ))}</div>
      </div>
      <TemplateList />
      {CATEGORIES.map((c) => (
        <div key={c.id} className="cat">
          <button className="cat-head" onClick={() => toggle(c.id)}><Icon name={open[c.id] ? 'chevD' : 'chevR'} size={13} /> {getLang() === 'de' ? c.de : c.en}</button>
          {open[c.id] && (
            <div className="palette">
              {CATALOG.filter((e) => e.category === c.id).map((e) => {
                const needRes = !!e.spec.building && !!MAM_BUILDING[e.spec.building] && !unlockSet(doc.settings()).has(MAM_BUILDING[e.spec.building]);
                const needMs = e.spec.building && !buildingUnlocked(e.spec.building, ms) ? BUILDINGS[e.spec.building].m : undefined;
                const locked = !!needMs || needRes;
                const on = ui.place && !ui.place.tpl && ui.place.kind === e.spec.kind && ui.place.building === e.spec.building;
                return (
                  <button key={e.key} disabled={locked} className={on ? 'on' : ''} title={locked ? `${t('locked')} · ${needMs ? needText(needMs) : t('needResearch')}` : e.label()}
                    onClick={() => { ui.set({ place: on ? null : { ...e.spec, rot: ui.place?.rot ?? 0 } }); ui.select([]); }}>
                    <span className="ico">{iconUrl(e.spec.building || nodeBuilding(e.spec as NodeEntity)) ? <ItemIcon id={e.spec.building || nodeBuilding(e.spec as NodeEntity)} size={20} /> : e.icon}</span><span className="lbl">{e.label()}</span>{locked && <small>🔒{needMs ? e.u : 'MAM'}</small>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ))}
      {ui.place && <div className="muted small place-hint">{t('placeHint')}</div>}
    </section>
  );
}
