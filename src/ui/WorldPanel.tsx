import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { LegalFooter } from './Legal';
import { doc } from '../model/doc';
import type { Entity } from '../model/types';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { getMe, setMyName } from '../sync/session';
import { createInvite, listMembers, setMemberRole } from '../sync/supabase';
import { deleteWorldUI } from './worldActions';

export function WorldPanel() {
  const ui = useUI();
  const w = ui.world!;
  const [name, setName] = useState(getMe().name);
  const [codes, setCodes] = useState<{ role: string; code: string }[]>([]);
  const [members, setMembers] = useState<{ user_id: string; role: string; display_name: string | null }[]>([]);
  const [err, setErr] = useState('');
  const owner = w.kind === 'supabase' && w.role === 'owner';

  useEffect(() => {
    if (w.kind === 'supabase') listMembers(w.id).then(setMembers).catch((e) => setErr(e.message));
  }, [w]);

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ app: 'satisfactory-planner', version: 1, world: w.name, entities: doc.snapshot() }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${w.name.replace(/[^\w-]+/g, '_')}.json`;
    a.click();
  };
  const importJson = async (f: File) => {
    try {
      const data = JSON.parse(await f.text());
      const ents = (data.entities || data) as Entity[];
      if (!Array.isArray(ents)) throw new Error('invalid');
      doc.commit(ents.filter((e) => e && e.id && e.type).map((e) => ({ t: 'put' as const, e })));
      ui.setFactory(doc.factories()[0]?.id ?? null);
    } catch (e) { setErr(String(e)); }
  };

  return (
    <div className="world-view">
      <h2>{w.name}</h2>
      <p className="muted">{w.kind === 'local' ? t('localHint') : `${t('online')} · ${t(w.role)}`}</p>
      {err && <div className="warn">{err}</div>}

      <section className="panel">
        <h3>{t('wpPlayer')}</h3>
        <div className="field"><label>{t('name')}</label>
          <div className="row"><input value={name} onChange={(e) => setName(e.target.value)} /><button onClick={() => setMyName(name.trim() || 'Pionier')}>OK</button></div>
        </div>
      </section>

      <section className="panel">
        <h3>{t('wpData')}</h3>
        <p className="muted small">{t('wpDataHint')}</p>
        <div className="btnrow">
          <button onClick={exportJson}><Icon name="export" /> {t('exportJson')}</button>
          {!doc.readOnly && (
            <label className="button"><Icon name="import" /> {t('importJson')}<input type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} /></label>
          )}
          {!doc.readOnly && <button onClick={() => useUI.getState().set({ sftOpen: true })}><Icon name="import" /> {t('sftImport')}</button>}
        </div>
      </section>

      {w.kind === 'supabase' && (
        <section className="panel">
          <h3>{t('members')}</h3>
          <table className="tbl">
            <tbody>
              {members.map((m) => (
                <tr key={m.user_id}>
                  <td>{m.display_name || m.user_id.slice(0, 8)}</td>
                  <td>
                    {owner && m.role !== 'owner' ? (
                      <select value={m.role} onChange={async (e) => {
                        try { await setMemberRole(w.id, m.user_id, e.target.value); setMembers(await listMembers(w.id)); } catch (er) { setErr(String(er)); }
                      }}>
                        <option value="editor">{t('editor')}</option><option value="viewer">{t('viewer')}</option>
                      </select>
                    ) : t(m.role as 'owner')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {owner && (
            <>
              <h3>{t('invite')}</h3>
              <div className="btnrow">
                <button onClick={async () => { try { setCodes([...codes, { role: 'editor', code: await createInvite(w.id, 'editor') }]); } catch (e) { setErr(String(e)); } }}>{t('createInviteEditor')}</button>
                <button onClick={async () => { try { setCodes([...codes, { role: 'viewer', code: await createInvite(w.id, 'viewer') }]); } catch (e) { setErr(String(e)); } }}>{t('createInviteViewer')}</button>
              </div>
              {codes.map((c) => <div key={c.code} className="code">{t(c.role as 'editor')}: <code>{c.code}</code> <button className="link" onClick={() => navigator.clipboard.writeText(c.code)}>{t('copy').split(' (')[0]}</button></div>)}
            </>
          )}
        </section>
      )}

      {w.role === 'owner' && (
        <section className="panel danger-zone">
          <h3>{t('wpDanger')}</h3>
          <p className="muted small">{t('wpDangerHint')}</p>
          <button className="danger" onClick={async () => {
            try { await deleteWorldUI(w); } catch (e) { setErr(String((e as Error).message || e)); }
          }}><Icon name="trash" /> {t('deleteWorld')}</button>
        </section>
      )}
      <LegalFooter />
    </div>
  );
}
