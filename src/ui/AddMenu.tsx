import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { placeAt } from '../canvas/view';
import { canvasRef } from './CanvasPane';
import { doc } from '../model/doc';
import { useUI } from '../state/ui';
import { tk } from './useMobile';
import { t } from '../i18n';
import { Picker } from './Picker';
import { itemOptions, recipeOptions } from './options';
import { RESOURCES, itemName, itemColor, buildingName, extractorFor } from '../game/data';
import { worldMilestones } from '../game/progress';
import { createLineFromSelection } from './lineActions';
import { CATALOG } from '../game/catalog';
import { RECIPES, buildingAvailable, unlockSet } from '../game/data';

export function AddMenu({ x, y, wx, wy, node, factoryId, onClose }: {
  x: number; y: number; wx: number; wy: number; node: string | null; factoryId: string; onClose(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'root' | 'building' | 'recipe' | 'node' | 'source' | 'sink'>('root');
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    setTimeout(() => window.addEventListener('mousedown', h));
    window.addEventListener('keydown', k);
    return () => { window.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, [onClose]);
  const ro = doc.readOnly;
  const sel = useUI.getState().selection;
  const style = { left: Math.min(x, window.innerWidth - 320), top: Math.min(y, window.innerHeight - 360) };
  const set = doc.settings();
  const ms = worldMilestones(doc);
  const alts = unlockSet(set);
  const act = (f: () => void) => () => { f(); onClose(); };
  const buildingOpts = CATALOG.filter((e) => !e.spec.building || buildingAvailable(e.spec.building, ms, alts)).map((e) => ({ value: e.key, label: e.label(), sub: e.icon }));

  if (ro) return null;
  return (<>
    <div className="ctx-back" />
    <div className="ctx-menu" style={style} ref={ref}>
      {node && sel.size > 0 && mode === 'root' && (
        <>
          <button onClick={act(() => canvasRef.current?.rotate())}>{tk('rotate')}</button>
          <button title={t('straightenHint')} onClick={act(() => canvasRef.current?.straighten())}>{tk('straighten')}</button>
          <button onClick={act(() => canvasRef.current?.duplicate())}>{tk('duplicate')}</button>
          <button onClick={act(() => canvasRef.current?.copy())}>{tk('copy')}</button>
          <button onClick={act(() => createLineFromSelection(factoryId))}>{t('newLineFromSel')}</button>
          <button className="danger" onClick={act(() => canvasRef.current?.deleteSelection())}>{t('delete')} ({sel.size})</button>
          <hr />
        </>
      )}
      {mode === 'root' && (
        <>
          <div className="ctx-title">{t('addHere')}</div>
          <button onClick={() => setMode('building')}><ItemIcon id="Desc_ConstructorMk1_C" size={18} />{t('building')}…</button>
          <button onClick={() => setMode('recipe')}><Icon name="layers" />{t('recipe')}…</button>
          <button onClick={() => setMode('node')}><ItemIcon id="Desc_MinerMk1_C" size={18} />{t('nodeMenu')}…</button>
          <button onClick={() => setMode('source')}><Icon name="import" />{t('source')}…</button>
          <button onClick={() => setMode('sink')}><Icon name="export" />{t('sink')}…</button>
          <button onClick={act(() => placeAt(factoryId, { kind: 'note', rot: 0 }, wx, wy))}><Icon name="edit" />{t('note')}</button>
          <button onClick={act(() => canvasRef.current?.paste({ x: wx, y: wy }))}><Icon name="layers" />{tk('paste')}</button>
          <hr />
          <button onClick={act(() => useUI.getState().set({ plannerOpen: true, plannerPreset: undefined, plannerAt: { x: wx, y: wy } }))}><Icon name="flow" />{t('planHere')}</button>
        </>
      )}
      {mode === 'building' && (
        <Picker autoFocus value={undefined} options={buildingOpts} placeholder={t('building')}
          onChange={(k) => { const e = CATALOG.find((c) => c.key === k)!; placeAt(factoryId, { ...e.spec, rot: 0 }, wx, wy); onClose(); }} />
      )}
      {mode === 'recipe' && (
        <Picker autoFocus value={undefined} options={recipeOptions(alts, ms)} placeholder={t('recipe')}
          onChange={(r) => { placeAt(factoryId, { kind: 'machine', recipe: r, building: RECIPES[r].b, rot: 0 }, wx, wy); onClose(); }} />
      )}
      {mode === 'node' && (
        <Picker autoFocus value={undefined} placeholder={t('node')}
          options={RESOURCES.map((id) => ({ value: id, label: itemName(id), color: itemColor(id), icon: id, sub: buildingName(extractorFor(id, ms) || '') }))}
          onChange={(item) => { placeAt(factoryId, { kind: 'extractor', building: extractorFor(item, ms), item, rot: 0 }, wx, wy); onClose(); }} />
      )}
      {(mode === 'source' || mode === 'sink') && (
        <Picker autoFocus value={undefined} options={itemOptions(true)} placeholder={t('item')}
          onChange={(item) => { placeAt(factoryId, { kind: mode, item, rate: mode === 'source' ? 60 : 0, label: mode === 'source' ? 'input' : 'target', rot: 0 }, wx, wy); onClose(); }} />
      )}
    </div>
  </>);
}
