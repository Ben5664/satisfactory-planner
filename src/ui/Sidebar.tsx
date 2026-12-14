import { useState } from 'react';
import { doc } from '../model/doc';
import { uid, type FactoryEntity, type LineEntity } from '../model/types';
import { useUI } from '../state/ui';
import { useDocRev } from './hooks';
import { t } from '../i18n';
import { addNodeAt } from '../canvas/view';
import { canvasRef } from './CanvasPane';
import { groupStats } from '../game/calc';
import { fmt } from '../game/data';
import { LINE_COLORS } from '../game/layout';

export function Sidebar() {
  useDocRev();
  const ui = useUI();
  const factories = doc.factories();
  const ro = doc.readOnly;
  const [editing, setEditing] = useState<string | null>(null);

  const addFactory = () => {
    const f: FactoryEntity = { id: uid(), type: 'factory', name: `${t('factory')} ${factories.length + 1}`, order: Date.now(), v: 0 };
    doc.put(f);
    ui.setFactory(f.id);
    setEditing(f.id);
  };

  const at = () => canvasRef.current?.center() || { x: 0, y: 0 };
  const fid = ui.factoryId;
  const lines = fid ? doc.lines(fid) : [];

  return (
    <aside className="sidebar">
      <section>
        <header><h3>{t('factories')}</h3>{!ro && <button className="icon" title={t('newFactory')} onClick={addFactory}>＋</button>}</header>
        <ul className="list">
          {factories.map((f) => (
            <li key={f.id} className={f.id === fid ? 'on' : ''} onClick={() => ui.setFactory(f.id)}>
              {editing === f.id ? (
                <input autoFocus defaultValue={f.name} onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => { setEditing(null); if (e.target.value.trim() && e.target.value !== f.name) doc.patch(f.id, { name: e.target.value.trim() }); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }} />
              ) : (
                <>
                  <span className="grow" onDoubleClick={() => !ro && setEditing(f.id)}>{f.name}</span>
                  <small className="muted">{doc.nodes(f.id).size}</small>
                  {!ro && f.id === fid && (
                    <span className="actions">
                      <button className="icon" title={t('rename')} onClick={(e) => { e.stopPropagation(); setEditing(f.id); }}>✎</button>
                      <button className="icon" title={t('delete')} onClick={(e) => {
                        e.stopPropagation();
                        if (confirm(`${f.name}: ${t('deleteConfirm')}`)) { doc.deleteFactory(f.id); ui.setFactory(doc.factories()[0]?.id ?? null); }
                      }}>🗑</button>
                    </span>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      {fid && (
        <section>
          <header><h3>{t('lines')}</h3>{ui.focusLine && <button className="link" onClick={() => ui.set({ focusLine: null })}>{t('allLines')}</button>}</header>
          {!lines.length && <div className="muted small">{t('noLines')}</div>}
          <ul className="list">
            {lines.map((l) => <LineItem key={l.id} l={l} factoryId={fid} />)}
          </ul>
        </section>
      )}

      {fid && !ro && (
        <section>
          <header><h3>{t('add')}</h3></header>
          <button className="primary wide" onClick={() => ui.set({ plannerOpen: true, plannerAt: undefined })}>✨ {t('autoPlan')}</button>
          <div className="palette">
            <button onClick={() => { const p = at(); canvasRef.current && canvasRef.current.onContext?.(window.innerWidth / 2, window.innerHeight / 3, p.x, p.y, null); }}>⚙ {t('machine')}</button>
            <button onClick={() => { const p = at(); addNodeAt(fid, { kind: 'extractor', building: 'Desc_MinerMk2_C', item: 'Desc_OreIron_C', purity: 'normal' }, p.x, p.y); }}>⛏ {t('extractor')}</button>
            <button onClick={() => { const p = at(); addNodeAt(fid, { kind: 'generator', building: 'Desc_GeneratorCoal_C', item: 'Desc_Coal_C' }, p.x, p.y); }}>⚡ {t('generator')}</button>
            <button onClick={() => { const p = at(); addNodeAt(fid, { kind: 'source', item: 'Desc_IronIngot_C', rate: 60, label: 'input' }, p.x, p.y); }}>⇥ {t('source')}</button>
            <button onClick={() => { const p = at(); addNodeAt(fid, { kind: 'sink', rate: 0 }, p.x, p.y); }}>⇤ {t('sink')}</button>
            <button onClick={() => { const p = at(); addNodeAt(fid, { kind: 'note', label: t('note') }, p.x, p.y); }}>✎ {t('note')}</button>
          </div>
        </section>
      )}
    </aside>
  );
}

function LineItem({ l, factoryId }: { l: LineEntity; factoryId: string }) {
  const ui = useUI();
  const [edit, setEdit] = useState(false);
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
        <input autoFocus defaultValue={l.name} onClick={(e) => e.stopPropagation()}
          onBlur={(e) => { setEdit(false); if (e.target.value.trim()) doc.patch(l.id, { name: e.target.value.trim() }); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }} />
      ) : (
        <span className="grow" onDoubleClick={() => !ro && setEdit(true)}>
          {l.name}
          <small className="muted block">{main ? `${fmt(main[1])}/min` : ''} · {fmt(s.power)} MW{s.bottleneck ? ' · ⚠' : ''}</small>
        </span>
      )}
      <span className="actions">
        <button className="icon" title={t('goTo')} onClick={(e) => { e.stopPropagation(); selectNodes(); }}>◎</button>
        {!ro && <button className="icon" title={t('rename')} onClick={(e) => { e.stopPropagation(); setEdit(true); }}>✎</button>}
        {!ro && <button className="icon" title={t('delete')} onClick={(e) => {
          e.stopPropagation();
          if (!confirm(`${l.name}: ${t('deleteConfirm')}`)) return;
          doc.batch(() => {
            const nodes = [...doc.nodes(factoryId).values()].filter((n) => n.lineId === l.id);
            doc.commit(nodes.map((n) => ({ t: 'put' as const, e: { ...n, lineId: null } })));
            doc.del([l.id]);
          });
        }}>🗑</button>}
      </span>
    </li>
  );
}
