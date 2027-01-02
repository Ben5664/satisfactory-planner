import { MAM_RECIPE, RECIPES, RESOURCES } from './data';

/** Alternativrezepte von Festplatten; die aus dem M.A.M. (z. B. Verdichtete Kohle) stehen bei der M.A.M.-Forschung */
export const ALT_IDS = Object.keys(RECIPES).filter((id) => RECIPES[id].alt && !MAM_RECIPE[id]);

/** Hauptprodukt eines Rezepts */
export const product = (id: string) => RECIPES[id].out[0][0];

/** Kategorien der Seite „Alternativrezepte“, grob nach Spielfortschritt. Zugeordnet wird nach dem Hauptprodukt, in dieser Reihenfolge stehen die Rezepte auch. */
const GROUPS: { id: string; de: string; en: string; items: string[] }[] = [
  { id: 'ingots', de: 'Barren und Aluminium', en: 'Ingots and aluminum', items: ['Desc_IronIngot_C', 'Desc_CopperIngot_C', 'Desc_SteelIngot_C', 'Desc_GoldIngot_C', 'Desc_AluminaSolution_C', 'Desc_AluminumScrap_C', 'Desc_AluminumIngot_C'] },
  { id: 'metal', de: 'Metallteile', en: 'Metal parts', items: ['Desc_IronPlate_C', 'Desc_IronRod_C', 'Desc_IronScrew_C', 'Desc_IronPlateReinforced_C', 'Desc_CopperSheet_C', 'Desc_SteelPlate_C', 'Desc_SteelPipe_C', 'Desc_SteelPlateReinforced_C', 'Desc_AluminumCasing_C', 'Desc_AluminumPlateReinforced_C'] },
  { id: 'minerals', de: 'Beton, Quarz und Minerale', en: 'Concrete, quartz and minerals', items: ['Desc_Cement_C', 'Desc_QuartzCrystal_C', 'Desc_Silica_C', 'Desc_Coal_C', 'Desc_Gunpowder_C', 'Desc_Diamond_C', 'Desc_DarkMatter_C'] },
  { id: 'electronics', de: 'Elektronik', en: 'Electronics', items: ['Desc_Wire_C', 'Desc_Cable_C', 'Desc_HighSpeedWire_C', 'Desc_CircuitBoard_C', 'Desc_CircuitBoardHighSpeed_C', 'Desc_HighSpeedConnector_C', 'Desc_CrystalOscillator_C', 'Desc_Computer_C', 'Desc_ComputerSuper_C', 'Desc_ModularFrameLightweight_C', 'Desc_Battery_C'] },
  { id: 'machines', de: 'Rahmen und Maschinenteile', en: 'Frames and machine parts', items: ['Desc_Rotor_C', 'Desc_Stator_C', 'Desc_Motor_C', 'Desc_MotorLightweight_C', 'Desc_ModularFrame_C', 'Desc_ModularFrameHeavy_C', 'Desc_ModularFrameFused_C', 'Desc_CoolingSystem_C', 'BP_ItemDescriptorPortableMiner_C'] },
  { id: 'oil', de: 'Öl, Kunststoff und Treibstoff', en: 'Oil, plastic and fuel', items: ['Desc_Plastic_C', 'Desc_Rubber_C', 'Desc_PolymerResin_C', 'Desc_HeavyOilResidue_C', 'Desc_LiquidFuel_C', 'Desc_Fuel_C', 'Desc_LiquidTurboFuel_C', 'Desc_RocketFuel_C', 'Desc_IonizedFuel_C', 'Desc_FluidCanister_C'] },
  { id: 'nuclear', de: 'Kernkraft', en: 'Nuclear power', items: ['Desc_ElectromagneticControlRod_C', 'Desc_UraniumCell_C', 'Desc_NuclearFuelRod_C', 'Desc_NonFissibleUranium_C', 'Desc_PlutoniumCell_C', 'Desc_PlutoniumFuelRod_C'] },
  { id: 'elevator', de: 'Teile für den Weltraumlift', en: 'Space Elevator parts', items: ['Desc_SpaceElevatorPart_1_C', 'Desc_SpaceElevatorPart_2_C', 'Desc_SpaceElevatorPart_3_C'] },
  // Fängt Produkte auf, die ein Spiel-Update neu dazubringt
  { id: 'other', de: 'Sonstiges', en: 'Other', items: [] },
];

export const ALT_GROUPS = GROUPS.map((g) => ({
  ...g,
  all: g.items.length ? g.items.flatMap((it) => ALT_IDS.filter((id) => product(id) === it)) : ALT_IDS.filter((id) => !GROUPS.some((x) => x.items.includes(product(id)))),
})).filter((g) => g.all.length);

/** Standardrezepte für dasselbe Produkt, zum Vergleichen. Ohne Umfüllen (Auspacken) und ohne Rohstoffe aus dem Konverter. */
export const standardRecipes = (id: string) => Object.keys(RECIPES).filter((r) => {
  const x = RECIPES[r], item = product(id);
  if (x.alt || product(r) !== item) return false;
  // Auspacken liefert neben der Flüssigkeit den leeren Behälter
  return !(x.b === 'Desc_Converter_C' && RESOURCES.includes(item)) && !(x.b === 'Desc_Packager_C' && x.out.length > 1);
});
