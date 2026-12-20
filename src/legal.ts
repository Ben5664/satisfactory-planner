/**
 * Angaben für Impressum und Datenschutzerklärung.
 * HIER EINTRAGEN: Platzhalter in [eckigen Klammern] durch die echten Angaben ersetzen.
 * Solange ein Platzhalter drinsteht, zeigen die Seiten einen gelben Hinweis.
 */
export const LEGAL = {
  /** Vor- und Nachname (keine Abkürzung des Vornamens) */
  name: 'Ben Niklas Heuer',
  /** Ladungsfähige Anschrift (oder c/o-Anschrift eines Impressum-Dienstes) */
  street: 'Uhlenweg 41',
  city: '18146, Rostock',
  country: 'Deutschland',
  /** Kontakt-E-Mail */
  email: 'ben.heuer.06@gmail.com',
  /** Region des Supabase-Projekts (Supabase → Project Settings → General → Region) */
  supabaseRegion: 'Central EU (Frankfurt)',
  /** Stand der Datenschutzerklärung */
  updated: '20.12.2026',
};

export const legalIncomplete = () => Object.values(LEGAL).some((v) => v.includes('['));
