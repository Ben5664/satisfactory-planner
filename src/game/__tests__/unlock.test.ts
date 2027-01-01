import { describe, it, expect } from 'vitest';
import { recipeUnlocked, buildingAvailable, unlockSet, RECIPES, MAM, MAM_RECIPE, milestonesUpTo } from '../data';

const SAM = 'Research_Alien_ActiveSAM_C';

describe('Freischaltungen', () => {
  it('MAM-Forschung: Reanimierte SAM im Konstruktor schon vor Stufe 9, wenn erforscht (wie im Spiel)', () => {
    expect(RECIPES.Recipe_IngotSAM_C.b).toBe('Desc_ConstructorMk1_C');
    expect(recipeUnlocked('Recipe_IngotSAM_C', milestonesUpTo(2), new Set([SAM]))).toBe(true);
    expect(recipeUnlocked('Recipe_IngotSAM_C', milestonesUpTo(2), new Set())).toBe(false); // nicht erforscht
    expect(recipeUnlocked('Recipe_IngotSAM_C', milestonesUpTo(9), new Set())).toBe(true); // Meilenstein Stufe 9 schaltet es auch frei
    expect(recipeUnlocked('Recipe_IngotSAM_C', milestonesUpTo(0), new Set([SAM]))).toBe(false); // MAM erst ab Stufe 1
    expect(recipeUnlocked('Recipe_SAMFluctuator_C', milestonesUpTo(6), new Set(['Research_Alien_SAMFluctuator_C']))).toBe(true); // Manufaktor ab Stufe 6
    expect(recipeUnlocked('Recipe_SAMFluctuator_C', milestonesUpTo(5), new Set(['Research_Alien_SAMFluctuator_C']))).toBe(false);
  });

  it('alle M.A.M.-Forschungen gelten erst, wenn angehakt', () => {
    expect(MAM.length).toBeGreaterThan(30);
    for (const id of ['Recipe_IngotCaterium_C', 'Recipe_Quickwire_C', 'Recipe_Silica_C', 'Recipe_QuartzCrystal_C', 'Recipe_Fabric_C', 'Recipe_Gunpowder_C']) {
      expect(MAM_RECIPE[id], id).toBeDefined();
      expect(recipeUnlocked(id, milestonesUpTo(9), new Set()), id).toBe(false);
      expect(recipeUnlocked(id, milestonesUpTo(9), unlockSet({ alts: [], research: [MAM_RECIPE[id]] })), id).toBe(true);
    }
    // Normale Rezepte bleiben an der Stufe
    expect(recipeUnlocked('Recipe_IronPlate_C', milestonesUpTo(0), new Set())).toBe(true);
    // Geothermie-Generator ist Caterium-Forschung
    expect(buildingAvailable('Desc_GeneratorGeoThermal_C', milestonesUpTo(9), new Set())).toBe(false);
    expect(buildingAvailable('Desc_GeneratorGeoThermal_C', milestonesUpTo(9), new Set(['Research_Caterium_7_2_C']))).toBe(true);
  });

  it('M.A.M.-Alternativrezepte: Forschung oder (ältere Welten) angehaktes Alternativrezept', () => {
    const id = 'Recipe_Alternate_EnrichedCoal_C';
    expect(recipeUnlocked(id, milestonesUpTo(9), new Set())).toBe(false);
    expect(recipeUnlocked(id, milestonesUpTo(9), new Set([MAM_RECIPE[id]]))).toBe(true);
    expect(recipeUnlocked(id, milestonesUpTo(9), unlockSet({ alts: [id] }))).toBe(true);
  });
});
