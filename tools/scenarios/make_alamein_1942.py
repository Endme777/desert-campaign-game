"""Write the public El Alamein scenarios: the battle (last week of October and first week of November 1942) and the long
retreat (to the end of December 1942), on the whole map.

    python tools/scenarios/make_alamein_1942.py

It starts from make_crusader_1941.py (which it runs, and which writes its own files as always). Sources:
  [OB]  Wikipedia, Second Battle of El Alamein order of battle: the Commonwealth's units; tanks of each armoured brigade in its notes
  [IT]  Italian Wikipedia, Ordine di battaglia della seconda battaglia di El Alamein: the Axis units with guns and tanks, and its air force
  [EA]  Wikipedia, Second Battle of El Alamein: totals, where the divisions stood, the minefields, fuel and ammunition
  [EG]  Wikipedia, Battle of El Agheila: dates of the retreat
  [FO]  Wikipedia, 185th Infantry Division Folgore, Ramcke Parachute Brigade and 19th Flak Division
  [RA]  Richards and Saunders, Royal Air Force 1939-1945, vol. II (HMSO 1954), ch. XI and appendix XI, on HyperWar
  [AF]  Wikipedia, Desert Air Force: planes in each squadron on 27 October 1942
Game-Turn 102 is the last week of October 1942. The battle began on the 23rd and was won on 4 November, in Game-Turn 103.
Tobruk fell on 13 November (104), Benghazi on the 20th (105), Agedabia on the 23rd, and El Agheila was given up in the
middle of December (108 and 109). "est.": estimated.
"""
import make_crusader_1941 as crusader
import pilots

race, full, sep = crusader.race, crusader.full, crusader.sep
A, C, MAP, at, unit, near = sep.A, sep.C, sep.MAP, sep.at, sep.unit, race.near
NUMBERS, copy, IN, EDGE, G, later = full.NUMBERS, full.copy, full.IN, full.EDGE, race.G, race.later
FIRST, BATTLE, LAST = 102, 103, 110
sep.units, sep.late = [], []

# --- The line -----------------------------------------------------------------------------------------------------------------
# From the sea at Tel el Eisa to Qaret el Himeimat at the edge of the Qattara Depression: eight rows of hexes, with a hex of mines and patrols between the armies, est.
west = lambda row, back=0: f"D{row}{21 - back}"
east = lambda row, back=0: f"D{row}{23 + back}"
ROWS = range(28, 36)

# --- The Axis -----------------------------------------------------------------------------------------------------------------
# About 249 German tanks fit for battle and 278 Italian mediums [EA]; by regiment and mark [IT]. One point is five tanks. Battalions were well below strength, est.
PANZER, RESERVE = dict(setup="ax-armour", **G), dict(setup="ax-armour")
grenadiers = lambda n, toe=5: [("ger-hq", 1)] + [("ger-rifle", toe)] * n + [("pak-50", 3), ("ig-18", 1)]
NORTH, SOUTH, COAST = west(33, 2), west(29, 2), "D3618"  # 15th Panzer and Littorio behind the north, 21st Panzer and Ariete behind the south, 90th Light and Trieste by the coast [EA]
unit("ger-pz-8", "8th Panzer Regiment", "Pz 8", A, "brigade", NORTH, [("ger-hq", 1), ("pz-2", 2), ("pz-3h", 5, True), ("pz-3l", 4, True), ("pz-4l", 2, True), ("pz-2", 1), ("pz-3h", 4, True), ("pz-3l", 5, True), ("pz-4d", 1, True), ("pz-4l", 1, True)], morale=3, trucks=(0, 14, 0), orgType="ger-panzer-regiment", **PANZER)
unit("ger-115", "115th Panzer Grenadier Regiment", "PG 115", A, "brigade", NORTH, grenadiers(3), morale=2, trucks=(0, 20, 0), orgType="ger-infantry-regiment", **PANZER)
unit("ger-art-33", "33rd Artillery Regiment", "AR 33", A, "brigade", west(33, 3), [("ger-hq", 1), ("lefh-18", 3), ("lefh-18", 3), ("sfh-18", 2), ("k-18", 1)], morale=2, trucks=(0, 8, 0), **PANZER)
unit("ger-pzjg-33", "33rd Anti-Tank Battalion", "PzJg 33", A, "battalion", west(33, 3), [("marder", 5), ("pak-50", 4)], morale=2, **PANZER)
unit("ger-recce-33", "33rd Reconnaissance Unit", "Aufkl 33", A, "battalion", west(29, 3), [("ger-recce", 5)], morale=3, **PANZER)
unit("ger-eng-33", "33rd Panzer Engineers", "Pi 33", A, "battalion", west(33, 3), [("ger-eng", 4)], morale=2, trucks=(0, 4, 0), **PANZER)
unit("ger-pz-5", "5th Panzer Regiment", "Pz 5", A, "brigade", SOUTH, [("ger-hq", 1), ("pz-2", 2), ("pz-3h", 5, True), ("pz-3l", 4, True), ("pz-4d", 1, True), ("pz-4l", 2, True), ("pz-2", 1), ("pz-3h", 5, True), ("pz-3l", 5, True), ("pz-4l", 1, True)], morale=3, trucks=(0, 14, 0), orgType="ger-panzer-regiment", **PANZER)
unit("ger-104", "104th Panzer Grenadier Regiment", "PG 104", A, "brigade", SOUTH, grenadiers(3), morale=2, trucks=(0, 20, 0), orgType="ger-infantry-regiment", **PANZER)
unit("ger-art-155", "155th Panzer Artillery Regiment", "AR 155", A, "brigade", west(29, 3), [("ger-hq", 1), ("lefh-18", 3), ("lefh-18", 3), ("sfh-18", 2), ("k-18", 1)], morale=2, trucks=(0, 8, 0), **PANZER)
unit("ger-pzjg-39", "39th Anti-Tank Battalion", "PzJg 39", A, "battalion", west(29, 3), [("marder", 5), ("pak-50", 4)], morale=2, **PANZER)
unit("ger-recce-3", "3rd Reconnaissance Unit", "Aufkl 3", A, "battalion", west(28, 3), [("ger-recce", 5)], morale=3, **PANZER)
unit("ger-eng-200", "200th Panzer Engineers", "Pi 200", A, "battalion", west(29, 3), [("ger-eng", 4)], morale=2, trucks=(0, 4, 0), **PANZER)
# 90th Light Division [IT]
unit("ger-155", "155th Panzer Grenadier Regiment", "PG 155", A, "brigade", COAST, grenadiers(3), morale=2, trucks=(0, 18, 0), orgType="ger-infantry-regiment", **PANZER)
unit("ger-200", "200th Panzer Grenadier Regiment", "PG 200", A, "brigade", COAST, grenadiers(2), morale=2, trucks=(0, 12, 0), orgType="ger-rifle-regiment", **PANZER)
unit("ger-361", "361st Panzer Grenadier Regiment", "PG 361", A, "brigade", COAST, grenadiers(2), morale=2, trucks=(0, 12, 0), orgType="ger-rifle-regiment", **PANZER)
unit("ger-288", "Special Unit 288", "Sdvb 288", A, "brigade", "El Daba", [("ger-hq", 1), ("ger-rifle", 5), ("ger-rifle", 4), ("pak-50", 3)], morale=2, trucks=(0, 12, 0), **PANZER)
unit("ger-art-190", "190th Artillery and Anti-Tank Units", "AR 190", A, "brigade", west(35, 3), [("ger-hq", 1), ("lefh-18", 3), ("lefh-18", 3), ("pak-76", 4), ("pak-50", 3)], morale=2, trucks=(0, 8, 0), **PANZER)
# 164th Light Division among the Italians in the north [EA, IT]; three regiments of two battalions
for n, row in ((125, 35), (382, 33), (433, 32)):
    unit(f"ger-{n}", f"{n}{'nd' if n == 382 else 'rd' if n == 433 else 'th'} Panzer Grenadier Regiment", f"PG {n}", A, "brigade", west(row), grenadiers(2, 6), morale=2, trucks=(0, 4, 0), orgType="ger-rifle-regiment", **G)
unit("ger-art-220", "220th Artillery and Anti-Tank Units", "AR 220", A, "brigade", west(34, 1), [("ger-hq", 1), ("lefh-18", 3), ("ig-18", 3), ("pak-76", 5), ("pak-50", 3)], morale=2, trucks=(0, 5, 0), **G)
unit("ger-ramcke", "Ramcke Parachute Brigade", "Ramcke", A, "brigade", west(30), [("ger-hq", 1)] + [("ger-para", 5)] * 4 + [("ig-18", 3), ("pak-50", 2), ("ger-eng", 1)], morale=3, trucks=(0, 4, 0), **G)  # [IT, FO]
# Army guns [IT]: two regiments, most pieces est.; 86 of the 88s were with the army, 48 of them in the four battalions named [FO, IT]
unit("ger-army-guns", "Army Artillery", "Heeres Art", A, "brigade", west(33, 1), [("ger-hq", 1), ("mrs-21", 1), ("sfh-18", 3), ("k-17", 1), ("k-18", 4), ("lefh-18", 4)], morale=1, trucks=(0, 10, 6), **G)
unit("ger-pzjg-605", "605th Anti-Tank Battalion", "PzJg 605", A, "battalion", west(31, 2), [("pzjg-1", 4), ("pak-76", 2)], morale=2, **PANZER)
unit("ger-flak-102", "102nd Flak Regiment", "Flak 102", A, "brigade", west(32, 2), [("ger-hq", 1), ("flak-88", 5), ("flak-88", 5), ("flak-20", 6), ("flak-20", 6)], morale=2, trucks=(0, 10, 0), **G)
unit("ger-flak-135", "135th Flak Regiment", "Flak 135", A, "brigade", west(30, 2), [("ger-hq", 1), ("flak-88", 5), ("flak-88", 5), ("flak-20", 6), ("flak-20", 6)], morale=2, trucks=(0, 10, 0), **G)
unit("ger-flak-606", "Army Flak Battalions", "Heeres Flak", A, "battalion", "Fuka", [("flak-20", 8)], morale=1, **G)
# The Italian mobile corps [IT]
unit("ita-ariete", "132nd Armoured Division Ariete", "Ariete", A, "division", SOUTH,
     [("ital-armd-hq", 1), ("m14", 6), ("m14", 6), ("m14", 6), ("bersaglieri", 5), ("bersaglieri", 5), ("c47", 3), ("c75", 3), ("c75", 3), ("c105", 3), ("c105", 3), ("semovente", 2), ("semovente", 2), ("c90", 4), ("ital-cars", 2), ("ital-eng", 1)], morale=1, trucks=(10, 50, 15), orgType="ital-armoured-division", **RESERVE)
unit("ita-littorio", "133rd Armoured Division Littorio", "Littorio", A, "division", west(32, 2),
     [("ital-armd-hq", 1), ("m14", 6), ("m14", 6), ("m14", 5), ("bersaglieri", 5), ("bersaglieri", 5), ("c47", 3), ("c75", 3), ("c105", 3), ("o100", 3), ("semovente", 2), ("semovente", 2), ("c90", 3), ("l6", 4), ("ital-eng", 1)], morale=1, trucks=(10, 50, 15), orgType="ital-armoured-division", **RESERVE)
unit("ita-trieste", "101st Motorised Division Trieste", "Trieste", A, "division", "D3719",
     [("ital-hq", 1)] + [("ital-inf", 5)] * 4 + [("o100", 3), ("o100", 3), ("c75", 3), ("c75", 3), ("c76-aa", 1), ("c47", 3), ("m14", 7), ("ital-cars", 1), ("ital-eng", 1)], morale=1, trucks=(10, 60, 15), orgType="ital-motorised-division", **RESERVE)
# The divisions in the line, from north to south [EA, IT]; which row each held is est. Few had lorries.
unit("ita-trento", "102nd Motorised Division Trento", "Trento", A, "division", west(34),
     [("ital-hq", 1)] + [("ital-inf", 5)] * 6 + [("o100", 3), ("o100", 3), ("c75", 3), ("c75", 3), ("c75", 3), ("o149", 3), ("c76-aa", 3), ("c47", 3), ("ital-eng", 1)], morale=1, trucks=(5, 15, 5), orgType="ital-motorised-division")
FOOT = lambda n, guns: [("ital-hq", 1)] + [("ital-inf", 5)] * n + guns + [("c47", 3), ("ital-eng", 1), ("c20", 1)]
unit("ita-bologna", "25th Infantry Division Bologna", "Bologna", A, "division", west(31), FOOT(5, [("o100", 6), ("c75", 6)]), morale=0, trucks=(5, 12, 5), **sep.FOOT)
unit("ita-brescia", "27th Infantry Division Brescia", "Brescia", A, "division", west(29), FOOT(5, [("o100", 3), ("c75", 3), ("c75", 3)]), morale=0, trucks=(5, 12, 5), **sep.FOOT)
unit("ita-folgore", "185th Parachute Division Folgore", "Folgore", A, "superBrigade", west(28), [("ital-hq", 1)] + [("folgore", 6)] * 6 + [("c47", 4), ("folgore", 3)], morale=3, trucks=(0, 4, 0))  # about 5,000 men had come [FO]
unit("ita-pavia", "17th Infantry Division Pavia", "Pavia", A, "division", west(28, 1), FOOT(4, [("c75", 6), ("c75", 3)]), morale=0, trucks=(5, 12, 5), **sep.FOOT)
unit("ita-7-bers", "7th Bersaglieri Regiment", "7 Bers", A, "brigade", west(35), [("ital-hq", 1), ("bersaglieri", 5), ("bersaglieri", 5)], morale=1, trucks=(0, 10, 0), orgType="ital-bersaglieri-regiment")
unit("ita-9-bers", "9th Bersaglieri Regiment", "9 Bers", A, "brigade", west(30, 1), [("ital-hq", 1), ("bersaglieri", 5), ("bersaglieri", 5)], morale=1, trucks=(0, 10, 0), orgType="ital-bersaglieri-regiment")
unit("ita-corps-guns-8", "8th Corps Artillery", "8 Art", A, "brigade", west(32, 1), [("ital-hq", 1), ("c149", 3), ("c149", 1)], morale=0, trucks=(0, 5, 3))
unit("ita-corps-guns-16", "16th Corps Artillery", "16 Art", A, "brigade", west(29, 1), [("ital-hq", 1), ("c105", 3), ("o149", 3)], morale=0, trucks=(0, 5, 3))
# Behind the front. Pistoia had only begun to come up [OB]; the Young Fascists held Siwa. Places and all garrisons est.
unit("ita-pistoia", "16th Motorised Division Pistoia", "Pistoia", A, "division", "Bardia", FOOT(4, [("o100", 3), ("c75", 3)]), morale=0, trucks=(5, 20, 5), orgType="ital-motorised-division")
unit("ita-giovani", "Young Fascists", "GGFF", A, "superBrigade", "Siwa", [("ital-hq", 1), ("blackshirt", 6), ("blackshirt", 6), ("ital-inf", 4), ("c65", 6), ("c47", 2), ("ital-cars", 2)], morale=2, trucks=(5, 20, 0))
for name, where, parts in (("Mersa Matruh", "Mersa Matruh", [("ital-inf", 4), ("c76-aa", 1)]), ("Sollum", "Sollum", [("ital-inf", 3)]), ("Tobruk", "Tobruk", [("ital-inf", 6), ("c76-aa", 4), ("c149", 2), ("c20", 2)]), ("Derna", "Derna", [("ital-inf", 3), ("c76-aa", 1)]),
                           ("Benghazi", "Benghazi", [("ital-inf", 6), ("c76-aa", 4), ("c20", 2)]), ("El Agheila", "El Agheila", [("ital-inf", 4), ("c47", 1)]), ("Jalo", "Jalo", [("ital-inf", 4), ("c47", 1)]), ("Giarabub", "Giarabub", [("ital-inf", 4)])):
    unit(f"ita-gar-{name.split()[-1].lower()}", f"{name} Garrison", f"{name.split()[-1][:3]} Gar", A, "battalion", where, parts, garrison=True)
# Rommel was on sick leave and back on the evening of 25 October [EA].
unit("ger-rommel", "General Rommel", "Rommel", A, "hq", "El Daba", [("rommel", 1)], turn=FIRST, **G)
later(FIRST, 2)

# --- The Commonwealth: Eighth Army --------------------------------------------------------------------------------------------
# 1,029 tanks: 252 Shermans, 170 Grants, 294 Crusaders, 119 Stuarts, 194 Valentines; 849 6-pounders and 554 2-pounders [EA].
GROUP, ARMOUR, TANKS = sep.GROUP, sep.ARMOUR, {"orgType": "uk-army-tank-brigade"}
brigade = lambda kind, n=3, guns=6: [("uk-hq-eng", 1)] + [(kind, 7)] * n + ([("qf-25", guns)] if guns else []) + [("qf-2", 3)]
X = dict(setup="cw-x")


def division(row, name, short, prefix, brigades, *extra, morale=2, lorries=10):
    """The infantry in the line and, a hex behind, its machine-gunners, anti-tank and light anti-aircraft regiments and sappers in one counter, guns est."""
    for uid, bname, bshort, parts in brigades:
        unit(f"{prefix}-{uid}", bname, bshort, C, "brigade", east(row), parts, morale=morale, trucks=(0, lorries, 0), **GROUP)
    unit(f"{prefix}-{short.split()[0].lower()}-div", f"Troops of the {name}", f"{short} Div" if "Div" not in short else short, C, "battalion", east(min(row, 34), 1), [("qf-6", 12), ("bofors", 8), ("uk-eng", 2), *extra], morale=morale, trucks=(0, 10, 0))


th = lambda n: f"{n}{'th' if 10 < n % 100 < 14 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"
some = lambda word, tag, kind, *numbers: [(str(n), f"{th(n)} {word} Brigade", f"{n} {tag}".strip(), brigade(kind)) for n in numbers]
# XXX Corps in the north [EA, OB]
division(35, "9th Australian Division", "9 Aus", "aus", some("Australian", "Aus", "aus-inf", 20, 24, 26), ("uk-mg", 6))
division(34, "51st Highland Division", "51 Hld", "bri", some("Infantry", "Hld", "uk-inf", 152, 153, 154), ("uk-mg", 6), morale=1)  # its first battle in the desert
division(33, "2nd New Zealand Division", "2 NZ", "nz", some("New Zealand", "NZ", "nz-inf", 5, 6), ("uk-mg", 6), lorries=20)
unit("nz-28", "28th (Maori) Battalion", "28 Maori", C, "battalion", east(33), [("nz-inf", 7)], morale=3, trucks=(0, 7, 0))
unit("nz-cavalry", "New Zealand Divisional Cavalry", "NZ Cav", C, "battalion", east(33, 1), [("nz-cav", 5)], morale=2)
unit("bri-9-armd", "9th Armoured Brigade", "9 Armd", C, "brigade", east(33, 1), [("uk-hq", 1), ("sherman", 3), ("grant", 2, True), ("crusader-2", 3, True), ("sherman", 2), ("grant", 3, True), ("crusader-2", 3, True), ("sherman", 2), ("grant", 2, True), ("crusader-3", 3, True), ("uk-motor", 6), ("qf-6", 2)], morale=1, trucks=(0, 26, 0), **ARMOUR)  # with the New Zealanders
division(32, "1st South African Division", "1 SA", "saf", some("South African", "SA", "sa-inf", 1, 2, 3), ("uk-mg", 4), morale=1)
division(31, "4th Indian Division", "4 Ind", "ind", some("Indian", "Ind", "in-inf", 5, 7, 161), ("uk-mg", 6))  # on Ruweisat Ridge
unit("bri-23-armd", "23rd Armoured Brigade", "23 Armd", C, "brigade", east(34, 1), [("uk-hq", 1), ("valentine", 10), ("valentine", 9), ("valentine", 9), ("qf-25", 6)], morale=2, trucks=(0, 22, 0), **ARMOUR)
unit("bri-8-rtr", "8th Royal Tank Regiment", "8 RTR", C, "battalion", east(32, 1), [("valentine", 9)], morale=2, trucks=(0, 8, 0))  # with the South Africans
unit("bri-med", "Medium Artillery of XXX Corps", "XXX Med", C, "brigade", east(33, 2), [("uk-hq", 1), ("bl-45", 6), ("bl-55", 6)], morale=1, trucks=(0, 10, 8))  # est.
# XIII Corps in the south
division(30, "50th (Northumbrian) Division", "50 Div", "bri", some("Infantry", "Bde", "uk-inf", 69, 151), ("uk-mg", 6))
unit("gre-1", "1st Greek Brigade", "1 Greek", C, "brigade", east(30), brigade("gr-inf"), morale=1, trucks=(0, 10, 0), **GROUP)
division(29, "44th (Home Counties) Division", "44 Div", "bri", some("Infantry", "Bde", "uk-inf", 131, 132), ("uk-mg", 6), morale=1)
unit("fre-2", "2nd Free French Brigade", "2 FF", C, "brigade", east(29), [("uk-hq", 1), ("fr-inf", 6), ("fr-inf", 6), ("qf-2", 3)], morale=1, trucks=(0, 8, 0), **GROUP)
unit("bri-22-armd", "22nd Armoured Brigade", "22 Armd", C, "brigade", east(28, 1), [("uk-hq", 1), ("grant", 4), ("crusader-2", 3, True), ("stuart", 2, True), ("grant", 4), ("crusader-2", 3, True), ("grant", 3), ("crusader-3", 4, True), ("stuart", 2, True), ("uk-motor", 7), ("qf-25", 6), ("qf-6", 4)], morale=3, trucks=(0, 30, 0), setup="cw-7", **ARMOUR)
unit("bri-4-light", "4th Light Armoured Brigade", "4 Lt", C, "brigade", east(28, 1), [("uk-hq", 1), ("stuart", 6), ("grant", 3, True), ("stuart", 5), ("uk-motor", 7), ("qf-25", 6), ("qf-6", 2)], morale=2, trucks=(0, 26, 0), setup="cw-7", **ARMOUR)
unit("bri-7-div", "Troops of the 7th Armoured Division", "7 Div", C, "battalion", east(29, 1), [("qf-6", 12), ("bofors", 8), ("uk-eng", 2), ("qf-25", 6)], morale=2, trucks=(0, 12, 0), setup="cw-7")
for uid, name, short, where in (("bri-11-hussars", "11th Hussars", "11 H", east(28)), ("bri-44-recce", "44th Reconnaissance Regiment", "44 Rec", east(28)), ("bri-12-lancers", "12th Lancers", "12 L", None), ("bri-royals", "Royal Dragoons", "Royals", None), ("saf-4-cars", "4th/6th South African Armoured Cars", "4/6 SA", None)):
    unit(uid, name, short, C, "battalion", where or "D3328", [("uk-cars-2", 6)], morale=2, setup="cw-x" if not where else "cw-7")
unit("fre-1", "1st Free French Brigade", "1 FF", C, "brigade", "D2723", [("uk-hq", 1), ("fr-inf", 6), ("fr-inf", 6), ("fr-inf", 6), ("qf-25", 4), ("qf-2", 3)], morale=2, trucks=(0, 14, 0), **GROUP)  # before Qaret el Himeimat
# X Corps behind the north, with the new Shermans [EA, OB]
NORTHERN, SOUTHERN = "D3427", "D3327"
unit("bri-2-armd", "2nd Armoured Brigade", "2 Armd", C, "brigade", NORTHERN, [("uk-hq", 1), ("sherman", 6), ("crusader-2", 4, True), ("sherman", 6), ("crusader-3", 4, True), ("sherman", 6), ("crusader-2", 5, True), ("uk-motor", 7), ("qf-25", 6), ("qf-6", 4)], morale=2, trucks=(0, 32, 0), **ARMOUR, **X)
unit("bri-7-motor", "7th Motor Brigade", "7 Mot", C, "brigade", NORTHERN, [("uk-hq-eng", 1), ("uk-motor", 7), ("uk-motor", 7), ("uk-motor", 7), ("qf-25", 6), ("qf-6", 12)], morale=2, trucks=(0, 30, 0), **GROUP, **X)
unit("bri-1-div", "Troops of the 1st Armoured Division", "1 Div", C, "battalion", NORTHERN, [("qf-6", 12), ("bofors", 8), ("uk-eng", 3), ("priest", 6)], morale=2, trucks=(0, 12, 0), **X)
unit("bri-8-armd", "8th Armoured Brigade", "8 Armd", C, "brigade", SOUTHERN, [("uk-hq", 1), ("sherman", 2), ("grant", 4, True), ("crusader-2", 3, True), ("sherman", 2), ("grant", 4, True), ("crusader-2", 3, True), ("sherman", 2), ("grant", 3, True), ("crusader-3", 3, True), ("uk-motor", 7), ("qf-25", 6), ("qf-6", 4)], morale=2, trucks=(0, 32, 0), **ARMOUR, **X)
unit("bri-24-armd", "24th Armoured Brigade", "24 Armd", C, "brigade", SOUTHERN, [("uk-hq", 1), ("sherman", 7), ("crusader-2", 3, True), ("sherman", 6), ("crusader-2", 3, True), ("sherman", 6), ("crusader-3", 3, True), ("uk-motor", 7), ("qf-25", 6), ("qf-6", 4)], morale=1, trucks=(0, 32, 0), **ARMOUR, **X)
unit("bri-133", "133rd Lorried Infantry Brigade", "133 Bde", C, "brigade", "D3328", brigade("uk-motor", 3, 6), morale=1, trucks=(0, 26, 0), **GROUP, **X)
unit("bri-10-div", "Troops of the 10th Armoured Division", "10 Div", C, "battalion", SOUTHERN, [("qf-6", 12), ("bofors", 8), ("uk-eng", 3)], morale=1, trucks=(0, 12, 0), **X)
# The rear: est.
# The mine-clearing tanks of the 1st Army Tank Brigade, behind XXX Corps [OB]. There were 25 to 32; two whole battalions are a rule of the game.
for n, row in ((42, 33), (44, 32)):
    unit(f"bri-{n}-rtr", f"{n}th Royal Tank Regiment" if n == 44 else "42nd Royal Tank Regiment", f"{n} RTR", C, "battalion", east(row, 1), [("flail", 8)], morale=1)
for letter, where in (("A", "Burg el Arab"), ("B", "Burg el Arab"), ("C", "D3427")):
    unit(f"bri-tds-{letter.lower()}", f"Tank Delivery Squadron {letter}", f"TDS {letter}", C, "company", where, [("uk-tank-delivery", 1)], morale=1)  # places est.
unit("ger-tank-repair", "Tank Workshop Company", "Workshop", A, "company", "El Daba", [("ger-tank-repair", 1)], morale=2, **G)  # place est.
unit("nz-rail", "New Zealand Railway Companies", "NZ Rail", C, "battalion", "Burg el Arab", [("uk-eng", 3)], morale=0)
unit("bri-2-aa", "2nd and 12th Anti-Aircraft Brigades", "AA Bdes", C, "battalion", "Burg el Arab", [("qf-37", 10), ("bofors", 10)], morale=0, trucks=(0, 10, 0))
unit("bri-cairo", "Cairo Garrison", "Cairo", C, "brigade", "Cairo", [("uk-hq", 1)] + [("uk-inf", 6)] * 3, garrison=True)
# Since September four British squadrons, a French and a Greek one [Wikipedia, History of the Special Air Service]; strength est.
unit("bri-sas", "1st Special Air Service Regiment", "1 SAS", C, "battalion", "Cairo", [("uk-commando", 4)], morale=3, airborne=True)
unit("bri-alexandria", "Alexandria Garrison", "Alex", C, "brigade", "Alexandria", [("uk-hq", 1)] + [("uk-inf", 6)] * 2 + [("bofors", 9), ("qf-37", 12)], garrison=True)

everyone = sep.units + [r["unit"] for r in sep.late]
present = {e["type"] for u in everyone for e in u["elements"]}
sep.own_lorries(everyone)

# --- Supplies: stocks est., but the Axis had fuel for about three days, a third of it far behind, and sixteen days' ammunition [EA] ----------------------
store, lorries = sep.store, crusader.lorries
logistics = copy(crusader.logistics)
logistics.update({
    "dumps": [
        # Ammunition stacked at the guns of both lines, out of the dumps behind them, est.: a unit draws only on what lies in its own hex, and one load is gone after the first bombardment.
        *(store(A, f"D{row}21", 200, 0, 0) for row in range(28, 36)), *(store(C, h, 300, 0, 0) for h in ("D3523", "D3423", "D3323", "D3223", "D3123", "D3023", "D2923", "D2824")),
        store(A, west(33, 1), 1000, 700, 900, 800), store(A, west(31, 1), 800, 500, 900, 800), store(A, west(29, 1), 800, 700, 900, 800), store(A, "D3519", 900, 700, 900, 800), store(A, "El Daba", 1500, 1200, 2000, 900), store(A, "Fuka", 800, 700, 1200, 800),
        store(A, "Mersa Matruh", 1200, 900, 2500, 900), store(A, "Sollum", 300, 300, 500, 200), store(A, "Bardia", 400, 400, 800, 300), store(A, "Tobruk", 2000, 2500, 4000, 1000), store(A, "Derna", 300, 500, 800), store(A, "Benghazi", 1500, 2500, 4000),
        store(A, "Agedabia", 200, 500, 400), store(A, "El Agheila", 600, 1000, 1200, 300), store(A, "Siwa", 100, 200, 200), store(A, "Giarabub", 40, 80, 80), store(A, "Jalo", 40, 60, 80),
        store(A, "Fuka", 100, 700, 0, air=True), store(A, "El Daba", 80, 500, 0, air=True), store(A, "Mersa Matruh", 100, 700, 0, air=True), store(A, "Tobruk", 100, 1000, 0, air=True), store(A, "Derna", 50, 500, 0, air=True), store(A, "Benghazi", 100, 1000, 0, air=True),
        store(C, east(34, 1), 1200, 4500, 1000, 1000), store(C, east(33, 2), 1200, 5000, 1000, 1000), store(C, east(32, 1), 1200, 4000, 1000, 1000), store(C, east(31, 1), 1200, 4000, 1000, 1000), store(C, east(29, 1), 1200, 4500, 1000, 1000),
        store(C, "El Alamein", 1600, 8000, 3000, 1000), store(C, "D3327", 1500, 5000, 1000, 1000), store(C, "Burg el Arab", 2500, 8000, 3000, 1000),
        store(C, "Burg el Arab", 300, 4000, 0, air=True), store(C, "D3530", 300, 4000, 0, air=True),
    ],
    "convoys": [lorries(A, "El Daba", 10, 60, 20), lorries(A, "Fuka", 5, 50, 20), lorries(A, "Mersa Matruh", 5, 50, 25), lorries(A, "Tobruk", 5, 50, 30), lorries(A, "Benghazi", 5, 30, 15),
                lorries(C, "El Alamein", 20, 160, 50), lorries(C, "D3327", 20, 160, 50), lorries(C, "Burg el Arab", 20, 140, 60), lorries(C, east(29, 1), 10, 80, 20)],
})
logistics["rear"]["trucks"] = {"light": 20, "medium": 120, "heavy": 60}
logistics["rear"]["stations"] = [{**logistics["rear"]["stations"][0], "stock": {"ammo": 1500, "fuel": 4000, "stores": 5000, "water": 0}}]
# The line west of the front was whole and in use by the Axis; here it is taken as laid as far as Tobruk, where the engineers of 1942 had brought it, so that the trains follow the army.
old = [b for _, b in reversed(MAP["railroads"][: next(i for i, (a, _) in enumerate(MAP["railroads"]) if a == at["El Alamein"])])]
rails = old[1:] + [MAP["railroads"][0][0]] + [h for h in crusader.line if h not in old and h != MAP["railroads"][0][0]]

# --- In the air: planes of each squadron [AF, RA, IT]; fields est. ---------------------------------------------------------------
air, wing = copy(crusader.air), race.wing
MORE = {"Qotaifiya": (28.25, 30.92, "airfield"), "Haggag el Qasaba": (27.50, 31.05, "airfield"), "Amiriya South": (29.80, 30.75, "airfield"), "Wadi Natrun": (30.15, 30.45, "airfield"), "Cairo West": (30.85, 30.10, "airfield"), "Hammam": (29.40, 30.70, "airfield"), "Dekheila": (29.75, 31.10, "strip")}
base = {n: sep.spot(x, y, sep.FIELD) for n, (x, y, _) in MORE.items()}
taken = {f["hex"] for f in air["facilities"]}
assert len(set(base.values()) | taken) == len(base) + len(taken), base
air["facilities"] += [{"hex": base[n], "kind": MORE[n][2], "name": n} for n in MORE]
sep.squadrons.clear()
race.base.update(base)
for name, where, kind, planes in (("II-JG27", "Qotaifiya", "Bf109F", 22), ("III-JG27", "Qotaifiya", "Bf109F", 27), ("III-JG53", "Haggag el Qasaba", "Bf109F", 25), ("I-StG3", "Haggag el Qasaba", "Ju87D", 28), ("II-StG3", "Fuka", "Ju87D", 23), ("III-StG3", "Fuka", "Ju87D", 34),
                                  ("ZG", "Fuka", "Bf110", 14), ("12-LG1", "Mersa Matruh", "Ju88D", 9), ("H14", "El Daba", "Hs126", 8), ("KG-Ju88", "ITALY", "Ju88D", 15), ("KG-Ju88-Crete", "CRETE", "Ju88D", 45), ("KG-He111", "ITALY", "He111", 20), ("JG-Sicily", "ITALY", "Bf109G", 60)):
    wing(name, A, where, kind, planes, "german")
for name, where, kind, planes in (("Ita-C202-3", "El Daba", "C202", 40), ("Ita-C202-4", "Haggag el Qasaba", "C202", 20), ("Ita-C200", "Maaten Bagush", "C200", 36), ("Ita-CR42", "Maaten Bagush", "CR42", 36), ("Ita-CR42-Rear", "Benina", "CR42", 24),
                                  ("Ita-Z1007", "Derna (Siret el Chreiba)", "Z1007", 15), ("Ita-SM79", "Martuba", "SM79", 16), ("Ita-Tripoli", "TRIPOLI", "C200", 24), ("Ita-Sicily", "ITALY", "C202", 36), ("Ita-Sicily-Bombers", "ITALY", "Z1007", 18)):
    wing(name, A, where, kind, planes)
for name, where, kind, planes in (
        ("No.2-SAAF", "Burg el Arab", "KittyhawkI/bombs", 16), ("No.4-SAAF", "Burg el Arab", "KittyhawkI/bombs", 16), ("No.5-SAAF", "Burg el Arab", "Tomahawk", 16), ("No.260", "Burg el Arab", "KittyhawkII/bombs", 16), ("No.7-SAAF", "Burg el Arab", "HurricaneIID/tanks", 16), ("No.6", "Burg el Arab", "HurricaneIID/tanks", 16),
        ("No.3-RAAF", "Hammam", "KittyhawkI/bombs", 16), ("No.112", "Hammam", "KittyhawkI/bombs", 16), ("No.250", "Hammam", "KittyhawkII/bombs", 16), ("No.450-RAAF", "Hammam", "KittyhawkIII/bombs", 16), ("US-57-A", "Hammam", "KittyhawkII", 19), ("US-57-B", "Hammam", "KittyhawkII", 19),
        ("US-57-C", "Amiriya", "KittyhawkII", 19), ("US-57-D", "Amiriya", "KittyhawkII", 18), ("No.145", "Amiriya", "SpitfireVB", 16), ("No.601", "Amiriya", "SpitfireVB", 16), ("No.92", "Amiriya", "SpitfireVC", 16), ("No.73", "Amiriya", "HurricaneIIC", 16),
        ("No.1-SAAF", "Amiriya South", "HurricaneIIC", 16), ("No.33", "Amiriya South", "HurricaneIIC", 16), ("No.213", "Amiriya South", "HurricaneIIC", 16), ("No.238", "Amiriya South", "HurricaneIIC", 16), ("No.7-Wing-A", "Amiriya South", "HurricaneIIB", 16), ("No.7-Wing-B", "Amiriya South", "HurricaneIIB", 16),
        ("No.7-Wing-C", "Wadi Natrun", "HurricaneIIB", 16), ("No.7-Wing-D", "Wadi Natrun", "HurricaneIIB", 16), ("No.40-SAAF", "Wadi Natrun", "HurricaneIIA", 18), ("No.208", "Wadi Natrun", "HurricaneIIA", 18), ("No.55", "Wadi Natrun", "Baltimore", 20), ("No.223", "Wadi Natrun", "Baltimore", 20),
        ("No.12-SAAF", "Cairo West", "BostonIII", 20), ("No.24-SAAF", "Cairo West", "BostonIII", 20), ("No.21-SAAF", "Cairo West", "Baltimore", 20), ("US-12", "Cairo West", "B25", 48),
        ("No.205-Group", "Helwan", "WellingtonI", 80), ("US-Heavies", "ISMAILIA", "B24", 40), ("No.462", "ISMAILIA", "HalifaxII", 14), ("No.216", "Heliopolis", "Bombay", 12), ("No.201-Beaufighter", "Heliopolis", "BeaufighterIF", 32), ("No.39", "Heliopolis", "Beaufort", 14),
        ("No.826", "Dekheila", "Albacore", 16), ("No.230", at["Alexandria"], "Sunderland", 6), ("Malta-Spitfire-1", "MALTA", "SpitfireVC", 50), ("Malta-Spitfire-2", "MALTA", "SpitfireVC", 50), ("Malta-Beaufighter", "MALTA", "BeaufighterVIF", 20), ("Malta-Strike", "MALTA", "Beaufort", 16), ("Malta-Wellington", "MALTA", "WellingtonI", 16), ("Malta-Albacore", "MALTA", "Albacore", 10)):
    wing(name, C, where, kind, planes)
german, arrive = race.german, full.arrive
arrivals = [  # est.; Jagdgeschwader 77 took over from JG 27 [Wikipedia, Jagdgeschwader 27]
    german(103, "Bf109G", 32), german(104, "Bf109G", 32), german(105, "Ju87D", 12), german(107, "Bf109G", 12), arrive(103, A, "C202", 12), arrive(105, A, "C202", 12), arrive(107, A, "C200", 12),
    arrive(103, C, "KittyhawkIII", 16), arrive(103, C, "SpitfireVC", 16), arrive(105, C, "Baltimore", 12), arrive(105, C, "KittyhawkIII", 16), arrive(106, C, "SpitfireVC", 16), arrive(108, C, "HurricaneIIC", 16), arrive(109, C, "BostonIII", 12)]
air["squadrons"] = sep.squadrons
air["malta"]["buildFrom"], air["malta"]["uses"] = FIRST, [None, 0, 0, 0]  # the last great attack on the island had just been given up [RA]

# --- The fleet: a few cruisers and destroyers, est. ---------------------------------------------------------------------------------
ships = [{"id": n.lower(), "name": n, "kind": k, "gun": sep.GUNS[k][0], "aa": sep.GUNS[k][1], "at": "port"} for n, k in (
    ("Cleopatra", "CL"), ("Dido", "CL"), ("Euryalus", "CL"), ("Orion", "CL"), ("Jervis", "DD"), ("Javelin", "DD"), ("Kelvin", "DD"), ("Pakenham", "DD"), ("Paladin", "DD"), ("Petard", "DD"))]

# --- What a player may place ------------------------------------------------------------------------------------------------------
border = [f"D{r:02d}22" for r in full.rows]
groups = [
    {"id": "ax-armour", "side": A, "label": "The armoured and motorised divisions: within ten hexes of El Alamein's front, more than two from the enemy", "area": {"border": "west", "within": {"of": west(32), "hexes": 10}, "enemyBeyond": 2}},
    {"id": "ax-lorries", "side": A, "label": "Lorries: behind the front, with a combat unit, at a dump, or in a town or oasis", "area": {"border": "west"}},
    {"id": "ax-air", "side": A, "label": "Squadrons: any airfield behind the front with room", "area": {"border": "west", "enemyBeyond": 2}, "squadrons": True, "bases": ["SIRTE", "TRIPOLI"]},
    {"id": "cw-x", "side": C, "label": "X Corps: behind the front, within eight hexes of El Alamein", "area": {"border": "east", "within": {"of": at["El Alamein"], "hexes": 8}}},
    {"id": "cw-7", "side": C, "label": "7th Armoured Division: behind the front, within five hexes of Alam Nayil", "area": {"border": "east", "within": {"of": east(29, 1), "hexes": 5}}},
    {"id": "cw-lorries", "side": C, "label": "Lorries: with a combat unit, at a dump, or in a town or oasis", "area": {"border": "east"}},
    {"id": "cw-air", "side": C, "label": "Squadrons: any airfield behind the front with room", "area": {"border": "east"}, "squadrons": True},
]
logistics["convoys"] = [{**c, "setup": "ax-lorries" if c["side"] == A else "cw-lorries"} for c in logistics["convoys"]]

# --- Both scenarios -----------------------------------------------------------------------------------------------------------------
dump, worth = sep.dump, full.worth
spare = lambda side, hex, count=1: {**dump(side, "Tobruk", count), "hex": hex}
ours = IN("El Alamein", "Burg el Arab", "Alexandria", "Cairo")
NILE = IN("Alexandria", "Cairo")
SHORE = [EDGE, at["Benghazi"], at["Tobruk"]]


def write(uid, name, description, last, points, margins):
    """One of the two: they differ in length, victory and what can still arrive."""
    running = lambda bands: [b for b in bands if b["from"] <= last and b.get("to", last) >= FIRST]
    rules = copy(crusader.rules)
    production, items = copy(NUMBERS["rules"]["production"]), []
    fits_of = {**crusader.FITS, "sherman": [], "grant": []}
    for i in production["items"]:
        fits = [t for t in fits_of.get(i.get("type")) or [] if t in present]
        due = running(i["bands"])
        if due and i["bands"][0]["from"] + production["delay"].get(i["side"], 0) <= last and ("type" not in i or i["type"] in present or fits):
            items.append({**i, "bands": due, **({"fits": fits} if fits else {})})
    rules["production"]["items"] = items
    rules["production"]["rolled"]["infantry"] = {"type": "uk-inf", "fits": ["uk-motor", "in-inf", "nz-inf", "sa-inf", "aus-inf", "fr-inf", "gr-inf"], "columns": running(production["rolled"]["infantry"])}
    rules["production"]["rolled"]["trucks"] = {k: running(v) for k, v in production["rolled"]["trucks"].items()}
    here = copy(air)
    here["reinforcements"] = sorted((a for a in arrivals if a["turn"] <= last), key=lambda r: r["turn"])
    here["basing"] = [b for b in here["basing"] if b.get("toTurn", last) >= FIRST]
    here["pilotArrivals"] = pilots.arrivals(FIRST, last)
    s = copy(crusader.s)
    s.pop("diversion")  # no battalions are on their way
    s.pop("chariotsFromTurn", None)
    s.update({
        "id": uid, "name": name, "description": description, "firstTurn": FIRST, "lastTurn": last, "fixedInitiative": {str(FIRST): C},
        "units": sep.units, "reinforcements": sorted(sep.late, key=lambda r: (r["turn"], r["stage"])), "ships": ships, "fleetFromTurn": FIRST,
        "supply": [spare(A, west(33, 1), 2), spare(A, west(31, 1), 2), spare(A, west(29, 1), 2), spare(A, "D3519"), dump(A, "El Daba", 2), dump(A, "Fuka"), dump(A, "Mersa Matruh", 2), dump(A, "Bardia"), dump(A, "Siwa"), dump(A, "Tobruk", 2), dump(A, "Benghazi", 2), dump(A, "El Agheila"),
                   spare(C, east(34, 1), 2), spare(C, east(33, 2), 2), spare(C, east(32, 1), 2), spare(C, east(31, 1), 2), spare(C, east(29, 1), 3), dump(C, "El Alamein", 4), spare(C, "D3327", 3), dump(C, "Burg el Arab", 3), dump(C, "Alexandria", 2)],
        "setup": {"border": border, "groups": groups},
        "supplySources": {A: SHORE, C: NILE}, "supplyBases": {A: SHORE, C: NILE + [at["Tobruk"]]}, "railhead": {C: at["El Alamein"]},
        "start": {"rails": rails, "minefields": [{"side": A, "hex": west(r)} for r in ROWS] + [{"side": C, "hex": east(r)} for r in (28, 29, 30, 31)], "forts": {**{west(r): 1 for r in ROWS}, at["El Alamein"]: 1}},  # half a million mines [EA]; forts and the Commonwealth's fields est.
        "convoyTrucks": {A: 200, C: 620}, "convoyTrucksAir": {A: 210, C: 640},
        "control": {h: C if h in ours else A for h in race.s["control"]}, "westLimit": {C: 3},
        "trainingHexes": {A: SHORE, C: NILE}, "prisonerDeparture": {C: NILE, A: SHORE}, "productionFrom": FIRST, "productionHexes": {A: SHORE, C: NILE},
        "repairFacilities": [{"hex": h, "kind": k} for h, k in ((at["El Daba"], "temporary"), (at["Mersa Matruh"], "temporary"), (at["Tobruk"], "temporary"), (at["Benghazi"], "temporary"), (at["Burg el Arab"], "temporary"), (at["Alexandria"], "major"), (at["Cairo"], "major"))],
        "victory": [sep.goal(A, "Axis triumph", "Alexandria")],
        "victoryPoints": {"wipeout": {"side": A, "name": "Commonwealth triumph: the Panzer Army destroyed", "supplyLine": 90}, "supplyLine": 90, "name": "Narrow victory",
                          "margin": [{"atLeast": margins[0], "name": "Victory"}, {"atLeast": margins[1], "name": "Decisive victory"}], "locations": [worth(n, a, c) for n, a, c in points]},
        "logistics": race.bizerta(copy(logistics)), "air": here,
        "abstractAntiAir": {"units": ["bri-2-aa", "ger-flak-606"], "elements": [{"type": "bofors"}, {"type": "qf-37"}, {"type": "c76-aa"}]},
        "offensives": [{"side": C, "name": "Lightfoot and Supercharge", "fromTurn": FIRST, "toTurn": last}],
    })
    kinds = {p["type"] for q in here["squadrons"] for p in q["planes"]} | {r["type"] for r in here["reinforcements"]}
    assert kinds <= set(rules["air"]["aircraft"]), kinds - set(rules["air"]["aircraft"])
    assert len({u["id"] for u in everyone}) == len(everyone)
    used = present | {"guard", "ital-inf", "uk-inf", "lrdg"} | {i["type"] for i in items if "type" in i}
    used |= crusader.upgrades(rules, used, last)
    rules["training"]["costs"] = {k: v for k, v in NUMBERS["rules"]["training"]["costs"].items() if k in used}
    sep.write(f"{uid}.json", {"maps": ["map-west.json", "map-east.json", "rail-1941.json"], "rules": rules, "terrain": NUMBERS["terrain"], "hexsideTypes": NUMBERS["hexsideTypes"],
                              "elementTypes": {k: v for k, v in NUMBERS["elementTypes"].items() if k in used}, "places": full.places, "scenario": s})
    print(uid, len(s["units"]), "units,", len(here["squadrons"]), "squadrons;", [i["id"] for i in items])


write("el-alamein-1942", "El Alamein",
      "October and November 1942: Eighth Army, with twice the men and tanks, has to break through the mines between the sea and the Qattara Depression. In 1942 it took twelve days. Two Game-Turns.",
      BATTLE, [("El Alamein", 30, 0), ("El Daba", 20, 10), ("Fuka", 20, 15), ("Mersa Matruh", 25, 25)], (20, 60))  # on 7 November 1942 Fuka had fallen and Matruh had not: even
write("long-retreat-1942", "The Long Retreat",
      "October to December 1942: the battle of El Alamein and what followed. In 1942 Rommel saved what he could over 1,300 kilometres and stood at El Agheila in December. Nine Game-Turns, from El Alamein to the western edge of Cyrenaica.",
      LAST, [("El Alamein", 40, 0), ("El Daba", 10, 10), ("Fuka", 10, 15), ("Mersa Matruh", 10, 20), ("Sollum", 5, 10), ("Tobruk", 15, 15), ("Derna", 5, 5), ("Benghazi", 10, 10), ("Agedabia", 5, 5), ("El Agheila", 15, 10)], (20, 60))  # by the end of December 1942 the Commonwealth had all of it: its decisive victory
print(rails)
print(base)
