import { useEffect, useState } from 'react';
import { getLang } from '../game/data';
import { t } from '../i18n';
import { markNewsRead, NEWS, type NewsDay } from '../news';
import { useUI } from '../state/ui';

/** Punkt für ungelesene Neuigkeiten; verschwindet, sobald die Seite geöffnet wurde */
export function NewsDot() {
  const unread = useUI((s) => s.newsUnread);
  return unread ? <i className="news-dot" role="img" aria-label={t('newsUnread')} title={t('newsUnread')} /> : null;
}

/** So viele Tage stehen sofort da, ältere auf Knopfdruck */
const RECENT = 3;

/** Seite „Neuigkeiten“: Änderungen an der Website, nach Tagen */
export function News() {
  const [all, setAll] = useState(false);
  useEffect(() => { markNewsRead(localStorage); useUI.getState().set({ newsUnread: false }); }, []);
  const older = NEWS.slice(RECENT).reduce((n, d) => n + d.items.length, 0);
  return (
    <>
      <h1>{t('news')}</h1>
      {(all ? NEWS : NEWS.slice(0, RECENT)).map((d) => <Day key={d.date} d={d} />)}
      {!all && older > 0 && <button className="news-more" onClick={() => setAll(true)}>{t('newsOlder').replace('{n}', String(older))}</button>}
    </>
  );
}

function Day({ d }: { d: NewsDay }) {
  const lang = getLang(), loc = lang === 'de' ? 'de-DE' : 'en-GB', date = new Date(d.date + 'T12:00');
  return (
    <section className="news-day">
      <h2>
        <time dateTime={d.date}>{date.toLocaleDateString(loc, { day: 'numeric', month: 'long', year: 'numeric' })}</time>
        <small>{date.toLocaleDateString(loc, { weekday: 'long' })}</small>
      </h2>
      <ul>
        {d.items.map((i) => (
          <li key={i.de[0]}>
            <time dateTime={`${d.date}T${i.at}`}>{i.at}</time>
            <div><b>{i[lang][0]}</b><p>{i[lang][1]}</p></div>
            <span className="news-by">{i.by}{i.ai && <small>{t('newsCoAuthor')}: {i.ai}</small>}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
