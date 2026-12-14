import { useEffect, useRef, useState } from 'react';
import { addNodeAt } from '../canvas/view';
import { canvasRef } from './CanvasPane';
import { doc } from '../model/doc';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { Picker } from './Picker';
import { itemOptions, recipeOptions } from './options';
import { createLineFromSelection } from './lineActions';

export function AddMenu({ x, y, wx, wy, node, factoryId, onClose }: {
  x: number; y: number; wx: number; wy: number; node: string | null; factoryId: string; onClose(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'root' | 'machine' | 'source' | 'sink'>('root');
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    setTimeout(() => window.addEventListener('mousedown', h));
    window.addEventListener('keydown', k);
    return () => { window.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, [onClose]);
  const ro = doc.readOnly;
  const sel = useUI.getState().selection;
  const style = { left: Math.min(x, window.innerWidth - 300), top: Math.min(y, window.innerHeight - 340) };
  const alts = new Set(doc.settings().alts);
  const act = (f: () => void) => () => { f(); onClose(); };

  if (ro) return null;
  return (
    <div className="ctx-menu" style={style} ref={ref}>
      {node && sel.size > 0 && mode === 'root' && (
        <>
          <button onClick={act(() => canvasRef.current?.duplicate())}>{t('duplicate')}</button>
          <button onClick={act(() => canvasRef.current?.rotate())}>{t('rotate')}</button>
          <button onClick={act(() => createLineFromSelection(factoryId))}>{t('newLineFromSel')}</button>
          <button className="danger" onClick={act(() => { doc.deleteNodes(factoryId, sel); useUI.getState().select([]); })}>{t('delete')} ({sel.size})</button>
          <hr />
        </>
      )}
      {mode === 'root' && (
        <>
          <div className="ctx-title">{t('addHere')}</div>
          <button onClick={() => setMode('machine')}>⚙ {t('machine')}…</button>
          <button onClick={act(() => addNodeAt(factoryId, { kind: 'extractor', building: 'Desc_MinerMk2_C', item: 'Desc_OreIron_C', purity: 'normal', cols: 4 }, wx, wy))}>⛏ {t('extractor')}</button>
          <button onClick={act(() => addNodeAt(factoryId, { kind: 'generator', building: 'Desc_GeneratorCoal_C', item: 'Desc_Coal_C', cols: 4 }, wx, wy))}>⚡ {t('generator')}</button>
          <button onClick={() => setMode('source')}>⇥ {t('source')}…</button>
          <button onClick={() => setMode('sink')}>⇤ {t('sink')}…</button>
          <button onClick={act(() => addNodeAt(factoryId, { kind: 'note', label: t('note') }, wx, wy))}>✎ {t('note')}</button>
          <hr />
          <button onClick={act(() => useUI.getState().set({ plannerOpen: true, plannerPreset: undefined, plannerAt: { x: wx, y: wy } }))}>✨ {t('planHere')}</button>
        </>
      )}
      {mode === 'machine' && (
        <Picker autoFocus value={undefined} options={recipeOptions(alts)} placeholder={t('recipe')}
          onChange={(r) => { addNodeAt(factoryId, { kind: 'machine', recipe: r }, wx, wy); onClose(); }} />
      )}
      {(mode === 'source' || mode === 'sink') && (
        <Picker autoFocus value={undefined} options={itemOptions(true)} placeholder={t('item')}
          onChange={(item) => { addNodeAt(factoryId, { kind: mode, item, rate: mode === 'source' ? 60 : 0, label: mode === 'source' ? 'input' : undefined }, wx, wy); onClose(); }} />
      )}
    </div>
  );
}
