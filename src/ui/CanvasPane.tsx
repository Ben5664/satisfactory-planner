import { useEffect, useRef, useState } from 'react';
import { FactoryCanvas } from '../canvas/view';
import { useUI } from '../state/ui';
import { doc } from '../model/doc';
import { t } from '../i18n';
import { useDocRev } from './hooks';
import { setPresenceFactory } from '../sync/session';
import { AddMenu } from './AddMenu';

export const canvasRef: { current: FactoryCanvas | null } = { current: null };

export function CanvasPane() {
  const el = useRef<HTMLCanvasElement>(null);
  const factoryId = useUI((s) => s.factoryId);
  const [menu, setMenu] = useState<{ x: number; y: number; wx: number; wy: number; node: string | null } | null>(null);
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

  const empty = factoryId && doc.nodes(factoryId).size === 0;
  return (
    <div className="canvas-wrap">
      <canvas ref={el} tabIndex={0} />
      {!factoryId && <div className="canvas-empty">{t('noFactory')}</div>}
      {empty && <div className="canvas-empty">{t('emptyFactory')}</div>}
      <div className="canvas-hint">{t('hintCanvas')}</div>
      {menu && factoryId && <AddMenu {...menu} factoryId={factoryId} onClose={() => setMenu(null)} />}
    </div>
  );
}
