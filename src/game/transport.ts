import { ITEMS, BUILDINGS } from './data';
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

/** Freischaltstufe eines Fahrzeugs = die seiner Station */
export const vehicleTier = (v: VehicleKind) => BUILDINGS[VEHICLES[v].station]?.u ?? 0;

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
