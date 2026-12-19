import { useMemo, useState } from 'react';
import { doc } from '../model/doc';
import { SETTINGS_ID } from '../model/types';
import { useDocRev } from './hooks';
import { t } from '../i18n';
import { RECIPES, BUILDINGS, RESEARCH, buildingName, recipeName, itemName, fmt, MAX_TIER, maxBelt, maxPipe, getLang } from '../game/data';

const ALT_IDS = Object.keys(RECIPES).filter((id) => RECIPES[id].alt);

export function Recipes() {
  useDocRev();
  const [q, setQ] = useState('');
  const settings = doc.settings();
  const alts = new Set(settings.alts);
  const ro = doc.readOnly;
  const save = (next: Set<string>) => doc.put({ ...settings, id: SETTINGS_ID, type: 'settings', alts: [...next].sort() });
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return ALT_IDS.filter((id) => {
      if (!s) return true;
      const r = RECIPES[id];
      return recipeName(id).toLowerCase().includes(s) || r.n.toLowerCase().includes(s) || r.out.some(([it]) => itemName(it).toLowerCase().includes(s));
    }).sort((a, b) => itemName(RECIPES[a].out[0][0]).localeCompare(itemName(RECIPES[b].out[0][0])) || recipeName(a).localeCompare(recipeName(b)));
  }, [q]);

  const tier = settings.tier ?? MAX_TIER;
  const byTier: string[][] = Array.from({ length: MAX_TIER + 1 }, () => []);
  const research = new Set(settings.research || []);
  const setResearch = (id: string, on: boolean) => {
    const n = new Set(research); if (on) n.add(id); else n.delete(id);
    doc.put({ ...settings, id: SETTINGS_ID, type: 'settings', research: [...n].sort() });
  };
  for (const [id, b] of Object.entries(BUILDINGS)) if ((b.k !== 'logistic' || b.u > 0) && !RESEARCH[id]) byTier[Math.min(MAX_TIER, b.u ?? 0)].push(id);
  return (
    <div className="recipes-view">
      <section className="progress-box">
        <h2>{t('progress')}</h2>
        <div className="seg tiers">
          {Array.from({ length: MAX_TIER + 1 }, (_, i) => (
            <button key={i} disabled={ro} className={i === tier ? 'on' : ''} onClick={() => doc.put({ ...settings, id: SETTINGS_ID, type: 'settings', tier: i })}>{i}</button>
          ))}
        </div>
        <div className="muted small">{t('tierInfo').replace('{b}', String(maxBelt(tier))).replace('{p}', String(maxPipe(tier)))}</div>
        <div className="tier-list">
          {byTier.map((ids, i) => ids.length ? (
            <div key={i} className={i > tier ? 'locked' : ''}><b>{t('tier')} {i}</b> {ids.map((id) => buildingName(id)).join(' · ')}</div>
          ) : null)}
        </div>
      </section>
      <section className="progress-box">
        <h2>{t('mamResearch')}</h2>
        <p className="muted small">{t('mamHint')}</p>
        {Object.entries(RESEARCH).map(([id, r]) => {
          const tooEarly = (BUILDINGS[id]?.u ?? 0) > tier;
          return (
            <label key={id} className={'recipe-card' + (research.has(id) ? ' on' : '')}>
              <input type="checkbox" disabled={ro} checked={research.has(id)} onChange={(e) => setResearch(id, e.target.checked)} />
              <div>
                <b>{buildingName(id)}</b> <small className="muted">{getLang() === 'de' ? r.de : r.en}</small>
                {tooEarly && <div className="small muted">{t('lockedFrom')} {t('tier')} {BUILDINGS[id].u}</div>}
              </div>
            </label>
          );
        })}
      </section>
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
                <b>{recipeName(id)}</b> <small className="muted">{buildingName(r.b)}</small>
                <div className="small">
                  {r.in.map(([it, a]) => `${fmt(a * per)} ${itemName(it)}`).join(' + ')} → {r.out.map(([it, a]) => `${fmt(a * per)} ${itemName(it)}`).join(' + ')}
                </div>
              </div>
            </label>
          );
        })}
      </div>
    </div>
  );
}
