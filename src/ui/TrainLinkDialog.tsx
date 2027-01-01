import { useMemo, useState } from 'react';
import { ItemIcon } from './ItemIcon';
import { doc } from '../model/doc';
import type { FactoryEntity } from '../model/types';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { BELTS, PIPES, fmt, itemName, isFluid, maxBelt, maxPipe } from '../game/data';
import { worldMilestones } from '../game/progress';
import { factoryResult } from '../game/calc';
import { linkedFactories, planTrainLink, planTrainSide, trainStations } from '../game/trainLink';
import { canvasRef } from './CanvasPane';

/**
 * Bahnanbindung für einen Ausgang (Beladen) oder eine Zulieferung (Entladen) planen:
 * Bahnhof (neu oder vorhanden), Plattformen nach Menge und Bandstufe, auf Wunsch Gegenseite und Route.
 */
export function TrainLinkDialog() {
  const ui = useUI();
  const spec = ui.trainLink!;
  const close = () => ui.set({ trainLink: null });
  const { factoryId, item, dir } = spec;
  const fluid = isFluid(item);
  const tierMax = fluid ? maxPipe(worldMilestones(doc)) : maxBelt(worldMilestones(doc));
  const caps = fluid ? PIPES : BELTS;
  const [tier, setTier] = useState(tierMax);
  const stations = trainStations(doc, factoryId);
  const [stationId, setStationId] = useState<string>(stations[0]?.id ?? '');
  const partners = linkedFactories(doc, factoryId, item, dir);
  const [counterpart, setCounterpart] = useState(partners.length > 0);
  const fac = doc.get<FactoryEntity>(factoryId);
  const fname = (id: string) => doc.get<FactoryEntity>(id)?.name || '?';
  const [name, setName] = useState(() => {
    const p = partners.map(fname);
    return dir === 'load' ? `${itemName(item)}: ${fac?.name || ''} → ${p.join(', ') || '…'}` : `${itemName(item)}: ${p.join(', ') || '…'} → ${fac?.name || ''}`;
  });
  // Vorschau: wie viele Plattformen, wie viel Menge, wie viele Bänder
  const preview = useMemo(() => planTrainSide(doc, { factoryId, item, dir, tier, stationId: stationId || undefined }), [factoryId, item, dir, tier, stationId]);
  const partnerInfo = partners.map((f) => {
    const st = trainStations(doc, f);
    return { f, has: st.length > 0, name: fname(f) };
  });

  const create = () => {
    if (doc.readOnly) return;
    const res = planTrainLink(doc, { factoryId, item, dir, tier, stationId: stationId || undefined, counterpart, routeName: name.trim() || undefined });
    close();
    if (!res) return;
    const mine = res.sides[0]?.plan;
    if (mine) {
      const ids = [mine.stationId, ...mine.platforms];
      ui.select(ids);
      setTimeout(() => canvasRef.current?.fit(new Set(ids)), 80);
    }
    void factoryResult(doc, factoryId);
  };

  const load = dir === 'load';
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal hub-dialog train-dialog">
        <header><h2><ItemIcon id="Desc_TrainStation_C" size={22} /> {t('trainLinkTitle')}</h2><button className="x" onClick={close}>×</button></header>
        <div className="hub-body">
          <div className="tl-head">
            <ItemIcon id={item} size={32} />
            <div>
              <b>{itemName(item)}</b>
              <div className="muted small">{load ? `⬆ ${t('load')} · ${t('trainLinkOut')}` : `⬇ ${t('unload')} · ${t('trainLinkIn')}`} · {fmt(preview?.rate || 0)}{fluid ? ' m³' : ''}/min</div>
            </div>
          </div>
          <div className="grid2">
            <div className="field"><label>{t('trainLinkStation')}</label>
              <select value={stationId} onChange={(e) => setStationId(e.target.value)}>
                <option value="">{t('trainLinkNewStation')}</option>
                {stations.map((s) => <option key={s.id} value={s.id}>{s.label || t('trainStation')}</option>)}
              </select>
            </div>
            <div className="field"><label>{fluid ? t('pipeTier') : t('beltTier')}</label>
              <div className="seg">
                {caps.slice(0, tierMax).map((c, i) => <button key={i} className={tier === i + 1 ? 'on' : ''} title={`${fmt(c)}/min`} onClick={() => setTier(i + 1)}>Mk.{i + 1}</button>)}
              </div>
            </div>
          </div>
          {preview && (
            <div className="tl-sum">
              {t('trainLinkSummary').replace('{p}', String(preview.platforms.length)).replace('{b}', String(preview.moved))
                .replace('{cap}', fmt(caps[tier - 1] * 2)).replace('{st}', preview.newStation ? t('trainLinkSumNew') : t('trainLinkSumOld'))}
            </div>
          )}
          {!preview?.moved && <div className="warn small">{t(load ? 'trainLinkNoBeltsOut' : 'trainLinkNoBeltsIn')}</div>}
          {partners.length > 0 ? (
            <>
              <label className="check">
                <input type="checkbox" checked={counterpart} onChange={(e) => setCounterpart(e.target.checked)} /> {t(load ? 'trainLinkCounterOut' : 'trainLinkCounterIn')}
              </label>
              {counterpart && (
                <ul className="tl-partners">
                  {partnerInfo.map((p) => (
                    <li key={p.f}><b>{p.name}</b> <span className="muted small">· {p.has ? t('trainLinkUseStation') : t('trainLinkNewStationThere')} · {load ? '⬇ ' + t('unload') : '⬆ ' + t('load')}</span></li>
                  ))}
                </ul>
              )}
              {counterpart && (
                <div className="field"><label>{t('trainLinkRoute')}</label>
                  <input value={name} onChange={(e) => setName(e.target.value)} />
                  <div className="muted small">{t('trainLinkRouteHint')}</div>
                </div>
              )}
            </>
          ) : <div className="muted small">{t('trainLinkNoPartner')}</div>}
          <div className="btnrow">
            <button onClick={close}>{t('cancel')}</button>
            <button className="primary" disabled={doc.readOnly} onClick={create}>{t('trainLinkDo')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
