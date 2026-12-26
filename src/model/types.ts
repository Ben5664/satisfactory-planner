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
}

/**
 * Regel eines Ausgangs am Intelligenten Splitter (wie im Spiel): any = Beliebig (verteilt wie ein normaler
 * Splitter), overflow = Überlauf (bekommt nur, was die anderen Ausgänge nicht abnehmen), none = Nichts.
 */
export type SplitRule = 'any' | 'overflow' | 'none';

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
  label?: string;
  /** Station/Plattform: beladen oder entladen (Drohnenlandeplatz macht beides) */
  mode?: 'load' | 'unload';
  /** Frachtplattform: gehört zu diesem Bahnhof (Knoten-ID in derselben Fabrik) */
  station?: string;
  /** Intelligenter Splitter: Regel je Ausgang [vorne, links, rechts]; fehlt = Beliebig */
  rules?: SplitRule[];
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
}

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

export type Entity = FactoryEntity | NodeEntity | EdgeEntity | LineEntity | SettingsEntity | FactoryLinkEntity | RouteEntity;
export type EntityType = Entity['type'];

export type Op = { t: 'put'; e: Entity } | { t: 'del'; id: string; v: number };

export const SETTINGS_ID = 'settings';

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, '').slice(0, 16);
