"""Write the public Italian Campaign: September 1940 to the middle of February 1941, on the whole map.

    python tools/scenarios/make_campaign_1940.py

It starts from make_scenario.py (which it runs, and which writes its own files as always) and adds the rest of
Cyrenaica, the arrivals and departures of five months, and Malta. The pace of replacements is in numbers.json with the other rules. Further sources:
  [OH]  Playfair, vol. I, ch. X, XIII, XIV, XV and XIX, on HyperWar
  [OB]  Wikipedia, Operation Compass, orders of battle for December 1940
  [BG]  Wikipedia, Babini Group
Game-Turn 1 is the third week of September 1940 and every month has four: 9 December falls in Game-Turn 12, the
capture of Bardia in 15, Tobruk in 17, Beda Fomm in 19. "est.": estimated.
"""
import json
import os

import make_scenario as sep
import pilots

A, C, MAP, at, unit, spot = sep.A, sep.C, sep.MAP, sep.at, sep.unit, sep.spot
NUMBERS = sep.NUMBERS
glob = sep.glob
COLUMNS = max(glob(h) for h in MAP["hexes"])
copy = lambda x: json.loads(json.dumps(x))

elements = sep.elements

# --- Rules the short scenario has no use for: replacements and long-range patrols ----------------------------------------
LAST = 20
rules = copy(sep.rules)
rules["training"]["costs"] = NUMBERS["rules"]["training"]["costs"]
early = lambda columns: [c for c in columns if c["from"] <= LAST]
FITS = {"ital-inf": ["ital-motor", "blackshirt", "libyan", "bersaglieri", "bers-moto"], "uk-cars": ["nz-cav"]}
items = [{**i, "bands": early(i["bands"]), **({"fits": FITS[i["type"]]} if i.get("type") in FITS else {})} for i in NUMBERS["rules"]["production"]["items"]
         if early(i["bands"]) and i["id"] != "ita-o75"]  # no unit here has the 75/18
rolled = NUMBERS["rules"]["production"]["rolled"]
rules["production"] = {"items": items, "delay": NUMBERS["rules"]["production"]["delay"], "spreadStages": [C], "rolled": {
    "side": C, "infantry": {"type": "uk-inf", "fits": ["uk-motor", "in-inf", "nz-inf", "aus-inf"], "columns": early(rolled["infantry"])},
    "trucks": {k: early(v) for k, v in rolled["trucks"].items()}}}
rules["raiders"] = {**NUMBERS["rules"]["raiders"], "nations": {C: ["commonwealth"], A: []}, "maxPerSide": {C: 2, A: 0}}

# --- Places ---------------------------------------------------------------------------------------------------------------
PLACE = {**sep.PLACE, "Benghazi": {"majorCity": True, "port": True}, "Derna": {"port": True}}
places = [{**p, **PLACE.get(p["name"], {})} for p in MAP["places"]]
for p in places:
    if p.get("majorCity"):
        p["kind"] = "city"
EDGE = at["Arco dei Fileni"]

# --- Units ------------------------------------------------------------------------------------------------------------------
september, september_late = len(sep.units), len(sep.late)
IN = lambda *names: [at[n] for n in names]


def later(turn, others=()):
    """The unit just listed as arriving may land elsewhere when its place is taken."""
    sep.late[-1]["turn"] = turn
    if others:
        sep.late[-1]["alternatives"] = [sep.late[-1]["unit"]["hex"], *IN(*others)]


# The rear of the 10th Army in September. Garrisons est. unless marked.
unit("ita-gar-derna", "Derna Garrison", "Der Gar", A, "battalion", "Derna", [("ital-inf", 5), ("s105", 1), ("c75", 1), ("c20", 1)], garrison=True)
unit("ita-gar-benghazi", "Benghazi Garrison", "Ben Gar", A, "battalion", "Benghazi", [("ital-inf", 6), ("s149", 1), ("s105", 1), ("c75", 1), ("c76-aa", 3), ("c20", 2)], garrison=True)
unit("ita-gar-jalo", "Jalo Garrison", "Jalo Gar", A, "battalion", "Jalo", [("libyan", 5), ("ital-mg", 4), ("c47", 2), ("c20", 1)], garrison=True)  # [OB]
unit("ita-libyan-para", "Libyan Parachute Regiment", "Lib Par", A, "battalion", "Barce", [("libyan", 9)], morale=1)  # two battalions [OB], strength est.
# The guns of the frontier guard stood in the works and could not be moved; how many of them faced the sea is est., as are the coast guns of Derna and Benghazi.
unit("ita-gaf-bardia", "Bardia Frontier Guard", "GaF Bar", A, "brigade", "Bardia", [("ital-hq", 1), ("ital-inf", 8), ("ital-inf", 8), ("ital-mg", 7), ("f75", 8), ("f105", 6), ("s105", 1), ("s149", 1), ("c47", 6)], morale=-1, garrison=True)  # 2,500 men, 17 batteries, 3 anti-tank companies [OB]
unit("ita-gaf-tobruk", "Tobruk Frontier Guard", "GaF Tob", A, "brigade", "Tobruk", [("ital-hq", 1), ("ital-inf", 10), ("ital-mg", 11), ("f75", 4), ("f105", 4), ("s105", 2), ("s149", 2)], morale=-1, garrison=True)  # 2,300 men, two groups and ten coast batteries [OB]
unit("ita-10-corps-guns", "10th Corps Artillery", "10 Art", A, "battalion", "Tobruk", [("c105", 6)])  # [OB], guns est.
unit("ita-20-corps-guns", "20th Corps Artillery", "20 Art", A, "battalion", "Tobruk", [("c105", 6)])

L, NEW = len(sep.late), dict(morale=0)
unit("ita-iii-m", "III Medium Tank Battalion", "III M", A, "battalion", "Benghazi", [("m13", 7)], turn=2)  # 37 tanks, late September [BG]
unit("ita-babini", "Babini Group", "Babini", A, "superBrigade", "Gambut", [("ital-armd-hq", 1), ("bers-moto", 6), ("c75", 3), ("o100", 3), ("c47", 4), ("ital-eng", 1)], turn=10, trucks=(5, 25, 5))  # formed near Tobruk on 25 November [BG, OB]
later(10, ("Tobruk", "Derna", "Benghazi"))
unit("ita-v-m", "V Medium Tank Battalion", "V M", A, "battalion", "Benghazi", [("m13", 7)], turn=13)  # December [BG]
unit("ita-sabratha", "60th Infantry Division Sabratha", "Sabr", A, "division", "Derna", sep.foot_division("ital-inf"), morale=-1, trucks=(5, 20, 5), turn=14, **sep.FOOT)  # [OH ch. XV, OB]
later(14, ("Benghazi", "Arco dei Fileni"))
unit("ita-10-bers", "10th Bersaglieri Regiment", "10 Bers", A, "brigade", "Benghazi", [("ital-hq", 1), ("bersaglieri", 6), ("bersaglieri", 6), ("bersaglieri", 6), ("c65", 1)], morale=1, trucks=(5, 15, 0), turn=15, orgType="ital-bersaglieri-regiment")  # [OB], date est.
later(15, ("Arco dei Fileni",))
unit("ita-vii-aa", "VII Anti-Aircraft Group", "VII AA", A, "battalion", "Benghazi", [("c76-aa", 3)], turn=15)  # [OB], date est.
later(15, ("Arco dei Fileni",))
unit("ita-tripoli-guns", "Artillery from Tripolitania", "Trip Art", A, "battalion", "Benghazi", [("c75", 6), ("o100", 3)], morale=-1, turn=16)  # groups of the Savona, Pavia and Brescia divisions [Wikipedia, Tenth Army], date est.
later(16, ("Arco dei Fileni",))
unit("ita-vi-m", "VI Medium Tank Battalion", "VI M", A, "battalion", "Benghazi", [("m13", 7)], morale=-1, trainedMorale=0, turn=17)  # 22 January, untrained [BG]
later(17, ("Arco dei Fileni",))
unit("ita-xxi-m", "XXI Medium Tank Battalion", "XXI M", A, "battalion", "Benghazi", [("m13", 7)], morale=-1, trainedMorale=0, turn=17)
later(17, ("Arco dei Fileni",))
unit("ita-bignami", "Bignami Column", "Bignami", A, "brigade", "Benghazi", [("ital-hq", 1), ("ital-mg", 5), ("ital-mg", 5), ("c75", 3)], trucks=(5, 15, 0), turn=17)  # [OB]
later(17, ("Arco dei Fileni",))

unit("bri-rnf", "1st Royal Northumberland Fusiliers", "1 RNF", C, "battalion", "El Daba", [("uk-mg", 7)], morale=1)  # machine guns [OB], place est.
unit("ind-7", "7th Indian Infantry Brigade", "7 Ind", C, "brigade", "Alexandria", sep.brigade("in-inf", "qf-18-25", 3), morale=1, turn=6, **sep.GROUP)  # four battalions landed in the autumn [OH ch. XIII], date est.
unit("bri-106-rha", "106th Royal Horse Artillery", "106 RHA", C, "battalion", "Alexandria", [("qf-2", 6), ("bofors", 6)], morale=1, turn=8)  # [OB], date est.
unit("bri-64-med", "64th Medium Regiment", "64 Med", C, "battalion", "Alexandria", [("bl-6in", 4)], turn=10)  # two medium regiments landed by the end of the year [OH ch. XIII]; est.
unit("bri-field-new", "1st Field Regiment from Home", "Fd Rgt", C, "battalion", "Alexandria", [("qf-25", 6)], turn=9)  # one of three [OH ch. XIII]; the others are with the brigades
# 6th Australian Division: one brigade in the desert by the middle of December, the whole by its end [OH ch. XIV]. Only two
# field regiments, one with old guns, and eleven anti-tank guns in the brigades [OH ch. XV].
australian = lambda guns: [("uk-hq-eng", 1)] + [("aus-inf", 7)] * 3 + guns + [("qf-2", 1)]
unit("aus-16", "16th Australian Infantry Brigade", "16 Aus", C, "brigade", "Alexandria", australian([("qf-25", 6)]), morale=2, trucks=(0, 15, 0), turn=12, **sep.GROUP)
unit("aus-17", "17th Australian Infantry Brigade", "17 Aus", C, "brigade", "Alexandria", australian([("qf-18-25", 6)]), morale=2, trucks=(0, 15, 0), turn=13, **sep.GROUP)
unit("aus-19", "19th Australian Infantry Brigade", "19 Aus", C, "brigade", "Alexandria", australian([]), morale=2, trucks=(0, 15, 0), turn=13, **sep.GROUP)
unit("aus-6-cav", "6th Australian Divisional Cavalry", "6 Cav", C, "battalion", "Alexandria", [("nz-cav", 5)], morale=2, turn=12)  # one squadron at Bardia, the rest at the oases [OH ch. XV]
# The first of 2nd Armoured Division [OH ch. XV and XIX]: it landed about New Year and was in Cyrenaica by 7 to 9 February.
unit("bri-1-kdg", "1st King's Dragoon Guards", "KDG", C, "battalion", "Alexandria", [("uk-cars", 6)], morale=0, trainedMorale=1, turn=16)
unit("bri-2-armd-cruisers", "Cruiser Regiments of 2nd Armoured Division", "2 AD", C, "brigade", "Alexandria", [("uk-hq", 1), ("a13", 5), ("a10", 5, True), ("a13", 5), ("a10", 5, True)], morale=0, trainedMorale=1, trucks=(0, 10, 0), turn=17, **sep.ARMOUR)  # about 50 tanks each, est.
# Neither had been in the desert or trained there [OH ch. XIX], so they start a point of morale short, est.
assert L >= september_late
withdrawals = [
    # 4th Indian Division left for the Sudan as soon as Sidi Barrani had fallen [OH ch. XIV]; its third brigade followed, est.
    {"turn": 13, "stage": 1, "side": C, "units": ["ind-5", "ind-11"]}, {"turn": 15, "stage": 1, "side": C, "units": ["ind-7"]},
]
changes = [{"turn": 12, "stage": 1, "unitId": "bri-matruh", "name": "Selby Force", "short": "Selby", "free": True}]  # [OH ch. XIV]

# --- The fleet ---------------------------------------------------------------------------------------------------------------
ships = copy(sep.ships) + [
    {"id": "barham", "name": "Barham", "kind": "BB", "gun": 6, "aa": 12, "at": "port", "arrives": {"turn": 9, "stage": 1}},
    {"id": "terror", "name": "Terror (monitor)", "kind": "CA", "gun": 4, "aa": 4, "at": "port", "arrives": {"turn": 11, "stage": 1}},  # two 15-inch guns; ratings est.
]
rules["travel"]["supplyPorts"] = IN("Alexandria", "Mersa Matruh", "Tobruk", "Benghazi")

# --- Supplies ---------------------------------------------------------------------------------------------------------------
store, port, hexes_between = sep.store, sep.port, sep.hexes_between
logistics = copy(sep.logistics)
logistics["dumps"] += [store(A, "Benghazi", 400, 3000, 1200), store(A, "Derna", 100, 800, 300), store(A, "Barce", 0, 200, 100), store(A, "Jalo", 40, 40, 80),
                       store(A, "Benghazi", 100, 1000, 0, air=True), store(A, "Derna", 50, 500, 0, air=True)]  # est.
logistics["convoys"] += [sep.lorries(A, "Benghazi", 10, 60, 20)]  # est.
logistics["ports"] += [{**port("Benghazi", 3, 2500, 2, 5), "clearCost": {"ammo": 100, "stores": 50}, "clearEngineers": 2, "troopShare": 0.25}, port("Derna", 1, 300, "one", 1)]
WESTERN = {"Benghazi": (20.07, 32.12), "Derna": (22.64, 32.77), "Tobruk": sep.TOBRUK}


CRETE = (25.14, 35.33)  # Heraklion, for the scenarios that reach the summer of 1941
from_crete = {}


def lane(number, name, to, route, columns):
    points = [((a[0] * (9 - i) + b[0] * i) / 9, (a[1] * (9 - i) + b[1] * i) / 9) for a, b in zip(route, route[1:]) for i in range(10)]
    near = lambda p: min(hexes_between(p, q) for q in points)
    from_crete[number] = near(CRETE)
    return {"id": number, "name": name, "port": to, "bombing": columns, "bases": {k: near(OFF[k]) for k in ("MALTA", "ITALY")},
            "rally": [{"name": n, "hex": at[n], "extra": 0, "distance": near(p)} for n, p in WESTERN.items()]}


OFF = {"MALTA": sep.OFF["MALTA"], "ISMAILIA": sep.OFF["ISMAILIA"], "ITALY": (15.00, 37.40), "TRIPOLI": (13.16, 32.67)}  # Catania and Castel Benito
logistics["lanes"] = [lane(1, "West of Sicily to Tripoli", "tripoli", [(13.4, 38.1), (11.5, 37.3), (11.5, 34.5), (13.2, 32.9)], [90, 72, 57, 40, 20]),
                      lane(2, "Tripoli to Benghazi", at["Benghazi"], [(13.2, 32.9), (15.3, 32.6), (20.0, 32.1)], [90, 77, 67, 57, 45, 30, 18]),
                      lane(3, "Italy to Tobruk", at["Tobruk"], [(17.2, 40.4), (19.0, 38.5), (21.5, 34.0), (23.9, 32.2)], [100, 90, 77, 67, 57, 45, 30])]
logistics["rear"] = {"side": A, "hex": EDGE, "shipHex": at["Benghazi"], "trucks": {"light": 20, "medium": 120, "heavy": 40}, "ships": [1000, 1000, 1000],
                     "stations": [{"id": "tripoli", "name": "Tripoli", "stock": {"ammo": 400, "fuel": 4000, "stores": 1000, "water": 0}, "truckStages": 2, "shipStages": 2, "port": {"efficiency": 10, "tons": 15000}}]}
wells = dict(sep.wells)
wells.update({at[n]: "village" for n in ("Benghazi", "Derna", "Barce", "Agedabia", "El Agheila", "Mersa Brega", "Ghemines", "Soluch", "Msus", "Antelat", "Mechili", "Maraua", "Slonta", "Cyrene", "Giovanni Berta", "Martuba", "Tmimi", "Arco dei Fileni")})
wells.update({at[n]: "oasis" for n in ("Jalo", "Marada")})
for lon, lat in ((22.9, 31.9), (22.4, 31.6), (21.7, 31.7), (21.9, 31.2), (21.2, 31.1), (20.7, 30.7)):
    wells.setdefault(spot(lon, lat), "bir")  # est.

# --- In the air ---------------------------------------------------------------------------------------------------------------
FIELDS = {  # used by either side in the winter [OH ch. XIV, XV, XIX]
    "Martuba": (22.75, 32.55, "airfield"), "Tmimi": (22.95, 32.32, "strip"), "Derna (Siret el Chreiba)": (22.55, 32.70, "airfield"), "Mechili": (22.28, 32.13, "strip"),
    "Maraua": (21.45, 32.47, "strip"), "Apollonia": (21.95, 32.87, "strip"), "Barce": (20.92, 32.45, "airfield"), "Benina": (20.27, 32.10, "airfield"), "Berka": (20.08, 32.05, "airfield"),
    "Soluch": (20.28, 31.64, "strip"), "El Magrun": (20.10, 31.45, "strip"), "Agedabia": (20.20, 30.72, "strip"),
}
base = {**sep.base, **{n: spot(x, y, (*sep.FIELD, "delta")) for n, (x, y, _) in FIELDS.items()}}
taken = [base[n] for n in FIELDS]
assert len(set(taken)) == len(taken), base
moved = {"DERNA": base["Derna (Siret el Chreiba)"], "BENGHAZI": base["Benina"]}
facilities = [f for f in copy(sep.facilities) if f["hex"] not in moved and f["hex"] != "MALTA"]
facilities += [{"hex": base[n], "kind": k, "name": n} for n, (_, _, k) in FIELDS.items()]
facilities += [
    {"hex": "TRIPOLI", "kind": "airfield", "room": 12, "supplied": True, "name": "Tripoli (Castel Benito)", "side": A, "rear": True},
    {"hex": "ITALY", "kind": "airfield", "level": 30, "supplied": True, "name": "Sicily", "side": A, "rear": True},
    {"hex": "MALTA", "kind": "airfield", "supplied": True, "name": "Malta", "side": C, "level": 4, "rear": True,
     "fields": [{"id": "luqa", "name": "Luqa", "kind": "airfield", "level": 2}, {"id": "halfar", "name": "Hal Far", "kind": "airfield", "level": 1}, {"id": "takali", "name": "Ta Kali", "kind": "airfield", "level": 1},
                {"id": "kalafrana", "name": "Kalafrana", "kind": "basin", "level": 0}, {"id": "harbour", "name": "Grand Harbour", "kind": "alighting", "level": 0}]},
]
ANCHORS = {**sep.ANCHORS, "Benghazi": WESTERN["Benghazi"], "Derna": WESTERN["Derna"], "Agedabia": (20.22, 30.76), "El Agheila": (19.20, 30.26), "Barce": (20.90, 32.49), "Cyrene": (21.86, 32.82), "Tmimi": (23.06, 32.33),
           "Antelat": (20.60, 31.14), "Arco dei Fileni": (18.80, 30.30)}
distances = {b: [{"hex": at[n], "distance": hexes_between(p, q)} for n, q in ANCHORS.items()] for b, p in OFF.items()}
half = len(sep.squadrons)
sep.wing("Sicily Bombers", A, "ITALY", "SM79", 20)  # est.: the raids on Malta were flown by ten to twenty planes
sep.wing("Sicily Fighters", A, "ITALY", "CR42", 12)
squadrons = [{**q, "hex": base["Berka"] if q["hex"] == "BENGHAZI" and q["id"].endswith("-B") else moved.get(q["hex"], q["hex"])} for q in sep.squadrons]
arrive = lambda turn, side, kind, count, **k: {"turn": turn, "side": side, "nation": "italian" if side == A else "commonwealth", "type": kind, "count": count, **k}
malta = {"malta": "MALTA", "harbor": "harbour", "buildFrom": 3, "from": ["ITALY"], "aa": 10, "uses": [None, 0, 0, 0], **copy(NUMBERS["malta"])}  # 34 heavy and 8 light guns [OH ch. VI]
air = {
    "facilities": facilities, "squadrons": squadrons, "offMapDistances": distances, "malta": malta,
    # The monthly flow across Africa, twelve Hurricanes and twelve Blenheims at best [OH ch. X and XIII], est. from November on.
    "reinforcements": copy(sep.air["reinforcements"]) + [
        arrive(3, C, "WellingtonI", 12), arrive(8, C, "WellingtonI", 12), arrive(8, C, "Gladiator", 8), arrive(10, C, "WellingtonI", 12),  # Nos. 70, 37, 38 and 3 R.A.A.F.
        arrive(10, C, "BlenheimI", 36), arrive(11, C, "HurricaneI", 16),  # Nos. 11, 39 and 45 on 21 November, No. 73 in December
        arrive(7, C, "HurricaneI", 6), arrive(9, C, "BlenheimIV", 6), arrive(11, C, "BlenheimIV", 6), arrive(13, C, "HurricaneI", 6), arrive(15, C, "HurricaneI", 12), arrive(15, C, "BlenheimIV", 6), arrive(17, C, "HurricaneI", 12), arrive(19, C, "BlenheimIV", 6),
        arrive(5, C, "Maryland", 4, base="MALTA"), arrive(8, C, "HurricaneI", 4, base="MALTA"), arrive(9, C, "WellingtonI", 8, base="MALTA"),  # [OH ch. XI and XIII]
        # Italian planes: 380 of the first line in December after three months' losses, a few more in the winter [OH ch. XIX]; est.
        arrive(5, A, "CR42", 12), arrive(5, A, "SM79", 9), arrive(9, A, "CR42", 12), arrive(9, A, "SM79", 9), arrive(13, A, "CR42", 18), arrive(14, A, "G50", 24), arrive(14, A, "SM79", 9), arrive(17, A, "CR42", 9)],
    # Squadrons sent to Greece [OH ch. XIV note, XV]: Nos. 30, 80 and 211 in November, one Gladiator and one Blenheim squadron in January.
    "withdrawals": [{"turn": t, "side": C, "kind": k, "count": 1, "minPlanes": 12} for t, k in ((7, "fighter"), (9, "fighter"), (10, "bomber"), (16, "fighter"), (17, "bomber"))],
}
air["reinforcements"].sort(key=lambda r: r["turn"])
air["pilotArrivals"] = pilots.arrivals(1, LAST)  # no Germans: their first squadrons are left out here

# --- What a player may place ---------------------------------------------------------------------------------------------------
# The frontier: 25 degrees east, a hex further where the Libyan forts and Giarabub stand on it.
rows = sorted({int(h[1:3]) for h in MAP["hexes"]})
border = [f"C{r:02d}{10 if r < 47 else 14}" for r in rows]  # north of Sollum the coast belongs to Bardia
west_of = lambda n: glob(at[n]) < glob(next(b for b in border if b[1:3] == at[n][1:3]))
assert all(west_of(n) for n in ("Bardia", "Fort Capuzzo", "Sidi Omar", "Fort Maddalena", "Giarabub")) and not any(west_of(n) for n in ("Sollum", "Siwa"))
groups = [
    {"id": "ita-reserve", "side": A, "label": "Divisions of the second line: within twelve hexes of Tobruk, in Libya", "area": {"border": "west", "within": {"of": at["Tobruk"], "hexes": 12}}},
    {"id": "ita-guns", "side": A, "label": "Corps artillery and parachutists: anywhere in Libya", "area": {"border": "west"}},
    {"id": "ita-depots", "side": A, "label": "Supplies of the second line: in Libya, more than four hexes from the enemy", "area": {"border": "west", "enemyBeyond": 4}},
    {"id": "ita-lorries", "side": A, "label": "Lorries: in Libya, with a combat unit, at a dump, or in a town or oasis", "area": {"border": "west"}},
    {"id": "ita-air", "side": A, "label": "Squadrons: any airfield in Libya with room", "area": {"border": "west"}, "squadrons": True},
    {"id": "bri-infantry", "side": C, "label": "Infantry brigades: Mersa Matruh or east of it, within twenty hexes of El Daba", "area": {"border": "east", "enemyBeyond": 10, "within": {"of": at["El Daba"], "hexes": 20}}},
    {"id": "bri-guns", "side": C, "label": "Artillery and machine guns: anywhere in Egypt", "area": {"border": "east"}},
    {"id": "bri-depots", "side": C, "label": "Supplies behind Mersa Matruh: in Egypt, more than four hexes from the enemy", "area": {"border": "east", "enemyBeyond": 4}},
    {"id": "bri-lorries", "side": C, "label": "Lorries: in Egypt, with a combat unit, at a dump, or in a town or oasis", "area": {"border": "east"}},
    {"id": "bri-air", "side": C, "label": "Squadrons: any airfield in Egypt with room", "area": {"border": "east"}, "squadrons": True},
]
FREE = {"ita-reserve": ["ita-catanzaro", "ita-3-gennaio", "ita-sirte", "ita-28-ottobre"], "ita-guns": ["ita-corps-guns", "ita-10-corps-guns", "ita-20-corps-guns", "ita-libyan-para"],
        "bri-infantry": ["ind-5", "ind-11", "bri-16", "nz-4"], "bri-guns": ["bri-7-med", "bri-104-rha", "bri-51-field", "bri-rnf"]}
for u in sep.units:
    for g, ids in FREE.items():
        if u["id"] in ids:
            u["setup"] = g
assert sum("setup" in u for u in sep.units) == sum(map(len, FREE.values())) + 5
freed = lambda things: [{**d, "setup": "ita-depots" if d["side"] == A else "bri-depots"} if d["hex"] in IN("Gambut", "El Adem", "Benghazi", "Derna", "Fuka", "El Daba") and not d.get("air") else d for d in things]
logistics["dumps"] = freed(logistics["dumps"])
logistics["convoys"] = [{**c, "setup": "ita-lorries" if c["side"] == A else "bri-lorries"} for c in logistics["convoys"]]

# --- The whole ---------------------------------------------------------------------------------------------------------------
sep.own_lorries(sep.units + [r["unit"] for r in sep.late])
s = copy(sep.scenario)
dump, goal = sep.dump, sep.goal
control = {**s["control"], **{at[n]: A for n in ("Benghazi", "Derna", "Barce", "Mechili", "Agedabia", "Mersa Brega", "El Agheila", "Jalo", "Msus", "Arco dei Fileni")}}
worth = lambda name, axis, commonwealth: {"name": name, "hexes": [at[name]], "points": {A: axis, C: commonwealth}}
s.update({
    "id": "italian-campaign-1940", "name": "The Italian Campaign",
    "description": "September 1940 to February 1941: the Italian 10th Army marches into Egypt, and in December the Western Desert Force strikes back. In 1940 it ended with the Italians driven out of Cyrenaica. Twenty Game-Turns, from the Nile to El Agheila.",
    "lastTurn": LAST, "units": sep.units[:], "reinforcements": sorted(sep.late, key=lambda r: r["turn"]), "withdrawals": withdrawals, "withdrawalHexes": {C: IN("Alexandria", "Cairo")},
    "unitChanges": changes, "ships": ships, "supply": freed(s["supply"] + [dump(A, "Benghazi", 3), dump(A, "Derna"), dump(A, "Tobruk")]),
    "setup": {"border": border, "groups": s["setup"]["groups"] + groups},
    "supplySources": {A: [at["Tobruk"], at["Benghazi"], EDGE], C: IN("Alexandria", "Cairo")}, "supplyBases": {A: [at["Tobruk"], at["Benghazi"], EDGE], C: IN("Alexandria", "Cairo")},
    "control": control, "westLimit": {C: 5}, "trainingHexes": {A: [*IN("Benghazi", "Tobruk"), EDGE], C: IN("Alexandria", "Cairo")}, "prisonerDeparture": {C: IN("Alexandria", "Cairo"), A: [EDGE]},
    "repairFacilities": s["repairFacilities"] + [{"hex": at["Benghazi"], "kind": "temporary"}, {"hex": at["Cairo"], "kind": "major"}],
    "productionFrom": 7, "productionHexes": {C: IN("Alexandria", "Cairo"), A: [*IN("Benghazi", "Tobruk"), EDGE]},
    "offMap": {"side": A, "edge": EDGE, "road": [EDGE, at["El Agheila"]], "boxes": [{"id": "SIRTICA", "name": "Sirtica"}, {"id": "TRIPOLI", "name": "Tripoli"}],
               "stages": [{"between": ["TRIPOLI", "SIRTICA"], "stages": [1, 1, 3]}, {"between": ["TRIPOLI", "map"], "stages": [2, 2, 6]}, {"between": ["SIRTICA", "map"], "stages": [1, 1, 3]}]},
    # Tobruk decides: the Italians win while they hold the frontier, the British once Tobruk is theirs.
    "victory": [goal(A, "Italian triumph", "Alexandria")],
    "victoryPoints": {"wipeout": {"side": A, "name": "Commonwealth triumph: the 10th Army destroyed", "supplyLine": 90}, "supplyLine": 90, "name": "Narrow victory",
                      "margin": [{"atLeast": 30, "name": "Victory"}, {"atLeast": 100, "name": "Decisive victory"}],
                      "locations": [worth("Mersa Matruh", 60, 0), worth("Siwa", 10, 0), worth("Sidi Barrani", 20, 5), worth("Bardia", 10, 20), worth("Giarabub", 5, 5), worth("Tobruk", 20, 40),
                                    worth("Derna", 10, 20), worth("Benghazi", 10, 40), worth("Agedabia", 5, 10), worth("El Agheila", 0, 25)]},
    "logistics": logistics, "air": air, "harborAttackBonus": 0,
    "offensives": s["offensives"] + [{"side": C, "name": "Compass", "fromTurn": 12, "toTurn": 20}],
})
s["abstractAntiAir"] = {"units": ["ita-vii-aa"], "elements": s["abstractAntiAir"]["elements"]}
kinds = {p["type"] for q in squadrons for p in q["planes"]} | {r["type"] for r in air["reinforcements"]}
assert kinds <= set(rules["air"]["aircraft"]), kinds
used = {e["type"] for u in s["units"] + [r["unit"] for r in s["reinforcements"]] for e in u["elements"]} | {"guard", "ital-inf", "uk-inf", "lrdg"} | {i["type"] for i in items if "type" in i}
rules["training"]["costs"] = {k: v for k, v in rules["training"]["costs"].items() if k in used}
west = {h for h in MAP["hexes"] if glob(h) < sep.WEST}
sep.write("map-west.json", {"notice": MAP["notice"], "hexes": {h: t for h, t in MAP["hexes"].items() if h in west},
                            **{k: [x for x in MAP[k] if x[0] in west or x[1] in west] for k in ("hexsides", "roads", "tracks", "railroads")}})
sep.write("italian-campaign-1940.json", {"maps": ["map-west.json", "map-east.json"], "rules": rules, "terrain": NUMBERS["terrain"], "hexsideTypes": NUMBERS["hexsideTypes"],
                                         "elementTypes": {k: v for k, v in elements.items() if k in used}, "places": places, "scenario": s})
sep.write("wells.json", wells)
print(len(s["units"]), "units,", len(s["reinforcements"]), "arriving later,", len(squadrons), "squadrons;", {n: base[n] for n in FIELDS})
print([(i["id"], i["total"], i.get("tons")) for i in items])
print(json.dumps(logistics["lanes"]))
