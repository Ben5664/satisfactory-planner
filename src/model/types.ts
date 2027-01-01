import type { Purity } from '../game/data';

interface Base { id: string; v: number; by?: string }

/** Stand der Umsetzung im Spiel: aufgebaut, gerade im Aufbau oder reiner Plan */
export type FactoryStatus = 'built' | 'building' | 'concept';

export interface FactoryEntity extends Base {
  type: 'factory';
  name: string;
  notes?: string;
  status?: FactoryStatus;
  /** Zentrallager: sammelt Waren aus Fabriken (Design siehe hubMode) */
  hub?: boolean;
  /** Design des Zentrallagers: Endlager (Waren bleiben liegen) oder Verteilungslager (gibt an Fabriken weiter). Fehlt = Verteilungslager. */
  hubMode?: 'store' | 'dist';
  order?: number;
  /** Position des Kastens im Gesamtplan (Pixel bei Zoom 1) */
  gx?: number;
  gy?: number;
  /** Lage im Streckenplan: Weltposition des Fabrik-Nullpunkts in Metern (x nach Osten, y nach Süden wie im Spiel) und Drehung in 90°-Schritten */
  mx?: number;
  my?: number;
  mr?: number;
}

/**
 * Regel eines Ausgangs am Intelligenten und Programmierbaren Splitter (wie im Spiel): any = Beliebig (verteilt wie ein
 * normaler Splitter), overflow = Überlauf (bekommt nur, was die anderen Ausgänge nicht abnehmen), none = Nichts,
 * rest = Beliebig nicht definiert (Items ohne eigene Regel), sonst die Kennung eines Items: nur dieses.
 */
export type SplitRule = 'any' | 'overflow' | 'none' | 'rest' | (string & {});

export type NodeKind =
  | 'machine' | 'extractor' | 'generator' | 'pressurizer'
  | 'splitter' | 'merger' | 'pjunc' | 'psplit' | 'pmerge' | 'valve' | 'storage' | 'tank' | 'awesome'
  | 'source' | 'sink' | 'note'
  /** Hochlader für das Dimensionale Depot */
  | 'depot'
  /** Bahnhof, Fracht-/Flüssigkeitsplattform, leere Plattform, Drohnenlandeplatz, Lkw-/Tanklaster-Station */
  | 'station';

export interface NodeEntity extends Base {
  type: 'node';
  factoryId: string;
  kind: NodeKind;
  /** Gebäude (Desc_..._C) */
  building?: string;
  /** Rezept bei Maschinen */
  recipe?: string;
  /** Rohstoff bei Extraktoren, Brennstoff bei Generatoren, Item bei Quellen/Senken */
  item?: string;
  /** Feste Rate bei Quelle/Senke (pro Minute). Bei Senke 0 = alles aufnehmen. */
  rate?: number;
  /** Veraltet (Gruppen aus Version 1): Anzahl gleicher Maschinen in diesem Knoten */
  count?: number;
  /** Taktrate 0.01 .. 2.5 */
  clock: number;
  /** Somersloops pro Maschine */
  sloops: number;
  purity?: Purity;
  /** Position oben links (der gedrehten Grundfläche) in Metern */
  x: number;
  y: number;
  /** Veraltet */
  cols?: number;
  /** Drehung in 90°-Schritten im Uhrzeigersinn (0..3); alte Daten: 90 */
  rot?: number;
  /** Höhe über dem Boden in Metern (Stockwerke, übereinander gestapelte Splitter) */
  h?: number;
  lineId?: string | null;
  /** Checkliste: steht schon im Spiel (ist die ganze Fabrik „Aufgebaut“, zählt das nicht mehr) */
  built?: boolean;
  label?: string;
  /** Station/Plattform: beladen oder entladen (Drohnenlandeplatz macht beides) */
  mode?: 'load' | 'unload';
  /** Frachtplattform: gehört zu diesem Bahnhof (Knoten-ID in derselben Fabrik) */
  station?: string;
  /** Intelligenter Splitter: Regel je Ausgang [vorne, links, rechts]; fehlt = Beliebig */
  rules?: (SplitRule | SplitRule[])[];
  /** Prioritätsfusion: Priorität je Eingang [hinten, links, rechts], 1 = niedrig, 2 = mittel, 3 = hoch (fehlt = niedrig) */
  prios?: number[];
  /** Ventil: höchster Durchfluss in m³/min (0 = zu … 600 = ganz offen); fehlt = ganz offen */
  limit?: number;
  /**
   * Ausgang: nimmt nur so viel auf, wie die verbundenen Fabriken im Gesamtplan abholen (Rest staut bzw.
   * geht über einen Überlauf z. B. zur AWESOME-Senke). Ohne Verbindung im Gesamtplan nimmt er alles.
   */
  pull?: boolean;
  /**
   * Zulieferung: nimmt alles, was die im Gesamtplan verbundenen Fabriken liefern (Bedarf = Angebot, nie
   * „zu wenig geliefert“). Ohne Verbindung kommt nichts an.
   */
  take?: boolean;
}

export interface EdgeEntity extends Base {
  type: 'edge';
  factoryId: string;
  from: string;
  to: string;
  /** Anschluss-Index am Start- und Zielgebäude */
  fp?: number;
  tp?: number;
  /** Band Mk.1–6 bzw. Rohr Mk.1–2 */
  tier?: number;
  /** Verschiebung des mittleren Abschnitts in Metern */
  mid?: number;
  /** Checkliste: steht schon im Spiel */
  built?: boolean;
  /** Veraltet */
  item?: string;
}

export interface LineEntity extends Base {
  type: 'line';
  factoryId: string;
  name: string;
  color: string;
  notes?: string;
}

/** Lieferung zwischen zwei Fabriken im Gesamtplan: Ausgang (Senke) von `from` → Zulieferung (Quelle) von `to`. */
export interface FactoryLinkEntity extends Base {
  type: 'flink';
  from: string;
  to: string;
  item: string;
}

/** Fahrzeugart einer Route */
export type VehicleKind = 'train' | 'drone' | 'truck' | 'tractor' | 'explorer' | 'fluidtruck';

/** Halt einer Route: Station (Bahnhof, Drohnenlandeplatz, Lkw-Station) in einer Fabrik */
export interface RouteStop {
  factoryId: string;
  node: string;
}

/**
 * Transportroute im Gesamtplan (Zug, Drohne, Lkw …) mit beliebig vielen Halten in Reihenfolge.
 * Was an einem Halt geladen/entladen wird, legen die Stationen in der Fabrik fest.
 */
export interface RouteEntity extends Base {
  type: 'route';
  name: string;
  vehicle: VehicleKind;
  /** Anzahl Fahrzeuge (Züge, Drohnen, Lkw) auf der Route */
  count: number;
  /** Zug: Güterwagen und Flüssigkeitswagen pro Zug, Loks pro Zug */
  cars?: number;
  fluidCars?: number;
  locos?: number;
  /** Zug: Wagen k wird nur an Plattform k be- und entladen (wie im Spiel). Fehlt = ganzer Zug ist ein Laderaum. */
  fixedCars?: boolean;
  /** Rundfahrtzeit in Sekunden (wie im Spiel im Fahrplan angezeigt) */
  roundTrip: number;
  stops: RouteStop[];
  color: string;
  notes?: string;
  /** Zug: im Streckenplan von Hand eingetragene Güter (zusätzlich zu dem, was die Plattformen der Fabriken liefern) */
  goods?: RouteGood[];
}

/** Gut einer Zugroute: wird an Halt `from` geladen und an Halt `to` entladen (Index in RouteEntity.stops) */
export interface RouteGood { item: string; rate: number; from: number; to: number }

/**
 * Gleisstoß im Streckenplan mit Richtung `a` (Bogenmaß). Gleise hängen vorne (Seite +1, in Richtung a) oder hinten
 * (Seite -1) daran; mehrere auf derselben Seite sind eine Weiche. `cut`: nur für ein Signal eingefügt.
 */
export interface RailJointEntity extends Base { type: 'rjoint'; x: number; y: number; a: number; cut?: boolean }

/**
 * Gleis zwischen zwei Enden. Ein Ende ist ein Gleisstoß (seine ID) oder ein Bahnhofsende (`s:<Bahnhof>:i` Einfahrt,
 * `s:<Bahnhof>:o` Ausfahrt). sa/sb = Seite des Stoßes, an der das Gleis hängt. Der Verlauf ergibt sich aus den Enden.
 */
export interface RailEntity extends Base { type: 'rail'; a: string; b: string; sa: 1 | -1; sb: 1 | -1 }

/** Signal an einem Gleisstoß; gilt für Züge, die in Richtung `dir` (1 = Richtung des Stoßes) darüberfahren */
export interface RailSignalEntity extends Base { type: 'rsignal'; at: string; dir: 1 | -1; kind: 'block' | 'path' }

export interface SettingsEntity extends Base {
  type: 'settings';
  /** Freigeschaltete Alternativrezepte */
  alts: string[];
  /** Höchste freigeschaltete Meilensteinstufe (0–9) */
  tier?: number;
  /** Erforschte Gebäude aus dem M.A.M. (z. B. Intelligenter Splitter); gilt zusätzlich zur Stufe */
  research?: string[];
  /** Unverbundene Ausgänge stauen (wie im Spiel) */
  blockOut?: boolean;
  /** Unverbundene Eingänge gelten als von außen versorgt */
  extIn?: boolean;
  worldName?: string;
}

/** Eigene Vorlage: Gebäude und Bänder zum Wiedereinsetzen in jeder Fabrik der Welt (links oben bei 0/0) */
export interface TemplateEntity extends Base { type: 'template'; name: string; icon?: string; nodes: NodeEntity[]; edges: EdgeEntity[] }

/** Fortschritt eines Ziels (Phase des Weltraumlifts oder Meilenstein, siehe game/goals.ts) */
export interface GoalEntity extends Base { type: 'goal'; goal: string; done?: boolean; /** schon abgegeben oder vorrätig, je Ware */ have?: Record<string, number> }

/** To-do an einer Fabrik: freier Text zum Abhaken, unabhängig vom Plan */
export interface TodoEntity extends Base { type: 'todo'; factoryId: string; text: string; done?: boolean; order: number }

export type Entity = FactoryEntity | NodeEntity | EdgeEntity | LineEntity | SettingsEntity | FactoryLinkEntity | RouteEntity
  | RailJointEntity | RailEntity | RailSignalEntity | TemplateEntity | GoalEntity | TodoEntity;
export type EntityType = Entity['type'];

export type Op = { t: 'put'; e: Entity } | { t: 'del'; id: string; v: number };

export const SETTINGS_ID = 'settings';

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, '').slice(0, 16);
