import { useEffect, useState } from 'react';
import { LEGAL, legalIncomplete } from '../legal';
import { t } from '../i18n';
import { News } from './News';

/** Seiten über den Adress-Hash: #impressum, #datenschutz, #neuigkeiten */
export type LegalPage = 'impressum' | 'datenschutz' | 'neuigkeiten';
const pageOf = (): LegalPage | null => {
  const h = location.hash.replace('#', '');
  return h === 'impressum' || h === 'datenschutz' || h === 'neuigkeiten' ? h : null;
};
export function useLegalPage(): LegalPage | null {
  const [p, setP] = useState(pageOf);
  useEffect(() => {
    const h = (e: HashChangeEvent) => {
      const p = pageOf();
      if (p && e.oldURL && !LEGAL_HASH.test(new URL(e.oldURL).hash)) fromApp = true;
      setP(p);
    };
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  return p;
}
/** Über einen Link aus der App gekommen: dann führt „Zurück“ dorthin, statt einen weiteren Eintrag anzulegen */
let fromApp = false;
const LEGAL_HASH = /^#(impressum|datenschutz|neuigkeiten)$/;
const back = () => {
  if (fromApp) { history.back(); return; }
  history.pushState('', document.title, location.pathname + location.search);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
};

/** Kleine Fußzeile: Links und Fan-Hinweis */
export function LegalFooter() {
  return (
    <footer className="legal-foot">
      <a href="#neuigkeiten">{t('news')}</a> · <a href="#impressum">{t('imprint')}</a> · <a href="#datenschutz">{t('privacy')}</a>
      <span className="muted"> · {t('fanNote')}</span>
    </footer>
  );
}

export function LegalView({ page }: { page: LegalPage }) {
  return (
    <div className="legal-page">
      <div className={page === 'neuigkeiten' ? 'news-page' : 'legal-inner'}>
        <button className="link" onClick={back}>← {t('back')}</button>
        {page !== 'neuigkeiten' && legalIncomplete() && <div className="warn">Platzhalter in <code>src/legal.ts</code> sind noch nicht ausgefüllt.</div>}
        {page === 'neuigkeiten' ? <News /> : page === 'impressum' ? <Impressum /> : <Datenschutz />}
      </div>
    </div>
  );
}

const Addr = () => (
  <p>{LEGAL.name}<br />{LEGAL.street}<br />{LEGAL.city}<br />{LEGAL.country}<br />E-Mail: {LEGAL.email}</p>
);

function Impressum() {
  return (
    <>
      <h1>Impressum</h1>
      <h2>Anbieter</h2>
      <Addr />
      <p>Dieser Satisfactory-Planer ist ein privates, nicht-kommerzielles Fanprojekt. Es werden keine Waren oder Dienstleistungen gegen Entgelt angeboten.</p>
      <h2>Hinweis zu Satisfactory</h2>
      <p>Satisfactory ist eine Marke der Coffee Stain Studios AB. Dieses Projekt steht in keiner Verbindung zu Coffee Stain Studios und wird von ihnen weder unterstützt noch geprüft. Alle Namen und Spielinhalte gehören ihren jeweiligen Rechteinhabern.</p>
      <h2>Spieldaten</h2>
      <p>
        Rezepte und Gebäudedaten: <a href="https://github.com/greeny/SatisfactoryTools" target="_blank" rel="noreferrer">greeny/SatisfactoryTools</a>.
        Deutsche Bezeichnungen: <a href="https://github.com/PhysoxNB/SatisFacts" target="_blank" rel="noreferrer">PhysoxNB/SatisFacts</a>.
        Item- und Gebäudesymbole stammen aus dem Spiel (© Coffee Stain Studios AB), bezogen über SatisfactoryTools. Die Weltkarte im Reiter Strecken stammt ebenfalls aus dem Spiel (© Coffee Stain Studios AB), bezogen über das Satisfactory Wiki.
        Alle Angaben ohne Gewähr.
      </p>
      <h2>Haftung für Links</h2>
      <p>Für die Inhalte verlinkter externer Seiten sind ausschließlich deren Betreiber verantwortlich. Bei Bekanntwerden von Rechtsverletzungen werden solche Links umgehend entfernt.</p>
    </>
  );
}

function Datenschutz() {
  return (
    <>
      <h1>Datenschutzerklärung</h1>
      <p className="muted">Stand: {LEGAL.updated}</p>

      <h2>1. Verantwortlicher</h2>
      <Addr />

      <h2>2. Hosting der Website (Vercel)</h2>
      <p>
        Die Website wird bei Vercel Inc. (USA) gehostet. Beim Aufruf verarbeitet Vercel technisch
        notwendige Zugriffsdaten (IP-Adresse, Zeitpunkt, aufgerufene Adresse, Browser-Kennung) in Server-Protokollen, um die Seite auszuliefern
        und gegen Missbrauch zu schützen. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO (berechtigtes Interesse an einem sicheren und stabilen Betrieb).
        Vercel verarbeitet die Daten als Auftragsverarbeiter. Eine Übermittlung in die USA erfolgt auf Grundlage des EU-US Data Privacy Framework
        bzw. der EU-Standardvertragsklauseln. Mehr: <a href="https://vercel.com/legal/privacy-policy" target="_blank" rel="noreferrer">Datenschutzerklärung von Vercel</a>.
      </p>

      <h2>3. Konto und Online-Welten (Supabase)</h2>
      <p>
        Für Online-Welten und die gemeinsame Bearbeitung wird ein Konto benötigt. Dabei werden verarbeitet: E-Mail-Adresse, Passwort (nur als
        verschlüsselter Hash), der selbst gewählte Anzeigename, Mitgliedschaften und Rollen in Welten, Einladungscodes sowie die eingegebenen
        Planungsdaten (Fabriken, Gebäude, Routen usw.). Während eine Welt geöffnet ist, sehen die anderen Mitglieder dieser Welt den Anzeigenamen
        und die aktuelle Position im Plan (Live-Zusammenarbeit). Ein Änderungsverlauf hält fest, wer wann was in der Welt geändert hat; alle
        Mitglieder dieser Welt können ihn sehen. Er wird zusammen mit der Welt gelöscht.
      </p>
      <p>
        Zweck ist die Bereitstellung des Planers und der Zusammenarbeit; Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO (Nutzungsverhältnis).
        Die Daten werden bei Supabase Inc. als Auftragsverarbeiter gespeichert,
        Region: {LEGAL.supabaseRegion}. Soweit Daten in Drittländer gelangen, geschieht das auf Grundlage der EU-Standardvertragsklauseln.
        Mehr: <a href="https://supabase.com/privacy" target="_blank" rel="noreferrer">Datenschutzerklärung von Supabase</a>.
      </p>
      <p>Auf Anforderung („Passwort vergessen“) erhältst du eine E-Mail mit einem Link zum Zurücksetzen. Die Daten werden gespeichert, solange das Konto besteht. Auf Wunsch per E-Mail an {LEGAL.email} werden Konto und Welten gelöscht.</p>

      <h2>4. Speicherung im Browser</h2>
      <p>
        Der Planer speichert im lokalen Speicher deines Browsers (localStorage): lokale Welten, Einstellungen wie Sprache, Name und Bandstufe sowie
        bei Anmeldung die Sitzung und noch nicht gesendete Änderungen. Automatische Sicherungen der geöffneten Welten liegen ebenfalls in deinem Browser
        (IndexedDB) und lassen sich unter „Welt &amp; Team“ löschen. Diese Daten verlassen deinen Browser nicht, außer bei Online-Welten wie oben beschrieben. Die Speicherung ist für
        die gewünschte Funktion unbedingt erforderlich (§ 25 Abs. 2 Nr. 2 TDDDG). Es gibt keine Werbe- oder Tracking-Cookies.
      </p>

      <h2>5. Keine Analyse, keine externen Inhalte</h2>
      <p>Es werden keine Analyse- oder Tracking-Dienste eingesetzt und keine Schriften oder Skripte von fremden Servern nachgeladen.</p>

      <h2>6. Deine Rechte</h2>
      <p>
        Du hast das Recht auf Auskunft (Art. 15 DSGVO), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18),
        Datenübertragbarkeit (Art. 20) und Widerspruch gegen Verarbeitungen nach Art. 6 Abs. 1 lit. f (Art. 21). Wende dich dafür an {LEGAL.email}.
        Außerdem kannst du dich bei einer Datenschutz-Aufsichtsbehörde beschweren (Art. 77 DSGVO).
      </p>
    </>
  );
}
