/**
 * Angaben für Impressum und Datenschutzerklärung.
 * HIER EINTRAGEN: Platzhalter in [eckigen Klammern] durch die echten Angaben ersetzen.
 * Solange ein Platzhalter drinsteht, zeigen die Seiten einen gelben Hinweis.
 */
export const LEGAL = {
  /** Vor- und Nachname (keine Abkürzung des Vornamens) */
  name: '[Vor- und Nachname]',
  /** Ladungsfähige Anschrift (oder c/o-Anschrift eines Impressum-Dienstes) */
  street: '[Straße und Hausnummer]',
  city: '[PLZ und Ort]',
  country: 'Deutschland',
  /** Kontakt-E-Mail */
  email: '[E-Mail-Adresse]',
  /** Region des Supabase-Projekts (Supabase → Project Settings → General → Region) */
  supabaseRegion: '[Region des Supabase-Projekts, z. B. „Central EU (Frankfurt)“]',
  /** Stand der Datenschutzerklärung */
  updated: '20.12.2026',
};

export const legalIncomplete = () => Object.values(LEGAL).some((v) => v.includes('['));
