"""Write the public Race to Tobruk: the end of March to the end of June 1941, on the whole map.

    python tools/scenarios/make_race_1941.py

It starts from make_campaign_1940.py (which it runs, and which writes its own files as always). Sources:
  [OH]  Playfair, The Mediterranean and Middle East, vol. II (HMSO 1956), ch. I, II, III and VIII, on HyperWar
  [SB]  Wikipedia, Operation Sonnenblume, orders of battle (tanks of the panzer regiments after Jentz)
  [BA]  Wikipedia, Operation Battleaxe, order of battle
  [PZ]  Wikipedia, 15th Panzer Division, organisation in March 1941
  [AR]  Wikipedia, 132nd Armored Division Ariete, organisation in North Africa
The game begins in the last days of March, in the third Stage of Game-Turn 26, just before the attack on Mersa Brega.
Tobruk was cut off in Game-Turn 28, Brevity falls in 33 and Battleaxe in 37. Units from Tripoli arrive at the western
edge of the map about a week before they fought at the front. "est.": estimated.
"""
import make_campaign_1940 as full
import pilots

sep = full.sep
A, C, MAP, at, unit, spot = sep.A, sep.C, sep.MAP, sep.at, sep.unit, sep.spot
NUMBERS, copy, IN, EDGE = full.NUMBERS, full.copy, full.IN, full.EDGE
FIRST, LAST = 26, 38
sep.units, sep.late = [], []
G = dict(nation="german")

# --- Rules ----------------------------------------------------------------------------------------------------------------
rules = copy(full.rules)
rules["rommel"] = copy(NUMBERS["rules"]["rommel"])
rules["commandos"] = {**NUMBERS["rules"]["commandos"], "units": {"bri-layforce": {"wait": 3, "reembark": True}}}
# The Special Air Service of the later scenarios: raids on parked planes and trips with the Long Range Desert Group.
SAS = {"bri-sas": {"freeGround": True, "raid": {"cp": 3, "percent": [0, 10, 25, 25, 33, 50], "restStages": 6}, "escortCpa": 30}}
production = copy(NUMBERS["rules"]["production"])
running = lambda bands: [b for b in bands if b["from"] <= LAST and b.get("to", LAST) >= FIRST]
FITS = {**full.FITS, "matilda": []}
items = [{**i, "bands": running(i["bands"]), **({"fits": FITS[i["type"]]} if FITS.get(i.get("type")) else {})} for i in production["items"]
         if running(i["bands"]) and i["bands"][0]["from"] + production["delay"].get(i["side"], 0) <= LAST and i["id"] not in ("ita-o75", "ita-l6", "ita-ital-cars", "ita-o149")]  # no unit here has these
rules["production"]["items"] = items
rules["production"]["rolled"]["infantry"] = {"type": "uk-inf", "fits": ["uk-motor", "in-inf", "aus-inf", "pol-inf", "fr-inf"], "columns": running(production["rolled"]["infantry"])}
rules["production"]["rolled"]["trucks"] = {k: running(v) for k, v in production["rolled"]["trucks"].items()}
rules["raiders"]["nations"], rules["raiders"]["maxPerSide"] = {C: ["commonwealth"], A: ["german"]}, {C: 2, A: 1}


def later(turn, stage=1, others=()):
    """The unit just listed as arriving comes in this Stage, and may land elsewhere when its place is taken."""
    r = sep.late[-1]
    r["turn"], r["stage"] = turn, stage
    if others:
        r["alternatives"] = [r["unit"]["hex"], *IN(*others)]


# While no enemy combat unit stands at Mersa Matruh or west of it, a battalion on its way to Tripoli may land at Benghazi instead.
BENGHAZI = {"side": A, "hex": at["Benghazi"], "eastOf": at["Mersa Matruh"], "level": 3, "trucks": 10}


def landings(coming):
    """When each battalion or company from Tripoli landed there: two legs of a Stage each before it reaches the map, three Stages each on foot."""
    stages = rules["stagesPerTurn"]
    for r in coming:
        u = r["unit"]
        if u["side"] != A or u["hex"] != EDGE or u["size"] not in ("battalion", "company"):
            continue
        slow = min(NUMBERS["elementTypes"][e["type"]]["cpa"] for e in u["elements"]) < 15
        then = r["turn"] * stages + r["stage"] - 1 - (6 if slow else 2)
        r["lands"] = {"turn": then // stages, "stage": then % stages + 1}
    return coming


# --- The Axis ---------------------------------------------------------------------------------------------------------------
near = lambda lon, lat: spot(lon, lat)
unit("ger-rommel", "General Rommel", "Rommel", A, "hq", "El Agheila", [("rommel", 1)], **G)
# 5th Light Division: 50 Pz I, 45 Pz II, 71 Pz III and 20 Pz IV on paper [SB], about 70 light and 80 medium in fact [OH ch. I].
unit("ger-pz-5", "5th Panzer Regiment", "Pz 5", A, "brigade", "El Agheila",
     [("ger-hq", 1), ("pz-1", 3), ("pz-2", 4, True), ("pz-3e", 6, True), ("pz-4d", 2, True), ("pz-1", 2), ("pz-2", 5, True), ("pz-3e", 6, True), ("pz-4d", 2, True)], morale=3, trucks=(0, 10, 0), orgType="ger-panzer-regiment", **G)
unit("ger-tank-repair", "Tank Workshop Company", "Workshop", A, "company", "El Agheila", [("ger-tank-repair", 1)], morale=2, **G)  # the regiment's own, strength for the rule of the game
unit("ger-recce-3", "3rd Reconnaissance Unit", "Aufkl 3", A, "battalion", "A2508", [("ger-recce", 6)], morale=3, **G)
for n, where in ((2, near(19.15, 30.12)), (8, "A2508")):  # each with its own engineers and anti-tank guns [OH ch. I]
    unit(f"ger-mg-{n}", f"{'2nd' if n == 2 else '8th'} Machine-Gun Battalion", f"MG {n}", A, "battalion", where, [("ger-mg", 8), ("pak-37", 2), ("ger-eng", 1)], morale=2, trucks=(0, 14, 0), **G)
unit("ger-pzjg-39", "39th Anti-Tank Battalion", "PzJg 39", A, "battalion", "A2508", [("pak-37", 5), ("pak-50", 3)], morale=2, **G)
unit("ger-pzjg-605", "605th Anti-Tank Battalion", "PzJg 605", A, "battalion", near(19.15, 30.12), [("pzjg-1", 7)], morale=2, **G)  # 27 guns, est.
unit("ger-art-75", "1st Battalion, 75th Artillery", "I/75", A, "battalion", "El Agheila", [("lefh-18", 3)], morale=2, **G)  # a 12-gun battery [OH ch. I]
unit("ger-flak-33", "33rd Flak Battalion", "Flak 33", A, "battalion", "El Agheila", [("flak-88", 3), ("flak-20", 3)], morale=2, **G)  # "a few" 88s [OH ch. I]; est.
unit("ger-flak-606", "606th Flak Battalion", "Flak 606", A, "battalion", "A2506", [("flak-20", 5)], morale=1, **G)  # est.
# Italians. Ariete had one medium battalion since 4 March, about half its tanks [AR, OH ch. I]; a second light battalion est.
unit("ita-ariete", "132nd Armoured Division Ariete", "Ariete", A, "division", "A2505",
     [("ital-armd-hq", 1), ("m13", 9), ("l3", 8), ("l3", 8), ("bersaglieri", 5), ("bersaglieri", 5), ("bers-moto", 5), ("c75", 6), ("c47", 5), ("c20", 2), ("ital-eng", 1)], morale=1, trucks=(10, 40, 10), orgType="ital-armoured-division")
unit("ita-brescia", "27th Infantry Division Brescia", "Brescia", A, "division", "A2503", sep.foot_division("ital-inf"), morale=0, trucks=(5, 45, 10), **sep.FOOT)
unit("ita-pavia", "17th Infantry Division Pavia", "Pavia", A, "division", "Arco dei Fileni", sep.foot_division("ital-inf"), morale=0, trucks=(5, 25, 5), **sep.FOOT)
unit("ita-gar-agheila", "El Agheila Garrison", "Agh Gar", A, "battalion", "El Agheila", [("ital-inf", 3), ("c47", 1)], garrison=True)  # est.: someone had to hold the fort and the water behind the advance
unit("ita-marada", "Marada Detachment", "Marada", A, "battalion", "Marada", [("ital-inf", 3), ("c47", 1)])  # occupied on 13 March [OH ch. I], strength est.

west = lambda uid, name, short, size, parts, turn, stage=1, **k: (unit(uid, name, short, A, size, "Arco dei Fileni", parts, turn=turn, **k), later(turn, stage))
west("ger-kradsch-15", "15th Motor-Cycle Battalion", "Krad 15", "battalion", [("ger-moto", 6)], 27, 2, morale=2, **G)  # at Sollum about 12 April [OH ch. II]
west("ger-pzjg-33", "33rd Anti-Tank Battalion", "PzJg 33", "battalion", [("pak-37", 5), ("pak-50", 3)], 27, 3, morale=2, **G)
west("ger-recce-33", "33rd Reconnaissance Unit", "Aufkl 33", "battalion", [("ger-recce", 6)], 28, 1, morale=2, **G)
west("ita-trento", "102nd Motorised Division Trento", "Trento", "division", sep.foot_division("ital-inf"), 28, 1, morale=1, trucks=(10, 70, 15), orgType="ital-motorised-division")  # its 62nd Regiment attacked Tobruk on 16 April [OH ch. II]
west("ger-104", "104th Rifle Regiment", "SR 104", "brigade", [("ger-hq", 1), ("ger-rifle", 7), ("ger-rifle", 7), ("pak-37", 1), ("ig-18", 1)], 30, 1, morale=2, trucks=(0, 18, 0), orgType="ger-rifle-regiment", **G)  # in Africa on 29 April [OH ch. VIII]
west("ger-eng-33", "33rd Engineer Battalion", "Pi 33", "battalion", [("ger-eng", 5)], 30, 1, morale=2, **G)
west("ita-bologna", "25th Infantry Division Bologna", "Bologna", "division", sep.foot_division("ital-inf"), 30, 1, morale=0, trucks=(5, 20, 5), **sep.FOOT)  # moving up from Sirte [OH ch. I], date est.
west("ita-corps-guns-41", "Corps Artillery", "Corps Art", "battalion", [("c105", 6)], 30, 2)  # est.
west("ger-art-33", "33rd Artillery Regiment", "AR 33", "brigade", [("ger-hq", 1), ("lefh-18", 3), ("lefh-18", 3), ("sfh-18", 2), ("k-18", 1)], 31, 1, morale=2, **G)  # three battalions [PZ], guns est.
west("ger-flak-88", "88 mm Battery, 15th Panzer Division", "Flak 15", "battalion", [("flak-88", 1)], 31, 1, morale=2, **G)  # [SB]
# 8th Panzer Regiment: 45 Pz II, 71 Pz III, 20 Pz IV [SB]. Its first battalion reached Sidi Azeiz on 16 May [OH ch. VIII].
west("ger-pz-8-i", "1st Battalion, 8th Panzer Regiment", "I/Pz 8", "battalion", [("pz-2", 4), ("pz-3e", 7), ("pz-4d", 2)], 32, 1, morale=3, **G)
west("ger-pz-8-ii", "2nd Battalion, 8th Panzer Regiment", "II/Pz 8", "battalion", [("pz-2", 5), ("pz-3e", 7), ("pz-4d", 2)], 33, 1, morale=3, **G)
west("ger-115", "115th Rifle Regiment", "SR 115", "brigade", [("ger-hq", 1), ("ger-rifle", 7), ("ger-rifle", 7), ("pak-37", 1), ("ig-18", 1)], 34, 1, morale=2, trucks=(0, 18, 0), orgType="ger-rifle-regiment", **G)  # date est.

# --- The Commonwealth: Cyrenaica Command ------------------------------------------------------------------------------------
FRONT, FLANK = "Mersa Brega", near(19.75, 30.45)
unit("bri-2-support", "2nd Support Group", "2 Spt", C, "brigade", FRONT,
     [("uk-hq", 1), ("uk-motor", 7), ("fr-inf", 1), ("qf-25", 6), ("qf-2", 3), ("uk-mg", 2)], morale=1, trucks=(0, 16, 0), **sep.SUPPORT)  # [OH ch. I, SB]
unit("bri-kdg", "1st King's Dragoon Guards", "KDG", C, "battalion", "A2712", [("uk-cars", 6)], morale=1)
# Twenty-two cruisers and twenty-five light tanks were left on 2 April, breaking down at one in ten miles; 6th R.T.R. had captured M.13s [OH ch. I and II].
unit("bri-3-armd", "3rd Armoured Brigade", "3 Armd", C, "brigade", FLANK,
     [("uk-hq", 1), ("a13", 3), ("a10", 2, True), ("vickers-vi", 6), ("m13", 7), ("qf-25", 3)], morale=1, trucks=(0, 6, 0), **sep.ARMOUR)  # M.13s est.
unit("fre-bim", "1st Marine Infantry Battalion", "1 BIM", C, "battalion", "Msus", [("fr-inf", 4)], morale=1, trucks=(0, 4, 0))  # one company of its at Msus [OH ch. II]
unit("bri-krrc", "1st King's Royal Rifle Corps", "1 KRRC", C, "battalion", "Derna", [("uk-motor", 7)], morale=2, trucks=(0, 7, 0))  # [SB], place est.
# 9th Australian Division: five battalions of two brigades hold the passes above Benghazi, the rest is at Tobruk [OH ch. I]. Five of its eight battalions had lorries.
# It was not fully trained [OH ch. I]: a point of morale short, est., which it can make up in Tobruk or on the Nile.
NEW = {**sep.GROUP, "trainedMorale": 2}
australians = lambda n, *more: [("uk-hq-eng", 1)] + [("aus-inf", 7)] * n + list(more) + [("qf-2", 1)]
unit("aus-20", "20th Australian Infantry Brigade", "20 Aus", C, "brigade", near(20.35, 32.15), australians(3), morale=1, **NEW, trucks=(0, 12, 0), setup="bri-australians")  # Er Regima
unit("aus-26", "26th Australian Infantry Brigade", "26 Aus", C, "brigade", near(20.60, 32.50), australians(2), morale=1, **NEW, trucks=(0, 6, 0), setup="bri-australians")  # Tocra
unit("aus-24", "24th Australian Infantry Brigade", "24 Aus", C, "brigade", "Tobruk", australians(2), morale=1, **NEW)
unit("aus-2-23", "2/23rd Australian Battalion", "2/23", C, "battalion", "Tobruk", [("aus-inf", 7)], morale=1, trainedMorale=2)
unit("aus-pioneers", "2/1st Australian Pioneers", "2/1 Pnr", C, "battalion", "Tobruk", [("aus-inf", 6)], morale=1)
unit("bri-51-field", "51st Field Regiment", "51 Fd", C, "battalion", near(20.35, 32.15), [("qf-25", 6)], morale=1, setup="bri-australians")
unit("bri-rnf", "1st Royal Northumberland Fusiliers", "1 RNF", C, "battalion", "Barce", [("uk-mg", 5)], morale=1, setup="bri-australians")
unit("ind-3-motor", "3rd Indian Motor Brigade", "3 Ind", C, "brigade", "El Adem", [("uk-hq", 1), ("in-inf", 5), ("in-inf", 5), ("in-inf", 5), ("qf-2", 5)], morale=1, trucks=(0, 22, 0), setup="bri-indians")  # with two Australian batteries [SB]
unit("bri-gar-tobruk", "Tobruk Anti-Aircraft Guns", "Tob AA", C, "battalion", "Tobruk", [("qf-37", 4), ("bofors", 7)], morale=1, garrison=True)  # half of the 16 heavy and 59 light guns of mid-April [OH ch. II], est.
unit("bri-gar-benghazi", "Benghazi Anti-Aircraft Guns", "Ben AA", C, "battalion", "Benghazi", [("bofors", 2)], garrison=False)  # est.
# Egypt: garrisons est.
unit("bri-matruh", "Matruh Garrison", "Matruh", C, "brigade", "Mersa Matruh", [("uk-hq", 1)] + [("uk-inf", 6)] * 2 + [("qf-18-25", 3), ("qf-2", 1)], garrison=True)
unit("bri-cairo", "Cairo Brigade", "Cairo", C, "brigade", "Cairo", [("uk-hq", 1)] + [("uk-inf", 6)] * 3, garrison=True)
unit("bri-alexandria", "Alexandria Garrison", "Alex", C, "brigade", "Alexandria", [("uk-hq", 1)] + [("uk-inf", 6)] * 2 + [("bofors", 6), ("qf-37", 9)], garrison=True)

east = lambda uid, name, short, size, parts, turn, stage=1, where="Alexandria", others=(), **k: (unit(uid, name, short, C, size, where, parts, turn=turn, **k), later(turn, stage, others))
SEA = dict(where="Tobruk", others=("Alexandria",))
# To Tobruk by sea [OH ch. II]. By 10 April it had 26 cruisers, 15 light and 4 infantry tanks with what came back from the retreat.
east("aus-18", "18th Australian Infantry Brigade", "18 Aus", "brigade", australians(3), 27, 2, morale=2, **sep.GROUP, **SEA)
east("bri-1-rtr", "1st Royal Tank Regiment", "1 RTR", "battalion", [("a9", 1), ("a13", 2), ("vickers-vi", 2)], 28, 1, morale=1, **SEA)  # est.
east("bri-107-rha", "107th Royal Horse Artillery", "107 RHA", "battalion", [("qf-25", 6)], 28, 1, morale=1, **SEA)
east("bri-4-aa", "4th Anti-Aircraft Brigade", "4 AA", "battalion", [("bofors", 7)], 28, 2, morale=1, **SEA)  # est.
east("bri-7-rtr-d", "D Squadron, 7th Royal Tank Regiment", "D/7 RTR", "battalion", [("matilda", 3)], 29, 1, morale=1, **SEA)  # 4, then 12 more by the end of April [OH ch. II and VIII]
# "Layforce", the commandos from home. One of its battalions landed at Bardia in the night of 19 April [OH ch. II]; strength and date of arrival est.
east("bri-layforce", "Commandos of Layforce", "Layforce", "battalion", [("uk-commando", 5)], 28, 1, morale=3)
# The Mobile Force on the frontier [OH ch. II].
east("bri-22-guards", "22nd Guards Brigade", "22 Gds", "brigade", sep.brigade("uk-inf", "qf-25", 6), 27, 3, morale=2, trucks=(0, 20, 0), **sep.GROUP)
east("bri-11-hussars", "11th Hussars", "11 H", "battalion", [("uk-cars", 6)], 27, 3, morale=3)
east("bri-7-support", "7th Support Group", "7 Spt", "brigade", [("uk-hq-eng", 1), ("uk-motor", 7), ("qf-25", 6), ("qf-2", 6), ("bofors", 3)], 28, 1, morale=2, trucks=(0, 20, 0), **sep.SUPPORT)  # [OH ch. II, BA]
east("aus-21", "21st Australian Infantry Brigade", "21 Aus", "brigade", australians(3, ("qf-25", 6)), 28, 1, morale=2, trucks=(0, 12, 0), **sep.GROUP)
east("aus-25", "25th Australian Infantry Brigade", "25 Aus", "brigade", australians(3, ("qf-25", 6)), 28, 3, morale=2, trucks=(0, 12, 0), **sep.GROUP)
east("pol-carpathian", "Polish Carpathian Brigade", "Polish", "brigade", [("uk-hq", 1)] + [("pol-inf", 7)] * 3 + [("qf-18-25", 4)], 30, 1, morale=2, orgType="polish-brigade")  # date est.
# Brevity: 29 cruisers and 24 infantry tanks [OH ch. VIII].
east("bri-2-rtr", "2nd Royal Tank Regiment", "2 RTR", "battalion", [("a9", 2), ("a10", 2), ("a13", 4)], 32, 1, morale=1)  # 42 cruisers by June [BA]
east("bri-4-rtr", "4th Royal Tank Regiment", "4 RTR", "battalion", [("matilda", 5)], 32, 1, morale=1)
east("ind-11", "11th Indian Infantry Brigade", "11 Ind", "brigade", sep.brigade("in-inf", "qf-25", 6), 34, 1, morale=2, trucks=(0, 15, 0), **sep.GROUP)  # back from Eritrea [OH ch. VIII], date est.
east("bri-field-4-ind", "Artillery of 4th Indian Division", "4 Ind Art", "battalion", [("qf-25", 6)], 34, 1, morale=1)
# Out of the workshops with the tanks of the Tiger convoy, trained and ready for 15 June [OH ch. VIII, BA].
east("bri-4-armd", "4th Armoured Brigade", "4 Armd", "brigade", [("uk-hq", 1), ("matilda", 10), ("matilda", 4), ("vickers-vi", 2, True)], 36, 2, morale=1, trucks=(0, 12, 0), **sep.ARMOUR)
east("bri-7-armd", "7th Armoured Brigade", "7 Armd", "brigade", [("uk-hq", 1), ("crusader-1", 10), ("vickers-vi", 3), ("a10", 1, True)], 36, 2, morale=1, trucks=(0, 12, 0), **sep.ARMOUR)
# 7th Australian Division, less the brigade in Tobruk, went to Syria: the campaign there began on 8 June [OH ch. VIII and X].
withdrawals = [{"turn": 34, "stage": 1, "side": C, "units": ["aus-21", "aus-25"]}]

# --- The fleet: the Inshore Squadron. The battle fleet was needed for Greece and Crete [OH ch. III, VI, VIII] and is left out. ---------------
ships = [{"id": n.split()[0].lower(), "name": n, "kind": k, "gun": sep.GUNS[k][0], "aa": sep.GUNS[k][1], "at": "port"} for n, k in (
    ("Ladybird (gunboat)", "DD"), ("Gnat (gunboat)", "DD"), ("Aphis (gunboat)", "DD"), ("Stuart", "DD"), ("Waterhen", "DD"), ("Vendetta", "DD"), ("Decoy", "DD"), ("Defender", "DD"))]
ships.append({"id": "ajax", "name": "Ajax", "kind": "CL", "gun": 3, "aa": 6, "at": "port", "arrives": {"turn": 32, "stage": 1}})  # Benghazi, 8 May; est.

# --- Supplies: stocks est. --------------------------------------------------------------------------------------------------
store, lorries, port = sep.store, sep.lorries, sep.port
TECNIS = near(20.95, 32.25)
logistics = copy(full.logistics)
logistics.update({
    "dumps": [
        store(A, "El Agheila", 900, 3500, 2000, 400), store(A, "Arco dei Fileni", 900, 4000, 1500, 400), store(A, "Marada", 20, 50, 40), store(A, "Arco dei Fileni", 100, 900, 0, air=True),
        # The depots in Cyrenaica, in the order General Neame put them [OH ch. I]: Msus held a week for the armoured division.
        store(C, "Msus", 200, 900, 250, 200), store(C, TECNIS, 120, 400, 200, 100), store(C, "Martuba", 60, 250, 100, 50), store(C, "Mechili", 60, 300, 100, 100), store(C, "Tmimi", 60, 250, 100, 50),
        store(C, "Agedabia", 100, 400, 120, 100), store(C, "Barce", 150, 700, 350), store(C, "Benghazi", 40, 300, 150), store(C, "Derna", 60, 350, 150), store(C, "Tobruk", 1500, 4000, 3000, 600),
        store(C, "Tobruk", 100, 800, 0, air=True), store(C, "Barce", 50, 500, 0, air=True),
        store(C, "Mersa Matruh", 500, 2000, 1500, 400), store(C, "Fuka", 100, 800, 200), store(C, "El Daba", 200, 1000, 500, 100), store(C, "Siwa", 20, 100, 50),
    ],
    "convoys": [lorries(A, "El Agheila", 5, 60, 20), lorries(A, "Arco dei Fileni", 5, 70, 25), lorries(C, "Tobruk", 5, 45, 10), lorries(C, "Barce", 5, 25, 0),
                lorries(C, "Mersa Matruh", 5, 30, 5), lorries(C, "Alexandria", 10, 35, 0), lorries(C, "Cairo", 0, 50, 20)],
    # Benghazi was of little use to anyone: bombed, mined and full of wrecks [OH ch. I and VIII].
    "ports": [{**p, **({"blocked": 1} if p["name"] == "Benghazi" else {})} for p in logistics["ports"]],
})
rear = logistics["rear"]
rear["trucks"] = {"light": 20, "medium": 160, "heavy": 60}
# One station only: the rear's lorries load at the nearest one that has anything left, so a small one at Sirte would hold up the rest.
rear["stations"] = [{**rear["stations"][0], "stock": {"ammo": 1000, "fuel": 12000, "stores": 3500, "water": 0}}]



def bizerta(logistics):
    """A rule of the game: from June 1941 the Axis throws for leave to use the French port of Bizerta. In the war it never asked. All numbers est."""
    lane = full.lane(4, "Palermo to Bizerta", "bizerta", [(13.4, 38.1), (11.6, 37.9), (9.87, 37.27)], [60, 45, 30, 15])
    logistics["lanes"] = [{**l, "bases": {**l["bases"], "CRETE": full.from_crete[l["id"]]}} for l in [*logistics["lanes"], {**lane, "fromTurn": 35, "byDice": True}]]
    logistics["rear"]["stations"].append({"id": "bizerta", "name": "Bizerta", "stock": {"ammo": 0, "fuel": 0, "stores": 0, "water": 0}, "truckStages": 4, "shipStages": 3, "opensLate": True,
                                          "port": {"efficiency": 10, "tons": 4000}})  # twice as far by road as Tripoli
    return logistics


# --- In the air --------------------------------------------------------------------------------------------------------------
OFF = {**full.OFF, "SIRTE": (16.95, 31.05), "CRETE": full.CRETE}
air = copy(full.air)
MORE = {"Marble Arch": (18.72, 30.25, "airfield"), "El Agheila": (19.20, 30.20, "strip"), "Antelat": (20.60, 31.10, "strip"), "Msus": (21.02, 31.58, "strip"), "Got es Sultan": (21.35, 32.15, "strip"), "Bu Amud": (24.12, 31.98, "strip"),
        "Gerawla": (27.40, 31.18, "strip"), "Burg el Arab": (29.50, 30.88, "airfield"), "Zimla": (27.95, 30.95, "strip")}
base = {**full.base, **{n: spot(x, y, sep.FIELD) for n, (x, y, _) in MORE.items()}}
assert len({base[n] for n in MORE} | {f["hex"] for f in air["facilities"]}) == len(MORE) + len(air["facilities"]), {n: base[n] for n in MORE}
air["facilities"] = [f for f in air["facilities"] if f["hex"] != base["Bir el Gobi"]] + [{"hex": base[n], "kind": k, "name": n} for n, (_, _, k) in MORE.items()]
air["facilities"].append({"hex": "SIRTE", "kind": "airfield", "room": 8, "supplied": True, "name": "Sirte and Tamet", "side": A, "rear": True})
air["facilities"].append({"hex": "CRETE", "kind": "airfield", "level": 30, "supplied": True, "name": "Crete", "side": A, "fromTurn": 35, "noCover": True, "rear": True})
air["offMapDistances"] = {b: [{"hex": at[n], "distance": sep.hexes_between(p, q)} for n, q in full.ANCHORS.items()] for b, p in OFF.items()}
sep.squadrons.clear()
sep.base.update(base)


def wing(name, side, where, kind, planes, nation=None):
    """As in make_scenario.py; a German counter holds up to 16 planes."""
    start = len(sep.squadrons)
    most, up = (16, 12) if nation == "german" else (12, 9) if side == A else (20, 15)
    parts = -(-planes // most)
    for i in range(parts):
        n = planes // parts + (i < planes % parts)
        sep.squadrons.append({"id": f"{name}{'-' + 'ABCD'[i] if parts > 1 else ''}", "side": side, "nation": nation or ("italian" if side == A else "commonwealth"),
                              "hex": base.get(where, where), "planes": [{"type": kind, "count": n, "ready": min(up, round(n * 0.7))}], "pilots": []})
    return sep.squadrons[start:]


# About fifty dive-bombers and twenty twin-engined fighters under the Air Commander Africa, and a call on the bombers in Sicily [OH ch. I].
wing("Stuka", A, "Marble Arch", "Ju87B", 50, "german")
wing("ZG26", A, "Marble Arch", "Bf110", 20, "german")
wing("H14", A, "El Agheila", "Hs126", 9, "german")  # the reconnaissance squadron of 5th Light Division, est.
wing("KG-Ju88", A, "ITALY", "Ju88D", 30, "german")  # raids of up to forty-five Ju 88 and He 111 [OH ch. III]
wing("KG-He111", A, "ITALY", "He111", 15, "german")
wing("JG26", A, "ITALY", "Bf109E", 12, "german")  # Me 109s over Malta since 12 February [OH ch. III], number est.
for name, where, kind, planes in (("Ita-G50", "SIRTE", "G50", 24), ("Ita-CR42", "SIRTE", "CR42", 24), ("Ita-SM79", "TRIPOLI", "SM79", 18), ("Ita-Ca309", "TRIPOLI", "Ca309", 9)):
    wing(name, A, where, kind, planes)  # "not negligible" [OH ch. I]; numbers est.
for name, where, kind, planes in (  # [OH ch. I]; those in Egypt as on 19 April [OH ch. II], planes est.
        ("No.3-RAAF", "Benina", "HurricaneI", 16), ("No.73", "Bu Amud", "HurricaneI", 16), ("No.55", "Maraua", "BlenheimIV", 16), ("No.6", "Barce", "Lysander", 12),
        ("No.37", "ISMAILIA", "WellingtonI", 12), ("No.38", "ISMAILIA", "WellingtonI", 12), ("No.70", "ISMAILIA", "WellingtonI", 12), ("No.39", "Maaten Bagush", "Maryland", 8),
        ("No.216", "Heliopolis", "Bombay", 12), ("No.230", at["Alexandria"], "Sunderland", 5), ("Fleet-Swordfish", "Amiriya", "Swordfish", 12),
        ("Malta-No.261", "MALTA", "HurricaneI", 12), ("Malta-No.148", "MALTA", "WellingtonI", 12), ("Malta-No.69", "MALTA", "Maryland", 4), ("Malta-No.228", "MALTA", "Sunderland", 5), ("Malta-No.830", "MALTA", "Swordfish", 10)):  # Malta: [OH ch. III]
    wing(name, C, where, kind, planes)
air["squadrons"] = sep.squadrons
german = lambda turn, kind, count, **k: {"turn": turn, "side": A, "nation": "german", "type": kind, "count": count, **k}
air["reinforcements"] = sorted([
    # By 15 June 79 German bombers and dive-bombers and 76 fighters, 49 Italian bombers and 156 fighters [OH ch. VIII]. In between est.
    german(29, "Bf109E", 32), german(31, "Bf110", 12), german(32, "Ju87B", 24), german(33, "Bf109E", 12), german(35, "Ju87B", 12),
    full.arrive(28, A, "G50", 24), full.arrive(30, A, "C200", 24), full.arrive(31, A, "SM79", 18), full.arrive(32, A, "CR42", 24), full.arrive(34, A, "C200", 24), full.arrive(35, A, "SM79", 12),
    # No. 45 on 4 April, then what No. 204 Group had on 19 April [OH ch. II], and what was brought together for Battleaxe [OH ch. VIII].
    full.arrive(27, C, "BlenheimIV", 12), full.arrive(28, C, "HurricaneI", 16), full.arrive(29, C, "BlenheimIV", 16), full.arrive(29, C, "Maryland", 8),
    full.arrive(31, C, "HurricaneI", 12), full.arrive(33, C, "BlenheimIV", 12), full.arrive(34, C, "HurricaneI", 16), full.arrive(35, C, "HurricaneI", 24), full.arrive(35, C, "Tomahawk", 16), full.arrive(36, C, "Maryland", 12),
    # Flown off carriers to Malta [OH ch. III].
    full.arrive(27, C, "HurricaneIIA", 12, base="MALTA"), full.arrive(30, C, "HurricaneIIA", 20, base="MALTA"), full.arrive(34, C, "HurricaneIIA", 16, base="MALTA"),
], key=lambda r: r["turn"])
air["withdrawals"] = []
# The bombers of the X Air Corps stay across the sea, from June on half of them on Crete, where the Suez Canal takes four Stages of every month: rules of the game.
SEA_BOMBERS = {"nation": "german", "types": ["He111", "Ju88D"]}
air["basing"] = [{**SEA_BOMBERS, "share": 0.75, "bases": ["ITALY", "CRETE"], "name": "the Mediterranean"}, {"nation": "german", "share": 0.75, "bases": ["ITALY"], "name": "Italy and Sicily", "toTurn": 34},
                 {**SEA_BOMBERS, "share": 0.5, "bases": ["CRETE"], "name": "Crete", "fromTurn": 35, "sends": True}]
air["idleStages"] = {"CRETE": 4}
air["pilotArrivals"] = pilots.arrivals(FIRST, LAST)
air["malta"]["buildFrom"], air["malta"]["uses"] = FIRST, [None, None, 2, 1]  # the weight of the German attack on the island until May [OH ch. III], est.

# --- What a player may place ---------------------------------------------------------------------------------------------------
border = [f"A{r:02d}10" for r in full.rows]  # between El Agheila and Mersa Brega
groups = [
    {"id": "ax-front", "side": A, "label": "The Africa Corps: within three hexes of El Agheila, west of the front", "area": {"border": "west", "within": {"of": at["El Agheila"], "hexes": 3}}},
    {"id": "ax-lorries", "side": A, "label": "Lorries: behind the front, with a combat unit, at a dump, or in a town or oasis", "area": {"border": "west"}},
    {"id": "ax-air", "side": A, "label": "Squadrons: any airfield behind the front with room", "area": {"border": "west"}, "squadrons": True, "bases": ["SIRTE", "TRIPOLI"]},
    {"id": "bri-australians", "side": C, "label": "9th Australian Division: within twelve hexes of Barce", "area": {"border": "east", "within": {"of": at["Barce"], "hexes": 12}}},
    {"id": "bri-indians", "side": C, "label": "3rd Indian Motor Brigade: within twenty hexes of El Adem", "area": {"border": "east", "within": {"of": at["El Adem"], "hexes": 20}}},
    {"id": "bri-lorries", "side": C, "label": "Lorries: with a combat unit, at a dump, or in a town or oasis", "area": {"border": "east"}},
    {"id": "bri-air", "side": C, "label": "Squadrons: any airfield with room, not nearer to the enemy than Agedabia", "area": {"border": "east", "enemyBeyond": 8}, "squadrons": True},
]
for u in sep.units:
    if u.get("nation") == "german" and u["size"] != "hq":
        u["setup"] = "ax-front"
logistics["convoys"] = [{**c, "setup": "ax-lorries" if c["side"] == A else "bri-lorries"} for c in logistics["convoys"]]

# --- The whole -----------------------------------------------------------------------------------------------------------------
sep.own_lorries(sep.units + [r["unit"] for r in sep.late])
s = copy(full.s)
for k in ("unitChanges", "hulk", "brokenDown"):
    s.pop(k, None)
dump, worth = sep.dump, full.worth
held = {n: A for n in ("El Agheila", "Arco dei Fileni", "Marada")}
s.update({
    "id": "race-to-tobruk-1941", "name": "The Race to Tobruk",
    "description": "The end of March to the end of June 1941: Rommel drives the thin British screen out of Cyrenaica and lays siege to Tobruk; Brevity and Battleaxe try to relieve it. In 1941 the frontier fell and Tobruk held. Thirteen Game-Turns, from El Agheila to the Nile.",
    "startNotes": [{"side": A, "abstractSupply": True, "text": "The detachment at Marada begins out of reach of any dump and has no ammunition: it would surrender if attacked. Bring it a supply unit or call it back to El Agheila."}],
    "firstTurn": FIRST, "firstStage": 3, "lastTurn": LAST, "fixedInitiative": {str(FIRST): A, str(FIRST + 1): A},
    "units": sep.units, "reinforcements": landings(sorted(sep.late, key=lambda r: (r["turn"], r["stage"]))), "diversion": BENGHAZI, "withdrawals": withdrawals, "ships": ships, "fleetFromTurn": FIRST,
    "supply": [dump(A, "El Agheila", 3), dump(A, "Arco dei Fileni", 3), dump(C, "Msus"), dump(C, "Agedabia"), dump(C, "Barce", 2), dump(C, "Derna"), dump(C, "Mechili"), dump(C, "Tobruk", 5), dump(C, "Mersa Matruh", 3), dump(C, "Alexandria", 2)],
    "setup": {"border": border, "groups": groups},
    "supplySources": {A: [EDGE], C: IN("Alexandria", "Cairo")}, "supplyBases": {A: [EDGE, at["Benghazi"]], C: IN("Alexandria", "Cairo", "Tobruk")},
    "convoyTrucks": {A: 160, C: 140}, "convoyTrucksAir": {A: 165, C: 145},
    "control": {**{h: C for h in full.control}, **{at[n]: v for n, v in held.items()}}, "westLimit": {C: 3},
    "trainingHexes": {A: [EDGE], C: IN("Alexandria", "Cairo", "Tobruk")}, "prisonerDeparture": {C: IN("Alexandria", "Cairo", "Tobruk"), A: [EDGE, at["Benghazi"]]},
    "productionFrom": FIRST, "productionHexes": {A: [EDGE], C: IN("Alexandria", "Cairo")},
    "repairFacilities": [{"hex": at[n], "kind": k} for n, k in (("El Agheila", "temporary"), ("Tobruk", "temporary"), ("Mersa Matruh", "temporary"), ("Alexandria", "major"), ("Cairo", "major"))],
    # Where the armies stood at the end of June 1941 is close to even; whoever has Tobruk wins.
    "victory": [sep.goal(A, "Axis triumph", "Alexandria")],
    "victoryPoints": {"wipeout": {"side": A, "name": "Commonwealth triumph: the Africa Corps destroyed", "supplyLine": 90}, "supplyLine": 90, "name": "Narrow victory",
                      "margin": [{"atLeast": 20, "name": "Victory"}, {"atLeast": 60, "name": "Decisive victory"}],
                      "locations": [worth("Mersa Matruh", 40, 0), worth("Sidi Barrani", 15, 5), worth("Sollum", 5, 5), worth("Bardia", 10, 15), worth("Tobruk", 60, 45), worth("Mechili", 5, 10),
                                    worth("Derna", 10, 15), worth("Benghazi", 15, 30), worth("Agedabia", 10, 20), worth("El Agheila", 0, 30)]},
    "logistics": bizerta(copy(logistics)), "air": air,
    "abstractAntiAir": {"units": ["bri-gar-benghazi", "bri-gar-tobruk", "bri-4-aa", "ger-flak-606"], "elements": [{"type": "bofors"}, {"type": "qf-37"}]},
    # About twenty tanks had gone back to the workshops at Tobruk [SB]; kinds est.
    "brokenDown": [{"side": C, "hex": at["Tobruk"], "type": t, "toe": n} for t, n in (("a13", 2), ("a10", 1), ("vickers-vi", 1))],
    "offensives": [{"side": A, "name": "Rommel's advance", "fromTurn": 26, "toTurn": 31}, {"side": C, "name": "Brevity", "fromTurn": 33, "toTurn": 33}, {"side": C, "name": "Battleaxe", "fromTurn": 37, "toTurn": 37}],
})
kinds = {p["type"] for q in air["squadrons"] for p in q["planes"]} | {r["type"] for r in air["reinforcements"]}
assert kinds <= set(rules["air"]["aircraft"]), kinds
assert len({u["id"] for u in s["units"]} | {r["unit"]["id"] for r in s["reinforcements"]}) == len(s["units"]) + len(s["reinforcements"])
used = {e["type"] for u in s["units"] + [r["unit"] for r in s["reinforcements"]] for e in u["elements"]} | {"guard", "ital-inf", "uk-inf", "lrdg"} | {i["type"] for i in items if "type" in i}
rules["training"]["costs"] = {k: v for k, v in NUMBERS["rules"]["training"]["costs"].items() if k in used}
sep.write("race-to-tobruk-1941.json", {"maps": ["map-west.json", "map-east.json"], "rules": rules, "terrain": NUMBERS["terrain"], "hexsideTypes": NUMBERS["hexsideTypes"],
                                       "elementTypes": {k: v for k, v in NUMBERS["elementTypes"].items() if k in used}, "places": full.places, "scenario": s})
wells = dict(full.wells)
wells.setdefault(TECNIS, "bir")
# Wells by the coast road and the tracks between Mersa Brega and Benghazi, where the columns of both sides camped; yields est.
for lon, lat, kind in ((20.12, 30.95, "village"), (20.10, 31.45, "village"), (20.05, 31.20, "bir"), (20.80, 31.00, "bir"), (19.40, 30.28, "bir")):  # Zuetina, El Magrun, Beda Fomm, Saunnu, Bir es Suera
    wells.setdefault(near(lon, lat), kind)
sep.write("wells.json", wells)
print(len(s["units"]), "units,", len(s["reinforcements"]), "arriving later,", len(air["squadrons"]), "squadrons;", {n: base[n] for n in MORE})
print([(i["id"], i["total"], i["bands"]) for i in items])
