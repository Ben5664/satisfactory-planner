import { useCallback, useEffect, useState } from 'react';
import { askConfirm } from '../state/ask';
import { Icon } from './Icon';
import type { WorldInfo } from '../state/ui';
import { t } from '../i18n';
import { createInvite, listInvites, listMembers, removeMember, revokeInvite, setMemberRole, type Invite } from '../sync/supabase';
import { worldDate } from './worldActions';

/** Mitglieder, Rollen und Einladungscodes einer Online-Welt */
export function Members({ w }: { w: WorldInfo }) {
  const owner = w.role === 'owner';
  const [members, setMembers] = useState<{ user_id: string; role: string; display_name: string | null }[]>([]);
  const [codes, setCodes] = useState<Invite[]>([]);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    setMembers(await listMembers(w.id));
    if (owner) setCodes(await listInvites(w.id));
  }, [w.id, owner]);
  const fail = (e: unknown) => setErr(String((e as Error).message || e));
  useEffect(() => { load().catch(fail); }, [load]);
  const run = async (f: () => Promise<unknown>) => { try { setErr(''); await f(); await load(); } catch (e) { fail(e); } };
  const nameOf = (m: { user_id: string; display_name: string | null }) => m.display_name || m.user_id.slice(0, 8);
  return (
    <section className="panel">
      <h3>{t('members')}</h3>
      {err && <div className="warn">{err}</div>}
      <ul className="bk-list">
        {members.map((m) => (
          <li key={m.user_id}>
            <span className="grow">{nameOf(m)}</span>
            {owner && m.role !== 'owner' ? <>
              <select value={m.role} aria-label={t('role')} onChange={(e) => void run(() => setMemberRole(w.id, m.user_id, e.target.value))}>
                <option value="editor">{t('editor')}</option><option value="viewer">{t('viewer')}</option>
              </select>
              <button className="icon" title={t('memberRemove')} aria-label={`${t('memberRemove')}: ${nameOf(m)}`} onClick={async () => { if (await askConfirm(t('memberRemoveConfirm').replace('{name}', nameOf(m)), t('memberRemove'))) void run(() => removeMember(w.id, m.user_id)); }}><Icon name="trash" /></button>
            </> : <span className="muted">{t(m.role as 'owner')}</span>}
          </li>
        ))}
      </ul>
      {owner && <>
        <h3>{t('invite')}</h3>
        <p className="muted small">{t('inviteHint')}</p>
        <div className="btnrow">
          <button onClick={() => void run(() => createInvite(w.id, 'editor'))}>{t('createInviteEditor')}</button>
          <button onClick={() => void run(() => createInvite(w.id, 'viewer'))}>{t('createInviteViewer')}</button>
        </div>
        <ul className="bk-list">
          {codes.map((c) => (
            <li key={c.code}>
              <span className="grow"><code>{c.code}</code><small className="muted block">{t(c.role)} · {worldDate(c.created_at)}</small></span>
              <button onClick={() => void navigator.clipboard.writeText(c.code)}><Icon name="copy" /> {t('copy').split(' (')[0]}</button>
              <button className="icon" title={t('inviteRevoke')} aria-label={`${t('inviteRevoke')}: ${c.code}`} onClick={async () => { if (await askConfirm(t('inviteRevokeConfirm').replace('{code}', c.code), t('inviteRevoke'))) void run(() => revokeInvite(c.code)); }}><Icon name="trash" /></button>
            </li>
          ))}
        </ul>
      </>}
    </section>
  );
}
