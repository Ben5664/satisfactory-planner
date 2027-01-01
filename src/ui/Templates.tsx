import { useState } from 'react';
import { askConfirm, askText } from '../state/ask';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { doc } from '../model/doc';
import type { TemplateEntity } from '../model/types';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { makeTemplate } from '../game/template';
import { canvasRef } from './CanvasPane';

/** Auswahl als eigene Vorlage speichern (für alle Fabriken und Mitglieder der Welt) */
export function SaveTemplateButton() {
  return <button title={t('tpSaveHint')} onClick={async () => {
    const p = canvasRef.current?.selectionPack();
    const name = p && await askText(t('tpName'), t('tpSave'));
    if (!p || !name) return;
    doc.put(makeTemplate(name, p));
    const msg = t('tpSaved').replace('{name}', name);
    useUI.getState().setStatus(useUI.getState().status, msg);
    setTimeout(() => { const u = useUI.getState(); if (u.statusMsg === msg) u.setStatus(u.status); }, 4500);
  }}>{t('tpSave')}</button>;
}

/** Vorlagen in der Palette: antippen und im Plan platzieren */
export function TemplateList() {
  const ui = useUI();
  const [open, setOpen] = useState(true);
  const list = doc.templates();
  return (
    <div className="cat">
      <button className="cat-head" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name={open ? 'chevD' : 'chevR'} size={13} /> {t('tpTitle')}{list.length > 0 && ` (${list.length})`}</button>
      {open && (list.length ? (
        <ul className="list tp-list">
          {list.map((x) => {
            const on = ui.place?.tpl === x.id;
            return (
              <li key={x.id} className={on ? 'on' : ''}>
                <button className="tp-pick" aria-pressed={on} onClick={() => { ui.set({ place: on ? null : { kind: 'note', tpl: x.id, rot: 0 }, planMode: 'detail' }); ui.select([]); }}>
                  <ItemIcon id={x.icon || ''} size={20} /><span className="grow">{x.name}</span><small className="muted">{x.nodes.length}</small>
                </button>
                <button className="icon" title={t('rename')} aria-label={`${t('rename')}: ${x.name}`} onClick={async () => { const n = await askText(t('tpName'), t('rename'), x.name); if (n) doc.patch<TemplateEntity>(x.id, { name: n }); }}><Icon name="edit" /></button>
                <button className="icon" title={t('delete')} aria-label={`${t('delete')}: ${x.name}`} onClick={async () => { if (await askConfirm(t('tpDelete').replace('{name}', x.name), t('delete'))) { if (on) ui.set({ place: null }); doc.del([x.id]); } }}><Icon name="trash" /></button>
              </li>
            );
          })}
        </ul>
      ) : <p className="muted small tp-empty">{t('tpEmpty')}</p>)}
    </div>
  );
}
