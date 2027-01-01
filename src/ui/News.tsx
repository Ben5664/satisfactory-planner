import { useEffect } from 'react';
import { getLang } from '../game/data';
import { t } from '../i18n';
import { markNewsRead, NEWS } from '../news';
import { useUI } from '../state/ui';

/** Punkt für ungelesene Neuigkeiten; verschwindet, sobald die Seite geöffnet wurde */
export function NewsDot() {
  const unread = useUI((s) => s.newsUnread);
  return unread ? <i className="news-dot" role="img" aria-label={t('newsUnread')} title={t('newsUnread')} /> : null;
}

/** Seite „Neuigkeiten“: Änderungen an der Website, nach Tagen */
export function News() {
  useEffect(() => { markNewsRead(localStorage); useUI.getState().set({ newsUnread: false }); }, []);
  const lang = getLang();
  const day = (d: string) => new Date(d + 'T12:00').toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <>
      <h1>{t('news')}</h1>
      <p className="muted">{t('newsHint')}</p>
      {NEWS.map((d) => (
        <section key={d.date} className="news-day">
          <h2><time dateTime={d.date}>{day(d.date)}</time></h2>
          <ul>{d.items.map((i) => <li key={i.de[0]}><b>{i[lang][0]}</b><span>{i[lang][1]}</span></li>)}</ul>
        </section>
      ))}
    </>
  );
}
