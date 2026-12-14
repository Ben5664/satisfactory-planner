#!/usr/bin/env python3
"""Erzeugt src/data/gamedata.json aus öffentlichen Spieldaten (Satisfactory 1.x).

Quellen (vorher herunterladen):
  SatisfactoryTools data1.0.json  https://raw.githubusercontent.com/greeny/SatisfactoryTools/master/data/data1.0.json
  SatisFacts deutsche Namen       https://raw.githubusercontent.com/PhysoxNB/SatisFacts/HEAD/extraction/report/data/item_display_names_de.json

Aufruf: python3 scripts/build_data.py data1.0.json item_display_names_de.json src/data/gamedata.json
"""
import json, sys

src, de_path, out_path = sys.argv[1:4]
d = json.load(open(src, encoding="utf-8"))
de = json.load(open(de_path, encoding="utf-8"))

# Grundflächen in Metern (Breite x Länge), aus den Clearance-Boxen des Spiels / Wiki
SIZE = {
    "Desc_SmelterMk1_C": (6, 10), "Desc_FoundryMk1_C": (10, 10), "Desc_ConstructorMk1_C": (8, 10),
    "Desc_AssemblerMk1_C": (10, 16), "Desc_ManufacturerMk1_C": (18, 20), "Desc_OilRefinery_C": (10, 22),
    "Desc_Packager_C": (8, 8), "Desc_Blender_C": (18, 16), "Desc_HadronCollider_C": (24, 38),
    "Desc_Converter_C": (16, 16), "Desc_QuantumEncoder_C": (22, 48),
    "Desc_MinerMk1_C": (6, 14), "Desc_MinerMk2_C": (6, 14), "Desc_MinerMk3_C": (6, 14),
    "Desc_OilPump_C": (8, 14), "Desc_WaterPump_C": (20, 18), "Desc_FrackingSmasher_C": (15, 15),
    "Desc_GeneratorCoal_C": (10, 26), "Desc_GeneratorFuel_C": (20, 20), "Desc_GeneratorNuclear_C": (36, 43),
    "Desc_GeneratorBiomass_Automated_C": (8, 8), "Desc_GeneratorGeoThermal_C": (20, 19),
    "Desc_ResourceSink_C": (16, 14), "Desc_StorageContainerMk1_C": (5, 11), "Desc_StorageContainerMk2_C": (5, 11),
    "Desc_IndustrialTank_C": (14, 14), "Desc_PipeStorageTank_C": (6, 6),
}
SLOOPS = {"Desc_SmelterMk1_C": 1, "Desc_ConstructorMk1_C": 1, "Desc_AssemblerMk1_C": 2, "Desc_FoundryMk1_C": 2,
          "Desc_OilRefinery_C": 2, "Desc_ManufacturerMk1_C": 4, "Desc_Blender_C": 4, "Desc_HadronCollider_C": 4,
          "Desc_Converter_C": 2, "Desc_QuantumEncoder_C": 4, "Desc_Packager_C": 0}

def de_name(cls, fallback):
    for k in (cls, cls.replace("Desc_", "Build_", 1)):
        if k in de and de[k]:
            return de[k]
    return fallback

items = {}
for cls, it in d["items"].items():
    items[cls] = {"n": it["name"], "de": de_name(cls, it["name"]), "liq": it["liquid"],
                  "sink": it["sinkPoints"], "e": it["energyValue"], "c": "#%02x%02x%02x" % (it["fluidColor"]["r"], it["fluidColor"]["g"], it["fluidColor"]["b"]) if it["liquid"] else None}

buildings = {}
used = set()
recipes = {}
for cls, r in d["recipes"].items():
    if not r["inMachine"] or not r["producedIn"]:
        continue
    b = r["producedIn"][0]
    used.add(b)
    liq = lambda i: items.get(i, {}).get("liq", False)
    conv = lambda lst: [[x["item"], x["amount"]] for x in lst]  # Flüssigkeiten bereits in m³
    rec = {"n": r["name"], "de": de_name(cls, r["name"]), "alt": r["alternate"], "t": r["time"],
           "in": conv(r["ingredients"]), "out": conv(r["products"]), "b": b}
    if r["isVariablePower"]:
        rec["vp"] = [r["minPower"], r["maxPower"]]
    recipes[cls] = rec

for cls in list(used) + ["Desc_MinerMk1_C", "Desc_MinerMk2_C", "Desc_MinerMk3_C", "Desc_OilPump_C", "Desc_WaterPump_C",
                         "Desc_FrackingSmasher_C", "Desc_GeneratorCoal_C", "Desc_GeneratorFuel_C", "Desc_GeneratorNuclear_C",
                         "Desc_GeneratorBiomass_Automated_C", "Desc_GeneratorGeoThermal_C", "Desc_ResourceSink_C"]:
    b = d["buildings"][cls]
    w, l = SIZE.get(cls, (8, 8))
    kind = "machine"
    if cls in d["miners"] or cls in ("Desc_WaterPump_C", "Desc_FrackingSmasher_C"):
        kind = "extractor"
    elif cls in d["generators"] or cls == "Desc_GeneratorGeoThermal_C":
        kind = "generator"
    elif cls == "Desc_ResourceSink_C":
        kind = "sink"
    power = b["metadata"]["powerConsumption"]
    extra = {}
    if cls == "Desc_WaterPump_C": power = 20
    if cls == "Desc_FrackingSmasher_C": power = 150
    if cls == "Desc_OilPump_C": power = 40
    if cls == "Desc_ResourceSink_C": power = 30
    if kind == "generator" and cls in d["generators"]:
        g = d["generators"][cls]
        extra = {"gen": g["powerProduction"], "fuel": g["fuel"], "water": g["waterToPowerRatio"]}
    if cls == "Desc_GeneratorGeoThermal_C":
        extra = {"gen": 200, "fuel": []}
    if cls in d["miners"]:
        m = d["miners"][cls]
        rate = m["itemsPerCycle"] / m["extractCycleTime"] * 60
        if m["allowLiquids"]:
            rate /= 1000
        extra = {"rate": rate, "res": m["allowedResources"]}
    if cls == "Desc_WaterPump_C":
        extra = {"rate": 120, "res": ["Desc_Water_C"], "noPurity": True}
    if cls == "Desc_FrackingSmasher_C":
        extra = {"rate": 60, "res": ["Desc_LiquidOil_C", "Desc_NitrogenGas_C", "Desc_Water_C"], "well": True}
    buildings[cls] = {"n": b["name"], "de": de_name(cls, b["name"]), "p": power, "w": w, "l": l, "k": kind,
                      "sl": SLOOPS.get(cls, 0), **extra}

# Korrekturen deutscher Namen
buildings["Desc_SmelterMk1_C"]["de"] = "Schmelzofen"
buildings["Desc_GeneratorNuclear_C"]["waste"] = {"Desc_NuclearFuelRod_C": ["Desc_NuclearWaste_C", 50], "Desc_PlutoniumFuelRod_C": ["Desc_PlutoniumWaste_C", 10]}

resources = list(d["resources"].keys())
# Weltweite Ressourcenlimits (Spielversion 1.0, alle Knoten mit Miner Mk.3 @ 250 %)
limits = {"Desc_OreIron_C": 92100, "Desc_OreCopper_C": 36900, "Desc_Stone_C": 69300, "Desc_Coal_C": 42300,
          "Desc_OreGold_C": 15000, "Desc_RawQuartz_C": 13500, "Desc_Sulfur_C": 10800, "Desc_OreBauxite_C": 12300,
          "Desc_OreUranium_C": 2100, "Desc_SAM_C": 10200, "Desc_LiquidOil_C": 12600, "Desc_NitrogenGas_C": 12000,
          "Desc_Water_C": 9007199254740991}

out = {"version": "1.0/1.1", "items": items, "recipes": recipes, "buildings": buildings,
       "resources": resources, "limits": limits}
json.dump(out, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(len(items), "items", len(recipes), "recipes", len(buildings), "buildings")
