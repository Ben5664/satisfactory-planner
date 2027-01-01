import { useEffect, useRef } from 'react';
import { useAsk, type Ask } from '../state/ask';
import { t } from '../i18n';

/** Zeigt die Rückfrage aus state/ask.ts; liegt als <dialog> über allen Blättern und Fenstern */
export function AskDialog() {
  const ask = useAsk((s) => s.ask);
  return ask && <Box key={ask.text} ask={ask} />;
}

function Box({ ask }: { ask: Ask }) {
  const ref = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
    input.current?.select();
    // „Zurück“ im Browser wechselt den Ort dahinter: die Frage gilt dann nicht mehr
    const no = () => ask.done(null);
    window.addEventListener('popstate', no);
    return () => window.removeEventListener('popstate', no);
  }, [ask]);
  return (
    <dialog ref={ref} className="ask" aria-labelledby="ask-text" onCancel={(e) => { e.preventDefault(); ask.done(null); }}
      onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { if (e.target === e.currentTarget) ask.done(null); }}>
      <form onSubmit={(e) => { e.preventDefault(); ask.done(input.current?.value ?? ''); }}>
        <p id="ask-text">{ask.text}</p>
        {ask.value !== undefined && <input ref={input} aria-labelledby="ask-text" defaultValue={ask.value} />}
        <div className="btnrow">
          <button type="button" onClick={() => ask.done(null)}>{t('cancel')}</button>
          <button className={ask.danger ? 'danger' : 'primary'}>{ask.yes}</button>
        </div>
      </form>
    </dialog>
  );
}
