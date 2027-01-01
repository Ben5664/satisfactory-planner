import { useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import { DEPOT } from '../game/geometry';

// Alternativrezepte von Festplatten; die aus dem M.A.M. (z. B. Verdichtete Kohle) stehen bei der M.A.M.-Forschung
const ALT_IDS = Object.keys(RECIPES).filter((id) => RECIPES[id].alt && !MAM_RECIPE[id]);

const TREES: { id: string; de: string; en: string }[] = [
  { id: 'Caterium', de: 'Caterium', en: 'Caterium' }, { id: 'Quartz', de: 'Quarz', en: 'Quartz' }, { id: 'Sulfur', de: 'Schwefel', en: 'Sulfur' },
  { id: 'Alien', de: 'Außerirdische Technologie', en: 'Alien technology' }, { id: 'Organisms', de: 'Außerirdische Organismen', en: 'Alien organisms' },
  { id: 'Mycelia', de: 'Myzel', en: 'Mycelia' }, { id: 'PowerSlugs', de: 'Power-Slugs', en: 'Power slugs' },
];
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
  return (
    <section className="progress-box">
      <h2>{t('mamResearch')} <small className="muted">{MAM.filter(isOn).length} / {MAM.length}</small></h2>
      <p className="muted small">{t('mamHint')}</p>
      {hasProgress(doc) && !milestoneDone(doc, FIELD_RESEARCH) && <p className="warn small">{t('prNeedMam').replace('{m}', milestoneName(FIELD_RESEARCH.id))} <button className="link" onClick={() => goUnlocks('milestones')}>{t('change')}</button></p>}
      {TREES.map((tr) => {
        const ms = MAM.filter((m) => m.tree === tr.id);
        if (!ms.length) return null;
        return (
          <div key={tr.id} className="mam-tree">
            <h4>{getLang() === 'de' ? tr.de : tr.en} <small className="muted">{ms.filter(isOn).length} / {ms.length}</small>
              {!ro && <button className="link" onClick={() => setResearch(ms, true)}>{t('all')}</button>}
              {!ro && <button className="link" onClick={() => setResearch(ms, false)}>{t('noneShort')}</button>}
            </h4>
            <div className="recipe-grid">
              {ms.map((m) => {
                const on = isOn(m);
                const mt = m.mt && Object.values(m.mt)[0];
                return (
                  <label key={m.id} className={'recipe-card' + (on ? ' on' : '')}>
                    <input type="checkbox" disabled={ro} checked={on} onChange={(e) => setResearch([m], e.target.checked)} />
                    <div>
                      <b><ItemIcon id={m.depot ? DEPOT : m.b[0] || (m.r[0] ? RECIPES[m.r[0]].out[0][0] : undefined)} size={22} />{unlockNames(m).join(', ')}</b> <small className="muted">{m.n}</small>
                      {mt && <div className="small muted">{t('orFromTier').replace('{m}', needText(mt))}</div>}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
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
          const per = 60 / r.t;
          const on = alts.has(id);
          return (
            <label key={id} className={'recipe-card' + (on ? ' on' : '')}>
              <input type="checkbox" disabled={ro} checked={on} onChange={() => { const n = new Set(alts); if (on) n.delete(id); else n.add(id); save(n); }} />
              <div>
                <b><ItemIcon id={r.out[0][0]} size={22} />{recipeName(id)}</b> <small className="muted">{buildingName(r.b)}</small>
                <div className="small">
                  {r.in.map(([it, a], k) => <span key={'i' + it} className="rc-item">{k > 0 && '+ '}<ItemIcon id={it} size={16} />{fmt(a * per)} {itemName(it)}</span>)}
                  <span className="rc-arrow">→</span>
                  {r.out.map(([it, a], k) => <span key={'o' + it} className="rc-item">{k > 0 && '+ '}<ItemIcon id={it} size={16} />{fmt(a * per)} {itemName(it)}</span>)}
                </div>
              </div>
            </label>
          );
        })}
      </div>
    </>
  );
}
