import { useMemo, useState } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { doc } from '../model/doc';
import { uid, type FactoryEntity, type GoalEntity } from '../model/types';
import { useUI } from '../state/ui';
import { t, fmtDuration } from '../i18n';
import { freeRates, goalDemand, goalEntityId, goalName, goalState, MILESTONE_GIVES, MILESTONE_GOALS, PHASE_GOALS, type Goal, type GoalState } from '../game/goals';
import type { Rates } from '../game/calc';
import { worldOverview } from '../game/overview';
import { hasProgress, milestoneDone, setMilestones, setTier, startProgress, worldMilestones } from '../game/progress';
import { VEHICLES } from '../game/transport';
import { buildingName, fmt, getLang, itemName, maxBelt, maxPipe, MAX_TIER, recipeName, RECIPES } from '../game/data';
import { NumberField } from './NumberField';
import { useDocRev } from './hooks';
import { useOverview } from '../state/overview';
import { Bar, Fold, Part, Row } from './ovParts';

const entity = (g: Goal) => doc.get<GoalEntity>(goalEntityId(g));
const isDone = (g: Goal) => (g.kind === 'milestone' ? milestoneDone(doc, g) : !!entity(g)?.done);
const save = (g: Goal, p: Partial<GoalEntity>) => doc.put({ ...(entity(g) || { id: goalEntityId(g), type: 'goal', goal: g.id, v: 0 }), ...p } as GoalEntity);const setDone = (g: Goal, on: boolean) => (g.kind === 'milestone' ? setMilestones(doc, [g.id], on) : save(g, { done: on || undefined }));

const givesOf = ({ b, r, belt, pipe, truck }: (typeof MILESTONE_GIVES)[string]): [icon: string | undefined, name: string][] => [
  ...(belt ? [[undefined, `${t('beltLabel')} Mk.${belt}`] as [undefined, string]] : []), ...(pipe ? [[undefined, `${t('pipeLabel')} Mk.${pipe}`] as [undefined, string]] : []),
  ...(truck ? [[VEHICLES.truck.img, VEHICLES.truck[getLang()]] as [string, string]] : []),
  ...b.map((id): [string, string] => [id, buildingName(id)]), ...r.map((id): [string, string] => [RECIPES[id].out[0][0], recipeName(id)]),
];

/** Was die Fabriken liefern, und der Schalter, ob geplante mitzählen */
function useSupply() {
  const rev = useDocRev();
  const { planned, set } = useOverview();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const w = useMemo(() => worldOverview(doc), [rev]);
  const rates = useMemo(() => freeRates(w, planned), [w, planned]);
  const check = <label className="check" title={t('glPlannedHint')}><input type="checkbox" checked={planned} onChange={(e) => set({ planned: e.target.checked })} /> {t('glPlanned')}</label>;
  return { rates, check };
}

/** Weltraumlift: was für die Phasen fehlt und wie lange die Fabriken dafür brauchen */
export function PhasesPage() {
  const { rates, check } = useSupply();
  return <><div className="ov-tools">{check}</div>{PHASE_GOALS.map((g) => <GoalRow key={g.id} g={g} rates={rates} />)}</>;
}

/** Meilensteine je Stufe: Haken sagen dem Planer, was es in der Welt schon gibt; offene zeigen, was noch fehlt */
export function MilestonesPage() {
  const { rates, check } = useSupply();
  const ro = doc.readOnly, known = hasProgress(doc), have = worldMilestones(doc);
  const tiers = Array.from({ length: MAX_TIER }, (_, i) => { const all = MILESTONE_GOALS.filter((g) => g.tier === i + 1); return { n: i + 1, all, done: all.filter((g) => milestoneDone(doc, g)).length }; });
  const next = tiers.find((x) => x.done < x.all.length)?.n;
  const upTo = (next ?? MAX_TIER + 1) - 1;
  return (
    <>
      <section className={'pr-box' + (known ? '' : ' new')}>
        {!known && <p>{t('prNoState')}</p>}
        <div className="pr-upto">
          <span>{t('prUpTo')}</span>
          <div className="seg tiers" title={t('prUpToHint')}>{Array.from({ length: MAX_TIER + 1 }, (_, n) => <button key={n} disabled={ro} className={known && n === upTo ? 'on' : ''} aria-pressed={known && n === upTo} onClick={() => setTier(doc, n)}>{n}</button>)}</div>
          {!known && !ro && <button onClick={() => startProgress(doc)}>{t('prStart')}</button>}
        </div>
        <p className="muted small">{known && t('prMsHint') + ' '}{t('tierInfo').replace('{b}', String(maxBelt(have))).replace('{p}', String(maxPipe(have)))}.</p>
      </section>
      <div className="ov-tools">{check}</div>
      {tiers.map(({ n, all, done }) => (
        <Fold key={n} id={'tier' + n} title={`${t('tier')} ${n}`} info={done === all.length ? <span className="good">{t('glDone')}</span> : `${done} / ${all.length}`} open={n === next}>{() => <>
          {!ro && <div className="pr-all">
            <button className="link" disabled={done === all.length} onClick={() => setMilestones(doc, all.map((g) => g.id), true)}>{t('all')}</button>
            <button className="link" disabled={!done} onClick={() => setMilestones(doc, all.map((g) => g.id), false)}>{t('noneShort')}</button>
          </div>}
          {all.map((g) => <GoalRow key={g.id} g={g} rates={rates} />)}
        </>}</Fold>
      ))}
    </>
  );
}

const time = (h: number) => (h === Infinity ? t('glNever') : h <= 0 ? t('glReady') : fmtDuration(h, fmt));

function GoalRow({ g, rates }: { g: Goal; rates: Rates }) {
  const s = goalState(g, entity(g), rates, isDone(g));
  const gives = g.kind === 'milestone' ? givesOf(MILESTONE_GIVES[g.id]).map(([, n]) => n).join(', ') : '';
  return (
    <Row id={g.id} cls="c-goal" side={<label className="gl-tick" title={t(s.done ? 'glReopen' : 'glMarkDone')}><input type="checkbox" aria-label={`${goalName(g)}: ${t('glDone')}`} disabled={doc.readOnly} checked={s.done} onChange={(e) => setDone(g, e.target.checked)} /></label>} head={<>
      <ItemIcon id={g.kind === 'phase' ? g.cost[g.cost.length - 1][0] : g.cost[0][0]} size={24} />
      <span className="ov-name"><b>{goalName(g)}</b>{gives && <small title={gives}>{gives}</small>}</span>
      <Bar part={s.part} />
      <span className={'num ' + (s.done || s.hours <= 0 ? 'good' : s.hours === Infinity ? 'bad' : '')}>{s.done ? t('glDone') : s.hours === Infinity ? t('glMissing').replace('{n}', String(s.items.filter((i) => i.hours === Infinity).length)) : time(s.hours)}</span>
    </>}>{() => <GoalDetail g={g} s={s} />}</Row>
  );
}

function GoalDetail({ g, s }: { g: Goal; s: GoalState }) {
  const [hours, setHours] = useState(10);
  const more = goalDemand(s, hours);
  const gives = g.kind === 'milestone' ? givesOf(MILESTONE_GIVES[g.id]) : [];
  const plan = () => {
    const ui = useUI.getState();
    const f: FactoryEntity = { id: uid(), type: 'factory', name: goalName(g), status: 'concept', order: Date.now(), v: 0 };
    doc.put(f);
    ui.setFactory(f.id);
    ui.set({ view: 'plan', planMode: 'detail', focusLine: null, plannerPreset: more, plannerNew: f.id, plannerAt: undefined, plannerOpen: true });
  };
  return (
    <>
      <div className="gl-items">
        {s.items.map((i) => (
          <div key={i.item} className="gl-item">
            <ItemIcon id={i.item} size={24} />
            <span className="bd-name"><b>{itemName(i.item)}</b><small>{i.rate ? `${fmt(i.rate)}/min` : t('glNoRate')}{i.left > 0 && i.rate > 0 ? ` · ${time(i.hours)}` : ''}</small></span>
            <span className="gl-have"><NumberField value={i.have} min={0} max={i.need} step={1} disabled={doc.readOnly || s.done} onCommit={(v) => save(g, { have: { ...entity(g)?.have, [i.item]: Math.round(v) } })} /><small>/ {fmt(i.need, 0)}</small></span>
          </div>
        ))}
      </div>
      {!s.done && <p className="muted small">{t('glHaveHint')}</p>}
      {!s.done && !doc.readOnly && s.items.some((i) => i.left > 0) && (
        <Part title={t('glPlanTitle')}>
          <div className="gl-plan">
            <label>{t('glIn')} <NumberField value={hours} min={0.5} max={1000} step={1} suffix="h" onCommit={setHours} /></label>
            {more.length
              ? <><span className="chips">{more.map((x) => <span key={x.item} className="chip"><ItemIcon id={x.item} />{itemName(x.item)} <b>+{fmt(x.rate)}/min</b></span>)}</span>
                <button className="primary" onClick={plan}><Icon name="flow" /> {t('glPlanBtn')}</button></>
              : <span className="good">{t('glEnough')}</span>}
          </div>
        </Part>
      )}
      {g.kind === 'milestone' && <Part title={t('prGives')}>{gives.length ? <span className="chips">{gives.map(([icon, n]) => <span key={n} className="chip">{icon && <ItemIcon id={icon} />}{n}</span>)}</span> : <span className="muted">{t('prNothing')}</span>}</Part>}
      {!doc.readOnly && <div className="btnrow"><button onClick={() => setDone(g, !s.done)}><Icon name={s.done ? 'undo' : 'check'} /> {t(s.done ? 'glReopen' : 'glMarkDone')}</button></div>}
    </>
  );
}
