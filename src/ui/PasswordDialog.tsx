import { useState } from 'react';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { supabase } from '../sync/supabase';

/** Neues Passwort setzen: nach dem Link aus der „Passwort vergessen“-Mail oder angemeldet über „Passwort ändern“ */
export function PasswordDialog() {
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [msg, setMsg] = useState('');
  const [ok, setOk] = useState(false);
  const close = () => useUI.getState().set({ passwordOpen: false });
  return (
    <div className="modal-bg">
      <div className="modal pw-dialog" role="dialog" aria-label={t('pwNew')}>
        <header><h2>{t('pwNew')}</h2><button className="x" aria-label={t('close')} onClick={close}>×</button></header>
        {ok ? <div className="sft-body"><div className="okmsg">{t('pwSaved')}</div><div className="btnrow"><button className="primary" onClick={close}>OK</button></div></div> : (
          <form className="sft-body" onSubmit={async (e) => {
            e.preventDefault();
            if (pw !== again) { setMsg(t('pwDiffer')); return; }
            const { error } = await supabase!.auth.updateUser({ password: pw });
            if (error) setMsg(error.message); else setOk(true);
          }}>
            <div className="field"><label htmlFor="pw1">{t('pwNew')}</label><input id="pw1" type="password" autoComplete="new-password" minLength={6} required autoFocus value={pw} onChange={(e) => setPw(e.target.value)} /></div>
            <div className="field"><label htmlFor="pw2">{t('pwAgain')}</label><input id="pw2" type="password" autoComplete="new-password" minLength={6} required value={again} onChange={(e) => setAgain(e.target.value)} /></div>
            {msg && <div className="warn">{msg}</div>}
            <div className="btnrow"><button className="primary">{t('pwSave')}</button></div>
          </form>
        )}
      </div>
    </div>
  );
}
