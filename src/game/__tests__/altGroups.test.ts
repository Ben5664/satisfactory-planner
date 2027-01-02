import { describe, it, expect } from 'vitest';
import { ALT_GROUPS, ALT_IDS, product, standardRecipes } from '../altGroups';
import { ITEMS, RECIPES } from '../data';

describe('Alternativrezepte nach Kategorie', () => {
  it('jedes Rezept steht in genau einer Kategorie, keins unter „Sonstiges“', () => {
    expect(ALT_GROUPS.flatMap((g) => g.all).sort()).toEqual([...ALT_IDS].sort());
    expect(ALT_GROUPS.some((g) => g.id === 'other')).toBe(false);
    for (const g of ALT_GROUPS) for (const it of g.items) expect(ITEMS[it], it).toBeDefined();
  });

  it('Standardrezepte: gleiches Produkt, ohne Auspacken und Konverter-Rohstoffe', () => {
    const std = (item: string) => standardRecipes(ALT_IDS.find((id) => product(id) === item)!).map((r) => RECIPES[r].n);
    expect(std('Desc_IronIngot_C')).toEqual(['Iron Ingot']);
    expect(std('Desc_LiquidFuel_C').sort()).toEqual(['Fuel', 'Residual Fuel']);
    expect(std('Desc_Fuel_C')).toEqual(['Packaged Fuel']);
    expect(std('Desc_Coal_C')).toEqual([]);
  });
});
