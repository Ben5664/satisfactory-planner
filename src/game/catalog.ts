import { BUILDINGS, buildingName, getLang } from './data';
import type { NodeKind } from '../model/types';
import type { PlaceSpec } from '../state/ui';

export type Category = 'extraction' | 'production' | 'logistics' | 'transport' | 'power' | 'io';

export interface CatalogEntry {
  key: string;
  category: Category;
  spec: Omit<PlaceSpec, 'rot'>;
  /** Freischaltstufe */
  u: number;
  label(): string;
  icon: string;
}

const b = (key: string, category: Category, kind: NodeKind, building: string, extra: Partial<PlaceSpec> = {}, icon = ''): CatalogEntry => ({
  key, category, spec: { kind, building, ...extra }, u: BUILDINGS[building]?.u ?? 0, label: () => buildingName(building), icon,
});

const L = (de: string, en: string) => () => (getLang() === 'de' ? de : en);

export const CATALOG: CatalogEntry[] = [
  b('miner1', 'extraction', 'extractor', 'Desc_MinerMk1_C', { item: 'Desc_OreIron_C' }, '⛏'),
  b('miner2', 'extraction', 'extractor', 'Desc_MinerMk2_C', { item: 'Desc_OreIron_C' }, '⛏'),
  b('miner3', 'extraction', 'extractor', 'Desc_MinerMk3_C', { item: 'Desc_OreIron_C' }, '⛏'),
  b('water', 'extraction', 'extractor', 'Desc_WaterPump_C', { item: 'Desc_Water_C' }, '💧'),
  b('oil', 'extraction', 'extractor', 'Desc_OilPump_C', { item: 'Desc_LiquidOil_C' }, '🛢'),
  b('press', 'extraction', 'pressurizer', 'Desc_FrackingSmasher_C', {}, '◎'),
  b('well', 'extraction', 'extractor', 'Desc_FrackingExtractor_C', { item: 'Desc_LiquidOil_C' }, '◉'),

  b('smelter', 'production', 'machine', 'Desc_SmelterMk1_C', {}, '▣'),
  b('foundry', 'production', 'machine', 'Desc_FoundryMk1_C', {}, '▣'),
  b('constructor', 'production', 'machine', 'Desc_ConstructorMk1_C', {}, '▣'),
  b('assembler', 'production', 'machine', 'Desc_AssemblerMk1_C', {}, '▣'),
  b('manufacturer', 'production', 'machine', 'Desc_ManufacturerMk1_C', {}, '▣'),
  b('refinery', 'production', 'machine', 'Desc_OilRefinery_C', {}, '▣'),
  b('packager', 'production', 'machine', 'Desc_Packager_C', {}, '▣'),
  b('blender', 'production', 'machine', 'Desc_Blender_C', {}, '▣'),
  b('accel', 'production', 'machine', 'Desc_HadronCollider_C', {}, '▣'),
  b('converter', 'production', 'machine', 'Desc_Converter_C', {}, '▣'),
  b('encoder', 'production', 'machine', 'Desc_QuantumEncoder_C', {}, '▣'),

  b('splitter', 'logistics', 'splitter', 'Desc_ConveyorAttachmentSplitter_C', {}, '⑂'),
  b('smartsplit', 'logistics', 'splitter', 'Desc_ConveyorAttachmentSplitterSmart_C', {}, '⑂'),
  b('progsplit', 'logistics', 'splitter', 'Desc_ConveyorAttachmentSplitterProgrammable_C', {}, '⑂'),
  b('merger', 'logistics', 'merger', 'Desc_ConveyorAttachmentMerger_C', {}, '⑃'),
  b('priomerge', 'logistics', 'merger', 'Desc_ConveyorAttachmentMergerPriority_C', {}, '⑃'),
  b('pjunc', 'logistics', 'pjunc', 'Desc_PipelineJunction_Cross_C', {}, '✚'),
  b('pjunct', 'logistics', 'pjunc', 'Desc_PipelineJunction_T_C', {}, '┳'),
  b('valve', 'logistics', 'valve', 'Desc_Valve_C', {}, '⋈'),
  b('storage', 'logistics', 'storage', 'Desc_StorageContainerMk1_C', {}, '▤'),
  b('storage2', 'logistics', 'storage', 'Desc_StorageContainerMk2_C', {}, '▦'),
  b('tank', 'logistics', 'tank', 'Desc_PipeStorageTank_C', {}, '◍'),
  b('depot', 'logistics', 'depot', 'Desc_CentralStorage_C', {}, '⇪'),
  b('awesome', 'logistics', 'awesome', 'Desc_ResourceSink_C', {}, '♻'),

  b('trainstation', 'transport', 'station', 'Desc_TrainStation_C', {}, '🚉'),
  b('freight', 'transport', 'station', 'Desc_TrainDockingStation_C', { mode: 'load' }, '▭'),
  b('freightfluid', 'transport', 'station', 'Desc_TrainDockingStationLiquid_C', { mode: 'load' }, '▭'),
  b('emptyplatform', 'transport', 'station', 'Desc_TrainPlatformEmpty_C', {}, '▭'),
  b('drone', 'transport', 'station', 'Desc_DroneStation_C', {}, '🛸'),
  b('truck', 'transport', 'station', 'Desc_TruckStation_C', { mode: 'load' }, '🚚'),
  b('fluidtruck', 'transport', 'station', 'Desc_FluidTruckStation_C', { mode: 'load' }, '🛢'),

  b('biomass', 'power', 'generator', 'Desc_GeneratorBiomass_Automated_C', { item: 'Desc_Biofuel_C' }, '⚡'),
  b('coal', 'power', 'generator', 'Desc_GeneratorCoal_C', { item: 'Desc_Coal_C' }, '⚡'),
  b('fuel', 'power', 'generator', 'Desc_GeneratorFuel_C', { item: 'Desc_LiquidFuel_C' }, '⚡'),
  b('nuclear', 'power', 'generator', 'Desc_GeneratorNuclear_C', { item: 'Desc_NuclearFuelRod_C' }, '⚡'),
  b('geo', 'power', 'generator', 'Desc_GeneratorGeoThermal_C', {}, '⚡'),

  { key: 'source', category: 'io', spec: { kind: 'source', label: 'input', rate: 60 }, u: 0, label: L('Zulieferung (aus anderer Fabrik)', 'Supply (from another factory)'), icon: '⇥' },
  { key: 'sink', category: 'io', spec: { kind: 'sink', label: 'target' }, u: 0, label: L('Ausgang (Lieferung)', 'Output (delivery)'), icon: '⇤' },
  { key: 'note', category: 'io', spec: { kind: 'note' }, u: 0, label: L('Notiz', 'Note'), icon: '✎' },
];

export const CATEGORIES: { id: Category; de: string; en: string }[] = [
  { id: 'extraction', de: 'Gewinnung', en: 'Extraction' },
  { id: 'production', de: 'Produktion', en: 'Production' },
  { id: 'logistics', de: 'Logistik', en: 'Logistics' },
  { id: 'transport', de: 'Transport (Bahn, Drohne, Lkw)', en: 'Transport (train, drone, truck)' },
  { id: 'power', de: 'Energie', en: 'Power' },
  { id: 'io', de: 'Ein-/Ausgänge', en: 'Inputs/outputs' },
];
