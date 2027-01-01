import { ITEMS, BUILDINGS, buildingUnlocked, type Milestones } from './data';
import type { NodeEntity, RouteEntity, VehicleKind } from '../model/types';
import type { Rates } from './sim';

/**
 * Transport zwischen Fabriken: Züge, Drohnen, Lkw.
 * Spielwerte (1.0–1.2): Güterwagen 32 Plätze bzw. 1.600 m³, Drohne 9 Plätze, Lkw 48, Schlepper 25,
 * Explorer 24, Tanklaster 3.200 m³. Frachtplattform: 2 Band-Eingänge, 2 Band-Ausgänge.
 */
export const TRAIN_STATION = 'Desc_TrainStation_C';
export const FREIGHT_PLATFORM = 'Desc_TrainDockingStation_C';
export const FLUID_PLATFORM = 'Desc_TrainDockingStationLiquid_C';
export const EMPTY_PLATFORM = 'Desc_TrainPlatformEmpty_C';
export const DRONE_PORT = 'Desc_DroneStation_C';
export const TRUCK_STATION = 'Desc_TruckStation_C';
export const FLUID_TRUCK_STATION = 'Desc_FluidTruckStation_C';

export const CAR_SLOTS = 32;
export const CAR_FLUID = 1600;

export interface VehicleDef {
  /** Stationsgebäude, an dem das Fahrzeug hält */
  station: string;
  /** Plätze (Stapel) bzw. m³ pro Fahrzeug – beim Zug pro Wagen */
  slots: number;
  fluid: number;
  icon: string;
  /** Spiel-Symbol des Fahrzeugs */
  img: string;
  de: string;
  en: string;
}

export const VEHICLES: Record<VehicleKind, VehicleDef> = {
  train: { img: 'Desc_Locomotive_C', station: TRAIN_STATION, slots: CAR_SLOTS, fluid: CAR_FLUID, icon: '🚂', de: 'Zug', en: 'Train' },
  drone: { img: 'Desc_DroneTransport_C', station: DRONE_PORT, slots: 9, fluid: 0, icon: '🛸', de: 'Drohne', en: 'Drone' },
  truck: { img: 'Desc_Truck_C', station: TRUCK_STATION, slots: 48, fluid: 0, icon: '🚚', de: 'Lkw', en: 'Truck' },
  tractor: { img: 'Desc_Tractor_C', station: TRUCK_STATION, slots: 25, fluid: 0, icon: '🚜', de: 'Schlepper', en: 'Tractor' },
  explorer: { img: 'Desc_Explorer_C', station: TRUCK_STATION, slots: 24, fluid: 0, icon: '🚙', de: 'Explorer', en: 'Explorer' },
  fluidtruck: { img: 'Desc_Truck_C', station: FLUID_TRUCK_STATION, slots: 0, fluid: 3200, icon: '🛢', de: 'Tanklaster', en: 'Fluid truck' },
};
export const VEHICLE_KINDS = Object.keys(VEHICLES) as VehicleKind[];

/** Fahrzeug nutzbar: Station freigeschaltet und, wo nötig, der eigene Meilenstein erledigt */
export const vehicleUnlocked = (v: VehicleKind, ms: Milestones) => buildingUnlocked(VEHICLES[v].station, ms) && (v !== 'truck' || ms.has(TRUCK_MILESTONE));
/** „Logistik Mk.4“ (die Lkw-Station kommt schon mit dem Schlepper) */
export const TRUCK_MILESTONE = 'Schematic_6-1_C';

export const isStation = (n: NodeEntity) => n.kind === 'station';
/** Halt-fähige Station (Bahnhof, Drohnenlandeplatz, Lkw-/Tanklaster-Station) */
export const isStopStation = (n: NodeEntity) =>
  n.kind === 'station' && (n.building === TRAIN_STATION || n.building === DRONE_PORT || n.building === TRUCK_STATION || n.building === FLUID_TRUCK_STATION);
export const isPlatform = (n: NodeEntity) => n.kind === 'station' && (n.building === FREIGHT_PLATFORM || n.building === FLUID_PLATFORM);
/** Station, deren Modus (Beladen/Entladen) wählbar ist */
export const hasMode = (n: NodeEntity) => isPlatform(n) || n.building === TRUCK_STATION || n.building === FLUID_TRUCK_STATION;
export const modeOf = (n: NodeEntity): 'load' | 'unload' => n.mode || 'load';

/** Fahrzeuge, die an dieser Station halten können */
export function vehiclesFor(building: string): VehicleKind[] {
  return VEHICLE_KINDS.filter((v) => VEHICLES[v].station === building);
}

/** Stapelgröße eines Items (Flüssigkeiten: m³ zählen direkt) */
export const stackOf = (item: string) => ITEMS[item]?.st || 100;
export const isLiquid = (item: string) => !!ITEMS[item]?.liq;

/** Kapazität pro Rundfahrt einer Route: Stapel (fest) und m³ (flüssig), alle Fahrzeuge zusammen */
export function tripCapacity(r: RouteEntity): { slots: number; fluid: number } {
  const v = VEHICLES[r.vehicle];
  const count = Math.max(0, r.count || 0);
  if (r.vehicle === 'train') return { slots: count * Math.max(0, r.cars ?? 1) * v.slots, fluid: count * Math.max(0, r.fluidCars ?? 0) * v.fluid };
  return { slots: count * v.slots, fluid: count * v.fluid };
}

/**
 * Strom je Elektrolok in MW (Wiki, 1.2): im Stand mindestens 25, beim Anfahren und bergauf bis 110. Gezählt wird der
 * Höchstwert, denn daran scheitert im Spiel die Sicherung.
 */
export const LOCO_POWER = { min: 25, max: 110 };
/** Strombedarf einer Route; nur Züge hängen am Netz, und erst ab zwei Halten fährt etwas */
export function routePower(r: RouteEntity): { min: number; max: number } {
  const n = r.vehicle === 'train' && r.stops.length > 1 ? Math.max(0, r.count || 0) * Math.max(1, r.locos ?? 1) : 0;
  return { min: n * LOCO_POWER.min, max: n * LOCO_POWER.max };
}

/** Kapazität pro Minute (Stapel/min, m³/min) */
export function routeCapacity(r: RouteEntity): { slots: number; fluid: number } {
  const c = tripCapacity(r);
  const per = r.roundTrip > 0 ? 60 / r.roundTrip : 0;
  return { slots: c.slots * per, fluid: c.fluid * per };
}

/** Ladung in Stapeln (fest) bzw. m³ (flüssig) */
export function loadUnits(rates: Rates): { slots: number; fluid: number } {
  let slots = 0, fluid = 0;
  for (const it in rates) { if (isLiquid(it)) fluid += rates[it]; else slots += rates[it] / stackOf(it); }
  return { slots, fluid };
}

/** Rundfahrtzeit hübsch: 3:20 min */
export function fmtTrip(sec: number) {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export function parseTrip(v: string): number {
  const m = v.trim().match(/^(\d+)(?::(\d{1,2}))?$/);
  if (!m) return NaN;
  return m[2] !== undefined ? +m[1] * 60 + +m[2] : +m[1];
}

/* ───────────── Andocken: Bahnhof und Plattformen wie im Spiel ─────────────
 * Im Spiel hängen Plattformen direkt hintereinander am Bahnhof, das Gleis läuft durch.
 * Hier gilt dasselbe: gleiche Drehung, gleiche Höhe, entlang des Gleises (lokale x-Achse)
 * genau aneinander. Ein Zughalt = Bahnhof + alle Plattformen, die über eine Kette daran hängen.
 */
const TRAIN_PARTS = new Set([TRAIN_STATION, FREIGHT_PLATFORM, FLUID_PLATFORM, EMPTY_PLATFORM]);
export const isTrainPart = (n: NodeEntity) => n.kind === 'station' && TRAIN_PARTS.has(n.building || '');

const rot4 = (n: NodeEntity) => { const r = n.rot ?? 0; return r === 90 ? 1 : ((r % 4) + 4) % 4; };
/** Länge entlang des Gleises (lokal x) und Richtung des Gleises in Weltkoordinaten */
function trackAxis(n: NodeEntity): { len: number; dx: number; dy: number; cx: number; cy: number } {
  const b = BUILDINGS[n.building || ''];
  const l = b?.l || 16, w = b?.w || 34;
  const r = rot4(n);
  let dx = 1, dy = 0;
  for (let k = 0; k < r; k++) [dx, dy] = [-dy, dx];
  const [fx, fy] = r % 2 ? [w, l] : [l, w];
  return { len: l, dx, dy, cx: n.x + fx / 2, cy: n.y + fy / 2 };
}

const DOCK_TOL = 0.6;

/** Liegt b direkt vor (+1) oder hinter (-1) a am selben Gleis? 0 = nicht angedockt */
export function dockSide(a: NodeEntity, b: NodeEntity): -1 | 0 | 1 {
  if (rot4(a) !== rot4(b) || Math.abs((a.h || 0) - (b.h || 0)) > 0.5) return 0;
  const A = trackAxis(a), B = trackAxis(b);
  const d = (A.len + B.len) / 2;
  const ex = B.cx - A.cx, ey = B.cy - A.cy;
  if (Math.abs(ex - A.dx * d) < DOCK_TOL && Math.abs(ey - A.dy * d) < DOCK_TOL) return 1;
  if (Math.abs(ex + A.dx * d) < DOCK_TOL && Math.abs(ey + A.dy * d) < DOCK_TOL) return -1;
  return 0;
}

export interface TrainDock {
  /** Bahnhof, an dem die Plattform (über die Kette) hängt */
  station: string;
  /** 1 = direkt am Bahnhof, 2 = dahinter … */
  idx: number;
}

export interface TrainHalt {
  station: NodeEntity;
  /** angedockte Plattformen, nach Abstand zum Bahnhof */
  platforms: NodeEntity[];
}

/**
 * Welche Plattform hängt an welchem Bahnhof? Eine Plattform zwischen zwei Bahnhöfen gehört zum näheren
 * (bei Gleichstand zum ersten). Leere Plattformen verlängern die Kette, laden aber nichts.
 */
export function computeDocks(nodes: Iterable<NodeEntity>): { docks: Map<string, TrainDock>; halts: Map<string, TrainHalt> } {
  const parts = [...nodes].filter(isTrainPart);
  const docks = new Map<string, TrainDock>();
  const halts = new Map<string, TrainHalt>();
  if (!parts.length) return { docks, halts };
  // Nachbarn über ein Raster der Mittelpunkte finden (schnell auch bei vielen Plattformen)
  const key = (x: number, y: number) => `${Math.round(x / 4)}|${Math.round(y / 4)}`;
  const grid = new Map<string, NodeEntity[]>();
  for (const p of parts) { const a = trackAxis(p); const k = key(a.cx, a.cy); (grid.get(k) || grid.set(k, []).get(k)!).push(p); }
  const neighbours = (p: NodeEntity) => {
    const a = trackAxis(p), out: NodeEntity[] = [];
    for (const s of [1, -1]) {
      const x = a.cx + a.dx * a.len * s, y = a.cy + a.dy * a.len * s;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const cell = grid.get(`${Math.round(x / 4) + i}|${Math.round(y / 4) + j}`);
        if (cell) for (const q of cell) if (q !== p && !out.includes(q) && dockSide(p, q)) out.push(q);
      }
    }
    return out;
  };
  const stations = parts.filter((p) => p.building === TRAIN_STATION);
  // Breitensuche von allen Bahnhöfen gleichzeitig: jede Plattform bekommt den nächsten Bahnhof
  let front: { n: NodeEntity; st: string }[] = stations.map((s) => ({ n: s, st: s.id }));
  for (const s of stations) halts.set(s.id, { station: s, platforms: [] });
  const seen = new Set(stations.map((s) => s.id));
  for (let depth = 1; front.length; depth++) {
    const next: typeof front = [];
    for (const { n, st } of front) for (const q of neighbours(n)) {
      if (seen.has(q.id) || q.building === TRAIN_STATION) continue;
      seen.add(q.id);
      docks.set(q.id, { station: st, idx: depth });
      halts.get(st)!.platforms.push(q);
      next.push({ n: q, st });
    }
    front = next;
  }
  return { docks, halts };
}

/** Andock-Stellen (oben links) für ein Bauteil `n` an allen anderen Zughalt-Teilen */
export function dockSnap(n: NodeEntity, others: Iterable<NodeEntity>, maxDist = 8): { x: number; y: number } | null {
  if (!isTrainPart(n)) return null;
  const me = trackAxis(n);
  const list = [...others].filter((o) => o.id !== n.id && isTrainPart(o));
  // belegte Stellen überspringen
  const taken = (cx: number, cy: number) => list.some((o) => { const q = trackAxis(o); return Math.abs(q.cx - cx) < DOCK_TOL && Math.abs(q.cy - cy) < DOCK_TOL; });
  let best: { x: number; y: number; d: number } | null = null;
  for (const o of list) {
    if (o.id === n.id || !isTrainPart(o) || rot4(o) !== rot4(n) || Math.abs((o.h || 0) - (n.h || 0)) > 0.5) continue;
    const A = trackAxis(o);
    const d = (A.len + me.len) / 2;
    for (const s of [1, -1]) {
      const cx = A.cx + A.dx * d * s, cy = A.cy + A.dy * d * s;
      const dist = Math.hypot(cx - me.cx, cy - me.cy);
      if (dist > maxDist || taken(cx, cy)) continue;
      if (dist <= maxDist && (!best || dist < best.d)) best = { x: n.x + (cx - me.cx), y: n.y + (cy - me.cy), d: dist };
    }
  }
  return best && best.d > 1e-6 ? { x: best.x, y: best.y } : best ? { x: n.x, y: n.y } : null;
}
