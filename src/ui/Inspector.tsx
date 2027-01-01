import { useState } from 'react';
import { askConfirm } from '../state/ask';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { LiveNodeInfo, useShownResult } from './SimBar';
import { StatusSelect } from './factoryStatus';
import { doc } from '../model/doc';
import type { EdgeEntity, FactoryEntity, NodeEntity, SettingsEntity } from '../model/types';
import { SETTINGS_ID } from '../model/types';
import { useUI } from '../state/ui';
import { useDocRev } from './hooks';
import { tk } from './useMobile';
import { t, issueText, fmtDuration } from '../i18n';
import { storageFill } from '../game/hub';
import { depotCap, depotSpec } from '../game/depot';
import { BUILDINGS, RECIPES, RESOURCES, fmt, itemName, buildingName, shardsFor, recipeName, BELTS, PIPES, maxBelt, maxPipe, extractorFor, extractRate, unlockSet } from '../game/data';
import { worldMilestones } from '../game/progress';
import { factoryResult, groupStats, worldFlow, type GroupStats, type Rates } from '../game/calc';
import type { Issue } from '../game/sim';
import { hasRules, nodeBuilding, ports, PRIO_MERGER } from '../game/geometry';
import { flipValve, valveLimit, VALVE_MAX } from '../game/valve';
import { NumberField } from './NumberField';
import { BulkEdit, groupName, Purity } from './BulkEdit';
import { MergePrios, RouterKind, SplitRules } from './RouterFields';
import { common, groupNodes, patchNodes, withExtractor } from '../game/bulk';
import { Picker } from './Picker';
import { buildingRecipeOptions, extractorOptions, fuelOptions, itemOptions, resourceOptions } from './options';
import { canvasRef } from './CanvasPane';
import { createLine, createLineFromSelection, dissolveLine } from './lineActions';
import { LINE_COLORS } from '../game/layout';
import type { LineEntity } from '../model/types';
import { markBuilt } from '../game/build';
import { SaveTemplateButton } from './Templates';
import { goTab } from './ovParts';
import { Todos } from './Todos';
import { FactoryHistory, PartHistory } from './History';
import { suggestFixes } from './fixes';
import { TRAIN_STATION, EMPTY_PLATFORM, VEHICLES, hasMode, isPlatform, isTrainPart, modeOf } from '../game/transport';
import { factoryDocks } from '../game/calc';
import { dockPlatform, dockPosition, stopsAt } from './trainActions';
import { trainAnchors } from '../game/trainLink';

export { NumberField };

export function RateList({ rates, empty, title, action }: { rates: Rates; empty?: string; title?: string; action?: (item: string) => React.ReactNode }) {
  const entries = Object.entries(rates).filter(([, v]) => v > 1e-3).sort((a, b) => b[1] - a[1]);
  return (
    <div className="ratelist">
      {title && <h4>{title}</h4>}
      {!entries.length && <div className="muted">{empty || '–'}</div>}
      {entries.map(([it, v]) => (
        <div key={it} className="rate"><ItemIcon id={it} /><span>{itemName(it)}</span><b>{fmt(v)}</b>{action?.(it)}</div>
      ))}
    </div>
  );
}

export function StatsBlock({ s, outAction, inAction }: { s: GroupStats; outAction?: (item: string) => React.ReactNode; inAction?: (item: string) => React.ReactNode }) {
  const machines = Object.entries(s.machines).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <div className="kpis">
        <div><small>{t('powerUse')}</small><b>{fmt(s.power)} MW</b></div>
        {s.gen > 0 && <div><small>{t('powerGen')}</small><b>{fmt(s.gen)} MW</b></div>}
        <div><small>{t('shards')}</small><b>{s.shards}</b></div>
        <div><small>{t('sloops')}</small><b>{s.sloops}</b></div>
      </div>
      <RateList title={t('outputsLabel')} rates={s.outputs} action={outAction} />
      <RateList title={t('inputsLabel')} rates={s.inputs} action={inAction} />
      {Object.keys(s.raw).length > 0 && <RateList title={t('raw')} rates={s.raw} />}
      <h4>{t('machineList')}</h4>
      {machines.map(([b, c]) => <div key={b} className="rate"><span>{buildingName(b)}</span><b>{c}</b></div>)}
    </>
  );
}

/** Liste der Probleme; Klick wählt das betroffene Gebäude/Band aus und zeigt es. */
export function IssueList({ issues, max = 30, factoryId, openAll }: { issues: Issue[]; max?: number; factoryId?: string; openAll?: boolean }) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  if (!issues.length) return <div className="okmsg"><Icon name="check" /> {t('noIssues')}</div>;
  const fid = factoryId || useUI.getState().factoryId;
  const show = (is: Issue) => {
    const id = is.node || is.edge;
    if (!id) return;
    if (factoryId && useUI.getState().factoryId !== factoryId) useUI.getState().setFactory(factoryId);
    useUI.getState().set({ view: 'plan' });
    useUI.getState().select([is.edge && !is.node ? is.edge : id]);
    const nodeIds = new Set<string>();
    if (is.node) nodeIds.add(is.node);
    else if (is.edge) { const e = doc.get<EdgeEntity>(is.edge); if (e) { nodeIds.add(e.from); nodeIds.add(e.to); } }
    setTimeout(() => canvasRef.current?.fit(nodeIds), 60);
  };
  return (
    <div className="issues">
      {issues.slice(0, max).map((is, i) => {
        const open = openAll || openIdx === i;
        return (
          <div key={i}>
            <div className="issue-row">
              <button className={'issue ' + (is.kind === 'unused' || is.kind === 'blocked' ? 'warn' : 'bad')} onClick={() => show(is)}>
                {issueText(is, itemName, fmt)}
              </button>
              {!openAll && <button className={'icon bulb' + (open ? ' on' : '')} title={t('fixTitle')} onClick={() => setOpenIdx(open ? null : i)}><Icon name="bulb" /></button>}
            </div>
            {open && fid && <FixList factoryId={fid} is={is} />}
          </div>
        );
      })}
      {issues.length > max && <div className="muted small">+{issues.length - max}</div>}
    </div>
  );
}

function FixList({ factoryId, is }: { factoryId: string; is: Issue }) {
  const fixes = suggestFixes(factoryId, is);
  if (!fixes.length) return <div className="fix muted">{t('noFix')}</div>;
  return (
    <>
      {fixes.map((f, i) => (
        <div key={i} className="fix">
          <span>{f.text}</span>
          {f.apply && !doc.readOnly && <button className="primary" onClick={f.apply}>{f.label || t('apply')}</button>}
        </div>
      ))}
    </>
  );
}

export function Inspector() {
  useDocRev();
  const sel = useUI((s) => s.selection);
  const factoryId = useUI((s) => s.factoryId);
  const focusLine = useUI((s) => s.focusLine);
  if (!factoryId) return <aside className="inspector" />;
  const nodes = doc.nodes(factoryId);
  const edges = doc.edges(factoryId);
  const selNodes = [...sel].map((id) => nodes.get(id)).filter(Boolean) as NodeEntity[];
  const selEdges = [...sel].map((id) => edges.get(id)).filter(Boolean) as EdgeEntity[];
  if (selNodes.length === 1 && !selEdges.length) return <aside className="inspector"><NodeEditor n={selNodes[0]} /><BuiltCheck factoryId={factoryId} list={selNodes} /><PartHistory key={selNodes[0].id} e={selNodes[0]} /></aside>;
  if (selEdges.length === 1 && !selNodes.length) return <aside className="inspector"><EdgeEditor e={selEdges[0]} /><BuiltCheck factoryId={factoryId} list={selEdges} /><PartHistory key={selEdges[0].id} e={selEdges[0]} /></aside>;
  if (selNodes.length + selEdges.length > 1) {
    const groups = groupNodes(selNodes);
    const one = groups.length === 1 ? groups[0] : undefined;
    const height = common(selNodes, (n) => n.h || 0);
    const ids = new Set(selNodes.map((n) => n.id));
    const s = groupStats(doc, factoryId, (n) => ids.has(n.id));
    const fr = factoryResult(doc, factoryId);
    const issues = [...ids].flatMap((id) => fr.nodes.get(id)?.issues || []);
    return (
      <aside className="inspector">
        <h3>{one ? `${selNodes.length}× ${groupName(one)}` : `${selNodes.length} ${t('buildings')}`} · {selEdges.length} {t('belts')}</h3>
        {one && <BulkEdit groups={groups} />}
        <BuiltCheck factoryId={factoryId} list={[...selNodes, ...selEdges]} />
        {!doc.readOnly && (
          <div className="field">
            {selNodes.length > 0 && <>
              <label>{t('assignLine')}</label>
              <LineSelect factoryId={factoryId} value={undefined} ids={selNodes.map((n) => n.id)} onChange={(lineId) => patchNodes(doc, selNodes, { lineId })} />
            </>}
            {selNodes.length > 0 && <>
              <label title={t('heightHint')}>{t('height')}</label>
              <NumberField value={height.value} placeholder={height.mixed ? t('mixed') : undefined} step={1} suffix="m"
                onCommit={(h) => patchNodes(doc, selNodes, { h: h || undefined })} />
            </>}
            {selEdges.length > 0 && <TierButtons onPick={(tier) => canvasRef.current?.setTier(tier)} current={undefined} fluid={false} />}
            <div className="btnrow">
              {selNodes.length > 0 && <button onClick={() => createLineFromSelection(factoryId)}>{t('newLineFromSel')}</button>}
              {selNodes.length > 0 && <button onClick={() => canvasRef.current?.duplicate()}>{tk('duplicate')}</button>}
              {selNodes.length > 0 && <SaveTemplateButton />}
              {selNodes.length > 0 && <button title={selNodes.length > 1 ? t('rotateGroupHint') : undefined} onClick={() => canvasRef.current?.rotate()}>{tk('rotate')}</button>}
              {selNodes.length > 1 && <button title={t('rotateEachHint')} onClick={() => canvasRef.current?.rotate(1, true)}>{t('rotateEach')}</button>}
              <button title={t('straightenHint')} onClick={() => canvasRef.current?.straighten()}>{tk('straighten')}</button>
              <button className="danger" onClick={() => canvasRef.current?.deleteSelection()}>{t('delete')}</button>
            </div>
          </div>
        )}
        {groups.length > 1 && <BulkEdit groups={groups} />}
        {selNodes.length > 0 && <>
          <h4>{t('issues')}</h4>
          <IssueList issues={issues} max={12} />
          <StatsBlock s={s} />
        </>}
      </aside>
    );
  }
  const fl = focusLine ? doc.get<LineEntity>(focusLine) : undefined;
  if (fl && fl.type === 'line' && fl.factoryId === factoryId) return <aside className="inspector"><LinePanel l={fl} factoryId={factoryId} /><PartHistory key={fl.id} e={fl} /></aside>;
  return <aside className="inspector"><FactoryPanel factoryId={factoryId} /><FactoryHistory key={factoryId} factoryId={factoryId} /></aside>;
}

/** Bau-Checkliste: Auswahl als gebaut abhaken. Steht die ganze Fabrik schon oder ist nichts Baubares gewählt, entfällt das. */
function BuiltCheck({ factoryId, list }: { factoryId: string; list: (NodeEntity | EdgeEntity)[] }) {
  const own = list.filter((e) => e.type === 'edge' || (e.kind !== 'source' && e.kind !== 'sink' && e.kind !== 'note'));
  if (!own.length || doc.get<FactoryEntity>(factoryId)?.status === 'built') return null;
  const n = own.filter((e) => e.built).length;
  return (
    <label className="check built-check" title={t('bdTickHint')}>
      <input type="checkbox" disabled={doc.readOnly} checked={n === own.length} ref={(el) => { if (el) el.indeterminate = n > 0 && n < own.length; }}
        onChange={(e) => markBuilt(doc, factoryId, own.map((x) => x.id), e.target.checked)} /> {t('bdTick')}{own.length > 1 && ` (${n}/${own.length})`}
    </label>
  );
}

function FactoryPanel({ factoryId }: { factoryId: string }) {
  const fac = doc.get(factoryId);
  const s = groupStats(doc, factoryId, () => true);
  const fr = factoryResult(doc, factoryId);
  const set = doc.settings();
  const patchSettings = (p: Partial<SettingsEntity>) => doc.put({ ...set, ...p, id: SETTINGS_ID, type: 'settings' } as SettingsEntity);
  return (
    <>
      <h3>{fac && 'name' in fac ? fac.name : ''}</h3>
      {fac?.type === 'factory' && <div className="field-row"><label>{t('buildStatus')}</label><StatusSelect f={fac} /></div>}
      {fac?.type === 'factory' && fac.status !== 'built' && s.nodeCount > 0 && <button className="wide" onClick={() => { useUI.getState().set({ sheet: null }); goTab('build', factoryId); useUI.getState().setView('overview'); }}><Icon name="check" /> {t('bdOpen')}</button>}
      <Todos key={factoryId} factoryId={factoryId} />
      <h4>{t('issues')} {fr.issues.length ? `(${fr.issues.length})` : ''}</h4>
      <IssueList issues={fr.issues} />
      <h4>{t('simulation')}</h4>
      <label className="check"><input type="checkbox" disabled={doc.readOnly} checked={set.blockOut !== false} onChange={(e) => patchSettings({ blockOut: e.target.checked })} /> {t('blockOut')}</label>
      <label className="check"><input type="checkbox" disabled={doc.readOnly} checked={!!set.extIn} onChange={(e) => patchSettings({ extIn: e.target.checked })} /> {t('extIn')}</label>
      <StatsBlock s={s} outAction={(it) => <TrainLinkButton factoryId={factoryId} item={it} dir="load" />} inAction={(it) => <TrainLinkButton factoryId={factoryId} item={it} dir="unload" />} />
    </>
  );
}

/**
 * Knopf „Per Zug“ hinter einem Ausgang/einer Zulieferung: öffnet „Bahnanbindung planen“.
 * Geht die Ware schon über eine Station, steht dort stattdessen „per Zug“.
 */
function TrainLinkButton({ factoryId, item, dir }: { factoryId: string; item: string; dir: 'load' | 'unload' }) {
  if (doc.readOnly) return null;
  if (!trainAnchors(doc, factoryId, item, dir).length) {
    const fr = factoryResult(doc, factoryId);
    const viaStation = [...doc.nodes(factoryId).values()].some((n) => n.kind === 'station' && ((dir === 'load' ? fr.nodes.get(n.id)?.in : fr.nodes.get(n.id)?.out)?.[item] || 0) > 1e-6);
    return viaStation ? <small className="via-train" title={t('viaTrain')}><ItemIcon id="Desc_TrainStation_C" size={14} /></small> : null;
  }
  return (
    <button className="icon tl-btn" title={t('trainLinkBtnHint')} onClick={() => useUI.getState().set({ trainLink: { factoryId, item, dir } })}>
      <ItemIcon id="Desc_TrainStation_C" size={14} />{t('trainLinkBtn')}
    </button>
  );
}

/** Linie wählen; „＋ Neue Linie“ legt eine an (ids kommen hinein) und zeigt sie an. */
function LineSelect({ factoryId, value, onChange, ids }: { factoryId: string; value: string | null | undefined; onChange(v: string | null): void; ids: string[] }) {
  const lines = doc.lines(factoryId);
  return (
    <select value={value ?? ''} disabled={doc.readOnly} onChange={(e) => {
      if (e.target.value === '__new') { createLine(factoryId, ids); return; }
      onChange(e.target.value || null);
    }}>
      <option value="">{value === undefined ? '…' : t('none')}</option>
      {lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      <option value="__new">＋ {t('newLine')}…</option>
    </select>
  );
}

/** Verwaltung einer Produktionslinie: Name, Farbe, Notizen, Gebäude. */
function LinePanel({ l, factoryId }: { l: LineEntity; factoryId: string }) {
  const ro = doc.readOnly;
  const ui = useUI.getState();
  const members = [...doc.nodes(factoryId).values()].filter((n) => n.lineId === l.id);
  const s = groupStats(doc, factoryId, (n) => n.lineId === l.id);
  const fr = factoryResult(doc, factoryId);
  const issues = members.flatMap((n) => fr.nodes.get(n.id)?.issues || []);
  // Gebäude nach Art/Rezept zusammengefasst
  const groups = new Map<string, { label: string; ids: string[] }>();
  for (const n of members) {
    const label = n.kind === 'machine' && n.recipe ? `${buildingName(n.building || RECIPES[n.recipe]?.b || '')} · ${recipeName(n.recipe)}`
      : n.kind === 'source' || n.kind === 'sink' ? `${t(n.kind)}${n.item ? ' · ' + itemName(n.item) : ''}`
      : n.kind === 'extractor' ? `${buildingName(n.building || '')}${n.item ? ' · ' + itemName(n.item) : ''}`
      : n.kind === 'note' ? t('note') : buildingName(nodeBuilding(n) || '') || n.kind;
    const g = groups.get(label) || (groups.set(label, { label, ids: [] }), groups.get(label)!);
    g.ids.push(n.id);
  }
  const show = (ids: string[]) => { ui.select(ids); canvasRef.current?.fit(new Set(ids)); };
  return (
    <>
      <h3><i className="swatch" style={{ background: l.color, marginRight: 8 }} />{t('line')}</h3>
      <div className="field">
        <label>{t('lineName')}</label>
        <input key={l.id + l.v} defaultValue={l.name} disabled={ro}
          onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== l.name) doc.patch(l.id, { name: v }); }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        <label>{t('lineColor')}</label>
        <div className="swatches">
          {LINE_COLORS.map((c) => <i key={c} className={'swatch' + (c === l.color ? ' on' : '')} style={{ background: c }} onClick={() => !ro && doc.patch(l.id, { color: c })} />)}
        </div>
        <label>{t('lineNotes')}</label>
        <textarea key={'n' + l.id + l.v} rows={3} defaultValue={l.notes || ''} disabled={ro}
          onBlur={(e) => { if (e.target.value !== (l.notes || '')) doc.patch(l.id, { notes: e.target.value || undefined }); }} />
        <div className="btnrow">
          {members.length > 0 && <button onClick={() => show(members.map((n) => n.id))}>{t('selectLine')}</button>}
          {!ro && <button className="danger" title={t('dissolveHint')} onClick={async () => { if (await askConfirm(`${l.name}: ${t('dissolveConfirm')}`, t('dissolveLine'))) dissolveLine(factoryId, l.id); }}>{t('dissolveLine')}</button>}
        </div>
      </div>
      <h4>{t('lineMembers')} ({members.length})</h4>
      {!members.length && <div className="muted small">{t('lineEmpty')}</div>}
      <ul className="list compact">
        {[...groups.values()].sort((a, b) => b.ids.length - a.ids.length || a.label.localeCompare(b.label)).map((g) => (
          <li key={g.label} onClick={() => show(g.ids)} title={t('goTo')}>
            <span className="grow">{g.label}</span><b>{g.ids.length}×</b>
            {!ro && <button className="icon" title={t('removeFromLine')} onClick={(e) => { e.stopPropagation(); doc.commit(g.ids.map((id) => doc.get<NodeEntity>(id)).filter(Boolean).map((n) => ({ t: 'put' as const, e: { ...n!, lineId: null } }))); }}>✕</button>}
          </li>
        ))}
      </ul>
      {members.length > 0 && <>
        <h4>{t('issues')} {issues.length ? `(${issues.length})` : ''}</h4>
        <IssueList issues={issues} max={12} />
        <StatsBlock s={s} />
      </>}
    </>
  );
}

function TierButtons({ current, fluid, onPick }: { current: number | undefined; fluid: boolean; onPick(t: number): void }) {
  const ms = worldMilestones(doc);
  const max = fluid ? maxPipe(ms) : maxBelt(ms);
  const caps = fluid ? PIPES : BELTS;
  return (
    <div className="seg tiers">
      {caps.map((c, i) => (
        <button key={i} disabled={doc.readOnly || i + 1 > max} className={current === i + 1 ? 'on' : ''} title={`${fmt(c)}/min${i + 1 > max ? ' · ' + t('locked') : ''}`} onClick={() => onPick(i + 1)}>
          Mk.{i + 1}{i + 1 > max ? <Icon name="lock" size={11} /> : ''}
        </button>
      ))}
    </div>
  );
}

function EdgeEditor({ e }: { e: EdgeEntity }) {
  const fr = useShownResult(e.factoryId);
  const s = fr.edges.get(e.id);
  const nodes = doc.nodes(e.factoryId);
  const a = nodes.get(e.from), b = nodes.get(e.to);
  const fluid = !!s?.fluid;
  return (
    <div>
      <h3>{fluid ? t('pipeLabel') : t('beltLabel')} Mk.{s?.tier ?? e.tier ?? '?'}</h3>
      <div className="muted small">{s?.rev ? <>{b ? nodeLabel(b) : '?'} → {a ? nodeLabel(a) : '?'}</> : <>{a ? nodeLabel(a) : '?'} → {b ? nodeLabel(b) : '?'}</>}</div>
      <div className="field"><label>{t('tier')}</label>
        <TierButtons current={e.tier} fluid={fluid} onPick={(tier) => doc.patch<EdgeEntity>(e.id, { tier })} />
      </div>
      {s && (
        <div className="kpis">
          <div><small>{t('throughput')}</small><b className={s.limit ? 'bad' : ''}>{fmt(s.flow)}/min</b></div>
          <div><small>{t('capacity')}</small><b>{fmt(s.cap)}/min</b></div>
        </div>
      )}
      {s && <RateList title={t('item')} rates={s.items} />}
      {s?.limit && <div className="warn">{issueText({ kind: 'beltLimit', tier: s.tier, a: Math.min(s.offer, s.acc), b: s.cap }, itemName, fmt)}</div>}
      {s?.bad && <div className="warn">{issueText({ kind: 'wrongItem', item: s.bad }, itemName, fmt)}</div>}
      {!doc.readOnly && (
        <div className="btnrow">
          <button title={t('straightenHint')} onClick={() => canvasRef.current?.straighten()}>{tk('straighten')}</button>
          {!!e.mid && <button onClick={() => doc.patch<EdgeEntity>(e.id, { mid: 0 })}>↺ Route</button>}
          <button className="danger" onClick={() => { doc.del([e.id]); useUI.getState().select([]); }}>{t('delete')}</button>
        </div>
      )}
    </div>
  );
}

/** Verbindungen dieser Zulieferung/dieses Ausgangs zu anderen Fabriken (Gesamtplan). */
function FactoryLinks({ n }: { n: NodeEntity }) {
  const ls = doc.flinks().filter((l) => l.item === n.item && (n.kind === 'source' ? l.to === n.factoryId : l.from === n.factoryId));
  if (!ls.length) return null;
  const wf = worldFlow(doc);
  return (
    <div className="field"><label>{t('global')}</label>
      {ls.map((l) => {
        const f = wf.links.get(l.id);
        const other = doc.get<FactoryEntity>(n.kind === 'source' ? l.from : l.to);
        return (
          <div key={l.id} className="rate">
            <span>{n.kind === 'source' ? t('fromFactory') : t('toFactory')} <b>{other?.name || '?'}</b></span>
            {f && <b className={f.flow < f.want * 0.999 - 1e-6 ? 'bad' : ''}>{fmt(f.flow)} / {fmt(f.want)}</b>}
          </div>
        );
      })}
    </div>
  );
}

/** Rohstoff-Quelle (alte Pläne) in ein echtes Abbaugebäude auf einem normalen Vorkommen umwandeln. */
function replaceByExtractor(n: NodeEntity) {
  const b = extractorFor(n.item!, worldMilestones(doc));
  if (!b) return;
  const def = BUILDINGS[b];
  const per = extractRate(b, 'normal');
  const clock = n.rate && n.rate > 0 && per > 0 ? Math.min(2.5, Math.max(0.01, n.rate / per)) : 1;
  doc.put({ ...n, kind: 'extractor', building: b, purity: def.noPurity ? undefined : 'normal', clock, rate: undefined, label: undefined });
}

/** Lagercontainer: Zufluss, Fassungsvermögen der Kette und wann sie voll ist */
function StorageFillInfo({ n }: { n: NodeEntity }) {
  const f = storageFill(doc, n.factoryId, n.id, factoryResult(doc, n.factoryId));
  if (!f) return null;
  return (
    <div className="field"><label>{t('fill')}</label>
      <div className="small">
        {f.item && <div><ItemIcon id={f.item} /> {itemName(f.item)}</div>}
        <div>{t('fillIn')}: {fmt(Math.max(0, f.net))}{t('perMin')}</div>
        {f.item && <div>{t('fillCap')}: {fmt(f.cap, 0)}{f.boxes > 1 ? ` · ${t('fillChain').replace('{n}', String(f.boxes))}` : ''}</div>}
        {f.item && <div><b>{f.hours === Infinity ? t('fillNever') : `${t('fillFull')} ${fmtDuration(f.hours, fmt)}`}</b></div>}
      </div>
    </div>
  );
}

/** Hochlader: Tempo und Platz nach M.A.M.-Forschung, je Item die Zeit, bis das Depot voll ist */
function DepotInfo({ n, live }: { n: NodeEntity; live: boolean }) {
  const spec = depotSpec(doc.settings().research);
  const r = factoryResult(doc, n.factoryId).nodes.get(n.id);
  return (
    <div className="field"><label>{t('depot')}</label>
      <div className="small">
        <div>{t('depotRate')}: <b>{fmt(spec.rate)}{t('perMin')}</b></div>
        <div>{t('depotStacks')}: <b>{spec.stacks}</b></div>
        {!live && Object.entries(r?.in || {}).filter(([, v]) => v > 1e-6).map(([it, v]) => (
          <div key={it}><ItemIcon id={it} /> {itemName(it)}: {fmt(depotCap(spec, it), 0)} · {t('fillFull')} <b>{fmtDuration(depotCap(spec, it) / v / 60, fmt)}</b></div>
        ))}
      </div>
      <div className="muted small">{t('depotHint')}</div>
    </div>
  );
}

/** Ventil: Durchfluss begrenzen (wie der Regler im Spiel) und Fließrichtung umdrehen */
function ValveFields({ n, p }: { n: NodeEntity; p: (patch: Partial<NodeEntity>) => void }) {
  const ro = doc.readOnly;
  const lim = valveLimit(n);
  const [drag, setDrag] = useState<number | null>(null);
  const commit = (v: number) => { setDrag(null); if (v !== lim) p({ limit: v >= VALVE_MAX ? undefined : v }); };
  const flip = flipValve(n, doc.edges(n.factoryId).values(), (id) => doc.nodes(n.factoryId).get(id));
  const r = useShownResult(n.factoryId).nodes.get(n.id);
  const flow = Object.values(r?.out || {}).reduce((s, v) => s + v, 0);
  return (
    <div className="field"><label>{t('valveLimit')}</label>
      <NumberField disabled={ro} value={drag ?? lim} min={0} max={VALVE_MAX} onCommit={commit} suffix="m³/min" />
      <input type="range" className="valve-range" disabled={ro} min={0} max={VALVE_MAX} step={5} value={drag ?? lim} aria-label={t('valveLimit')}
        onChange={(e) => setDrag(+e.target.value)}
        onPointerUp={() => { if (drag !== null) commit(drag); }} onKeyUp={() => { if (drag !== null) commit(drag); }} onBlur={() => { if (drag !== null) commit(drag); }} />
      <div className="muted small">{t('actualNow')}: <b>{fmt(flow)} m³/min</b></div>
      {!ro && (
        <div className="btnrow">
          <button disabled={lim >= VALVE_MAX} onClick={() => commit(VALVE_MAX)}>{t('valveOpen')}</button>
          <button disabled={lim <= 0} onClick={() => commit(0)}>{t('valveShut')}</button>
          <button disabled={!flip} title={t(flip ? 'valveFlipHint' : 'valveFlipNo')} onClick={() => { if (flip) doc.commit([flip.node, ...flip.edges].map((e) => ({ t: 'put' as const, e }))); }}>{t('valveFlip')}</button>
        </div>
      )}
      <div className="muted small">{t('valveHint')}</div>
    </div>
  );
}

function NodeEditor({ n }: { n: NodeEntity }) {
  const ro = doc.readOnly;
  const p = (patch: Partial<NodeEntity>) => doc.patch<NodeEntity>(n.id, patch);
  const fr = useShownResult(n.factoryId);
  const r = fr.nodes.get(n.id);
  const set = doc.settings();
  const alts = unlockSet(set);
  const b = nodeBuilding(n);
  const bdef = b ? BUILDINGS[b] : undefined;
  const hasClock = n.kind === 'machine' || n.kind === 'extractor' || n.kind === 'pressurizer' || (n.kind === 'generator' && !!bdef?.fuel?.length);
  const edges = [...doc.edges(n.factoryId).values()].filter((e) => e.from === n.id || e.to === n.id);
  const nodes = doc.nodes(n.factoryId);
  const title = n.kind === 'source' ? t('source') : n.kind === 'sink' ? t('sink') : n.kind === 'note' ? t('note') : buildingName(b || '') + (n.kind === 'station' && n.label ? ` · ${n.label}` : '');
  const nPorts = ports(n).length;
  const live = useUI((s) => s.live);

  return (
    <div>
      <h3>{title}</h3>
      <LiveNodeInfo id={n.id} />
      {n.kind === 'machine' && (
        <div className="field"><label>{t('recipe')}</label>
          <Picker key={n.id} disabled={ro} value={n.recipe} placeholder={t('chooseRecipe')} autoFocus={!n.recipe && !ro && !useUI.getState().place}
            options={buildingRecipeOptions(n.building || b || '', alts, worldMilestones(doc), n.recipe)} onChange={(recipe) => p({ recipe })} />
          {n.recipe && <RecipeLine id={n.recipe} clock={n.clock ?? 1} />}
        </div>
      )}
      {n.kind === 'extractor' && (
        <>
          <div className="field"><label>{t('building')}</label>
            <Picker disabled={ro} value={n.building} options={extractorOptions(worldMilestones(doc))} onChange={(building) => p(withExtractor(building)(n))} />
          </div>
          <div className="field"><label>{t('node')}</label>
            <Picker disabled={ro} value={n.item} options={resourceOptions(n.building!)} onChange={(item) => p({ item })} />
          </div>
          {!bdef?.noPurity && <Purity nodes={[n]} />}
          {n.item && (() => {
            // Mögliche Rate wie im Spiel, dazu die tatsächlich abgenommene Menge (weniger bei Rückstau)
            const max = extractRate(n.building!, n.purity, n.clock ?? 1) * Math.max(1, n.count || 1);
            const act = r?.out[n.item] ?? max;
            return (
              <div className="muted small">{t('extractRate')}: <b>{fmt(max)}/min</b>{(n.clock ?? 1) !== 1 && <> ({fmt(extractRate(n.building!, n.purity))}/min {t('flowOn')} 100 %)</>}
                {act < max - 1e-6 && <> · {t('actualFlow')}: <b className="bad">{fmt(act)}/min</b></>}
              </div>
            );
          })()}
        </>
      )}
      {n.kind === 'generator' && (
        <>
          {!!bdef?.fuel?.length && (
            <div className="field"><label>{t('fuel')}</label>
              <Picker disabled={ro} value={n.item} options={fuelOptions(n.building!)} onChange={(item) => p({ item })} />
            </div>
          )}
          {!bdef?.fuel?.length && <Purity nodes={[n]} />}
        </>
      )}
      {(n.kind === 'source' || n.kind === 'sink') && (
        <>
          <div className="field"><label>{t('item')}</label>
            <Picker disabled={ro} value={n.item} options={itemOptions(true)} onChange={(item) => p({ item })} />
          </div>
          <div className="field"><label>{n.kind === 'sink' ? t('sinkRate') : `${t('rate')} (0 = ${t('unlimited')})`}</label>
            <NumberField disabled={ro} value={n.rate || 0} min={0} onCommit={(rate) => p({ rate })} />
          </div>
          {n.kind === 'sink' && (
            <label className="check" title={t('pullHint')}>
              <input type="checkbox" disabled={ro} checked={!!n.pull} onChange={(e) => p({ pull: e.target.checked || undefined })} /> {t('pull')}
            </label>
          )}
          {n.kind === 'source' && (
            <label className="check" title={t('takeHint')}>
              <input type="checkbox" disabled={ro} checked={!!n.take} onChange={(e) => p({ take: e.target.checked || undefined })} /> {t('take')}
            </label>
          )}
          {n.item && <FactoryLinks n={n} />}
          {n.kind === 'source' && <div className="muted small">{t('supplyHint')}</div>}
          {n.kind === 'source' && !ro && n.item && RESOURCES.includes(n.item) && (
            <button onClick={() => replaceByExtractor(n)}>{t('replaceByExtractor')}</button>
          )}
        </>
      )}
      {n.kind === 'station' && <StationFields n={n} p={p} />}
      {(n.kind === 'splitter' || n.kind === 'merger') && <RouterKind nodes={[n]} />}
      {hasRules(n.building) && <SplitRules nodes={[n]} />}
      {n.building === PRIO_MERGER && <MergePrios nodes={[n]} />}
      {n.kind === 'valve' && <ValveFields key={n.id} n={n} p={p} />}
      {n.kind === 'storage' && live === 'off' && <StorageFillInfo n={n} />}
      {n.kind === 'depot' && <DepotInfo n={n} live={live !== 'off'} />}
      {(n.kind === 'storage' || n.kind === 'tank') && (
        <div className="field"><label>{t('sign')}</label>
          <input disabled={ro} defaultValue={n.label || ''} key={n.id + n.v} placeholder={t('signHint')}
            onBlur={(e) => { if (e.target.value !== (n.label || '')) p({ label: e.target.value || undefined }); }} />
        </div>
      )}
      {(n.kind === 'note' || n.kind === 'source' || n.kind === 'sink') && (
        <div className="field"><label>{t('label')}</label>
          {n.kind === 'note' ? (
            <textarea rows={5} disabled={ro} defaultValue={n.label || ''} key={n.id + n.v}
              onBlur={(e) => { if (e.target.value !== (n.label || '')) p({ label: e.target.value || undefined }); }} />
          ) : (
            <input disabled={ro} defaultValue={n.label && !['raw', 'input', 'target', 'surplus'].includes(n.label) ? n.label : ''} key={n.id + n.v}
              onBlur={(e) => { if (e.target.value !== (n.label || '')) p({ label: e.target.value || undefined }); }} />
          )}
        </div>
      )}
      {hasClock && (
        <div className="grid2">
          <div className="field"><label>{t('clock')}</label>
            <NumberField disabled={ro} value={+((n.clock ?? 1) * 100).toFixed(4)} min={1} max={250} onCommit={(v) => p({ clock: v / 100 })} suffix={shardsFor(n.clock ?? 1) ? `${shardsFor(n.clock ?? 1)} ◆` : undefined} />
          </div>
          {n.kind === 'machine' && bdef && bdef.sl > 0 && (
            <div className="field"><label>{t('sloops')} (max {bdef.sl})</label>
              <NumberField disabled={ro} value={n.sloops || 0} min={0} max={bdef.sl} step={1} onCommit={(v) => p({ sloops: Math.round(v) })} />
            </div>
          )}
          {(n.count ?? 1) > 1 && (
            <div className="field"><label>{t('count')}</label>
              <NumberField disabled={ro} value={n.count!} min={1} step={1} onCommit={(v) => p({ count: Math.round(v) })} />
            </div>
          )}
        </div>
      )}
      {n.kind !== 'note' && (
        <div className="grid2">
          <div className="field"><label>{t('line')}</label>
            <LineSelect factoryId={n.factoryId} value={n.lineId ?? null} ids={[n.id]} onChange={(lineId) => p({ lineId })} />
          </div>
          <div className="field"><label title={t('heightHint')}>{t('height')}</label>
            <NumberField disabled={ro} value={n.h || 0} step={1} onCommit={(h) => p({ h: h || undefined })} suffix="m" />
          </div>
        </div>
      )}
      {!ro && (
        <div className="btnrow">
          {n.kind !== 'note' && <button onClick={() => canvasRef.current?.rotate()}>{tk('rotate')}</button>}
          {n.kind !== 'note' && <button title={t('straightenHint')} onClick={() => canvasRef.current?.straighten()}>{tk('straighten')}</button>}
          <button onClick={() => canvasRef.current?.duplicate()}>{tk('duplicate')}</button>
          <button className="danger" onClick={() => canvasRef.current?.deleteSelection()}>{t('delete')}</button>
        </div>
      )}
      {r && n.kind !== 'note' && (
        <>
          {r.issues.length > 0 && <IssueList issues={r.issues} openAll />}
          <div className="kpis">
            {r.powerMax > 0 && <div><small>{t('powerUse')}</small><b>{fmt(r.powerMax)} MW</b></div>}
            {r.genMax > 0 && <div><small>{t('powerGen')}</small><b>{fmt(r.gen)} / {fmt(r.genMax)} MW</b></div>}
            {(n.kind === 'machine' || n.kind === 'generator' || n.kind === 'extractor') && <div><small>{t('efficiency')}</small><b className={r.eff < 0.995 ? 'bad' : ''}>{fmt(r.eff * 100, 1)} %</b></div>}
          </div>
          <IOTable title={n.kind === 'station' ? `${t('inputsLabel')} (⬆ ${t('load')})` : t('inputsLabel')} nom={r.nomIn} act={r.in} ext={r.ext} kind="in" showAct={n.kind !== 'machine' && n.kind !== 'generator'} />
          {r.fuel && <IOTable title={t('fuel')} nom={{}} act={r.fuel} kind="in" showAct />}
          <IOTable title={n.kind === 'station' ? `${t('outputsLabel')} (⬇ ${t('unload')})` : t('outputsLabel')} nom={r.nomOut} act={r.out} kind="out" showAct={n.kind !== 'machine' && n.kind !== 'generator' && n.kind !== 'extractor'} />
        </>
      )}
      {nPorts > 0 && (
        <>
          <h4>{t('connections')} ({edges.length}/{nPorts})</h4>
          {edges.map((e) => {
            const other = nodes.get(e.from === n.id ? e.to : e.from);
            const s = fr.edges.get(e.id);
            const it = s ? Object.keys(s.items)[0] : undefined;
            return (
              <div key={e.id} className={'rate edge' + (s?.limit ? ' bad' : '')} onClick={() => useUI.getState().select([e.id])}>
                <ItemIcon id={it} fallback={it ? undefined : '#666'} />
                <span>{(e.from === n.id) !== !!s?.rev ? '→' : '←'} {other ? nodeLabel(other) : '?'}</span>
                <small className="muted">Mk.{s?.tier}</small>
                <b>{fmt(s?.flow || 0)}</b>
                {!ro && <button className="x" title={t('delete')} onClick={(ev) => { ev.stopPropagation(); doc.del([e.id]); }}>×</button>}
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

export function nodeLabel(n: NodeEntity) {
  if (n.kind === 'machine') return n.recipe ? recipeName(n.recipe) : buildingName(n.building || '');
  if (n.kind === 'note') return n.label || t('note');
  if (n.kind === 'source' || n.kind === 'sink') return (n.item ? itemName(n.item) : '?') + ` (${t(n.kind)})`;
  if (n.kind === 'station') return buildingName(n.building || '') + (n.label ? ` · ${n.label}` : '');
  return buildingName(nodeBuilding(n) || '') + (n.item ? ` · ${itemName(n.item)}` : '');
}

/** Bahnhof, Plattform, Drohnenlandeplatz, Lkw-Station: Name, Modus, Andocken, Routen mit Richtung */
function StationFields({ n, p }: { n: NodeEntity; p: (patch: Partial<NodeEntity>) => void }) {
  const ro = doc.readOnly;
  const nodes = doc.nodes(n.factoryId);
  const { docks, halts } = factoryDocks(doc, n.factoryId);
  const dock = docks.get(n.id);
  const stops = stopsAt(n);
  const goRoute = (id: string) => useUI.getState().set({ view: 'global', routeId: id });
  const show = (id: string) => { useUI.getState().select([id]); canvasRef.current?.fit(new Set([id])); };
  const fr = factoryResult(doc, n.factoryId);
  const cargoOf = (m: NodeEntity) => { const r = fr.nodes.get(m.id); return Object.keys(modeOf(m) === 'unload' ? r?.out || {} : r?.in || {}).filter((k) => ((modeOf(m) === 'unload' ? r?.out : r?.in)?.[k] || 0) > 1e-6); };
  const halt = n.building === TRAIN_STATION ? halts.get(n.id) : undefined;
  const stationOfDock = dock ? nodes.get(dock.station) : undefined;
  return (
    <>
      <div className="field"><label>{t('stationName')}</label>
        <input disabled={ro} defaultValue={n.label || ''} key={n.id + n.v} placeholder={buildingName(n.building || '')}
          onBlur={(e) => { if (e.target.value !== (n.label || '')) p({ label: e.target.value || undefined }); }} />
      </div>
      {hasMode(n) && (
        <div className="field"><label>{t('stationMode')}</label>
          <div className="seg">
            {(['load', 'unload'] as const).map((m) => (
              <button key={m} disabled={ro} className={modeOf(n) === m ? 'on' : ''} onClick={() => p({ mode: m })}>{m === 'load' ? '⬆ ' : '⬇ '}{t(m)}</button>
            ))}
          </div>
        </div>
      )}
      {isTrainPart(n) && n.building !== TRAIN_STATION && (
        <div className="field"><label>{t('dockState')}</label>
          {dock && stationOfDock ? (
            <div className="dock-ok" onClick={() => show(stationOfDock.id)} title={t('goTo')}>
              <Icon name="check" /> {t('dockedAt')} <b>{stationOfDock.label || buildingName(TRAIN_STATION)}</b> · P{dock.idx}
            </div>
          ) : (
            <div className="dock-bad">
              <Icon name="alert" /> {t('notDockedHint')}
              {!ro && dockPosition(n) && <button onClick={() => dockPlatform(n)}>{t('dockNow')}</button>}
            </div>
          )}
        </div>
      )}
      {halt && (
        <div className="field"><label>{t('platforms')} ({halt.platforms.length})</label>
          {halt.platforms.length ? (
            <ul className="list compact">
              {halt.platforms.map((m) => {
                const its = cargoOf(m);
                return (
                  <li key={m.id} onClick={() => show(m.id)} title={t('goTo')}>
                    <b className="pl-no">P{docks.get(m.id)?.idx}</b>
                    <span className="grow">{isPlatform(m) ? (modeOf(m) === 'unload' ? '⬇ ' + t('unload') : '⬆ ' + t('load')) : buildingName(m.building || '')}</span>
                    {its.map((k) => <ItemIcon key={k} id={k} size={16} />)}
                  </li>
                );
              })}
            </ul>
          ) : <div className="muted small">{t('noPlatformsHint')}</div>}
        </div>
      )}
      {n.building !== EMPTY_PLATFORM && (
        <div className="field"><label>{t('stationRoutes')}</label>
          {stops.length ? (
            <ul className="list compact">
              {stops.map((s) => (
                <li key={s.route.id + s.idx} onClick={() => goRoute(s.route.id)} title={t('goTo')} className="stop-route">
                  <i className="dot" style={{ background: s.route.color }} />
                  <span className="grow">
                    <ItemIcon id={VEHICLES[s.route.vehicle].img} size={16} />{s.route.name}
                    <small className="muted"> · {t('stopOf').replace('{a}', String(s.idx)).replace('{b}', String(s.total))}</small>
                    {s.next && <span className="route-dir">{s.prev && s.prev !== s.next ? <>{s.prev} → </> : null}<b>{t('here')}</b> → {s.next}</span>}
                  </span>
                </li>
              ))}
            </ul>
          ) : <div className="muted small">{t('noRouteYet')}</div>}
        </div>
      )}
    </>
  );
}

function RecipeLine({ id, clock }: { id: string; clock: number }) {
  const r = RECIPES[id];
  const per = (60 / r.t) * clock;
  return (
    <div className="recipe-line">
      {r.in.map(([it, a]) => <span key={it}>{fmt(a * per)} {itemName(it)}</span>)}
      <span className="arrow">→</span>
      {r.out.map(([it, a]) => <span key={it}>{fmt(a * per)} {itemName(it)}</span>)}
      <small>{buildingName(r.b)} · {r.t}s</small>
    </div>
  );
}

function IOTable({ title, nom, act, ext, kind, showAct }: { title: string; nom: Rates; act: Rates; ext?: Rates; kind: 'in' | 'out'; showAct?: boolean }) {
  const keys = new Set([...Object.keys(nom), ...(showAct ? Object.keys(act) : [])]);
  if (!keys.size) return null;
  return (
    <div className="ratelist">
      <h4>{title}</h4>
      {[...keys].map((it) => {
        const need = nom[it] || 0, got = act[it] || 0;
        const short = need > 0 && got < need * 0.995 - 1e-6;
        return (
          <div key={it} className={'rate' + (short && kind === 'in' ? ' bad' : '')}>
            <ItemIcon id={it} />
            <span>{itemName(it)}</span>
            <b>{fmt(got)}{need > 0 ? ` / ${fmt(need)}` : ''}</b>
            {ext?.[it] !== undefined && <small className="muted" title={t('extHint')}>{t('external')}</small>}
          </div>
        );
      })}
    </div>
  );
}
