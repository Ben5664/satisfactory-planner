/**
 * Inhalt der Seite „Neuigkeiten“ (#neuigkeiten): was sich an der Website geändert hat.
 *
 * Neue Updates OBEN eintragen: gibt es den Tag schon, als ersten Eintrag in dessen Liste, sonst als neuen Tag davor.
 * Nur, was Nutzer bemerken; ein Titel und ein kurzer Satz, Deutsch und Englisch.
 * Dazu Uhrzeit (TZ=Europe/Berlin date +%H:%M), Person und das Claude-Modell, das mitgearbeitet hat (wie im Co-Authored-By des Commits).
 * Den Punkt an „Welt & Team“ setzt jeder neue Eintrag von selbst.
 *
 * Nicht verwechseln mit dem Änderungsverlauf einer Welt (game/changelog.ts).
 */
export type NewsText = [title: string, text: string];
export interface NewsItem {
  /** Uhrzeit (HH:MM, deutsche Zeit), zu der die Änderung online ging */
  at: string;
  /** Wer die Änderung gemacht hat */
  by: string;
  /** Claude-Modell als Co-Autor; null, wenn ohne Claude entstanden */
  ai: string | null;
  de: NewsText;
  en: NewsText;
}
export interface NewsDay { /** JJJJ-MM-TT */ date: string; items: NewsItem[] }

const OPUS_5_5 = 'Claude Opus 5.5', OPUS_5_6 = 'Claude Opus 5.6';
const n = (at: string, by: string, ai: string | null, de: NewsText, en: NewsText): NewsItem => ({ at, by, ai, de, en });

export const NEWS: NewsDay[] = [
  { date: '2027-01-02', items: [
    n('12:28', 'Ben', OPUS_5_6, ['Alternativrezepte nach Kategorie', 'Die Alternativrezepte sind jetzt nach Kategorie aufklappbar, mit Filter für die fehlenden und Vergleich zum Standardrezept.'],
      ['Alternate recipes by category', 'Alternate recipes now fold by category, with a filter for missing ones and a comparison with the standard recipe.']),
  ] },
  { date: '2027-01-01', items: [
    n('23:25', 'Ben', OPUS_5_6, ['Löschen klappt am Handy', 'Die Rückfrage vor dem Löschen erscheint jetzt direkt in der App, auch wenn der Browser eigene Meldungen unterdrückt.'],
      ['Deleting works on phones', 'The question before deleting now appears in the app itself, even if the browser suppresses its own messages.']),
    n('23:06', 'Ben', OPUS_5_6, ['Platzsparend planen', 'Die automatische Planung baut auf Wunsch kompakt: Du gibst Breite, Länge und die Zahl der Etagen vor.'],
      ['Compact planning', 'Auto planning can now build compactly if you like: you set the width, length and number of floors.']),
    n('23:06', 'Ben', OPUS_5_6, ['Mehr Splitter und Fusionatoren', 'Neu sind Prioritätsfusion und Programmierbarer Splitter. Intelligente Splitter sortieren jetzt auch nach Item.'],
      ['More splitters and mergers', 'New: the Priority Merger and the Programmable Splitter. Smart Splitters can now sort by item, too.']),
    n('23:06', 'Ben', OPUS_5_6, ['Strom der Züge', 'Die Strombilanz zählt jetzt auch die Lokomotiven deiner Zugrouten, mit ihrem Höchstverbrauch.'],
      ['Train power', 'The power balance now includes the locomotives of your train routes at their maximum draw.']),
    n('23:06', 'Ben', OPUS_5_6, ['Zurück, Neuladen und Rückgängig', 'Nach dem Neuladen bist du wieder am selben Ort, und „Zurück“ bleibt im Planer. Eingaben der automatischen Planung bleiben erhalten, und eine gelöschte Fabrik kommt mit einem Schritt zurück.'],
      ['Back, reload and undo', 'Reloading brings you back to the same place, and “Back” stays in the planner. Auto planning keeps your inputs, and a deleted factory returns in one step.']),
    n('22:25', 'Ben', OPUS_5_6, ['M.A.M.-Forschung zum Aufklappen', 'Die Forschung ist jetzt wie die Meilensteine aufgebaut: nach Kategorie aufklappbar, und jede Zeile zeigt, was sie freischaltet.'],
      ['Collapsible M.A.M. research', 'Research now looks like the milestones: it folds by category, and each row shows what it unlocks.']),
    n('22:14', 'Ben', OPUS_5_6, ['Sortieren in der Übersicht', 'Im Dropdown bei Fabriken und Linien steht jetzt „Nach Name“ statt „Dein Name“.'],
      ['Sorting in the overview', 'The dropdown for factories and lines now says “By name” instead of “Your name”.']),
    n('21:35', 'Ben', OPUS_5_6, ['Offene To-dos in der Übersicht', 'Die Übersicht sammelt die offenen To-dos aller Fabriken. Ein Klick führt zur jeweiligen Fabrik.'],
      ['Open to-dos in the overview', 'The overview collects the open to-dos of all factories. A click takes you to the factory.']),
    n('21:29', 'Ben', OPUS_5_6, ['To-dos je Fabrik', 'In den Details einer Fabrik lässt sich jetzt eine eigene Liste zum Abhaken führen.'],
      ['To-dos per factory', 'The details of a factory now have room for your own checklist.']),
    n('21:17', 'Ben', OPUS_5_6, ['Lager in der Kompaktansicht', 'Lagercontainer und Flüssigkeitsspeicher erscheinen jetzt als eigener Kasten, zusammengefasst nach Inhalt.'],
      ['Storage in the compact view', 'Storage containers and fluid buffers now have their own box, grouped by content.']),
    n('21:07', 'Ben', OPUS_5_6, ['Neuigkeiten kompakter', 'Die Seite ist übersichtlicher und zeigt zu jedem Eintrag Uhrzeit, Person und Co-Autor.'],
      ['Compact news', 'This page is tidier and shows time, person and co-author for every entry.']),
    n('21:00', 'Ben', OPUS_5_6, ['Neuigkeiten', 'Diese Seite zeigt, was sich am Planer geändert hat. Ein Punkt an „Welt & Team“ meldet neue Einträge.'],
      ['What’s new', 'This page shows what has changed in the planner. A dot on “World & team” marks new entries.']),
    n('20:52', 'Ben', OPUS_5_6, ['Strecken: Karte bleibt stehen', 'Beim Wechsel zwischen den Reitern verrutscht die Karte nicht mehr.'],
      ['Rail: map stays in place', 'The map no longer shifts when you switch between tabs.']),
    n('20:43', 'Ben', OPUS_5_6, ['Ziele in den Freischaltungen', 'Weltraumlift und Meilensteine stehen jetzt bei den Freischaltungen. Der Planer richtet sich nach jedem einzelnen Meilenstein.'],
      ['Goals moved to Unlocks', 'Space Elevator and milestones are now part of Unlocks. The planner follows each individual milestone.']),
    n('19:51', 'Ben', OPUS_5_6, ['Änderungsverlauf', 'Unten in den Details und unter „Welt & Team“ steht, wer wann was geändert hat.'],
      ['Change history', 'The bottom of the details and “World & team” show who changed what, and when.']),
    n('16:55', 'Ben', OPUS_5_6, ['Sicheres Speichern und Sicherungen', 'Änderungen gehen bei Verbindungsabbrüchen nicht mehr verloren. Dazu kommen automatische Sicherungen unter „Welt & Team“.'],
      ['Safe saving and backups', 'Changes are no longer lost when the connection drops. Automatic backups are available under “World & team”.']),
    n('16:55', 'Ben', OPUS_5_6, ['Bauliste', 'Die Übersicht zeigt je Fabrik das nötige Material und eine Liste zum Abhaken, was im Spiel schon steht.'],
      ['Build list', 'For each factory, the overview shows the materials you need and a checklist of what already stands in the game.']),
    n('16:55', 'Ben', OPUS_5_6, ['Eigene Vorlagen', 'Ausgewählte Gebäude als Vorlage speichern und in jeder Fabrik der Welt wieder einsetzen.'],
      ['Your own templates', 'Save selected buildings as a template and reuse it in any factory of the world.']),
    n('16:55', 'Ben', OPUS_5_6, ['Konto und Team', 'Passwort ändern oder zurücksetzen, Mitglieder entfernen und Einladungscodes sperren.'],
      ['Account and team', 'Change or reset your password, remove members and revoke invite codes.']),
    n('14:57', 'Ben', OPUS_5_6, ['Neue Übersicht', 'Kacheln für Strom, Probleme, Fabriken, Linien, Items und Gebäude statt einer langen Seite.'],
      ['New overview', 'Tiles for power, issues, factories, lines, items and buildings instead of one long page.']),
    n('12:22', 'Ben', OPUS_5_6, ['Strecken am Handy', 'Werkzeuge unten in Daumenreichweite, größere Flächen zum Antippen, und jedes Tippen zählt nur noch einmal.'],
      ['Rail on your phone', 'Tools within thumb reach, larger tap targets, and every tap now counts only once.']),
  ] },
  { date: '2026-12-26', items: [
    n('20:28', 'Ben', OPUS_5_6, ['Rezepte im Ergebnis wählen', 'Nach dem automatischen Planen lässt sich je Produkt ein anderes Rezept einsetzen.'],
      ['Choose recipes in the result', 'After auto-planning you can pick a different recipe for each product.']),
    n('20:26', 'Ben', OPUS_5_6, ['Mehrere Gebäude bearbeiten', 'Gleiche Gebäude auswählen und Rezept, Takt und mehr gemeinsam ändern.'],
      ['Edit several buildings', 'Select equal buildings and change recipe, clock speed and more in one go.']),
    n('20:18', 'Ben', OPUS_5_6, ['Neuer Reiter „Strecken“', 'Gleise und Signale planen und Züge fahren lassen, auf dem Raster oder der Spielkarte.'],
      ['New “Rail” tab', 'Plan tracks and signals and run trains, on the grid or the game map.']),
    n('19:25', 'Ben', OPUS_5_6, ['Gerade Förderbänder', 'Gebäude rasten passend ein, und „Bänder begradigen“ (G) entfernt vorhandene Knicke.'],
      ['Straight belts', 'Buildings snap into line, and “Straighten belts” (G) removes existing kinks.']),
    n('18:40', 'Ben', OPUS_5_6, ['Dimensionales Depot', 'Der Hochlader ist als Gebäude dabei, mit Tempo und Platz nach deiner M.A.M.-Forschung.'],
      ['Dimensional Depot', 'The uploader is available as a building, with speed and space based on your M.A.M. research.']),
  ] },
  { date: '2026-12-24', items: [
    n('18:19', 'Ben', OPUS_5_6, ['Füllstand der Lager', 'Beim Simulieren siehst du, wie voll jeder Container ist. Neues Tempo: 300×.'],
      ['Storage fill level', 'While simulating you can see how full each container is. New speed: 300×.']),
    n('17:53', 'Ben', OPUS_5_6, ['Ansicht für Handys', 'Der Planer lässt sich am Handy mit den Fingern bedienen.'],
      ['Phone view', 'The planner now works on phones with touch controls.']),
  ] },
  { date: '2026-12-23', items: [
    n('22:24', 'Ben', OPUS_5_6, ['Beste Fabrik aus Vorkommen', 'Vorkommen und Reinheit angeben, und der Planer rechnet die größte mögliche Menge aus.'],
      ['Best factory from your nodes', 'Enter nodes and purity, and the planner works out the highest possible output.']),
    n('22:17', 'Ben', OPUS_5_6, ['Fabriken sortieren', 'Fabriken in der Liste gedrückt halten und an die gewünschte Stelle ziehen.'],
      ['Sort factories', 'Hold a factory in the list and drag it to where you want it.']),
    n('22:01', 'Ben', OPUS_5_6, ['Simulieren', 'Eine Fabrik ab leeren Bändern laufen lassen, mit Pause, Tempo und sichtbarem Rückstau.'],
      ['Simulate', 'Run a factory from empty belts, with pause, speed and visible back-up.']),
    n('21:38', 'Ben', OPUS_5_6, ['Ventile', 'Durchfluss in Rohren begrenzen und nur in eine Richtung fließen lassen.'],
      ['Valves', 'Limit the flow in pipes and let it run in one direction only.']),
    n('21:28', 'Ben', OPUS_5_6, ['Anschlüsse wie im Spiel', 'Raffinerie und Quantenkodierer haben Bänder und Rohre jetzt an der richtigen Stelle.'],
      ['Ports as in the game', 'Refinery and Quantum Encoder now have belts and pipes in the right place.']),
  ] },
  { date: '2026-12-21', items: [
    n('21:40', 'Ben', OPUS_5_6, ['Fester Wagen je Plattform', 'Wie im Spiel hält jeder Wagen eines Zugs immer an derselben Plattform.'],
      ['Fixed car per platform', 'As in the game, each car of a train always stops at the same platform.']),
    n('21:14', 'Ben', OPUS_5_5, ['Reinheit „Variabel“', 'Der Planer kann Vorkommen mit offener Reinheit einplanen und zeigt die Menge je Maschine.'],
      ['“Variable” purity', 'The planner can handle nodes of undecided purity and shows the output per machine.']),
    n('12:00', 'Ben', OPUS_5_5, ['Züge docken an', 'Plattformen rasten am Bahnhof ein, und ein Dialog plant die Anbindung an andere Fabriken.'],
      ['Trains dock', 'Platforms snap to the station, and a dialog plans the connection to other factories.']),
    n('10:52', 'Ben', OPUS_5_5, ['Neues Design', 'Der Planer sieht jetzt aus wie die FICSIT-Terminals im Spiel, mit den Symbolen aus dem Spiel.'],
      ['New design', 'The planner now looks like the FICSIT terminals in the game and uses the game’s icons.']),
  ] },
  { date: '2026-12-20', items: [
    n('21:26', 'Ben', OPUS_5_5, ['Kompaktansicht', 'Eine Fabrik als Flussdiagramm anzeigen, mit einem Kasten je Rezept.'],
      ['Compact view', 'Show a factory as a flow chart with one box per recipe.']),
    n('21:15', 'Ben', OPUS_5_5, ['Import aus Satisfactory Tools', 'Pläne als .sft-Datei laden und als Fabrik mit Gebäuden aufbauen.'],
      ['Import from Satisfactory Tools', 'Load plans as an .sft file and turn them into a factory with buildings.']),
    n('20:22', 'Ben', OPUS_5_5, ['Mehr beim automatischen Planen', 'Menge maximieren, liefernde Fabriken auswählen und Maschinen voll auslasten.'],
      ['More options for auto-planning', 'Maximise the output, choose supplying factories and run machines at full load.']),
    n('19:57', 'Ben', OPUS_5_5, ['Endlager', 'Ein Zentrallager kann Waren sammeln, ohne sie weiterzugeben.'],
      ['Final storage', 'A central storage can collect goods without passing them on.']),
  ] },
  { date: '2026-12-19', items: [
    n('22:10', 'Ben', OPUS_5_5, ['M.A.M.-Forschung', 'Alle Forschungen lassen sich einzeln abhaken. Geplant wird nur mit dem, was du erforscht hast.'],
      ['M.A.M. research', 'Tick off every research item on its own. Plans only use what you have researched.']),
    n('21:53', 'Ben', OPUS_5_5, ['Zentrallager', 'Ein Dialog legt ein Lager an, das mehrere Fabriken beliefern und leeren können.'],
      ['Central storage', 'A dialog creates a storage that several factories can fill and draw from.']),
  ] },
  { date: '2026-12-16', items: [
    n('23:19', 'Ben', OPUS_5_5, ['Züge, Drohnen und Lkw', 'Stationen in Fabriken setzen und im Gesamtplan mit Routen verbinden.'],
      ['Trains, drones and trucks', 'Place stations in factories and connect them with routes in the global plan.']),
    n('22:05', 'Ben', OPUS_5_5, ['Produktionslinien verwalten', 'Linien selbst anlegen und Gebäude zuordnen.'],
      ['Manage production lines', 'Create lines yourself and assign buildings to them.']),
    n('20:07', 'Ben', OPUS_5_5, ['Industrieller Lagercontainer', 'Mit zwei Eingängen und zwei Ausgängen, wie im Spiel.'],
      ['Industrial Storage Container', 'With two inputs and two outputs, as in the game.']),
  ] },
  { date: '2026-12-15', items: [
    n('17:42', 'Ben', OPUS_5_5, ['Status je Fabrik', 'Aufgebaut, In Aufbau oder Konzept. Summen zählen nur, was aufgebaut ist.'],
      ['Factory status', 'Built, under construction or concept. Totals only count what is built.']),
    n('17:29', 'Ben', OPUS_5_5, ['Bereiche drehen', 'Mehrere ausgewählte Gebäude mit R gemeinsam drehen.'],
      ['Rotate areas', 'Rotate several selected buildings together with R.']),
  ] },
  { date: '2026-12-14', items: [
    n('22:36', 'Ben', OPUS_5_5, ['Strom planen', 'Strom als Ziel angeben, und der Planer baut Generatoren mit Brennstoff und Wasser.'],
      ['Plan power', 'Set power as the target and the planner builds generators with fuel and water.']),
    n('17:22', 'Ben', OPUS_5_5, ['Gesamtplan', 'Alle Fabriken auf einen Blick, mit Lieferungen untereinander.'],
      ['Global plan', 'All factories at a glance, with deliveries between them.']),
    n('15:09', 'Ben', OPUS_5_5, ['Der Planer ist da', 'Fabriken maßstäblich planen, automatisch berechnen lassen und live zusammen bearbeiten.'],
      ['The planner is here', 'Plan factories to scale, have them calculated automatically and edit them together live.']),
  ] },
];

/** Stand der Seite. Ändert sich mit jedem neuen Eintrag, nicht beim Ausbessern alter Texte. */
export const newsVersion = (news = NEWS) => `${news[0].date}#${news[0].items.length}`;

const KEY = 'sp.news';
/**
 * Gibt es Einträge seit dem letzten Besuch der Seite? Wer zum ersten Mal hier ist, kennt den alten Stand nicht:
 * Für ihn beginnt die Zählung heute.
 */
export function hasUnreadNews(store: Storage): boolean {
  const seen = store.getItem(KEY);
  if (seen) return seen !== newsVersion();
  for (let i = 0; i < store.length; i++) if (/^(sp\.|sb-)/.test(store.key(i)!)) return true;
  markNewsRead(store);
  return false;
}
export function markNewsRead(store: Storage) {
  try { store.setItem(KEY, newsVersion()); } catch { /* Speicher voll: Der Punkt kommt beim nächsten Mal wieder */ }
}
