import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { t } from '../i18n';
import { uid } from '../model/types';
import { listLocalWorlds, saveLocalWorlds } from '../sync/local';
import { hasSupabase, supabase, listRemoteWorlds, createRemoteWorld, joinRemoteWorld, type RemoteWorld } from '../sync/supabase';
import { getMe, setMyName } from '../sync/session';
import { openWorldUI, deleteWorldUI, worldDate } from './worldActions';
import { LangSwitch } from './TopBar';
import { LegalFooter } from './Legal';

export function StartScreen() {
  const [local, setLocal] = useState(listLocalWorlds());
  const [name, setName] = useState(getMe().name);
  const [newLocal, setNewLocal] = useState('');
  return (
    <div className="start">
      <div className="start-head">
        <h1><span className="logo">◆</span> {t('appName')}</h1>
        <LangSwitch />
      </div>
      <div className="field narrow"><label>{t('name')}</label>
        <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setMyName(name.trim() || 'Pionier')} />
      </div>
      <div className="start-cols">
        {hasSupabase && <OnlineWorlds name={name} />}
        <section className="panel">
          <h2>{t('local')}</h2>
          <p className="muted small">{t('localHint')}</p>
          <ul className="list">
            {local.map((w) => (
              <li key={w.id} onClick={() => openWorldUI({ kind: 'local', id: w.id, name: w.name, role: 'owner' })}>
                <span className="grow">{w.name}</span>
                <button className="icon" title={t('deleteWorld')} onClick={async (e) => {
                  e.stopPropagation();
                  if (await deleteWorldUI({ kind: 'local', id: w.id, name: w.name, role: 'owner' })) setLocal(listLocalWorlds());
                }}>🗑</button>
              </li>
            ))}
          </ul>
          <form className="row" onSubmit={(e) => {
            e.preventDefault();
            const w = { id: uid(), name: newLocal.trim() || t('newWorld') };
            const next = [...local, w]; saveLocalWorlds(next); setLocal(next); setNewLocal('');
            openWorldUI({ kind: 'local', id: w.id, name: w.name, role: 'owner' });
          }}>
            <input placeholder={t('worldName')} value={newLocal} onChange={(e) => setNewLocal(e.target.value)} />
            <button className="primary">{t('newWorld')}</button>
          </form>
        </section>
      </div>
      <LegalFooter />
    </div>
  );
}

function OnlineWorlds({ name }: { name: string }) {
  const [session, setSession] = useState<Session | null>(null);
  const [worlds, setWorlds] = useState<RemoteWorld[]>([]);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  const [newName, setNewName] = useState('');
  const [code, setCode] = useState('');
  const sb = supabase!;

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = sb.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, [sb]);
  useEffect(() => { if (session) listRemoteWorlds().then(setWorlds).catch((e) => setMsg(e.message)); }, [session]);

  const open = (w: RemoteWorld) => openWorldUI({ kind: 'supabase', id: w.id, name: w.name, role: w.role }, session!.user.id);

  if (!session) {
    return (
      <section className="panel">
        <h2>{t('online')}</h2>
        <p className="muted small">{t('onlineHint')}</p>
        <form onSubmit={async (e) => {
          e.preventDefault();
          const { error } = await sb.auth.signInWithPassword({ email, password: pw });
          setMsg(error ? error.message : '');
        }}>
          <input type="email" autoComplete="email" placeholder={t('email')} value={email} onChange={(e) => setEmail(e.target.value)} required />
          <input type="password" autoComplete="current-password" placeholder={t('password')} value={pw} onChange={(e) => setPw(e.target.value)} required minLength={6} />
          <div className="btnrow">
            <button className="primary">{t('signIn')}</button>
            <button type="button" onClick={async () => {
              const { error, data } = await sb.auth.signUp({ email, password: pw, options: { emailRedirectTo: location.origin + location.pathname } });
              setMsg(error ? error.message : data.session ? '' : '✉ ' + (t('email') + ' → Link'));
            }}>{t('signUp')}</button>
          </div>
        </form>
        {msg && <div className="warn">{msg}</div>}
      </section>
    );
  }
  return (
    <section className="panel">
      <header className="row"><h2 className="grow">{t('online')}</h2><small className="muted">{session.user.email}</small><button className="link" onClick={() => sb.auth.signOut()}>{t('signOut')}</button></header>
      <ul className="list">
        {worlds.map((w) => (
          <li key={w.id} onClick={() => open(w)}>
            <span className="grow">{w.name}</span>
            {worlds.some((x) => x !== w && x.name === w.name) && <small className="muted" title={t('created')}>{worldDate(w.created)}</small>}
            <small className="muted">{t(w.role)}</small>
            {w.role === 'owner' && (
              <button className="icon" title={t('deleteWorld')} onClick={async (e) => {
                e.stopPropagation();
                try { if (await deleteWorldUI({ kind: 'supabase', ...w })) setWorlds(await listRemoteWorlds()); }
                catch (er) { setMsg(String((er as Error).message || er)); }
              }}>🗑</button>
            )}
          </li>
        ))}
      </ul>
      <form className="row" onSubmit={async (e) => {
        e.preventDefault();
        try { const id = await createRemoteWorld(newName.trim() || t('newWorld'), name); open({ id, name: newName.trim() || t('newWorld'), role: 'owner' }); }
        catch (er) { setMsg(String((er as Error).message || er)); }
      }}>
        <input placeholder={t('worldName')} value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button className="primary">{t('newWorld')}</button>
      </form>
      <form className="row" onSubmit={async (e) => {
        e.preventDefault();
        try { await joinRemoteWorld(code, name); setWorlds(await listRemoteWorlds()); setCode(''); }
        catch (er) { setMsg(String((er as Error).message || er)); }
      }}>
        <input placeholder={t('inviteCode')} value={code} onChange={(e) => setCode(e.target.value)} />
        <button>{t('join')}</button>
      </form>
      {msg && <div className="warn">{msg}</div>}
    </section>
  );
}
