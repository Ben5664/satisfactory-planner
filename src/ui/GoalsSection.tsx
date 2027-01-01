import { useMemo, useState } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { doc } from '../model/doc';
import { uid, type FactoryEntity, type GoalEntity } from '../model/types';
import { useUI } from '../state/ui';
import { t, fmtDuration } from '../i18n';
import { freeRates, goalDemand, goalEntityId, goalName, goalState, MILESTONE_GOALS, PHASE_GOALS, type Goal, type GoalState } from '../game/goals';
import type { Rates } from '../game/calc';
import type { WorldOverview } from '../game/overview';
import { fmt, itemName, MAX_TIER } from '../game/data';
import { NumberField } from './NumberField';
import { Bar, Empty, Filter, Fold, Part, Row } from './ovParts';

const entity = (g: Goal) => doc.get<GoalEntity>(goalEntityId(g));
const save = (g: Goal, p: Partial<GoalEntity>) => doc.put({ ...(entity(g) || { id: goalEntityId(g), type: 'goal', goal: g.id, v: 0 }), ...p } as GoalEntity);
type Kind = 'phase' | 'milestone' | 'done';

/** Ziele: was für die nächste Phase oder einen Meilenstein fehlt und wie lange die Fabriken dafür brauchen */
export function GoalsSection({ w }: { w: WorldOverview }) {
  const [kind, setKind] = useState<Kind>('phase');
  const [planned, setPlanned] = useState(false);
  const rates = useMemo(() => freeRates(w, planned), [w, planned]);
  const isDone = (g: Goal) => !!entity(g)?.done;
  const phases = PHASE_GOALS.filter((g) => !isDone(g)), miles = MILESTONE_GOALS.filter((g) => !isDone(g)), done = [...PHASE_GOALS, ...MILESTONE_GOALS].filter(isDone);
  const row = (g: Goal) => <GoalRow key={g.id} g={g} rates={rates} />;
  const next = miles.length ? Math.max(miles[0].tier, Math.min(doc.settings().tier ?? MAX_TIER, miles[miles.length - 1].tier)) : 0;
  const tiers = [...new Set(miles.map((g) => g.tier))];
  return (
    <>
      <div className="ov-tools">
        <Filter<Kind> value={kind} onPick={setKind} opts={[['phase', t('glPhases'), phases.length], ['milestone', t('glMilestones'), miles.length], ['done', t('glDone'), done.length]]} />
        <label className="check" title={t('glPlannedHint')}><input type="checkbox" checked={planned} onChange={(e) => setPlanned(e.target.checked)} /> {t('glPlanned')}</label>
      </div>
      {kind === 'phase' && (phases.length ? phases.map(row) : <Empty>{t('glAllDone')}</Empty>)}
      {kind === 'milestone' && (tiers.length ? tiers.map((tier) => {
        const own = miles.filter((g) => g.tier === tier);
        return (
          <Fold key={tier} id={'tier' + tier} title={`${t('tier')} ${tier}`} info={own.length} open={tier === next}>{() => <>
            {own.map(row)}
            {!doc.readOnly && <button className="link gl-all" onClick={() => doc.batch(() => own.forEach((g) => save(g, { done: true })))}>{t('glTierDone').replace('{n}', String(tier))}</button>}
          </>}</Fold>
        );
      }) : <Empty>{t('glAllDone')}</Empty>)}
      {kind === 'done' && (done.length ? done.map(row) : <Empty>{t('ovNothing')}</Empty>)}
    </>
  );
}

const time = (h: number) => (h === Infinity ? t('glNever') : h <= 0 ? t('glReady') : fmtDuration(h, fmt));

function GoalRow({ g, rates }: { g: Goal; rates: Rates }) {
  const s = goalState(g, entity(g), rates);
  return (
    <Row id={g.id} cls="c-goal" head={<>
      <ItemIcon id={g.kind === 'phase' ? g.cost[g.cost.length - 1][0] : g.cost[0][0]} size={24} />
      <span className="ov-name"><b>{goalName(g)}</b>{g.kind === 'milestone' && <small>{t('tier')} {g.tier}</small>}</span>
      <Bar part={s.part} />
      <span className={'num ' + (s.done || s.hours <= 0 ? 'good' : s.hours === Infinity ? 'bad' : '')}>{s.done ? t('glDone') : s.hours === Infinity ? t('glMissing').replace('{n}', String(s.items.filter((i) => i.hours === Infinity).length)) : time(s.hours)}</span>
    </>}>{() => <GoalDetail g={g} s={s} />}</Row>
  );
}

function GoalDetail({ g, s }: { g: Goal; s: GoalState }) {
  const [hours, setHours] = useState(10);
  const more = goalDemand(s, hours);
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
      {!doc.readOnly && <div className="btnrow"><button onClick={() => save(g, { done: !s.done || undefined })}><Icon name={s.done ? 'undo' : 'check'} /> {t(s.done ? 'glReopen' : 'glMarkDone')}</button></div>}
    </>
  );
}
