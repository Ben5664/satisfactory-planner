import { describe, it, expect } from 'vitest';
import { recipeUnlocked, RECIPES } from '../data';

describe('Freischaltungen', () => {
  it('MAM-Forschung: Reanimierte SAM im Konstruktor schon vor Stufe 9 (wie im Spiel)', () => {
    expect(RECIPES.Recipe_IngotSAM_C.b).toBe('Desc_ConstructorMk1_C');
    expect(recipeUnlocked('Recipe_IngotSAM_C', 2, new Set())).toBe(true);
    expect(recipeUnlocked('Recipe_IngotSAM_C', 0, new Set())).toBe(false); // MAM erst ab Stufe 1
    expect(recipeUnlocked('Recipe_SAMFluctuator_C', 6, new Set())).toBe(true); // Manufaktor ab Stufe 6
    expect(recipeUnlocked('Recipe_SAMFluctuator_C', 5, new Set())).toBe(false);
  });
});
