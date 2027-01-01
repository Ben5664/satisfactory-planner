import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { ItemIcon } from './ItemIcon';
import { doc } from '../model/doc';
import { SETTINGS_ID } from '../model/types';
import { useDocRev } from './hooks';
import { t, type TKey } from '../i18n';
import { RECIPES, MAM, MAM_RECIPE, buildingName, recipeName, itemName, fmt, getLang, milestoneName, unlockSet, type ResearchDef } from '../game/data';
import { hasProgress, milestoneDone } from '../game/progress';
import { goUnlocks, UN_TABS, useOverview, type UnTab } from '../state/overview';
import { needText } from './options';
import { MilestonesPage, PhasesPage } from './Goals';
import { Bar, Fold, Part, Row } from './ovParts';
import { DEPOT } from '../game/geometry';

// Alternativrezepte von Festplatten; die aus dem M.A.M. (z. B. Verdichtete Kohle) stehen bei der M.A.M.-Forschung
const ALT_IDS = Object.keys(RECIPES).filter((id) => RECIPES[id].alt && !MAM_RECIPE[id]);

/** Forschungsbäume des M.A.M.; darin nach den Nummern der Forschungen im Spiel, der Ausbau des Depots zuletzt */
const TREES = [
  { id: 'Caterium', de: 'Caterium', en: 'Caterium', icon: 'Desc_OreGold_C' }, { id: 'Quartz', de: 'Quarz', en: 'Quartz', icon: 'Desc_RawQuartz_C' },
  { id: 'Sulfur', de: 'Schwefel', en: 'Sulfur', icon: 'Desc_Sulfur_C' }, { id: 'Alien', de: 'Außerirdische Technologie', en: 'Alien technology', icon: 'Desc_SAM_C' },
  { id: 'Organisms', de: 'Außerirdische Organismen', en: 'Alien organisms', icon: 'Desc_AlienProtein_C' }, { id: 'Mycelia', de: 'Myzel', en: 'Mycelia', icon: 'Desc_Mycelia_C' },
  { id: 'PowerSlugs', de: 'Power-Slugs', en: 'Power slugs', icon: 'Desc_Crystal_C' },
].map((tr) => ({ ...tr, all: MAM.filter((m) => m.tree === tr.id).sort((a, b) => +!!a.depot - +!!b.depot || a.id.localeCompare(b.id, 'en', { numeric: true })) })).filter((tr) => tr.all.length);
/** Was eine Forschung im Planer freischaltet, mit deutschen Namen (Gebäude, sonst Produkt des Rezepts) */
const unlockNames = (m: ResearchDef) => m.depot ? [getLang() === 'de' && m.de ? m.de : m.n] : [...m.b.map(buildingName), ...m.r.map((r) => RECIPES[r].alt ? recipeName(r) : itemName(RECIPES[r].out[0][0]))]
  .filter((x, i, a) => a.indexOf(x) === i);

const TAB_LABEL: Record<UnTab, TKey> = { phases: 'glPhases', milestones: 'glMilestones', mam: 'mamResearch', alts: 'prAlts' };

/** Freischaltungen (am Handy „Rezepte“): Fortschritt im Spiel. Was hier abgehakt ist, darf der Planer benutzen. */
export function Recipes() {
  useDocRev();
  const tab = useOverview((s) => s.unlocks);
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const page = nav.current?.closest('.page');
    if (page) page.scrollTop = 0;
    nav.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [tab]);
  return (
    <div className="overview recipes-view">
      <nav className="ov-nav" ref={nav}>
        {UN_TABS.map((k) => <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => goUnlocks(k)}>{t(TAB_LABEL[k])}</button>)}
      </nav>
      {tab === 'phases' && <PhasesPage />}
      {tab === 'milestones' && <MilestonesPage />}
      {tab === 'mam' && <MamPage />}
      {tab === 'alts' && <AltsPage />}
    </div>
  );
}

/** „Feldforschung“ schaltet das M.A.M. frei */
const FIELD_RESEARCH = { id: 'Schematic_1-3_C', tier: 1 };

function MamPage() {
  const settings = doc.settings(), ro = doc.readOnly;
  const unl = unlockSet(settings);
  const isOn = (m: ResearchDef) => unl.has(m.id) || m.r.some((r) => settings.alts.includes(r));
  /** Forschungen an-/abhaken (abhaken entfernt auch alte Einträge: Gebäude-IDs, M.A.M.-Alternativrezepte) */
  const setResearch = (ms: ResearchDef[], on: boolean) => {
    const res = new Set(settings.research || []), al = new Set(settings.alts);
    for (const m of ms) {
      if (on) res.add(m.id);
      else { res.delete(m.id); m.b.forEach((b) => res.delete(b)); m.r.forEach((r) => al.delete(r)); }
    }
    doc.put({ ...settings, id: SETTINGS_ID, type: 'settings', research: [...res].sort(), alts: [...al].sort() });
  };
  const done = MAM.filter(isOn).length;
  return (
    <>
      <section className="pr-box">
        <div className="pr-upto"><span>{t('mamDone')}</span><Bar part={done / MAM.length} /><b>{done} / {MAM.length}</b></div>
        <p className="muted small">{t('mamHint')}</p>
        {hasProgress(doc) && !milestoneDone(doc, FIELD_RESEARCH) && <p className="warn small">{t('prNeedMam').replace('{m}', milestoneName(FIELD_RESEARCH.id))} <button className="link" onClick={() => goUnlocks('milestones')}>{t('change')}</button></p>}
      </section>
      {TREES.map((tr) => {
        const n = tr.all.filter(isOn).length;
        return (
          <Fold key={tr.id} id={'mam' + tr.id} mark={<ItemIcon id={tr.icon} size={22} />} title={getLang() === 'de' ? tr.de : tr.en} open={false}
            info={n === tr.all.length ? <span className="good">{t('glDone')}</span> : `${n} / ${tr.all.length}`}>{() => <>
            {!ro && <div className="pr-all">
              <button className="link" disabled={n === tr.all.length} onClick={() => setResearch(tr.all, true)}>{t('all')}</button>
              <button className="link" disabled={!n} onClick={() => setResearch(tr.all, false)}>{t('noneShort')}</button>
            </div>}
            {tr.all.map((m) => <ResearchRow key={m.id} m={m} on={isOn(m)} setOn={(on) => setResearch([m], on)} />)}
          </>}</Fold>
        );
      })}
    </>
  );
}

function ResearchRow({ m, on, setOn }: { m: ResearchDef; on: boolean; setOn: (on: boolean) => void }) {
  const ro = doc.readOnly, name = unlockNames(m).join(', ');
  const mt = m.mt && Object.values(m.mt)[0];
  // Auf Englisch heißen Forschung und Freischaltung oft gleich
  const sub = [m.n !== name && m.n, mt && t('orFromTier').replace('{m}', needText(mt))].filter(Boolean).join(' · ');
  return (
    <Row id={m.id} cls="c-mam" side={<label className="gl-tick" title={t(on ? 'glReopen' : 'glMarkDone')}><input type="checkbox" aria-label={`${name} (${m.n}): ${t('glDone')}`} disabled={ro} checked={on} onChange={(e) => setOn(e.target.checked)} /></label>} head={<>
      <ItemIcon id={m.depot ? DEPOT : m.b[0] || (m.r[0] ? RECIPES[m.r[0]].out[0][0] : undefined)} size={24} />
      <span className="ov-name"><b>{name}</b>{sub && <small title={sub}>{sub}</small>}</span>
      <span className="num good">{on && t('glDone')}</span>
    </>}>{() => <>
      <Part title={t('prGives')}>
        <div className="gl-items">
          {m.depot && <Gives icon={DEPOT} name={buildingName(DEPOT)}>{m.depot.rate ? t('mamRate').replace('{n}', String(m.depot.rate)) : t('mamStacks').replace('{n}', String(m.depot.stacks))}</Gives>}
          {m.b.map((b) => <Gives key={b} icon={b} name={buildingName(b)}>{t('mamBuilding')}</Gives>)}
          {m.r.map((r) => <Gives key={r} icon={RECIPES[r].out[0][0]} name={recipeName(r)} by={buildingName(RECIPES[r].b)}><RecipeFlow id={r} /></Gives>)}
        </div>
      </Part>
      {mt && <p className="muted small">{t('orFromTier').replace('{m}', needText(mt))}</p>}
      {!ro && <div className="btnrow"><button onClick={() => setOn(!on)}><Icon name={on ? 'undo' : 'check'} /> {t(on ? 'glReopen' : 'glMarkDone')}</button></div>}
    </>}</Row>
  );
}

const Gives = ({ icon, name, by, children }: { icon: string; name: string; by?: string; children: ReactNode }) => (
  <div className="gl-item mam-give"><ItemIcon id={icon} size={24} /><span className="bd-name"><b>{name}</b>{by && <small>{by}</small>}</span><span className="small">{children}</span></div>
);

/** Zutaten → Produkte je Minute */
function RecipeFlow({ id }: { id: string }) {
  const r = RECIPES[id], per = 60 / r.t;
  return <>
    {r.in.map(([it, a], k) => <span key={'i' + it} className="rc-item">{k > 0 && '+ '}<ItemIcon id={it} size={16} />{fmt(a * per)} {itemName(it)}</span>)}
    <span className="rc-arrow">→</span>
    {r.out.map(([it, a], k) => <span key={'o' + it} className="rc-item">{k > 0 && '+ '}<ItemIcon id={it} size={16} />{fmt(a * per)} {itemName(it)}</span>)}
  </>;
}

function AltsPage() {
  const [q, setQ] = useState('');
  const settings = doc.settings(), ro = doc.readOnly;
  const alts = new Set(settings.alts);
  const save = (next: Set<string>) => doc.put({ ...settings, id: SETTINGS_ID, type: 'settings', alts: [...next].sort() });
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return ALT_IDS.filter((id) => {
      if (!s) return true;
      const r = RECIPES[id];
      return recipeName(id).toLowerCase().includes(s) || r.n.toLowerCase().includes(s) || r.out.some(([it]) => itemName(it).toLowerCase().includes(s));
    }).sort((a, b) => itemName(RECIPES[a].out[0][0]).localeCompare(itemName(RECIPES[b].out[0][0])) || recipeName(a).localeCompare(recipeName(b)));
  }, [q]);

  return (
    <>
      <header className="ov-head">
        <h2>{t('altRecipes')} <small className="muted">{alts.size} / {ALT_IDS.length}</small></h2>
        <input placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
        {!ro && <button onClick={() => save(new Set([...alts, ...list]))}>{t('unlockAll')}</button>}
        {!ro && <button onClick={() => { const n = new Set(alts); list.forEach((id) => n.delete(id)); save(n); }}>{t('lockAll')}</button>}
      </header>
      <p className="muted">{t('altHint')}</p>
      <div className="recipe-grid">
        {list.map((id) => {
          const r = RECIPES[id];
          const on = alts.has(id);
          return (
            <label key={id} className={'recipe-card' + (on ? ' on' : '')}>
              <input type="checkbox" disabled={ro} checked={on} onChange={() => { const n = new Set(alts); if (on) n.delete(id); else n.add(id); save(n); }} />
              <div>
                <b><ItemIcon id={r.out[0][0]} size={22} />{recipeName(id)}</b> <small className="muted">{buildingName(r.b)}</small>
                <div className="small"><RecipeFlow id={id} /></div>
              </div>
            </label>
          );
        })}
      </div>
    </>
  );
}
