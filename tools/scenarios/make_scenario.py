"""Write the public scenario files: our units and set-up, with the game's numbers.

    python tools/scenarios/make_scenario.py

The numbers of the rules (costs, combat and supply tables, ratings of weapons and troops) are in numbers.json. Everything else is ours: the map, which units there
are, what they consist of, where they start, what arrives when, and who wins. Units and dates come from
  [OH]  Playfair, The Mediterranean and Middle East, vol. I (HMSO 1954), ch. XI, on HyperWar
  [WP]  Wikipedia, Italian invasion of Egypt, orders of battle for September 1940 (with the Italian air force's by group)
  [AF]  Wikipedia, Desert Air Force: squadrons and their bases in 1940
One strength point stands for 100 to 120 men, 5 tanks or 4 guns. Where the sources give no figure, the usual
establishment is used and marked "est.".
"""
import json
import math
import os

import formations

HERE = os.path.dirname(os.path.abspath(__file__))
NUMBERS = json.load(open(os.path.join(HERE, "numbers.json"), encoding="utf-8"))
OUT = os.path.join(HERE, "../../packages/content/data")
MAP = json.load(open(os.path.join(HERE, "map.json"), encoding="utf-8"))  # from make_map.py
WEST = 55  # the first column of this scenario's map: just west of Gazala

elements = NUMBERS["elementTypes"]
rules = {k: v for k, v in NUMBERS["rules"].items() if k not in ("production", "rommel", "commandos")}  # no Rommel and no commandos before 1941
rules["organization"] = formations.fill(rules["organization"])
rules["training"] = {k: v for k, v in rules["training"].items() if k != "costs"}
# The first patrols of the Long Range Desert Group went out in September 1940; the Axis had nothing like them.
rules["raiders"] = {**rules["raiders"], "nations": {"commonwealth": ["commonwealth"], "axis": []}, "maxPerSide": {"commonwealth": 2, "axis": 0}}


def glob(h):
    return "ABCDE".index(h[0]) * 33 + int(h[3:])


here = {h for h in MAP["hexes"] if glob(h) >= WEST}
keep = lambda lines: [x for x in lines if x[0] in here and x[1] in here]
at = {p["name"]: p["hex"] for p in MAP["places"]}

# The grid of make_map.py, to put a longitude and latitude on the map.
KM_LON, KM_LAT = 111.2 * math.cos(math.radians(31)), 111.2


def spot(lon, lat, ground=None):
    """The hex nearest a place, on one of these kinds of ground."""
    def away(h):
        row, col = int(h[1:3]), glob(h)
        x = 18.75 + (col - 1 - (0.5 if row % 2 else 0)) * 8 / KM_LON
        y = 28.75 + (row - 1) * 8 * math.sqrt(3) / 2 / KM_LAT
        return ((x - lon) * KM_LON) ** 2 + ((y - lat) * KM_LAT) ** 2
    return min((h for h, g in MAP["hexes"].items() if (g in ground if ground else g != "sea")), key=away)


def hexes_between(a, b):
    """The flying distance between two points of the globe, in hexes of 8 km."""
    (x, y), (u, v) = a, b
    f, g = math.radians(y), math.radians(v)
    return round(6371 * math.acos(math.sin(f) * math.sin(g) + math.cos(f) * math.cos(g) * math.cos(math.radians(u - x))) / 8)

PLACE = {
    "Tobruk": {"majorCity": True, "fortification": 2, "port": True}, "Bardia": {"majorCity": True, "fortification": 2, "port": True},
    "Alexandria": {"majorCity": True, "fortification": 1, "port": True}, "Cairo": {"majorCity": True, "fortification": 1},
    "Mersa Matruh": {"fortification": 1, "port": True}, "Sollum": {"port": True},
}
places = [{**p, **PLACE.get(p["name"], {})} for p in MAP["places"] if p["hex"] in here]
for p in places:
    if p.get("majorCity"):
        p["kind"] = "city"

units, late = [], []


def unit(uid, name, short, side, size, where, parts, morale=0, trucks=None, turn=None, **more):
    """Each part is (type, points), with True behind it when it belongs to the same battalion as the part before."""
    u = {"id": uid, "name": name, "short": short, "side": side, "size": size, "hex": at.get(where, where), "morale": morale,
         "nation": "italian" if side == "axis" else "commonwealth", "elements": [{"type": t, "toe": n, **({"joined": True} if with_last else {})} for t, n, *with_last in parts], **more}
    if trucks:
        u["trucks"] = dict(zip(("light", "medium", "heavy"), trucks))
    if turn:
        late.append({"turn": turn, "stage": 1, "unit": u})
    else:
        units.append(u)


def foot_division(kind, battalions=6):
    """A two-regiment division: 36 field guns, regimental guns, machine guns, engineers (est.)."""
    return [("ital-hq", 1)] + [(kind, 6)] * battalions + [("c65", 2), ("c75", 6), ("o100", 3), ("c47", 2), ("ital-mg", 3), ("ital-eng", 1), ("c20", 1)]


# Two Libyan divisions: two groups of field guns, no machine-gun battalion, one anti-tank company and engineers ("1st Libyan Division" on Wikipedia).
LIBYANS = [("ital-hq", 1)] + [("libyan", 6)] * 6 + [("c75", 3), ("c75", 3), ("c47", 2), ("ital-eng", 1), ("c20", 1)]
VEHICLES = {"tank", "recce", "gun", "antitank", "antiaircraft"}


def own_lorries(everyone):
    """Battalions with guns or vehicles had lorries of their own to bring up water and ammunition: one point for four, est.
    Without them they stand still in the desert, because vehicles need water before they drive."""
    for u in everyone:
        n = sum(e["toe"] for e in u["elements"] if elements[e["type"]]["kind"] in VEHICLES)
        if u["size"] == "battalion" and n and "trucks" not in u and not u.get("garrison"):
            u["trucks"] = {"light": 0, "medium": -(-n // 4), "heavy": 0}


# Kinds of formation in formations.py. The Maletti Group, the garrisons and the frontier guard were built like nothing else and have none.
FOOT, BLACKSHIRTS, LIBYAN = {"orgType": "ital-infantry-division"}, {"orgType": "ital-blackshirt-division"}, {"orgType": "ital-libyan-division"}
GROUP, ARMOUR, SUPPORT = {"orgType": "uk-brigade-group"}, {"orgType": "uk-armoured-brigade"}, {"orgType": "uk-support-group"}

# --- Italian 10th Army ------------------------------------------------------------------------------------------------
A = "axis"
unit("ita-23-marzo", "1st Blackshirt Division 23 Marzo", "23 Mar", A, "division", "Fort Capuzzo", foot_division("ital-motor"), trucks=(10, 60, 10), **BLACKSHIRTS)  # motorised [WP]
unit("ita-cirene", "63rd Infantry Division Cirene", "Cirene", A, "division", "Fort Capuzzo", foot_division("ital-inf"), morale=-1, trucks=(5, 25, 5), **FOOT)
unit("ita-marmarica", "62nd Infantry Division Marmarica", "Marmar", A, "division", "Sidi Omar", foot_division("ital-inf"), morale=-1, trucks=(5, 25, 5), **FOOT)
unit("ita-libyan-1", "1st Libyan Division", "1 Lib", A, "division", "Bardia", LIBYANS, trucks=(5, 25, 5), **LIBYAN)  # 650 vehicles for both [WP]
unit("ita-libyan-2", "2nd Libyan Division", "2 Lib", A, "division", "Bardia", LIBYANS, trucks=(5, 25, 5), **LIBYAN)
unit("ita-maletti", "Maletti Group", "Maletti", A, "superBrigade", "Sidi Omar",
     [("ital-hq", 1), ("libyan", 6), ("libyan", 6), ("libyan", 6), ("m11", 7), ("l3", 3), ("c75", 4), ("c47", 2)], morale=1, trucks=(5, 30, 10))  # 450 vehicles [WP]
unit("ita-i-m", "I Medium Tank Battalion", "I M", A, "battalion", "Fort Capuzzo", [("m11", 7)])  # 72 M11/39 in all, half with Maletti [WP]
for n, where in (("XXI", "Fort Capuzzo"), ("LXII", "Sidi Omar"), ("LXIII", "Fort Capuzzo"), ("IX", "Bardia"), ("XX", "Bardia"), ("LXI", "Bardia")):
    unit(f"ita-{n.lower()}-l", f"{n} Light Tank Battalion", f"{n} L", A, "battalion", where, [("l3", 8)], **({"setup": "ita-tankettes"} if where == "Bardia" else {}))  # about 40 tankettes each, est.
unit("ita-corps-guns", "XXIII Corps Artillery", "XXIII Art", A, "battalion", "Fort Capuzzo", [("c105", 6)])  # est.
unit("ita-catanzaro", "64th Infantry Division Catanzaro", "Catanz", A, "division", "Tobruk", foot_division("ital-inf"), morale=-1, **FOOT)  # in reserve, short of lorries [WP]
unit("ita-3-gennaio", "4th Blackshirt Division 3 Gennaio", "3 Gen", A, "division", "Tobruk", foot_division("blackshirt"), morale=-1, **BLACKSHIRTS)
unit("ita-sirte", "61st Infantry Division Sirte", "Sirte", A, "division", "Gambut", foot_division("ital-inf"), morale=-1, **FOOT)
unit("ita-28-ottobre", "2nd Blackshirt Division 28 Ottobre", "28 Ott", A, "division", "El Adem", foot_division("blackshirt"), morale=-1, **BLACKSHIRTS)
unit("ita-gar-tobruk", "Tobruk Garrison", "Tob Gar", A, "battalion", "Tobruk", [("ital-inf", 5), ("c75", 3), ("c76-aa", 3), ("c20", 2)], garrison=True)  # est.
unit("ita-gar-bardia", "Bardia Garrison", "Bar Gar", A, "battalion", "Bardia", [("ital-inf", 5), ("c75", 3), ("c76-aa", 1), ("c20", 1)], garrison=True)  # est.
unit("ita-gar-giarabub", "Giarabub Garrison", "Giar Gar", A, "battalion", "Giarabub", [("ital-inf", 6), ("c65", 2)], garrison=True)  # est.

# --- Western Desert Force ---------------------------------------------------------------------------------------------
C = "commonwealth"
unit("bri-support-group", "7th Support Group", "7 Spt", C, "brigade", "Sollum",
     [("uk-hq-eng", 1), ("uk-motor", 7), ("uk-motor", 7), ("uk-motor", 7), ("qf-25", 6), ("qf-2", 6), ("bl-6in", 1)], morale=2, trucks=(10, 30, 0), **SUPPORT)  # [OH] p. 205
unit("bri-11-hussars", "11th Hussars", "11 H", C, "battalion", "Buq Buq", [("uk-cars", 6)], morale=3)
# 85 cruisers, 15 of them in the workshops [OH]; 275 tanks in all [WP]. The rest are light tanks, spread evenly.
unit("bri-4-armd", "4th Armoured Brigade", "4 Armd", C, "brigade", "Mersa Matruh",
     [("uk-hq", 1), ("a9", 3), ("a10", 2, True), ("vickers-vi", 7, True), ("a9", 1), ("a13", 3, True), ("vickers-vi", 7, True), ("qf-25", 3)], morale=2, trucks=(0, 15, 0), setup="bri-armour", **ARMOUR)
unit("bri-7-armd", "7th Armoured Brigade", "7 Armd", C, "brigade", "Mersa Matruh",
     [("uk-hq", 1), ("a10", 2), ("a13", 1, True), ("vickers-vi", 9, True), ("a9", 1), ("a13", 1, True), ("vickers-vi", 9, True), ("qf-25", 3)], morale=2, trucks=(0, 15, 0), setup="bri-armour", **ARMOUR)


def brigade(kind, guns, n):
    """A brigade group; a field company of engineers went with its headquarters."""
    return [("uk-hq-eng", 1)] + [(kind, 7)] * 3 + [(guns, n), ("qf-2", 1)]


unit("ind-5", "5th Indian Infantry Brigade", "5 Ind", C, "brigade", "Mersa Matruh", brigade("in-inf", "qf-18-25", 6), morale=2, trucks=(0, 20, 0), **GROUP)
unit("ind-11", "11th Indian Infantry Brigade", "11 Ind", C, "brigade", "Fuka", brigade("in-inf", "qf-18-25", 6), morale=2, trucks=(0, 20, 0), **GROUP)
unit("bri-16", "16th Infantry Brigade", "16 Bde", C, "brigade", "El Daba", brigade("uk-inf", "qf-25", 6), morale=1, trucks=(0, 10, 0), **GROUP)
unit("nz-4", "4th New Zealand Brigade", "4 NZ", C, "brigade", "Burg el Arab", brigade("nz-inf", "qf-25", 6) + [("uk-mg", 4)], morale=2, trucks=(0, 10, 0), **GROUP)
unit("nz-cavalry", "New Zealand Divisional Cavalry", "NZ Cav", C, "battalion", "Burg el Arab", [("nz-cav", 3)], morale=2)  # under strength [WP]
unit("bri-matruh", "Matruh Garrison Force", "Matruh", C, "brigade", "Mersa Matruh", [("uk-hq", 1)] + [("uk-inf", 6)] * 3 + [("qf-18-25", 3), ("qf-2", 2)], garrison=True)
unit("bri-7-med", "7th Medium Regiment", "7 Med", C, "battalion", "Mersa Matruh", [("bl-60", 2), ("bl-6in", 2)], morale=1)
unit("bri-104-rha", "104th Royal Horse Artillery", "104 RHA", C, "battalion", "Mersa Matruh", [("qf-25", 4)], morale=1)
unit("bri-51-field", "51st Field Regiment", "51 Fd", C, "battalion", "El Daba", [("qf-18-25", 6)], morale=1)
unit("bri-cairo", "Cairo Brigade", "Cairo", C, "brigade", "Cairo", [("uk-hq", 1)] + [("uk-inf", 6)] * 3, morale=0)
unit("bri-alexandria", "Alexandria Garrison", "Alex", C, "brigade", "Alexandria", [("uk-hq", 1)] + [("uk-inf", 6)] * 2 + [("bofors", 3), ("qf-37", 6)], garrison=True)  # the only 12 Bofors in Egypt [OH ch. X]; heavy guns est.
# The convoy due at Suez about 24 September: one cruiser, one light and one infantry tank regiment ([OH] ch. X). About 50 tanks each, est.
unit("bri-7-rtr", "7th Royal Tank Regiment", "7 RTR", C, "battalion", "Alexandria", [("matilda", 10)], morale=1, turn=3)
unit("bri-2-rtr", "2nd Royal Tank Regiment", "2 RTR", C, "battalion", "Alexandria", [("a10", 5), ("a13", 5)], morale=1, turn=3)
unit("bri-3-hussars", "3rd Hussars", "3 H", C, "battalion", "Alexandria", [("vickers-vi", 10)], morale=1, turn=3)

# --- The fleet at Alexandria --------------------------------------------------------------------------------------------
# Four battleships, the cruisers and the gunboats [OH ch. V, X, XI]. Twelve destroyers were fit for sea, most of them
# needed as escorts: six may bombard, est. Kent was torpedoed off Bardia in the first week and is left out.
GUNS = {"BB": (6, 12), "CA": (4, 8), "CL": (3, 6), "DD": (1, 2)}
ships = []
for name, kind, turn in [("Warspite", "BB", 0), ("Valiant", "BB", 0), ("Malaya", "BB", 0), ("Ramillies", "BB", 0), ("Orion", "CL", 0), ("Sydney", "CL", 0),
                         ("York", "CA", 3), ("Ajax", "CL", 3), ("Stuart", "DD", 0), ("Vampire", "DD", 0), ("Hereward", "DD", 0), ("Hyperion", "DD", 0),
                         ("Janus", "DD", 0), ("Juno", "DD", 0), ("Ladybird (gunboat)", "DD", 0), ("Aphis (gunboat)", "DD", 0)]:
    ships.append({"id": name.split()[0].lower(), "name": name, "kind": kind, "gun": GUNS[kind][0], "aa": GUNS[kind][1], "at": "port",
                  **({"arrives": {"turn": turn, "stage": 1}} if turn else {})})
rules["fleet"] = {**rules["fleet"], "west": {"section": "B", "column": WEST - 33}}
rules["travel"] = {**rules["travel"], "supplyPorts": [at["Alexandria"], at["Mersa Matruh"], at["Tobruk"]]}

# --- Supplies -----------------------------------------------------------------------------------------------------------
# No source gives the stocks for the day: the dumps are est., sized to feed the troops near them for two to three weeks.
# The Italians had filled theirs behind the frontier since July; the British left nothing west of Matruh that the Italians could use, est.
# One truck point is about five lorries. Ports are rated as in the rules.
store = lambda side, where, ammo, fuel, stores, water=0, **k: {"side": side, "hex": at.get(where, where), "ammo": ammo, "fuel": fuel, "stores": stores, "water": water, **k}
lorries = lambda side, where, *n: {"side": side, "hex": at[where], "trucks": dict(zip(("light", "medium", "heavy"), n))}
port = lambda where, level, tons, into, out, **k: {"hex": at[where], "name": where, "efficiency": level, "tons": tons, "people": {"in": into, "out": out}, **k}

# Real places off the map, by longitude and latitude.
OFF = {"DERNA": (22.64, 32.77), "BENGHAZI": (20.07, 32.12), "MALTA": (14.48, 35.86), "ISMAILIA": (32.27, 30.60)}
TOBRUK = (23.96, 32.08)


def lane(number, name, to, route, columns):
    """A convoy route, and how far it is from the places planes would fly by."""
    points = [((a[0] * (9 - i) + b[0] * i) / 9, (a[1] * (9 - i) + b[1] * i) / 9) for a, b in zip(route, route[1:]) for i in range(10)]
    near = lambda p: min(hexes_between(p, q) for q in points)
    return {"id": number, "name": name, "port": to, "bombing": columns, "bases": {"MALTA": near(OFF["MALTA"])},
            "rally": [{"name": n, "hex": at["Tobruk"], "extra": hexes_between(TOBRUK, p), "distance": near(p)} for n, p in (("Tobruk", TOBRUK), ("Derna", OFF["DERNA"]), ("Benghazi", OFF["BENGHAZI"]))]}


logistics = {
    "dumps": [
        store(A, "Tobruk", 600, 2500, 2000), store(A, "Bardia", 1200, 2500, 1500, 400), store(A, "Fort Capuzzo", 1500, 2500, 1000, 800), store(A, "Sidi Omar", 900, 2000, 800, 800),
        store(A, "Gambut", 100, 500, 200, 100), store(A, "El Adem", 100, 600, 200, 100), store(A, "Giarabub", 50, 50, 100), store(A, "Tobruk", 100, 1000, 0, air=True),
        store(C, "Mersa Matruh", 700, 2500, 1800, 500), store(C, "Fuka", 200, 800, 400, 200), store(C, "El Daba", 300, 1200, 800, 200),
        store(C, "Siwa", 20, 100, 50),
    ],
    # XXIII Corps had about 1,000 lorries and the Libyan divisions 650 [WP]: what the divisions do not have themselves is
    # at Fort Capuzzo and Bardia. XXII Corps stood at Tobruk for want of lorries. The others are est.
    "convoys": [lorries(A, "Tobruk", 20, 60, 30), lorries(A, "Bardia", 10, 40, 10), lorries(A, "Fort Capuzzo", 10, 35, 5),
                lorries(C, "Cairo", 0, 40, 15), lorries(C, "Alexandria", 10, 25, 0), lorries(C, "Mersa Matruh", 10, 45, 5)],
    "unlimited": {C: [at["Alexandria"], at["Cairo"]]},
    # Tobruk is hard to block and easy to clear: a rule of the game.
    "ports": [{**port("Tobruk", 5, 1700, 1, 3), "blockCost": {"ammo": 50, "stores": 25}, "clearCost": {"ammo": 25, "stores": 10}}, port("Bardia", 1, 400, "one", 1), port("Sollum", 1, 250, "one", 1), port("Mersa Matruh", 1, 250, 1, 2),
              port("Alexandria", 10, 15000, 5, 10, noBlock=True)],
    # West about Sicily to Tripoli, and from there along the coast to Benghazi [OH ch. XI]; Tobruk was the lesser port [OH ch. VI].
    "lanes": [lane(1, "West of Sicily to Tripoli", "tripoli", [(13.4, 38.1), (11.5, 37.3), (11.5, 34.5), (13.2, 32.9)], [90, 72, 57]),
              lane(2, "Tripoli to Benghazi", "benghazi", [(13.2, 32.9), (15.3, 32.6), (20.0, 32.1)], [90, 77, 67, 57]),
              lane(3, "Italy to Tobruk", at["Tobruk"], [(17.2, 40.4), (19.0, 38.5), (21.5, 34.0), (23.9, 32.2)], [100, 90, 77, 67, 57])],
    "rear": {"side": A, "hex": at["Tobruk"], "trucks": {"light": 20, "medium": 100, "heavy": 40}, "ships": [1000, 1000, 1000],
             "stations": [
                 {"id": "derna", "name": "Derna", "stock": {"ammo": 50, "fuel": 300, "stores": 100, "water": 0}, "truckStages": 1, "shipStages": 1, "port": {"efficiency": 1, "tons": 300}},
                 {"id": "benghazi", "name": "Benghazi", "stock": {"ammo": 200, "fuel": 1500, "stores": 600, "water": 0}, "truckStages": 2, "shipStages": 2, "port": {"efficiency": 3, "tons": 2500}},
                 {"id": "tripoli", "name": "Tripoli", "stock": {"ammo": 400, "fuel": 4000, "stores": 1000, "water": 0}, "truckStages": 5, "shipStages": 3, "port": {"efficiency": 10, "tons": 15000}}]},
    "shippingFrom": {C: at["Alexandria"]},
}

# Water: places with a supply for a town, the oases, and a few of the cisterns ("bir") the desert tracks run by.
wells = {at[n]: "village" for n in ("Gazala", "El Adem", "Gambut", "Sollum", "Buq Buq", "Sidi Barrani", "Maktila", "Mersa Matruh", "Fuka", "El Daba", "El Alamein", "Burg el Arab", "Bardia", "Tobruk")}
wells.update({at[n]: "oasis" for n in ("Siwa", "Giarabub")})
for lon, lat in ((24.09, 31.54), (23.55, 31.59), (24.55, 31.30), (24.93, 31.42), (25.62, 31.27), (26.05, 31.33), (26.60, 31.20), (27.10, 30.95), (27.75, 30.85), (28.45, 30.65), (29.10, 30.55), (24.95, 30.85)):
    wells.setdefault(spot(lon, lat), "bir")  # Bir el Gubi, Bir Hacheim and, est., others along the tracks

# --- In the air ---------------------------------------------------------------------------------------------------------
FIELD = ("clear", "rough", "desert", "gravel")
FIELDS = {  # name: longitude, latitude, kind. Italian [WP], British [AF, OH].
    "Tobruk T2": (23.90, 32.00, "airfield"), "El Adem": (23.92, 31.86, "airfield"), "Bir el Gobi": (24.09, 31.54, "airfield"), "Ain el Gazala": (23.36, 32.10, "airfield"),
    "Gambut": (24.53, 31.85, "airfield"), "Menastir": (24.90, 31.72, "strip"), "Sollum": (25.13, 31.50, "strip"),
    "Sidi Barrani": (25.95, 31.55, "strip"), "Mersa Matruh": (27.22, 31.30, "airfield"), "Maaten Bagush": (27.62, 31.15, "airfield"), "Fuka": (27.90, 31.05, "airfield"),
    "El Daba": (28.45, 30.98, "airfield"), "Amiriya": (29.75, 31.00, "airfield"), "Heliopolis": (31.33, 30.11, "airfield"), "Helwan": (31.30, 29.82, "airfield"),
}
base = {n: spot(x, y, FIELD) for n, (x, y, _) in FIELDS.items()}
facilities = [{"hex": base[n], "kind": k, "name": n} for n, (_, _, k) in FIELDS.items()]
facilities.append({"hex": at["Alexandria"], "kind": "basin", "name": "Alexandria harbour"})
facilities += [
    {"hex": "DERNA", "kind": "airfield", "room": 6, "supplied": True, "name": "Derna", "side": A, "rear": True},
    {"hex": "BENGHAZI", "kind": "airfield", "room": 12, "supplied": True, "name": "Benghazi (Benina and Berka)", "side": A, "rear": True},
    {"hex": "ISMAILIA", "kind": "airfield", "room": 6, "supplied": True, "name": "Ismailia", "side": C, "rear": True},
    # 34 heavy and 8 light guns [OH ch. VI].
    {"hex": "MALTA", "kind": "airfield", "supplied": True, "name": "Malta", "side": C, "level": 4, "aa": 10, "rear": True},
]
ANCHORS = {"Gazala": (23.36, 32.15), "Tobruk": TOBRUK, "Bardia": (25.09, 31.76), "Giarabub": (24.52, 29.74), "Sidi Barrani": (25.92, 31.61), "Mersa Matruh": (27.24, 31.35), "Alexandria": (29.90, 31.20), "Cairo": (31.24, 30.05)}
distances = {b: [{"hex": at[n], "distance": hexes_between(p, q)} for n, q in ANCHORS.items()] for b, p in OFF.items()}
squadrons = []


def wing(name, side, where, kind, planes, fit=0.7):
    """A group or squadron, in counters of up to 12 or 20 planes. About 70 in 100 were fit to fly [OH ch. V]."""
    most, up = (12, 9) if side == A else (20, 15)
    parts = -(-planes // most)
    for i in range(parts):
        n = planes // parts + (i < planes % parts)
        squadrons.append({"id": f"{name}{'-' + 'ABCD'[i] if parts > 1 else ''}", "side": side, "nation": "italian" if side == A else "commonwealth",
                          "hex": base.get(where, where), "planes": [{"type": kind, "count": n, "ready": min(up, round(n * fit))}], "pilots": []})


# Italian groups [WP]. Where the table gives no number: 18 bombers, which makes the 110 S.M. 79 the article counts.
for name, where, kind, planes in (
        ("8-Gruppo", "DERNA", "CR42", 11), ("10-Gruppo", "Bir el Gobi", "CR42", 22), ("13-Gruppo", "BENGHAZI", "CR42", 28), ("151-Gruppo-Derna", "DERNA", "CR42", 10), ("151-Gruppo-Gazala", "Ain el Gazala", "CR42", 20),
        ("12-Gruppo-Fighter", "Tobruk T2", "CR32", 10), ("16-Gruppo-Fighter", "Tobruk T2", "CR32", 10), ("12-Gruppo-Attack", "Tobruk T2", "Ba65", 7), ("16-Gruppo-Attack", "Tobruk T2", "Ba65", 5),
        ("32-Gruppo", "DERNA", "SM79", 5), ("33-Gruppo", "BENGHAZI", "SM79", 18), ("46-Gruppo", "BENGHAZI", "SM79", 18), ("47-Gruppo", "BENGHAZI", "SM79", 18),
        ("35-Gruppo", "El Adem", "SM79", 18), ("36-Gruppo", "Ain el Gazala", "SM79", 18), ("44-Gruppo", "El Adem", "SM79", 11), ("175-Gruppo", "Gambut", "SM79", 5),
        ("54-Gruppo", "Ain el Gazala", "SM81", 13), ("63-Gruppo", "Gambut", "Ro37bis", 16), ("64-Gruppo", "Gambut", "Ro37bis", 6), ("73-Gruppo", "Menastir", "Ro37bis", 7)):
    wing(name, A, where, kind, planes)
wing("7-Gruppo", A, "DERNA", "Ba88", 32, 0.3)  # hardly fit for the desert, est.
# Squadrons in Egypt [AF, OH ch. X]; planes in each est. from 75 Gladiators, 24 Lysanders and 10 Sunderlands in May and 24 Blenheims flown in by August.
for name, where, kind, planes in (
        ("No.33", "Fuka", "Gladiator", 16), ("No.80", "Amiriya", "Gladiator", 16), ("No.112", "Maaten Bagush", "Gladiator", 16), ("No.274", "Amiriya", "HurricaneI", 12),
        ("No.55", "Fuka", "BlenheimI", 16), ("No.113", "Maaten Bagush", "BlenheimIV", 16), ("No.211", "El Daba", "BlenheimI", 16), ("No.30", "ISMAILIA", "BlenheimIVF", 12),
        ("No.208", "Mersa Matruh", "Lysander", 16), ("No.216", "Heliopolis", "Bombay", 12), ("No.70", "Helwan", "Valentia", 6), ("No.230", at["Alexandria"], "Sunderland", 8),
        ("Eagle-Swordfish", "Maaten Bagush", "Swordfish", 12), ("Malta-fighters", "MALTA", "HurricaneI", 8), ("Malta-gladiators", "MALTA", "SeaGladiator", 3),
        ("Malta-swordfish", "MALTA", "Swordfish", 12), ("Malta-scouts", "MALTA", "Maryland", 3)):
    wing(name, C, where, kind, planes)
air = {
    "facilities": facilities, "squadrons": squadrons, "offMapDistances": distances,
    # The first planes flown across Africa from Takoradi left on 20 September; then half of the monthly dozen at a time [OH ch. X].
    "reinforcements": [{"turn": t, "side": C, "nation": "commonwealth", "type": k, "count": n} for t, k, n in ((3, "HurricaneI", 6), (3, "BlenheimIV", 1), (5, "HurricaneI", 6), (5, "BlenheimIV", 6))],
}

own_lorries(units + [r["unit"] for r in late])
s = rules["supply"]
full = {"ammo": s["maxAmmo"], "fuel": s["maxFuel"]}
dump = lambda side, where, count=1, **k: {"side": side, "hex": at[where], **full, "count": count, **k}
goal = lambda side, name, *where, **k: {"side": side, "name": name, "all": [{"kind": "holdSupplied", "hexes": [at[w] for w in where], "occupied": True, **k}]}
control = {at[n]: A for n in ("Tobruk", "Bardia", "Fort Capuzzo", "Sidi Omar", "Fort Maddalena", "Giarabub", "Gambut", "El Adem", "Gazala")}
control.update({at[n]: C for n in ("Sollum", "Buq Buq", "Sidi Barrani", "Sofafi", "Maktila", "Mersa Matruh", "Siwa", "Fuka", "El Daba", "El Alamein", "Alexandria", "Cairo")})
scenario = {
    "id": "italian-advance-1940", "name": "The Italian Advance into Egypt",
    "description": "September and October 1940: the Italian 10th Army crosses the frontier wire. The British screen falls back on Mersa Matruh and waits for tanks from home. Six Game-Turns.",
    "startNotes": [{"side": A, "abstractSupply": True, "text": "Giarabub and the Sirte Division at Gambut begin out of reach of any dump, so they have no ammunition and would surrender if attacked. Send a supply unit, or lead the division back to Tobruk or Bardia."}],
    "firstTurn": 1, "lastTurn": 6, "fixedInitiative": {"1": A}, "units": units, "reinforcements": late,
    "supply": [dump(A, "Tobruk", 2), dump(A, "Bardia", 3), dump(A, "Fort Capuzzo", 3), dump(A, "Sidi Omar", 2),
               dump(C, "Sidi Barrani"), dump(C, "Mersa Matruh", 3), dump(C, "Fuka"), dump(C, "El Daba", 2), dump(C, "Alexandria", 2)],
    "supplySources": {A: [at["Tobruk"]], C: [at["Alexandria"], at["Cairo"]]}, "supplyBases": {A: [at["Tobruk"]], C: [at["Alexandria"], at["Cairo"]]},
    "convoyTrucks": {A: 120, C: 120}, "railhead": {C: at["Mersa Matruh"]}, "control": control,
    # 15 of the 85 cruisers were in the workshops [OH ch. XI]
    "brokenDown": [{"side": C, "hex": at["Alexandria"], "type": "a9", "toe": 2}, {"side": C, "hex": at["Alexandria"], "type": "a10", "toe": 1}],
    "trainingHexes": {A: [at["Tobruk"]], C: [at["Alexandria"], at["Cairo"]]}, "prisonerDeparture": {C: [at["Alexandria"], at["Cairo"]], A: [at["Tobruk"]]},
    "repairFacilities": [{"hex": at["Tobruk"], "kind": "temporary"}, {"hex": at["Mersa Matruh"], "kind": "temporary"}, {"hex": at["Alexandria"], "kind": "major"}],
    "setup": {"groups": [
        {"id": "ita-tankettes", "side": A, "label": "Light tank battalions of the second line: within four hexes of Bardia", "area": {"within": {"of": at["Bardia"], "hexes": 4}}},
        {"id": "bri-armour", "side": C, "label": "Armoured brigades: within six hexes of Mersa Matruh", "area": {"within": {"of": at["Mersa Matruh"], "hexes": 6}}},
    ]},
    # A drive that reached the historical halt line at Sidi Barrani is the even result.
    "victory": [goal(A, "Italian triumph", "Alexandria"), goal(C, "Commonwealth triumph", "Bardia"), goal(A, "Italian victory", "Mersa Matruh"),
                goal(C, "Commonwealth victory", "Sidi Barrani"), goal(A, "Narrow Italian victory: the historical halt line", "Sidi Barrani")],
    "ships": ships, "fleetPort": at["Alexandria"], "fleetFromTurn": 1, "hulk": {"name": "San Giorgio", "side": A, "hex": at["Tobruk"], "gun": 2, "aa": 6},
    "logistics": logistics, "air": air, "noAces": True, "convoyTrucksAir": {A: 125, C: 125},
    # Guns that only matter against planes stay out when there are none.
    "abstractAntiAir": {"units": [], "elements": [{"type": "c76-aa"}, {"type": "bofors"}, {"type": "qf-37"}]},
    "offensives": [{"side": A, "name": "The advance on Sidi Barrani", "fromTurn": 1, "toTurn": 2}],
}

types = {p["type"] for q in squadrons for p in q["planes"]} | {r["type"] for r in air["reinforcements"]}
assert types <= set(rules["air"]["aircraft"]), types
used = {e["type"] for u in units + [r["unit"] for r in late] for e in u["elements"]} | {"guard", "ital-inf", "uk-inf", "lrdg"}
os.makedirs(OUT, exist_ok=True)


def write(name, value):
    with open(os.path.join(OUT, name), "w", encoding="utf-8", newline="\n") as f:
        json.dump(value, f, separators=(",", ":"), ensure_ascii=False)
        f.write("\n")


write("map-east.json", {"notice": MAP["notice"], "hexes": {h: t for h, t in MAP["hexes"].items() if h in here},
                        **{k: keep(MAP[k]) for k in ("hexsides", "roads", "tracks", "railroads")}})
write("italian-advance-1940.json", {"maps": ["map-east.json"], "rules": rules, "terrain": NUMBERS["terrain"], "hexsideTypes": NUMBERS["hexsideTypes"],
                                    "elementTypes": {k: v for k, v in elements.items() if k in used}, "places": places, "scenario": scenario})
write("wells.json", wells)
print(len(squadrons), "squadrons,", {n: h for n, h in base.items()})
print(json.dumps(logistics["lanes"]), json.dumps(distances))
print(len(units), "units,", len(late), "arriving later,", len(here), "hexes")
