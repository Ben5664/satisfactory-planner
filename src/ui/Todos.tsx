import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { doc } from '../model/doc';
import { uid, type TodoEntity } from '../model/types';
import { useUI } from '../state/ui';
import { t } from '../i18n';

/** To-dos einer Fabrik: freie Liste zum Abhaken. Wer nur ansehen darf, sieht sie erst, wenn es welche gibt. */
export function Todos({ factoryId }: { factoryId: string }) {
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const hit = useUI((s) => s.todoId), hitRef = useRef<HTMLLIElement>(null);
  useEffect(() => { if (hit) hitRef.current?.scrollIntoView({ block: 'nearest' }); }, [hit]);
  const ro = doc.readOnly;
  const list = doc.todos(factoryId), done = list.filter((x) => x.done), open = list.length - done.length;
  if (ro && !list.length) return null;
  const add = () => {
    const v = text.trim();
    setText('');
    if (v) doc.put({ id: uid(), type: 'todo', v: 0, factoryId, text: v, order: Date.now() });
  };
  return (
    <section className="td">
      <h4>{t('tdTitle')}{open > 0 && ` (${open})`}</h4>
      {list.length > 0 && (
        <ul className="td-list">
          {list.map((x) => (
            <li key={x.id} ref={x.id === hit ? hitRef : undefined} className={(x.done ? 'done' : '') + (x.id === hit ? ' hit' : '')}>
              <label className="td-tick"><input type="checkbox" disabled={ro} checked={!!x.done} aria-label={`${t('tdDone')}: ${x.text}`} onChange={(e) => doc.patch<TodoEntity>(x.id, { done: e.target.checked || undefined })} /></label>
              {editing === x.id ? <Edit x={x} onEnd={() => setEditing(null)} />
                : ro ? <span className="td-text">{x.text}</span>
                : <button className="td-text" title={t('tdEdit')} onClick={() => setEditing(x.id)}>{x.text}</button>}
              {!ro && <button className="icon" title={t('delete')} aria-label={`${t('delete')}: ${x.text}`} onClick={() => doc.del([x.id])}><Icon name="trash" /></button>}
            </li>
          ))}
        </ul>
      )}
      {!ro && (
        // Wie die anderen Felder: Was beim Verlassen drinsteht, wird übernommen
        <form className="td-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input value={text} placeholder={t('tdAdd')} aria-label={t('tdAdd')} enterKeyHint="done" onChange={(e) => setText(e.target.value)} onBlur={add} />
          <button className="icon" title={t('tdAddBtn')} aria-label={t('tdAddBtn')}><Icon name="plus" /></button>
        </form>
      )}
      {!ro && done.length > 0 && <button className="link" onClick={() => doc.del(done.map((x) => x.id))}>{t('tdClear').replace('{n}', String(done.length))}</button>}
    </section>
  );
}

function Edit({ x, onEnd }: { x: TodoEntity; onEnd(): void }) {
  return (
    <textarea autoFocus rows={1} defaultValue={x.text} aria-label={t('tdEdit')} enterKeyHint="done"
      onFocus={(e) => e.target.setSelectionRange(x.text.length, x.text.length)}
      onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== x.text) doc.patch<TodoEntity>(x.id, { text: v }); onEnd(); }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.currentTarget.value = x.text;
        if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); e.currentTarget.blur(); }
      }} />
  );
}
