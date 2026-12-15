import type { Purity } from '../game/data';

interface Base { id: string; v: number; by?: string }

/** Stand der Umsetzung im Spiel: aufgebaut, gerade im Aufbau oder reiner Plan */
export type FactoryStatus = 'built' | 'building' | 'concept';

export interface FactoryEntity extends Base {
  type: 'factory';
  name: string;
  notes?: string;
  status?: FactoryStatus;
  order?: number;
  /** Position des Kastens im Gesamtplan (Pixel bei Zoom 1) */
  gx?: number;
  gy?: number;
}

export type NodeKind =
  | 'machine' | 'extractor' | 'generator' | 'pressurizer'
  | 'splitter' | 'merger' | 'pjunc' | 'psplit' | 'pmerge' | 'storage' | 'tank' | 'awesome'
  | 'source' | 'sink' | 'note';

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

export interface SettingsEntity extends Base {
  type: 'settings';
  /** Freigeschaltete Alternativrezepte */
  alts: string[];
  /** Höchste freigeschaltete Meilensteinstufe (0–9) */
  tier?: number;
  /** Unverbundene Ausgänge stauen (wie im Spiel) */
  blockOut?: boolean;
  /** Unverbundene Eingänge gelten als von außen versorgt */
  extIn?: boolean;
  worldName?: string;
}

export type Entity = FactoryEntity | NodeEntity | EdgeEntity | LineEntity | SettingsEntity | FactoryLinkEntity;
export type EntityType = Entity['type'];

export type Op = { t: 'put'; e: Entity } | { t: 'del'; id: string; v: number };

export const SETTINGS_ID = 'settings';

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, '').slice(0, 16);
