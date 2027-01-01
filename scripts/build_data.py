#!/usr/bin/env python3
"""Erzeugt src/data/gamedata.json aus öffentlichen Spieldaten (Satisfactory 1.x).

Quellen (vorher herunterladen):
  SatisfactoryTools data1.0.json  https://raw.githubusercontent.com/greeny/SatisfactoryTools/master/data/data1.0.json
  SatisFacts deutsche Namen       https://raw.githubusercontent.com/PhysoxNB/SatisFacts/HEAD/extraction/report/data/item_display_names_de.json

Aufruf: python3 scripts/build_data.py data1.0.json item_display_names_de.json src/data/gamedata.json
"""
import json, sys, re

src, de_path, out_path = sys.argv[1:4]
d = json.load(open(src, encoding="utf-8"))
de = json.load(open(de_path, encoding="utf-8"))

# Grundflächen in Metern: (Breite quer zum Durchfluss, Länge vom Eingang zum Ausgang), nach Wiki-Maßen
SIZE = {
    "Desc_SmelterMk1_C": (6, 9), "Desc_FoundryMk1_C": (10, 9), "Desc_ConstructorMk1_C": (8, 10),
    "Desc_AssemblerMk1_C": (10, 15), "Desc_ManufacturerMk1_C": (18, 20), "Desc_OilRefinery_C": (10, 20),
    "Desc_Packager_C": (8, 8), "Desc_Blender_C": (18, 16), "Desc_HadronCollider_C": (24, 38),
    "Desc_Converter_C": (16, 16), "Desc_QuantumEncoder_C": (22, 48),
    "Desc_MinerMk1_C": (6, 14), "Desc_MinerMk2_C": (6, 14), "Desc_MinerMk3_C": (6, 14),
    "Desc_OilPump_C": (8, 14), "Desc_WaterPump_C": (20, 20), "Desc_FrackingSmasher_C": (20, 20), "Desc_FrackingExtractor_C": (6, 6),
    "Desc_GeneratorCoal_C": (10, 26), "Desc_GeneratorFuel_C": (20, 20), "Desc_GeneratorNuclear_C": (36, 43),
    "Desc_GeneratorBiomass_Automated_C": (8, 8), "Desc_GeneratorGeoThermal_C": (20, 19),
    "Desc_ResourceSink_C": (16, 14), "Desc_StorageContainerMk1_C": (5, 10), "Desc_StorageContainerMk2_C": (5, 10),
    "Desc_CentralStorage_C": (5, 10), "Desc_IndustrialTank_C": (14, 14), "Desc_PipeStorageTank_C": (6, 6),
    "Desc_ConveyorAttachmentSplitter_C": (2, 2), "Desc_ConveyorAttachmentMerger_C": (2, 2), "Desc_PipelineJunction_Cross_C": (4, 4), "Desc_Valve_C": (2, 2),
    # Transport: Bahnhof und Plattformen 34 m quer zum Gleis, 16 m entlang des Gleises (Gleis läuft in x-Richtung)
    "Desc_TrainStation_C": (34, 16), "Desc_TrainDockingStation_C": (34, 16), "Desc_TrainDockingStationLiquid_C": (34, 16),
    "Desc_TrainPlatformEmpty_C": (34, 16), "Desc_DroneStation_C": (24, 24), "Desc_TruckStation_C": (16, 22),
}
# Anschlüsse: (Band rein, Rohr rein, Band raus, Rohr raus)
PORTS = {
    "Desc_SmelterMk1_C": (1, 0, 1, 0), "Desc_ConstructorMk1_C": (1, 0, 1, 0), "Desc_AssemblerMk1_C": (2, 0, 1, 0),
    "Desc_FoundryMk1_C": (2, 0, 1, 0), "Desc_ManufacturerMk1_C": (4, 0, 1, 0), "Desc_OilRefinery_C": (1, 1, 1, 1),
    "Desc_Packager_C": (1, 1, 1, 1), "Desc_Blender_C": (2, 2, 1, 1), "Desc_HadronCollider_C": (2, 1, 1, 0),
    "Desc_Converter_C": (2, 0, 1, 1), "Desc_QuantumEncoder_C": (3, 1, 1, 1),
    "Desc_MinerMk1_C": (0, 0, 1, 0), "Desc_MinerMk2_C": (0, 0, 1, 0), "Desc_MinerMk3_C": (0, 0, 1, 0),
    "Desc_OilPump_C": (0, 0, 0, 1), "Desc_WaterPump_C": (0, 0, 0, 1), "Desc_FrackingExtractor_C": (0, 0, 0, 1), "Desc_FrackingSmasher_C": (0, 0, 0, 0),
    "Desc_GeneratorCoal_C": (1, 1, 0, 0), "Desc_GeneratorFuel_C": (0, 1, 0, 0), "Desc_GeneratorNuclear_C": (1, 1, 1, 0),
    "Desc_GeneratorBiomass_Automated_C": (1, 0, 0, 0), "Desc_GeneratorGeoThermal_C": (0, 0, 0, 0),
    "Desc_ResourceSink_C": (1, 0, 0, 0), "Desc_StorageContainerMk1_C": (1, 0, 1, 0), "Desc_StorageContainerMk2_C": (2, 0, 2, 0),
    "Desc_CentralStorage_C": (1, 0, 0, 0),
    "Desc_PipeStorageTank_C": (0, 1, 0, 1), "Desc_IndustrialTank_C": (0, 1, 0, 1),
    "Desc_ConveyorAttachmentSplitter_C": (1, 0, 3, 0), "Desc_ConveyorAttachmentMerger_C": (3, 0, 1, 0), "Desc_PipelineJunction_Cross_C": (0, 1, 0, 3), "Desc_Valve_C": (0, 1, 0, 1),
    # Transport (Anschlüsse liegen wie im Spiel, siehe geometry.ts stationPorts)
    "Desc_TrainDockingStation_C": (2, 0, 2, 0), "Desc_TrainDockingStationLiquid_C": (0, 2, 0, 2),
    "Desc_DroneStation_C": (2, 0, 1, 0), "Desc_TruckStation_C": (3, 0, 2, 0),
}
TRANSPORT = ["Desc_TrainStation_C", "Desc_TrainDockingStation_C", "Desc_TrainDockingStationLiquid_C", "Desc_TrainPlatformEmpty_C",
             "Desc_DroneStation_C", "Desc_TruckStation_C"]
TRANSPORT_POWER = {"Desc_TrainStation_C": 50, "Desc_TrainDockingStation_C": 50, "Desc_TrainDockingStationLiquid_C": 50,
                   "Desc_TrainPlatformEmpty_C": 0, "Desc_DroneStation_C": 100, "Desc_TruckStation_C": 20}

# Freischaltstufen aus den Meilensteinen (Gebäude und Standardrezepte)
UNLOCK_B, UNLOCK_R = {}, {}
# Meilenstein zur Stufe; was das M.A.M. erforscht, braucht den Meilenstein „Feldforschung“, der das M.A.M. freischaltet
MILE_B, MILE_R = {}, {}
MAM_TIER, MAM_MILESTONE = 1, "Schematic_1-3_C"
for sch in d["schematics"].values():
    if sch["type"] not in ("EST_Milestone", "EST_Tutorial", "EST_MAM"):
        continue
    # MAM-Forschung (z. B. Reanimierte SAM) ist ab dem MAM möglich (Meilenstein Stufe 1), unabhängig von der Stufe
    tier = sch["tier"] if sch["type"] == "EST_Milestone" else MAM_TIER if sch["type"] == "EST_MAM" else 0
    mile = sch["className"] if sch["type"] == "EST_Milestone" else MAM_MILESTONE if sch["type"] == "EST_MAM" else None
    def unlock(tiers, miles, k):
        if tier < tiers.get(k, 99):
            tiers[k], miles[k] = tier, mile
    for rc in sch["unlock"]["recipes"]:
        rr = d["recipes"].get(rc)
        if not rr:
            continue
        if rr.get("forBuilding"):
            for p in rr["products"]:
                unlock(UNLOCK_B, MILE_B, p["item"])
        else:
            unlock(UNLOCK_R, MILE_R, rc)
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
                  "sink": it["sinkPoints"], "e": it["energyValue"], "st": it.get("stackSize", 0), "c": "#%02x%02x%02x" % (it["fluidColor"]["r"], it["fluidColor"]["g"], it["fluidColor"]["b"]) if it["liquid"] else None}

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
    if not r["alternate"] and UNLOCK_R.get(cls, 0) > 0:
        rec["u"] = UNLOCK_R[cls]
        rec["m"] = MILE_R[cls]
    recipes[cls] = rec

for cls in list(used) + ["Desc_MinerMk1_C", "Desc_MinerMk2_C", "Desc_MinerMk3_C", "Desc_OilPump_C", "Desc_WaterPump_C",
                         "Desc_FrackingSmasher_C", "Desc_GeneratorCoal_C", "Desc_GeneratorFuel_C", "Desc_GeneratorNuclear_C",
                         "Desc_GeneratorBiomass_Automated_C", "Desc_GeneratorGeoThermal_C", "Desc_ResourceSink_C",
                         "Desc_FrackingExtractor_C", "Desc_ConveyorAttachmentSplitter_C", "Desc_ConveyorAttachmentMerger_C",
                         "Desc_PipelineJunction_Cross_C", "Desc_StorageContainerMk1_C", "Desc_StorageContainerMk2_C", "Desc_PipeStorageTank_C", "Desc_Valve_C", "Desc_CentralStorage_C"] + TRANSPORT:
    b = d["buildings"][cls]
    w, l = SIZE.get(cls, (8, 8))
    kind = "machine"
    if cls in d["miners"] or cls == "Desc_WaterPump_C":
        kind = "extractor"
    elif cls == "Desc_FrackingSmasher_C":
        kind = "pressurizer"
    elif cls in ("Desc_ConveyorAttachmentSplitter_C", "Desc_ConveyorAttachmentMerger_C", "Desc_PipelineJunction_Cross_C",
                 "Desc_StorageContainerMk1_C", "Desc_StorageContainerMk2_C", "Desc_PipeStorageTank_C", "Desc_Valve_C", "Desc_CentralStorage_C"):
        kind = "logistic"
    elif cls in d["generators"] or cls == "Desc_GeneratorGeoThermal_C":
        kind = "generator"
    elif cls == "Desc_ResourceSink_C":
        kind = "sink"
    elif cls in TRANSPORT:
        kind = "transport"
    power = TRANSPORT_POWER.get(cls, b["metadata"]["powerConsumption"])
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
    if cls == "Desc_FrackingExtractor_C":
        extra["well"] = True
    buildings[cls] = {"n": b["name"], "de": de_name(cls, b["name"]), "p": power, "w": w, "l": l, "k": kind,
                      "sl": SLOOPS.get(cls, 0), "io": PORTS.get(cls, (0, 0, 0, 0)), "u": UNLOCK_B.get(cls, 0),
                      **({"m": MILE_B[cls]} if MILE_B.get(cls) else {}), **extra}

# Pipeline-T-Kreuzung (seit Spielversion 1.2, fehlt in data1.0.json): 3 × 4 m, 3 Anschlüsse in beliebiger Richtung
buildings["Desc_PipelineJunction_T_C"] = {**buildings["Desc_PipelineJunction_Cross_C"], "n": "Pipeline T-Junction",
                                          "de": "Pipeline-T-Kreuzung", "w": 3, "l": 4, "io": (0, 1, 0, 2)}

# Tanklaster-Station (seit Spielversion 1.2, fehlt in data1.0.json): wie die Lkw-Station, Ladung über Rohre, Meilenstein „Logistik Mk.4“
buildings["Desc_FluidTruckStation_C"] = {**buildings["Desc_TruckStation_C"], "n": "Fluid Truck Station",
                                         "de": de_name("Desc_FluidTruckStation_C", "Tanklaster-Station"), "io": (1, 2, 0, 2), "u": 5, "m": "Schematic_6-1_C"}

# Intelligenter Splitter (MAM, Caterium-Forschung, frühestens ab Stufe 2): wie der Splitter, Ausgänge mit Regeln
buildings["Desc_ConveyorAttachmentSplitterSmart_C"] = {**buildings["Desc_ConveyorAttachmentSplitter_C"], "n": "Smart Splitter",
                                                      "de": "Intelligenter Splitter", "u": 1, "m": MAM_MILESTONE}
# Programmierbarer Splitter (MAM, Caterium): wie der Intelligente, aber mehrere Regeln je Ausgang
buildings["Desc_ConveyorAttachmentSplitterProgrammable_C"] = {**buildings["Desc_ConveyorAttachmentSplitterSmart_C"], "n": "Programmable Splitter",
                                                             "de": "Programmierbarer Splitter"}
# Prioritätsfusion (MAM, Quarz, seit Spielversion 1.1, fehlt in data1.0.json): Fusionator mit einer Priorität je Eingang
buildings["Desc_ConveyorAttachmentMergerPriority_C"] = {**buildings["Desc_ConveyorAttachmentMerger_C"], "n": "Priority Merger",
                                                       "de": "Prioritätsfusion", "u": 1, "m": MAM_MILESTONE}

# Korrekturen deutscher Namen
buildings["Desc_SmelterMk1_C"]["de"] = "Schmelzofen"
buildings["Desc_GeneratorNuclear_C"]["waste"] = {"Desc_NuclearFuelRod_C": ["Desc_NuclearWaste_C", 50], "Desc_PlutoniumFuelRod_C": ["Desc_PlutoniumWaste_C", 10]}

buildings["Desc_GeneratorGeoThermal_C"].update(u=1, m=MAM_MILESTONE)  # M.A.M. (Caterium) – freigeschaltet über Freischaltungen → M.A.M.-Forschung
# Ausbaustufen des Dimensionalen Depots: Hochladen je Minute und Stapel je Item (ohne Forschung 15/min und 1 Stapel)
DEPOT = {**{"Research_Alien_CentralUploadBoost_0%d_C" % (i + 1): {"rate": v} for i, v in enumerate((30, 60, 120, 240))},
         **{"Research_Alien_CentralStackExpansion_0%d_C" % (i + 1): {"stacks": v} for i, v in enumerate((2, 3, 4, 5))}}

def build_mam(d, recipes, buildings):
    """M.A.M.-Forschungen, die Rezepte (in Maschinen) oder Gebäude des Planers freischalten oder das Dimensionale Depot ausbauen."""
    # Rezepte, die auch ein Meilenstein freischaltet: merken (dann reicht Forschung ODER Meilenstein)
    other, mile = {}, {}
    for sch in d["schematics"].values():
        if sch["type"] in ("EST_Milestone", "EST_Tutorial"):
            t = sch["tier"] if sch["type"] == "EST_Milestone" else 0
            for rc in sch["unlock"]["recipes"]:
                if t < other.get(rc, 99):
                    other[rc], mile[rc] = t, sch["className"]
    out = []
    for sch in d["schematics"].values():
        if sch["type"] != "EST_MAM":
            continue
        rs, bs = [], []
        mt = {}
        for rc in sch["unlock"]["recipes"]:
            if other.get(rc, 99) <= 1:
                continue
            if rc in other:
                mt[rc] = mile[rc]
            rr = d["recipes"].get(rc)
            if not rr:
                continue
            if rr.get("forBuilding"):
                bs += [p["item"] for p in rr["products"] if p["item"] in buildings]
            elif rc in recipes:
                rs.append(rc)
        depot = DEPOT.get(sch["className"])
        if not rs and not bs and not depot:
            continue
        m = re.match(r"Research_([A-Za-z]+?)(?:_|$)", sch["className"])
        tree = m.group(1) if m else "Other"
        if tree in ("ACarapace", "AOrgans", "AO"): tree = "Organisms"
        out.append({"id": sch["className"], "tree": tree, "n": sch["name"], "r": rs, "b": bs, **({"mt": mt} if mt else {}),
                    **({"de": de_name(sch["className"], sch["name"]), "depot": depot} if depot else {})})
    # Ausbaustufen in Spielreihenfolge hinter die übrigen Forschungen
    ups = list(DEPOT)
    return sorted(out, key=lambda m: ups.index(m["id"]) + 1 if m["id"] in DEPOT else 0)

mam = build_mam(d, recipes, buildings)
mam.insert(max(i for i, m in enumerate(mam) if m["tree"] == "Quartz") + 1,
           {"id": "Research_Quartz_PriorityMerger_C", "tree": "Quartz", "n": "Material Resonance Screening", "de": "Materialresonanzprüfung",
            "r": [], "b": ["Desc_ConveyorAttachmentMergerPriority_C"]})

resources = list(d["resources"].keys())
belts = [MILE_B.get("Desc_ConveyorBeltMk%d_C" % i) for i in range(1, 7)]
pipes = [MILE_B["Desc_Pipeline_C"], MILE_B["Desc_PipelineMK2_C"]]
# Weltweite Ressourcenlimits (Spielversion 1.0, alle Knoten mit Miner Mk.3 @ 250 %)
limits = {"Desc_OreIron_C": 92100, "Desc_OreCopper_C": 36900, "Desc_Stone_C": 69300, "Desc_Coal_C": 42300,
          "Desc_OreGold_C": 15000, "Desc_RawQuartz_C": 13500, "Desc_Sulfur_C": 10800, "Desc_OreBauxite_C": 12300,
          "Desc_OreUranium_C": 2100, "Desc_SAM_C": 10200, "Desc_LiquidOil_C": 12600, "Desc_NitrogenGas_C": 12000,
          "Desc_Water_C": 9007199254740991}

# Baukosten: Gebäude je Stück, Bänder, Lifte und Rohre je Kosteneinheit (Länge je Einheit siehe src/game/build.ts)
COST = {p["item"]: [[i["item"], i["amount"]] for i in r["ingredients"]]
        for r in d["recipes"].values() if r.get("forBuilding") for p in r["products"]}
# Seit Spielversion 1.2, fehlen in data1.0.json (Kosten nach satisfactory.wiki.gg)
COST["Desc_PipelineJunction_T_C"] = [["Desc_CopperSheet_C", 5]]
COST["Desc_ConveyorAttachmentMergerPriority_C"] = [["Desc_IronPlateReinforced_C", 2], ["Desc_ModularFrame_C", 1], ["Desc_CrystalOscillator_C", 1]]
COST["Desc_FluidTruckStation_C"] = [["Desc_ModularFrame_C", 15], ["Desc_Stator_C", 20], ["Desc_Rubber_C", 20], ["Desc_Plastic_C", 50]]
for cls, b in buildings.items():
    b["c"] = COST[cls]
build_cost = {"belt": [COST["Desc_ConveyorBeltMk%d_C" % i] for i in range(1, 7)],
              "lift": [COST["Desc_ConveyorLiftMk%d_C" % i] for i in range(1, 7)],
              "pipe": [COST["Desc_Pipeline_C"], COST["Desc_PipelineMK2_C"]]}

# Ziele: Meilensteine mit Kosten, Phasen des Weltraumlifts nach satisfactory.wiki.gg/wiki/Space_Elevator
milestones = sorted(({"id": s["className"], "tier": s["tier"], "n": s["name"], "de": de_name(s["className"], s["name"]),
                      "c": [[i["item"], i["amount"]] for i in s["cost"]]}
                     for s in d["schematics"].values() if s["type"] == "EST_Milestone"),
                    key=lambda m: [m["tier"], int(re.search(r"-(\d+)_C$", m["id"]).group(1))])
by_name = {it["n"]: cls for cls, it in items.items()}
PHASES = [
    {"Smart Plating": 50},
    {"Smart Plating": 1000, "Versatile Framework": 1000, "Automated Wiring": 100},
    {"Versatile Framework": 2500, "Modular Engine": 500, "Adaptive Control Unit": 100},
    {"Assembly Director System": 500, "Magnetic Field Generator": 500, "Thermal Propulsion Rocket": 250, "Nuclear Pasta": 100},
    {"Nuclear Pasta": 1000, "Biochemical Sculptor": 1000, "AI Expansion Server": 256, "Ballistic Warp Drive": 200},
]
phases = [[[by_name[n], a] for n, a in p.items()] for p in PHASES]

out = {"version": "1.0/1.1", "items": items, "recipes": recipes, "buildings": buildings,
       "resources": resources, "mam": mam, "limits": limits, "beltUnlock": belts, "pipeUnlock": pipes,
       "buildCost": build_cost, "milestones": milestones, "phases": phases}
json.dump(out, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(len(items), "items", len(recipes), "recipes", len(buildings), "buildings")
