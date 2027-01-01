import { useEffect, useRef, useState } from 'react';
import { FactoryCanvas } from '../canvas/view';
import { useUI } from '../state/ui';
import { doc } from '../model/doc';
import { t } from '../i18n';
import { useDocRev } from './hooks';
import { setPresenceFactory } from '../sync/session';
import { AddMenu } from './AddMenu';
import { SimBar } from './SimBar';
import { TouchBar } from './TouchBar';
import { useMobile } from './useMobile';

export const canvasRef: { current: FactoryCanvas | null } = { current: null };

export function CanvasPane() {
  const el = useRef<HTMLCanvasElement>(null);
  const factoryId = useUI((s) => s.factoryId);
  const level = useUI((s) => s.level);
  const [menu, setMenu] = useState<{ x: number; y: number; wx: number; wy: number; node: string | null } | null>(null);
  const mobile = useMobile();
  useDocRev();

  useEffect(() => {
    const c = new FactoryCanvas(el.current!);
    canvasRef.current = c;
    c.onContext = (x, y, wx, wy, node) => setMenu({ x, y, wx, wy, node });
    return () => { c.destroy(); canvasRef.current = null; };
  }, []);

  useEffect(() => {
    canvasRef.current?.setFactory(factoryId);
    setPresenceFactory(factoryId);
  }, [factoryId]);

  const placing = useUI((s) => !!s.place), status = useUI((s) => s.status);
  const empty = factoryId && !placing && doc.nodes(factoryId).size === 0;
  // Vorhandene Höhen (Stockwerke) der Fabrik
  const heights = new Set<number>();
  if (factoryId) for (const n of doc.nodes(factoryId).values()) heights.add(Math.round((n.h || 0) * 100) / 100);
  if (level !== null) heights.add(level);
  const hs = [...heights].sort((a, b) => a - b);
  return (
    <div className="canvas-wrap">
      <canvas ref={el} tabIndex={0} />
      {!factoryId && <div className="canvas-empty">{t(status === 'connecting' ? 'connecting' : mobile ? 'noFactoryTouch' : 'noFactory')}</div>}
      {empty && <div className="canvas-empty">{t(mobile ? 'emptyFactoryTouch' : 'emptyFactory')}</div>}
      <SimBar />
      <TouchBar />
      <div className="canvas-hint">{t('hintCanvas')}</div>
      {hs.length > 1 && (
        <div className="level-bar">
          <span className="muted">{t('level')}</span>
          <button className={level === null ? 'on' : ''} onClick={() => { useUI.getState().set({ level: null }); canvasRef.current?.invalidate(); }}>{t('allLevels')}</button>
          {hs.map((h) => (
            <button key={h} className={level === h ? 'on' : ''} onClick={() => { useUI.getState().set({ level: h, selection: new Set() }); canvasRef.current?.invalidate(); }}>{h.toLocaleString()} m</button>
          ))}
        </div>
      )}
      {menu && factoryId && <AddMenu {...menu} factoryId={factoryId} onClose={() => setMenu(null)} />}
    </div>
  );
}
