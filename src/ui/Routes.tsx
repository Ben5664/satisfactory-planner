import { useState } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { PartHistory } from './History';
import { doc } from '../model/doc';
import { uid, type FactoryEntity, type NodeEntity, type RouteEntity, type RouteStop, type VehicleKind } from '../model/types';
import { useUI } from '../state/ui';
import { t } from '../i18n';
import { fmt, getLang, itemName, buildingName } from '../game/data';
import { stopCargo, worldFlow, type RouteFlow, type Rates } from '../game/calc';
import { VEHICLES, VEHICLE_KINDS, vehicleUnlocked, routeCapacity, routePower, fmtTrip, parseTrip, isLiquid } from '../game/transport';
import { worldMilestones } from '../game/progress';
import { LINE_COLORS } from '../game/layout';
import { NumberField } from './Inspector';
import { canvasRef } from './CanvasPane';

/**
 * Routen im Gesamtplan: Zug, Drohne, Lkw … fahren ihre Halte der Reihe nach ab.
 * Was an einem Halt geladen/entladen wird, bestimmen die Stationen in der Fabrik.
 */

export const vehicleName = (v: VehicleKind) => (getLang() === 'de' ? VEHICLES[v].de : VEHICLES[v].en);

export function stationName(n: NodeEntity) { return n.label || buildingName(n.building || ''); }

/** Halt passt zum Fahrzeug und die Station gibt es noch */
export function stopNode(r: RouteEntity, s: RouteStop): NodeEntity | undefined {
  const n = doc.nodes(s.factoryId).get(s.node);
  return n && n.building === VEHICLES[r.vehicle].station ? n : undefined;
}

/** Ergebnis je Halt der Route (gleiche Reihenfolge wie r.stops; ungültige Halte → undefined) */
export function stopFlows(r: RouteEntity, rf: RouteFlow | undefined) {
  const used = new Set<number>();
  return r.stops.map((s) => {
    if (!rf) return undefined;
    const i = rf.stops.findIndex((x, k) => !used.has(k) && (x.stop === s || (x.stop.factoryId === s.factoryId && x.stop.node === s.node)));
    if (i < 0) return undefined;
    used.add(i);
    return rf.stops[i];
  });
}

const sum = (r: Rates) => Object.values(r).reduce((a, b) => a + b, 0);

export function newRoute(kind?: VehicleKind): RouteEntity {
  const ms = worldMilestones(doc);
  const vehicle = kind ?? (VEHICLE_KINDS.find((v) => vehicleUnlocked(v, ms)) || 'train');
  const r: RouteEntity = {
    id: uid(), type: 'route', v: 0, name: `${t('newRoute')} ${doc.routes().length + 1}`, vehicle, count: 1,
    cars: vehicle === 'train' ? 2 : undefined, fluidCars: vehicle === 'train' ? 0 : undefined, locos: vehicle === 'train' ? 1 : undefined,
    roundTrip: 300, stops: [], color: LINE_COLORS[doc.routes().length % LINE_COLORS.length],
  };
  doc.put(r);
  return r;
}

function RateChips({ rates, sign }: { rates: Rates; sign: string }) {
  const ks = Object.keys(rates).filter((k) => rates[k] > 1e-6);
  if (!ks.length) return null;
  return (
    <span className="rchips">
      {ks.map((k) => (
        <span key={k} className="rchip" title={itemName(k)}>
          <ItemIcon id={k} />{sign}{fmt(rates[k])} {clip(itemName(k), 16)}{isLiquid(k) ? ' m³' : ''}
        </span>
      ))}
    </span>
  );
}
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** Rechte Leiste im Gesamtplan: Liste der Routen und Bearbeiten der gewählten */
export function RoutePanel() {
  const routeId = useUI((s) => s.routeId);
  const set = useUI((s) => s.set);
  const ro = doc.readOnly;
  const routes = doc.routes();
  const wf = worldFlow(doc);
  const r = routeId ? routes.find((x) => x.id === routeId) : undefined;
  return (
    <aside className="inspector gplan-routes">
      <header className="ov-head">
        <h3>{t('routes')}</h3>
        {!ro && <button onClick={() => set({ routeId: newRoute().id })}>＋ {t('newRoute')}</button>}
      </header>
      {!routes.length && <div className="muted small">{t('routeHint')}</div>}
      <ul className="list compact">
        {routes.map((x) => {
          const rf = wf.routes.get(x.id);
          const util = rf ? Math.max(rf.capSlots > 0 ? rf.useSlots / rf.capSlots : 0, rf.capFluid > 0 ? rf.useFluid / rf.capFluid : 0) : 0;
          const bad = !!rf && (rf.full || Object.keys(rf.unwanted).length > 0);
          return (
            <li key={x.id} className={x.id === routeId ? 'on' : ''} onClick={() => set({ routeId: x.id === routeId ? null : x.id })}>
              <i className="dot" style={{ background: x.color }} />
              <span className="grow"><ItemIcon id={VEHICLES[x.vehicle].img} size={16} />{x.name}</span>
              <small className={bad ? 'bad' : 'muted'}>{rf ? `${fmt(sum(rf.carried))}/min · ${fmt(util * 100, 0)} %` : `${x.stops.length} ${t('stops')}`}</small>
            </li>
          );
        })}
      </ul>
      {r && <RouteEditor key={r.id} r={r} rf={wf.routes.get(r.id)} />}
    </aside>
  );
}

export function RouteEditor({ r, rf }: { r: RouteEntity; rf: RouteFlow | undefined }) {
  const ro = doc.readOnly;
  const p = (patch: Partial<RouteEntity>) => doc.patch<RouteEntity>(r.id, patch);
  const ms = worldMilestones(doc);
  const [trip, setTrip] = useState(fmtTrip(r.roundTrip));
  const factories = doc.factories();
  const station = VEHICLES[r.vehicle].station;
  const flows = stopFlows(r, rf);
  const cap = routeCapacity(r);
  const isTrain = r.vehicle === 'train';

  const setVehicle = (v: VehicleKind) => {
    const keep = VEHICLES[v].station === station;
    p({
      vehicle: v, stops: keep ? r.stops : [], goods: v === 'train' ? r.goods : undefined,
      cars: v === 'train' ? r.cars ?? 2 : undefined, fluidCars: v === 'train' ? r.fluidCars ?? 0 : undefined, locos: v === 'train' ? r.locos ?? 1 : undefined, fixedCars: v === 'train' ? r.fixedCars : undefined,
    });
  };
  const move = (i: number, d: number) => {
    const s = [...r.stops];
    const j = i + d;
    if (j < 0 || j >= s.length) return;
    [s[i], s[j]] = [s[j], s[i]];
    // Von Hand eingetragene Güter hängen am Halt, nicht an seiner Nummer
    const at = (k: number) => (k === i ? j : k === j ? i : k);
    p({ stops: s, goods: r.goods?.map((g) => ({ ...g, from: at(g.from), to: at(g.to) })) });
  };
  const removeStop = (i: number) => {
    const at = (k: number) => (k > i ? k - 1 : k), goods = r.goods?.filter((g) => g.from !== i && g.to !== i).map((g) => ({ ...g, from: at(g.from), to: at(g.to) }));
    p({ stops: r.stops.filter((_, k) => k !== i), goods: goods?.length ? goods : undefined });
  };
  const show = (s: RouteStop) => {
    const ui = useUI.getState();
    ui.setFactory(s.factoryId);
    ui.set({ view: 'plan' });
    ui.select([s.node]);
    setTimeout(() => canvasRef.current?.fit(new Set([s.node])), 60);
  };
  // Stationen aller Fabriken, an denen dieses Fahrzeug halten kann
  const options = factories.map((f) => ({ f, st: [...doc.nodes(f.id).values()].filter((n) => n.kind === 'station' && n.building === station) })).filter((x) => x.st.length);
  const commitTrip = () => {
    const v = parseTrip(trip);
    if (isFinite(v) && v > 0) { if (v !== r.roundTrip) p({ roundTrip: v }); setTrip(fmtTrip(v)); } else setTrip(fmtTrip(r.roundTrip));
  };
  const util = (use: number, c: number) => (c > 0 ? use / c : 0);

  return (
    <div className="route-ed">
      <h3><i className="swatch" style={{ background: r.color, marginRight: 8 }} /><ItemIcon id={VEHICLES[r.vehicle].img} size={18} />{r.name}</h3>
      <div className="field"><label>{t('routeName')}</label>
        <input disabled={ro} defaultValue={r.name} key={r.id + r.v} onFocus={(e) => e.target.select()}
          onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== r.name) p({ name: v }); }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      </div>
      <div className="grid2">
        <div className="field"><label>{t('vehicle')}</label>
          <select disabled={ro} value={r.vehicle} onChange={(e) => setVehicle(e.target.value as VehicleKind)}>
            {VEHICLE_KINDS.filter((v) => v === r.vehicle || vehicleUnlocked(v, ms)).map((v) => <option key={v} value={v}>{vehicleName(v)}</option>)}
          </select>
        </div>
        <div className="field"><label>{t('vehicleCount')}</label>
          <NumberField disabled={ro} value={r.count} min={0} step={1} onCommit={(v) => p({ count: Math.round(v) })} />
        </div>
      </div>
      {isTrain && (
        <div className="grid3">
          <div className="field"><label title={t('freightCars')}>{t('freightCars')}</label>
            <NumberField disabled={ro} value={r.cars ?? 1} min={0} step={1} onCommit={(v) => p({ cars: Math.round(v) })} />
          </div>
          <div className="field"><label title={t('fluidCars')}>{t('fluidCars')}</label>
            <NumberField disabled={ro} value={r.fluidCars ?? 0} min={0} step={1} onCommit={(v) => p({ fluidCars: Math.round(v) })} />
          </div>
          <div className="field"><label title={t('locos')}>{t('locos')}</label>
            <NumberField disabled={ro} value={r.locos ?? 1} min={1} step={1} onCommit={(v) => p({ locos: Math.round(v) })} />
          </div>
        </div>
      )}
      {isTrain && routePower(r).max > 0 && <div className="muted small" title={t('locoPowerHint')}>{t('locoPower')}: {fmt(routePower(r).min)}–{fmt(routePower(r).max)} MW</div>}
      {isTrain && (
        <label className="check" title={t('fixedCarsHint')}>
          <input type="checkbox" disabled={ro} checked={!!r.fixedCars} onChange={(e) => p({ fixedCars: e.target.checked || undefined })} /> {t('fixedCars')}
        </label>
      )}
      <div className="field"><label>{t('roundTrip')} (min:s)</label>
        <input disabled={ro} value={trip} placeholder="5:00" onChange={(e) => setTrip(e.target.value)} onBlur={commitTrip}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      </div>
      <div className="field"><label>{t('lineColor')}</label>
        <div className="swatches">
          {LINE_COLORS.map((c) => <i key={c} className={'swatch' + (c === r.color ? ' on' : '')} style={{ background: c }} onClick={() => !ro && p({ color: c })} />)}
        </div>
      </div>

      <h4>{t('stops')} ({r.stops.length})</h4>
      <ol className="stops">
        {r.stops.map((s, i) => {
          const f = doc.get<FactoryEntity>(s.factoryId);
          const n = stopNode(r, s);
          const fl = flows[i];
          const cargo = n ? stopCargo(doc, s) : [];
          return (
            <li key={i} className={n ? '' : 'bad'}>
              <div className="stop-head">
                <b className="stop-no" style={{ background: r.color }}>{i + 1}</b>
                <span className="grow" onClick={() => n && show(s)} title={t('goTo')}>
                  {f?.name || '?'} · {n ? stationName(n) : t('stationMissing')}
                </span>
                {!ro && (
                  <span className="stop-btns">
                    <button className="icon" title={t('moveUp')} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                    <button className="icon" title={t('moveDown')} disabled={i === r.stops.length - 1} onClick={() => move(i, 1)}>↓</button>
                    <button className="icon" title={t('delete')} onClick={() => removeStop(i)}><Icon name="close" /></button>
                  </span>
                )}
              </div>
              {n && n.building === VEHICLES.train.station && (
                <div className="muted small">{t('platforms')}: {cargo.length ? cargo.map((c) => (c.load ? '⬆' : '⬇')).join(' ') : '–'}</div>
              )}
              {fl && (
                <div className="small">
                  <RateChips rates={fl.load} sign="⬆ " />
                  <RateChips rates={fl.unload} sign="⬇ " />
                  {!sum(fl.load) && !sum(fl.unload) && <span className="muted">–</span>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {!ro && (
        options.length ? (
          <select value="" onChange={(e) => { const [factoryId, node] = e.target.value.split('|'); if (node) p({ stops: [...r.stops, { factoryId, node }] }); }}>
            <option value="">＋ {t('addStop')}</option>
            {options.map(({ f, st }) => (
              <optgroup key={f.id} label={f.name}>
                {st.map((n) => <option key={n.id} value={`${f.id}|${n.id}`}>{f.name} · {stationName(n)}</option>)}
              </optgroup>
            ))}
          </select>
        ) : <div className="muted small">{t('noStationsHint')} ({buildingName(station)})</div>
      )}

      <h4>{t('capacity')}</h4>
      <div className="kpis">
        {(cap.slots > 0 || !cap.fluid) && (
          <div title={t('stacksPerTrip')}>
            <small>{t('stacksPerTrip')}</small>
            <b className={rf?.full && rf.useSlots >= rf.capSlots - 1e-6 ? 'bad' : ''}>{fmt(rf?.useSlots || 0)} / {fmt(cap.slots * (r.roundTrip / 60))}</b>
          </div>
        )}
        {cap.fluid > 0 && (
          <div title={`m³ ${t('perTrip')}`}>
            <small>m³ {t('perTrip')}</small>
            <b>{fmt(rf?.useFluid || 0)} / {fmt(cap.fluid * (r.roundTrip / 60))}</b>
          </div>
        )}
        <div><small>{t('utilization')}</small>
          <b className={rf?.full ? 'bad' : ''}>{fmt(Math.max(util(rf?.useSlots || 0, rf?.capSlots || 0), util(rf?.useFluid || 0, rf?.capFluid || 0)) * 100, 0)} %</b>
        </div>
        <div><small>{t('transportedTotal')}</small><b>{fmt(rf ? sum(rf.carried) : 0)}/min</b></div>
      </div>
      {rf && Object.keys(rf.carried).length > 0 && (
        <div className="ratelist">
          {Object.keys(rf.offered).map((it) => (
            <div key={it} className={'rate' + ((rf.carried[it] || 0) < rf.offered[it] * 0.995 - 1e-6 ? ' bad' : '')}>
              <ItemIcon id={it} />
              <span>{itemName(it)}</span>
              <b>{fmt(rf.carried[it] || 0)} / {fmt(rf.offered[it])}</b>
            </div>
          ))}
        </div>
      )}
      {rf?.full && <div className="issue">{t('routeTooFull')}</div>}
      {rf && Object.keys(rf.unwanted).length > 0 && !rf.full && (
        <div className="issue">{t('unwantedCargo')}: {Object.keys(rf.unwanted).map((k) => `${itemName(k)} ${fmt(rf.unwanted[k])}/min`).join(', ')}</div>
      )}
      {r.stops.length < 2 && <div className="muted small">{t('routeNeedsStops')}</div>}
      <div className="field"><label>{t('lineNotes')}</label>
        <textarea rows={3} disabled={ro} defaultValue={r.notes || ''} key={r.id + r.v}
          onBlur={(e) => { if (e.target.value !== (r.notes || '')) p({ notes: e.target.value || undefined }); }} />
      </div>
      <div className="muted small">{t('routeHint')}</div>
      <PartHistory e={r} />
      {!ro && (
        <div className="btnrow">
          <button className="danger" onClick={() => { doc.del([r.id]); useUI.getState().set({ routeId: null }); }}>{t('deleteRoute')}</button>
        </div>
      )}
    </div>
  );
}

