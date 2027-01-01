# Satisfactory Planer

Kollaborativer Fabrikplaner für **Satisfactory 1.x** im Browser.

- **Automatische Planung:** Ziel-Items pro Minute angeben → optimale Produktionskette (lineare Optimierung) mit freigeschalteten Alternativrezepten, wahlweise auf wenig Rohstoffe, Strom oder Gebäude optimiert, Taktrate bis 250 % (Power Shards).
- **Platzsparend planen (optional):** Breite, Länge (in Fundamenten) und höchstens erlaubte Etagen vorgeben; der Planer packt die Gebäude hinein oder sagt, wie viel Platz fehlt. Miner, Anlieferungen und Ausgänge stehen neben der Fläche.
- **Sortieren:** Intelligenter und Programmierbarer Splitter mit Regeln je Ausgang (Item, Beliebig, Nicht definiert, Überlauf), Prioritätsfusion mit Priorität je Eingang.
- **Rezepte selbst wählen:** Im Ergebnis der automatischen Planung lässt sich je Produkt ein anderes freigeschaltetes Rezept wählen (z. B. Standard statt Alternative); der Plan wird sofort neu berechnet.
- **Beste Fabrik aus Vorkommen:** Rohstoff, Reinheit und Anzahl der Vorkommen angeben → größte mögliche Menge eines Produkts, oder Vorschläge, welche Produkte sich lohnen (nach AWESOME-Punkten). Jedes Vorkommen bekommt genau einen Miner.
- **Interaktiver Editor:** Maschinen-Gruppen frei verschieben, verbinden, Anzahl/Taktrate/Somersloops/Rezept ändern. Flüsse, Engpässe, Überschüsse, Band-/Rohrstufe und Strom werden live neu berechnet.
- **Maßstabsgetreu:** 1 m Raster, Fundamentlinien alle 8 m, Gebäude in echter Grundfläche (Werte aus den Spieldaten).
- **Simulieren:** Ablauf ab leerer Fabrik abspielen (Pause, Neustart, 1× bis 60×). Teile wandern einzeln über die Bänder, Rohre und Maschinenpuffer füllen sich, und was nicht abgenommen wird, staut sich bis zum Miner zurück.
- **Dimensionales Depot:** Hochlader mit Tempo und Platz nach M.A.M.-Forschung (15–240/min, 1–5 Stapel je Item); beim Simulieren läuft das Depot voll und staut.
- **Produktionslinien:** Maschinen als Linie markieren; die Übersicht zeigt alle Linien aller Fabriken mit Ein-/Ausgängen, Strom, Gebäuden und Status.
- **Übersicht:** Startseite mit je einer Kachel für Strom, Probleme, Fabriken, Linien, Items und Gebäude. Ein Klick öffnet den Bereich mit Suche und Filter, Einzelheiten klappen je Zeile auf.
- **Bauen:** Je Fabrik Materialliste und Checkliste zum Abhaken, was im Spiel schon steht. Bänder und Rohre sind nach ihrer Länge geschätzt; Fundamente, Kabel und Schienen sind nicht enthalten.
- **Freischaltungen (am Handy „Rezepte“):** Unterseiten für Weltraumlift, Meilensteine, M.A.M.-Forschung und Alternativrezepte. Phasen und Meilensteine zeigen Liefermenge, freie Produktion und Restdauer; was fehlt, geht mit einem Klick an die automatische Planung. Der Planer benutzt nur, was abgehakt ist, auf den einzelnen Meilenstein genau.
- **Eigene Vorlagen:** Auswahl als Vorlage speichern und in jeder Fabrik der Welt wieder einsetzen.
- **Sicheres Speichern:** Nicht gespeicherte Änderungen werden nach einer Störung nachgesendet. Automatische Sicherungen liegen im jeweiligen Browser und lassen sich unter **Welt & Team** zurückholen.
- **Änderungsverlauf:** Wer hat wann was geändert? Je Gebäude, Band, Linie, Route und Fabrik unten in den Details, für die ganze Welt unter **Welt & Team**. Änderungen, die innerhalb weniger Minuten in derselben Fabrik passieren, stehen in einem Eintrag.
- **Neuigkeiten:** Seite `#neuigkeiten` mit den Änderungen an der Website, verlinkt unter **Welt & Team** und auf dem Startbildschirm. Ein Punkt meldet neue Einträge. Gepflegt wird sie in `src/news.ts`.
- **Live-Zusammenarbeit:** Änderungen, Mauszeiger und Verschieben sind sofort bei allen sichtbar. Rollen Besitzer / Bearbeiter / Betrachter, Einladung per Code.
- **Performance:** eigener Canvas-Renderer mit Sichtbereich-Culling und Detailstufen; getestet mit ~3.600 Gruppen / 134.000 Maschinen in einer Fabrik (< 10 ms pro Frame).
- Deutsch und Englisch.

## Lokal starten

```bash
npm install
npm run dev
```

Ohne Supabase-Konfiguration läuft die App im **lokalen Modus** (Speicherung im Browser, Live-Sync zwischen Tabs).

## Online mit Supabase (Login, Rollen, Live-Zusammenarbeit)

1. Kostenloses Projekt auf https://supabase.com anlegen.
2. Im Dashboard **SQL Editor** → Inhalt von `supabase/schema.sql` einfügen → **Run**.
3. **Project Settings → API**: `Project URL` und `anon public` Key kopieren.
4. `.env.example` nach `.env` kopieren und die beiden Werte eintragen (lokal) bzw. beim Hosting als Umgebungsvariablen setzen.
5. Optional: unter **Authentication → URL Configuration** die Website-URL des Hostings eintragen (für Bestätigungsmails und „Passwort vergessen“).
6. Für andere Nutzer einen eigenen Mailversand eintragen ([Anleitung](https://supabase.com/docs/guides/auth/auth-smtp)). Der eingebaute Versand von Supabase ist nur zum Testen gedacht und stellt nur an Adressen des Projektteams zu.

Sicherheit: Der `anon`-Key ist öffentlich vorgesehen. Zugriff auf Welten haben nur Mitglieder (Row Level Security); Betrachter können nur lesen.

## Hosting (Vercel)

1. Auf https://vercel.com mit GitHub anmelden → **Add New → Project** → dieses Repo importieren.
2. Framework wird als *Vite* erkannt. Unter **Environment Variables** `VITE_SUPABASE_URL` und `VITE_SUPABASE_ANON_KEY` setzen → **Deploy**.

## Spieldaten aktualisieren

`src/data/gamedata.json` wird aus öffentlichen Datenquellen erzeugt (Quellen siehe Kopf von `scripts/build_data.py`):

```bash
python3 scripts/build_data.py data1.0.json item_display_names_de.json src/data/gamedata.json
```

## Bedienung

| Aktion | Eingabe |
|---|---|
| Ansicht verschieben | Ziehen auf leerer Fläche, Rechte/Mittlere Maustaste, Leertaste + Ziehen |
| Zoomen | Mausrad |
| Auswahl | Klick, Shift+Klick, Shift+Ziehen, Strg+A |
| Mehrere Gebäude bearbeiten | Gleiche Gebäude auswählen und rechts im Inspektor ändern (Rezept, Takt, Splitter-Regeln …). Bei gemischter Auswahl steht dort eine Zeile je Gebäudeart |
| Verbinden | Punkt rechts am Gebäude auf ein anderes Gebäude ziehen |
| Ventil einsetzen | Ventil in der Palette wählen und auf ein Rohr klicken, Durchfluss rechts im Inspektor einstellen |
| Menü | Rechtsklick / Doppelklick auf leere Fläche |
| Duplizieren / Drehen / Löschen | Strg+D / R / Entf |
| Gerade Bänder | Gebäude rasten beim Setzen und Verschieben gegenüber passenden Anschlüssen ein (grüne Linie). Vorhandene Knicke: auswählen und G |
| Vorlage | Gebäude auswählen → **Als Vorlage speichern**, danach in der Palette unter **Vorlagen** wählen und in den Plan klicken (R dreht) |
| Abhaken, was steht | Auswahl → **Steht schon im Spiel**, oder Übersicht → **Bauen** |
| Rückgängig / Wiederholen | Strg+Z / Strg+Y |
| Ansicht anpassen | F |
| Fabriken sortieren | Fabrik in der Liste links gedrückt halten und an die gewünschte Stelle ziehen (Esc bricht ab) |

### Strecken: Gleise, Signale und fahrende Züge

Der Reiter **Strecken** zeigt alle Bahnhöfe aus den Fabriken in echten Metern, wahlweise auf dem Raster oder auf der Spielkarte.

- **Strecke planen** verbindet die Bahnhöfe automatisch: als *Ring* durch alle Halte oder *je Route* auf kürzestem Weg. Ohne Zugrouten werden alle Bahnhöfe verbunden.
- **Signale setzen** plant Block- und Pfadsignale auf der vorhandenen Strecke, auch auf selbst gezeichneten Gleisen. Blocksignale (rund) teilen die Strecke, Pfadsignale (Raute) sichern Weichen und Kreuzungen.
- **Von Hand**: Werkzeuge für Gleis, Blocksignal, Pfadsignal und Entfernen. Fabriken lassen sich ziehen und mit `R` drehen oder über Koordinaten setzen (Spielkoordinate geteilt durch 100).
- **Züge und Güter**: Was die Frachtplattformen laden, fährt mit. Weitere Güter trägt man je Route von Hand ein.
- **Simulieren** lässt die Züge fahren (1× bis 60×), mit Halten, Signalen, Ladung und Warnung bei Zusammenstoß oder gegenseitiger Blockade.

Vereinfacht: Die Strecke ist eben (keine Steigungen, Kreuzungen auf gleicher Höhe), und die Lok fährt immer vorwärts. Der Rechenkern liegt in `src/game/rail/`.

### Handy und Tablet

Auf schmalen Bildschirmen (und Handys quer) erscheint die mobile Ansicht: Reiter unten, Listen, Palette und Inspektor als Blatt über dem Plan.

Im Reiter Strecken stehen die Werkzeuge unten. Gleis bauen: Punkte nacheinander antippen, dann **Fertig**. Eine Fabrik erst antippen, dann ziehen. **Planen** öffnet automatische Planung, Gleisnetz sowie Züge und Güter.

| Aktion | Finger |
|---|---|
| Ansicht verschieben / zoomen | Ein Finger ziehen / zwei Finger |
| Auswählen | Gebäude oder Band antippen |
| Verschieben | Ausgewähltes Gebäude ziehen |
| Verbinden | Gebäude auswählen, Anschluss antippen, Ziel antippen (oder vom Anschluss zum Ziel ziehen) |
| Mehrere auswählen | „Mehrere“: antippen oder Bereich ziehen |
| Menü | Lange drücken |
| Heranzoomen / Fabrik öffnen (Gesamtplan) | Doppelt tippen |

Nicht verbundene Eingänge gelten als „von außen versorgt“ und erscheinen in der Übersicht als Eingänge der Linie.

## Tests

```bash
npm test
```
