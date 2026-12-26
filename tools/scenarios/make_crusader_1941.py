"""Write the public Crusader: 18 November 1941 to the third week of January 1942, on the whole map.

    python tools/scenarios/make_crusader_1941.py

It starts from make_race_1941.py (which it runs, and which writes its own files as always). Sources:
  [OB]  Wikipedia, Operation Crusader orders of battle: units, no strengths
  [HW]  historyofwar.org, Operation Crusader: tanks of each side, where the corps stood, dates, the two dumps in the desert, the railhead
  [BG]  Wikipedia, Action at Bir el Gubi (November 1941): Ariete and 22nd Armoured Brigade
  [P1]  Wikipedia, Battle of Point 175: 361st Regiment, the New Zealanders
  [SV]  Wikipedia, 55th Infantry Division Savona, and 90th Light Infantry Division
  [AF]  Wikipedia, Desert Air Force: squadrons and their planes in November 1941
  [JG]  Wikipedia, Jagdgeschwader 27
  [1A]  Wikipedia, 1st Armoured Division and 2nd Armoured Brigade (United Kingdom)
Game-Turn 57 is the third week of November 1941. 7th Armoured Division fought at Sidi Rezegh in 57, Tobruk was reached in 58,
the Axis fell back to Gazala in 60 and left it in 61; Benghazi fell in 62, Bardia in 63, Halfaya in 65. "est.": estimated.
"""
import make_race_1941 as race
import pilots

full, sep = race.full, race.sep
A, C, MAP, at, unit, spot, near = sep.A, sep.C, sep.MAP, sep.at, sep.unit, sep.spot, race.near
NUMBERS, copy, IN, EDGE, G, later = full.NUMBERS, full.copy, full.IN, full.EDGE, race.G, race.later
FIRST, LAST = 57, 65
sep.units, sep.late = [], []

# --- The Axis ---------------------------------------------------------------------------------------------------------------
# 249 German tanks: 69 Pz II, 139 Pz III, 31 Pz IV and a few others [HW], shared evenly between the regiments, est. One point is five tanks.
HALFAYA, GHIRBA = near(25.18, 31.50), near(24.98, 31.52)  # Savona's headquarters at Bir Ghirba, west of Capuzzo, est.
GASR = near(24.75, 31.80)  # Gasr el Arid, east of Gambut
SIDI_REZEGH, DUDA = near(24.32, 31.82), near(24.15, 31.87)
# The perimeter of Tobruk ran some 14 km from the harbour, so the siege lines are two hexes away. Belhamed and the coast east of the fortress:
BELHAMED, EAST = "B5231", "B5332"
panzers = lambda: [("ger-hq", 1)] + [("pz-2", 4), ("pz-3e", 3, True), ("pz-3h", 4, True), ("pz-4d", 1, True), ("pz-4e", 1, True)] + [("pz-2", 3), ("pz-3e", 3, True), ("pz-3h", 4, True), ("pz-4d", 1, True)]
unit("ger-rommel", "General Rommel", "Rommel", A, "hq", "Gambut", [("rommel", 1)], **G)
DAK = dict(setup="ax-panzer", **G)
# 15th and 21st Panzer Divisions, along the coast road between Tobruk and Bardia [HW]; regiments [OB], guns est.
unit("ger-pz-8", "8th Panzer Regiment", "Pz 8", A, "brigade", "Gambut", panzers(), morale=3, trucks=(0, 14, 0), orgType="ger-panzer-regiment", **DAK)
unit("ger-115", "115th Rifle Regiment", "SR 115", A, "brigade", "Gambut", [("ger-hq", 1), ("ger-rifle", 7), ("ger-rifle", 7), ("pak-37", 1), ("ig-18", 1)], morale=2, trucks=(0, 20, 0), orgType="ger-rifle-regiment", **DAK)
unit("ger-mg-2", "2nd Machine-Gun Battalion", "MG 2", A, "battalion", "Gambut", [("ger-mg", 7), ("pak-37", 1)], morale=2, trucks=(0, 12, 0), **DAK)
unit("ger-recce-33", "33rd Reconnaissance Unit", "Aufkl 33", A, "battalion", near(24.75, 31.45), [("ger-recce", 6)], morale=3, **G)  # watching the desert flank, place est.
unit("ger-pzjg-33", "33rd Anti-Tank Battalion", "PzJg 33", A, "battalion", "Gambut", [("pak-37", 4), ("pak-50", 4)], morale=2, **DAK)
unit("ger-art-33", "33rd Artillery Regiment", "AR 33", A, "brigade", "Gambut", [("ger-hq", 1), ("lefh-18", 3), ("lefh-18", 3), ("sfh-18", 2), ("k-18", 1)], morale=2, trucks=(0, 8, 0), **DAK)
unit("ger-eng-33", "33rd Engineer Battalion", "Pi 33", A, "battalion", "Gambut", [("ger-eng", 5)], morale=2, trucks=(0, 5, 0), **DAK)
unit("ger-pz-5", "5th Panzer Regiment", "Pz 5", A, "brigade", GASR, panzers(), morale=3, trucks=(0, 14, 0), orgType="ger-panzer-regiment", **DAK)
unit("ger-104", "104th Rifle Regiment", "SR 104", A, "brigade", GASR, [("ger-hq", 1), ("ger-rifle", 7), ("pak-37", 1), ("ig-18", 1)], morale=2, trucks=(0, 12, 0), orgType="ger-rifle-regiment", **DAK)  # its first battalion is at Halfaya
unit("ger-kradsch-15", "15th Motor-Cycle Battalion", "Krad 15", A, "battalion", GASR, [("ger-moto", 6)], morale=2, **DAK)
unit("ger-tank-repair", "Tank Workshop Company", "Workshop", A, "company", "Gambut", [("ger-tank-repair", 1)], morale=2, **G)  # place est.
unit("ger-recce-3", "3rd Reconnaissance Unit", "Aufkl 3", A, "battalion", near(24.88, 31.35), [("ger-recce", 6)], morale=3, **G)
unit("ger-pzjg-39", "39th Anti-Tank Battalion", "PzJg 39", A, "battalion", GASR, [("pak-37", 4), ("pak-50", 4)], morale=2, **DAK)
unit("ger-pzjg-605", "605th Anti-Tank Battalion", "PzJg 605", A, "battalion", GASR, [("pzjg-1", 6)], morale=2, **DAK)
unit("ger-art-155", "155th Artillery Regiment", "AR 155", A, "brigade", GASR, [("ger-hq", 1), ("lefh-18", 3), ("lefh-18", 3), ("sfh-18", 2), ("k-18", 1)], morale=2, trucks=(0, 8, 0), **DAK)
unit("ger-eng-200", "200th Engineer Battalion", "Pi 200", A, "battalion", GASR, [("ger-eng", 5)], morale=2, trucks=(0, 5, 0), **DAK)
unit("ger-flak-18", "18th Flak Regiment", "Flak 18", A, "battalion", "Gambut", [("flak-88", 4), ("flak-20", 4)], morale=2, **DAK)  # est.; more 88s stand at Halfaya
unit("ger-flak-606", "606th Flak Battalion", "Flak 606", A, "battalion", "El Adem", [("flak-20", 5)], morale=1, **G)  # est.
# Division z.b.V. Afrika, before Tobruk's eastern side; two battalions of 361st Regiment by Point 175 [HW, P1]. Few lorries, est.
unit("ger-155", "155th Infantry Regiment", "IR 155", A, "brigade", EAST, [("ger-hq", 1), ("ger-rifle", 7), ("ger-rifle", 7), ("ger-rifle", 7), ("pak-37", 1), ("ig-18", 1)], morale=2, trucks=(0, 6, 0), orgType="ger-infantry-regiment", **G)
unit("ger-361", "361st Africa Regiment", "IR 361", A, "brigade", SIDI_REZEGH, [("ger-hq", 1), ("ger-rifle", 6), ("ger-rifle", 6), ("pak-28", 1)], morale=2, trucks=(0, 4, 0), orgType="ger-infantry-regiment", **G)
unit("ger-iii-255", "3rd Battalion, 255th Infantry", "III/255", A, "battalion", BELHAMED, [("ger-rifle", 7)], morale=2, trucks=(0, 2, 0), **G)
unit("ger-iii-347", "3rd Battalion, 347th Infantry", "III/347", A, "battalion", BELHAMED, [("ger-rifle", 7)], morale=2, trucks=(0, 2, 0), **G)
unit("ger-eng-900", "900th Engineer Battalion", "Pi 900", A, "battalion", BELHAMED, [("ger-eng", 4)], morale=2, trucks=(0, 3, 0), **G)
unit("ger-recce-580", "580th Reconnaissance Company", "Aufkl 580", A, "company", SIDI_REZEGH, [("ger-recce", 2)], morale=2, **G)
# The siege guns brought up for the attack on Tobruk; all est.
unit("ger-arko-104", "104th Artillery Command", "Arko 104", A, "brigade", DUDA, [("ger-hq", 1), ("mrs-21", 2), ("sfh-18", 4), ("sfh-18", 4), ("k-18", 3)], morale=1, trucks=(0, 8, 6), **G)
unit("ita-celere-art", "2nd Fast Artillery Regiment", "2 Celere", A, "brigade", DUDA, [("ital-hq", 1), ("o100", 3), ("o100", 3), ("c75", 3), ("c75", 3)], morale=1, trucks=(0, 6, 0))  # four groups [OB]

# The mobile corps, behind the southern flank: Ariete at Bir el Gubi since 15 November, 146 M13s in three battalions [BG].
MOBILE = dict(setup="ax-mobile")
GUBI, HACHEIM = near(24.09, 31.54), near(23.55, 31.59)
unit("ita-ariete", "132nd Armoured Division Ariete", "Ariete", A, "division", GUBI,
     [("ital-armd-hq", 1), ("m13", 10), ("m13", 10), ("m13", 9), ("l3", 6), ("l3", 6), ("bersaglieri", 6), ("bersaglieri", 6), ("bers-moto", 5), ("c75", 6), ("c105", 3), ("c47", 6), ("c20", 2), ("ital-eng", 1)], morale=1, trucks=(10, 60, 15), orgType="ital-armoured-division", **MOBILE)
unit("ita-trieste", "101st Motorised Division Trieste", "Trieste", A, "division", HACHEIM, sep.foot_division("ital-inf") + [("bersaglieri", 5), ("bersaglieri", 5), ("bers-moto", 5)], morale=1, trucks=(10, 90, 15), orgType="ital-motorised-division", **MOBILE)
unit("ita-recam", "Reconnaissance Group of the Mobile Corps", "RECAM", A, "superBrigade", HACHEIM,
     [("ital-hq", 1), ("m13", 4), ("l3", 6), ("ital-cars", 3), ("blackshirt", 6), ("blackshirt", 6), ("c65", 3), ("c47", 3)], morale=1, trucks=(5, 25, 5), **MOBILE)  # Young Fascists and lorry-borne guns [OB], strengths est.
# XXI Corps in the siege lines, from west to south-east; which division held which sector is est. Few lorries.
for uid, name, short, where in (("brescia", "27th Infantry Division Brescia", "Brescia", "B5329"), ("pavia", "17th Infantry Division Pavia", "Pavia", "B5229"), ("bologna", "25th Infantry Division Bologna", "Bologna", "B5230")):
    unit(f"ita-{uid}", name, short, A, "division", where, sep.foot_division("ital-inf"), morale=0, trucks=(5, 25, 5), **sep.FOOT)
unit("ita-trento", "102nd Motorised Division Trento", "Trento", A, "division", "B5428", sep.foot_division("ital-inf") + [("bersaglieri", 5), ("bersaglieri", 5), ("bers-moto", 4)], morale=1, trucks=(5, 45, 10), orgType="ital-motorised-division")
unit("ita-corps-guns-41", "24th Corps Artillery", "24 Art", A, "brigade", "El Adem", [("ital-hq", 1), ("c149", 3), ("c149", 3)], morale=0, trucks=(0, 6, 3))  # 149/35s [OB], guns est.
unit("ita-corps-guns-16", "16th Corps Artillery", "16 Art", A, "brigade", "B5329", [("ital-hq", 1), ("c105", 3), ("c105", 3), ("c105", 3)], morale=0, trucks=(0, 6, 3))  # three 105/28 groups [OB]
# The frontier: Savona from Sidi Omar to Bardia with German companies among its men [SV]. How it was spread is est.
unit("ita-savona", "55th Infantry Division Savona", "Savona", A, "division", GHIRBA, [("ital-hq", 1), ("ital-inf", 6), ("ital-inf", 6), ("ital-inf", 6), ("c105", 3), ("c75", 3), ("c47", 2), ("ital-mg", 3), ("ital-eng", 1)], morale=1, trucks=(0, 10, 0), **sep.FOOT)
unit("ita-omars", "16th Infantry Regiment Savona", "16 Sav", A, "brigade", "Sidi Omar", [("ital-hq", 1), ("ital-inf", 6), ("ital-inf", 6), ("o100", 3), ("c47", 2), ("flak-88", 1)], morale=1)
unit("ger-i-104", "1st Battalion, 104th Rifle Regiment", "I/104", A, "battalion", HALFAYA, [("ger-rifle", 7), ("flak-88", 2), ("pak-50", 2)], morale=3, trucks=(0, 2, 0), **G)
unit("ita-halfaya", "Halfaya Garrison", "Halfaya", A, "battalion", HALFAYA, [("ital-inf", 6), ("o100", 1), ("c75", 2), ("c47", 1)], morale=1, garrison=True)
unit("ger-oasis-300", "300th Oasis Battalion", "Oase 300", A, "battalion", "Sollum", [("ger-rifle", 5), ("pak-28", 1)], morale=1, garrison=True, **G)
unit("ita-gar-bardia", "Bardia Garrison", "Bar Gar", A, "brigade", "Bardia", [("ital-hq", 1), ("ital-inf", 7), ("ital-inf", 7), ("ger-rifle", 5), ("ital-mg", 5), ("c75", 6), ("s105", 1), ("c76-aa", 2), ("c47", 4)], morale=1, garrison=True)  # 8,000 prisoners in January, with the rear services [HW]
for name, where, parts in (("Derna", "Derna", [("ital-inf", 5), ("c76-aa", 1), ("c20", 1)]), ("Benghazi", "Benghazi", [("ital-inf", 6), ("c76-aa", 4), ("c20", 2), ("s149", 1)]), ("El Agheila", "El Agheila", [("ital-inf", 4), ("c47", 1)]),
                           ("Jalo", "Jalo", [("ital-inf", 4), ("c47", 1)]), ("Agedabia", "Agedabia", [("ital-inf", 4)])):  # est.
    unit(f"ita-gar-{name.split()[-1].lower()}", f"{name} Garrison", f"{name[:3]} Gar", A, "battalion", where, parts, garrison=True)

west = race.west
west("ger-pz-8-new", "Panzer Companies from Tripoli", "Pz Kp", "battalion", [("pz-3h", 4), ("pz-4e", 1)], 63, 2, morale=2, **G)  # two companies and some guns came with the convoy of 5 January; tanks est.
west("ger-flak-new", "Anti-Tank and Flak Companies", "Flak Kp", "battalion", [("pak-50", 3), ("flak-88", 1)], 63, 2, morale=2, **G)

# --- The Commonwealth: Eighth Army ---------------------------------------------------------------------------------------
GROUP, ARMOUR, TANKS = sep.GROUP, sep.ARMOUR, {"orgType": "uk-army-tank-brigade"}
XXX, XIII, REAR = dict(setup="cw-30"), dict(setup="cw-13"), dict(setup="cw-rear")
WIRE, SOUTH, OMARS = "Fort Maddalena", near(25.25, 30.85), near(25.25, 31.15)
# XXX Corps [OB, HW]: 166 Stuarts; 141 tanks of three marks; about 155 Crusaders.
unit("bri-4-armd", "4th Armoured Brigade", "4 Armd", C, "brigade", near(25.15, 31.05), [("uk-hq", 1), ("stuart", 11), ("stuart", 11), ("stuart", 11), ("uk-motor", 7), ("qf-25", 6)], morale=2, trucks=(0, 35, 0), **ARMOUR, **XXX)
unit("bri-7-armd", "7th Armoured Brigade", "7 Armd", C, "brigade", WIRE, [("uk-hq", 1), ("a13", 5), ("crusader-1", 5, True), ("a10", 4), ("a13", 5, True), ("crusader-1", 9), ("qf-25", 3)], morale=2, trucks=(0, 28, 0), **ARMOUR, **XXX)  # marks est.
unit("bri-22-armd", "22nd Armoured Brigade", "22 Armd", C, "brigade", WIRE, [("uk-hq", 1), ("crusader-1", 10), ("crusader-2", 10), ("crusader-2", 11), ("uk-motor", 2), ("qf-25", 2), ("qf-2", 1)], morale=1, trucks=(0, 30, 0), **ARMOUR, **XXX)  # new to the desert; eight field guns [BG]
unit("bri-7-support", "7th Support Group", "7 Spt", C, "brigade", WIRE, [("uk-hq-eng", 1), ("uk-motor", 7), ("uk-motor", 7), ("qf-25", 6), ("qf-2", 8), ("bofors", 3)], morale=2, trucks=(0, 28, 0), **sep.SUPPORT, **XXX)
unit("bri-11-hussars", "11th Hussars", "11 H", C, "battalion", WIRE, [("uk-cars", 6)], morale=3, **XXX)
unit("bri-kdg", "1st King's Dragoon Guards", "KDG", C, "battalion", WIRE, [("uk-cars", 6)], morale=2, **XXX)
unit("saf-4-cars", "4th South African Armoured Cars", "4 SA Car", C, "battalion", WIRE, [("uk-cars", 6)], morale=1, **XXX)
africans = lambda guns=("qf-25", 6): sep.brigade("sa-inf", *guns)
unit("saf-1", "1st South African Brigade", "1 SA", C, "brigade", SOUTH, africans(), morale=1, trucks=(0, 22, 0), **GROUP, **XXX)
unit("saf-5", "5th South African Brigade", "5 SA", C, "brigade", SOUTH, africans(), morale=1, trucks=(0, 22, 0), **GROUP, **XXX)
unit("bri-22-guards", "22nd Guards Brigade", "22 Gds", C, "brigade", SOUTH, sep.brigade("uk-motor", "qf-25", 6), morale=2, trucks=(0, 24, 0), **GROUP, **XXX)
# XIII Corps [OB]: about 130 infantry tanks [HW].
for n, short, more in ((4, "4 NZ", [("uk-mg", 2)]), (5, "5 NZ", []), (6, "6 NZ", [("uk-mg", 2)])):
    unit(f"nz-{n}", f"{n}th New Zealand Brigade", short, C, "brigade", OMARS, sep.brigade("nz-inf", "qf-25", 6) + more, morale=2, trucks=(0, 24, 0), **GROUP, **XIII)
unit("nz-28", "28th (Maori) Battalion", "28 Maori", C, "battalion", OMARS, [("nz-inf", 7)], morale=3, trucks=(0, 7, 0), **XIII)
unit("nz-cavalry", "New Zealand Divisional Cavalry", "NZ Cav", C, "battalion", OMARS, [("nz-cav", 5)], morale=2, **XIII)
unit("nz-7-at", "7th New Zealand Anti-Tank Regiment", "7 NZ AT", C, "battalion", OMARS, [("qf-2", 8)], morale=2, **XIII)  # guns est.
unit("nz-14-aa", "14th New Zealand Anti-Aircraft Regiment", "14 NZ AA", C, "battalion", OMARS, [("bofors", 5)], morale=1, **XIII)
unit("ind-7", "7th Indian Infantry Brigade", "7 Ind", C, "brigade", near(25.15, 31.30), sep.brigade("in-inf", "qf-25", 6), morale=2, trucks=(0, 20, 0), **GROUP)  # before Sidi Omar
unit("ind-11", "11th Indian Infantry Brigade", "11 Ind", C, "brigade", "Buq Buq", sep.brigade("in-inf", "qf-25", 6), morale=2, trucks=(0, 15, 0), **GROUP)  # below the escarpment, place est.
unit("ind-5", "5th Indian Infantry Brigade", "5 Ind", C, "brigade", "Sofafi", sep.brigade("in-inf", "qf-25", 6), morale=2, trucks=(0, 15, 0), **GROUP, **XIII)
unit("ind-cih", "Central India Horse", "CIH", C, "battalion", near(25.40, 31.40), [("nz-cav", 5)], morale=2, **XIII)
unit("bri-tds-a", "Tank Delivery Squadron A", "TDS A", C, "company", "Mersa Matruh", [("uk-tank-delivery", 1)], morale=1)  # one regiment did this work in November [rommelsriposte.com, M3 Stuart deliveries]; place est.
unit("bri-1-tank", "1st Army Tank Brigade", "1 Tank", C, "brigade", OMARS, [("uk-hq", 1), ("valentine", 10), ("matilda", 8), ("matilda", 8)], morale=2, trucks=(0, 20, 0), **TANKS, **XIII)
unit("bri-64-med", "Medium Artillery of XIII Corps", "XIII Med", C, "battalion", "Sofafi", [("bl-6in", 4)], morale=1, **XIII)  # est.
# Tobruk [OB, HW]: 130 tanks.
for uid, name, short in (("bri-14", "14th Infantry Brigade", "14 Bde"), ("bri-16", "16th Infantry Brigade", "16 Bde"), ("bri-23", "23rd Infantry Brigade", "23 Bde")):
    unit(uid, name, short, C, "brigade", "Tobruk", sep.brigade("uk-inf", "qf-25", 6), morale=2, trucks=(0, 8, 0), **GROUP)
unit("pol-carpathian", "Polish Carpathian Brigade", "Polish", C, "brigade", "Tobruk", [("uk-hq", 1)] + [("pol-inf", 7)] * 3 + [("qf-25", 6), ("qf-2", 3)], morale=2, trucks=(0, 6, 0), orgType="polish-brigade")
unit("cze-11", "11th Czechoslovak Battalion", "11 Cz", C, "battalion", "Tobruk", [("pol-inf", 6)], morale=2)
unit("aus-2-13", "2/13th Australian Battalion", "2/13", C, "battalion", "Tobruk", [("aus-inf", 7)], morale=3)
unit("bri-32-tank", "32nd Army Tank Brigade", "32 Tank", C, "brigade", "Tobruk", [("uk-hq", 1), ("a10", 2), ("a13", 4, True), ("vickers-vi", 4, True), ("matilda", 11), ("matilda", 4)], morale=2, trucks=(0, 14, 0), **TANKS)  # marks est.
unit("bri-1-rnf", "1st Royal Northumberland Fusiliers", "1 RNF", C, "battalion", "Tobruk", [("uk-mg", 6)], morale=2)
unit("bri-4-aa", "4th Anti-Aircraft Brigade", "4 AA", C, "battalion", "Tobruk", [("qf-37", 6), ("bofors", 9)], morale=1, garrison=True)  # guns est.
# The Oasis Force [OB]: a battalion or two of 29th Indian Brigade went on to Jalo; the rest is taken to stay in Egypt, est.
unit("ind-29", "Oasis Force", "Oasis", C, "brigade", "Giarabub", [("uk-hq", 1), ("in-inf", 7), ("in-inf", 7), ("qf-25", 2), ("qf-2", 1)], morale=2, trucks=(0, 18, 0), **GROUP)
unit("saf-6-cars", "6th South African Armoured Cars", "6 SA Car", C, "battalion", "Giarabub", [("uk-cars", 6)], morale=1)
# Behind: 2nd South African Division [OB].
for n in (3, 4, 6):
    unit(f"saf-{n}", f"{n}{'rd' if n == 3 else 'th'} South African Brigade", f"{n} SA", C, "brigade", "Mersa Matruh", africans(), morale=1, trucks=(0, 6, 0), **GROUP, **REAR)
unit("nz-rail", "New Zealand Railway Companies", "NZ Rail", C, "battalion", "Mersa Matruh", [("uk-eng", 3)], morale=0)  # est.
unit("bri-cairo", "Cairo Brigade", "Cairo", C, "brigade", "Cairo", [("uk-hq", 1)] + [("uk-inf", 6)] * 3, garrison=True)
unit("bri-alexandria", "Alexandria Garrison", "Alex", C, "brigade", "Alexandria", [("uk-hq", 1)] + [("uk-inf", 6)] * 2 + [("bofors", 9), ("qf-37", 12)], garrison=True)
# Raised in July 1941 with 65 men, training at Kabrit on the canal; its first raid was in the night of 16 November [Wikipedia, History of the Special Air Service].
unit("bri-sas", "L Detachment, Special Air Service", "SAS", C, "battalion", "Cairo", [("uk-commando", 1)], morale=3, airborne=True)

east = race.east
# 1st Armoured Division: from home in November, at the front about the end of December, some 150 tanks [1A]. Regiments [1A], marks and days est.
east("bri-2-armd", "2nd Armoured Brigade", "2 Armd", "brigade", [("uk-hq", 1), ("crusader-2", 6), ("stuart", 4, True), ("crusader-2", 6), ("stuart", 4, True), ("crusader-2", 6), ("stuart", 4, True), ("uk-motor", 7), ("qf-25", 6)], 60, 2, morale=0, trainedMorale=1, trucks=(0, 30, 0), **ARMOUR)
east("bri-1-support", "1st Support Group", "1 Spt", "brigade", [("uk-hq-eng", 1), ("uk-motor", 7), ("uk-motor", 7), ("qf-25", 6), ("qf-2", 6), ("bofors", 3)], 60, 3, morale=0, trainedMorale=1, trucks=(0, 26, 0), **sep.SUPPORT)

# --- Rules ----------------------------------------------------------------------------------------------------------------
everyone = sep.units + [r["unit"] for r in sep.late]
present = {e["type"] for u in everyone for e in u["elements"]}
rules = copy(race.rules)
rules["commandos"] = {**NUMBERS["rules"]["commandos"], "units": copy(race.SAS)}
rules["construction"]["sites"]["rail"]["builders"] = ["nz-rail"]
running = lambda bands: [b for b in bands if b["from"] <= LAST and b.get("to", LAST) >= FIRST]
FITS = {**race.FITS, "ital-inf": ["ital-motor", "blackshirt", "bersaglieri", "bers-moto"]}
production, items = copy(NUMBERS["rules"]["production"]), []
for i in production["items"]:
    fits = [t for t in FITS.get(i.get("type")) or [] if t in present]
    due = running(i["bands"])
    if due and i["bands"][0]["from"] + production["delay"].get(i["side"], 0) <= LAST and ("type" not in i or i["type"] in present or fits):
        items.append({**i, "bands": due, **({"fits": fits} if fits else {})})
rules["production"]["items"] = items
rules["production"]["rolled"]["infantry"] = {"type": "uk-inf", "fits": ["uk-motor", "in-inf", "nz-inf", "sa-inf", "aus-inf", "pol-inf"], "columns": running(production["rolled"]["infantry"])}
rules["production"]["rolled"]["trucks"] = {k: running(v) for k, v in production["rolled"]["trucks"].items()}

# --- The desert railway: from Mersa Matruh to Misheifa by the middle of November [HW], and on towards Tobruk as it is laid. The line and its place est. ---
ROUTE = [(27.24, 31.35), (26.60, 31.18), (26.00, 31.18), (25.40, 31.30), (25.10, 31.38), (24.90, 31.60), (24.60, 31.75), (24.20, 31.85), (23.96, 32.05)]


def next_to(h):
    """The hexes around one, by their numbers: odd rows lie half a hex to the west."""
    row, col = int(h[1:3]), sep.glob(h)
    name = lambda r, c: f"{'ABCDE'[(c - 1) // 33]}{r:02d}{(c - 1) % 33 + 1:02d}"
    side = -1 if row % 2 else 0
    return [name(row, col - 1), name(row, col + 1)] + [name(row + d, col + side + k) for d in (1, -1) for k in (0, 1)]


def railway(points):
    """The shortest line of hexes from point to point."""
    out = [near(*points[0])]
    for p in points[1:]:
        goal, back, queue = near(*p), {out[-1]: None}, [out[-1]]
        for h in queue:
            for n in next_to(h):
                if n in MAP["hexes"] and MAP["hexes"][n] != "sea" and n not in back:
                    back[n] = h
                    queue.append(n)
        leg = [goal]
        while back[leg[-1]]:
            leg.append(back[leg[-1]])
        out += leg[-2::-1]
    return out


line = railway(ROUTE)
assert len(set(line)) == len(line), line
MISHEIFA = near(26.00, 31.18)
laid = line[1:line.index(MISHEIFA) + 1]

# --- Supplies: stocks est. --------------------------------------------------------------------------------------------------
store, port = sep.store, sep.port
lorries = lambda side, where, *n: {"side": side, "hex": at.get(where, where), "trucks": dict(zip(("light", "medium", "heavy"), n))}
FMC_A, FMC_B = near(24.95, 31.00), near(25.20, 30.95)  # the two great dumps in the desert south of Gabr Saleh [HW], places est.
logistics = copy(race.logistics)
logistics.update({
    "dumps": [
        store(A, "Gambut", 1500, 3500, 1200, 500), store(A, GASR, 700, 2000, 600, 300), store(A, "El Adem", 1500, 3500, 1500, 500), store(A, DUDA, 600, 500, 400, 300), store(A, "Gazala", 900, 3500, 2000, 400), store(A, GUBI, 500, 1500, 400, 400), store(A, HACHEIM, 400, 1500, 400, 400),
        store(A, "Bardia", 1000, 1200, 1500, 500), store(A, "Sollum", 200, 100, 200, 100), store(A, HALFAYA, 500, 150, 400, 300), store(A, "Sidi Omar", 350, 100, 250, 200), store(A, GHIRBA, 350, 200, 300, 250),
        store(A, "Derna", 600, 3000, 1500), store(A, "Mechili", 100, 600, 100, 100), store(A, "Benghazi", 1000, 6000, 3000), store(A, "Agedabia", 200, 1500, 400), store(A, "El Agheila", 300, 2000, 600, 200), store(A, "Jalo", 40, 60, 80),
        store(A, "Gazala", 150, 1500, 0, air=True), store(A, "Derna", 100, 1500, 0, air=True), store(A, "Benghazi", 100, 1500, 0, air=True), store(A, "Gambut", 50, 500, 0, air=True),
        store(C, FMC_A, 1500, 5000, 1000, 1000), store(C, FMC_B, 1500, 5000, 1000, 1000), store(C, WIRE, 1000, 4000, 1000, 1000), store(C, OMARS, 1500, 4000, 1000, 1000), store(C, "Sofafi", 700, 2000, 800, 600), store(C, MISHEIFA, 1500, 5000, 1000, 1000),
        store(C, "Sidi Barrani", 1500, 5000, 3000, 600), store(C, "Buq Buq", 400, 1000, 400, 200), store(C, "Giarabub", 100, 900, 250), store(C, "Mersa Matruh", 2500, 8000, 3000, 1000), store(C, "Fuka", 200, 1500, 400), store(C, "Siwa", 20, 200, 60),
        store(C, "Tobruk", 2500, 5000, 5000, 1000), store(C, WIRE, 150, 1500, 0, air=True), store(C, "Sidi Barrani", 150, 2000, 0, air=True), store(C, "Mersa Matruh", 100, 2000, 0, air=True),
    ],
    "convoys": [lorries(A, "Gambut", 10, 60, 20), lorries(A, "El Adem", 10, 60, 20), lorries(A, "Derna", 5, 50, 20), lorries(A, "Benghazi", 5, 60, 25),
                lorries(C, WIRE, 15, 130, 30), lorries(C, FMC_B, 10, 90, 20), lorries(C, OMARS, 10, 90, 20), lorries(C, MISHEIFA, 10, 120, 40), lorries(C, "Tobruk", 5, 35, 5), lorries(C, "Giarabub", 5, 25, 0), lorries(C, "Mersa Matruh", 5, 40, 10)],
    "ports": [{k: v for k, v in p.items() if k != "blocked"} for p in race.logistics["ports"]],
})
logistics["rear"]["trucks"] = {"light": 30, "medium": 220, "heavy": 90}
logistics["rear"]["stations"] = [{**logistics["rear"]["stations"][0], "stock": {"ammo": 1500, "fuel": 9000, "stores": 5000, "water": 0}}]  # fuel was the want of that winter [HW]

# Better arms for units already there, a rule of the game: Stuarts for the armoured cars, new weapons for the weaker infantry. The cavalry of the infantry divisions is left out.
INFANTRY = ["uk-inf", "uk-motor", "in-inf", "nz-inf", "sa-inf", "aus-inf", "pol-inf", "fr-inf", "gr-inf"]
UPGRADES = [{"side": C, "fromTurn": 39, "from": ["uk-cars"], "with": ["stuart"]}, {"side": C, "fromTurn": 87, "from": ["gr-inf"], "with": INFANTRY, "whole": True, "untrained": True}]


def upgrades(rules, used, last):
    """Writes down the rules for the units of a scenario, and returns the types they lead to."""
    rows = [{**r, "with": [t for t in r["with"] if t in used]} for r in UPGRADES if r["from"][0] in used and r["fromTurn"] <= last]
    rules["organization"] = {**{k: v for k, v in rules["organization"].items() if k != "upgrades"}, **({"upgrades": rows} if rows else {})}
    return {t + "+" for r in rows for t in r["from"]}


# --- In the air: 724 British planes, 616 of them fit, against 536 and 342 [Wikipedia, Operation Crusader]. Planes in each unit est. --------------------------
OFF, wing = race.OFF, race.wing
air = copy(race.air)
MORE = {**race.MORE, "Gasr el Arid": (24.72, 31.78, "strip"), "Maddalena": (25.12, 30.78, "airfield"), "Maddalena North": (25.35, 30.98, "airfield"), "Maddalena East": (25.45, 30.70, "strip"), "Giarabub": (24.60, 29.85, "airfield"),
        "Sidi Barrani South": (25.95, 31.40, "airfield"), "Misheifa": (26.10, 31.10, "airfield"), "Matruh West": (26.90, 31.25, "strip")}
base = {**race.base, **{n: spot(x, y, sep.FIELD) for n, (x, y, _) in MORE.items() if n not in race.MORE}}
fresh = [n for n in MORE if n not in race.MORE]
assert len({base[n] for n in fresh} | {f["hex"] for f in air["facilities"]}) == len(fresh) + len(air["facilities"]), {n: base[n] for n in fresh}
air["facilities"] += [{"hex": base[n], "kind": MORE[n][2], "name": n} for n in fresh]
sep.squadrons.clear()
race.base.update(base)  # where the wings look their fields up
first_group = wing("I-JG27", A, "Ain el Gazala", "Bf109E", 22, "german")
first_group[0]["pilots"] = [5]  # Marseille
wing("II-JG27", A, "Ain el Gazala", "Bf109F", 28, "german")  # three squadrons ready on 18 November [JG]; in Africa since September
for name, where, kind, planes in (("III-ZG26", "Derna (Siret el Chreiba)", "Bf110", 25), ("Stuka-1", "Martuba", "Ju87B", 30), ("Stuka-2", "Ain el Gazala", "Ju87B", 32), ("LG1", "CRETE", "Ju88D", 30), ("H14", "Gambut", "Hs126", 10)):
    wing(name, A, where, kind, planes, "german")
wing("KG-Ju88", A, "ITALY", "Ju88D", 50, "german")
wing("KG-Ju88-Crete", A, "CRETE", "Ju88D", 10, "german")  # half of the bombers on Crete: a rule of the game
wing("KG-He111", A, "CRETE", "He111", 20, "german")
for name, where, kind, planes in (("Ita-C200", "Martuba", "C200", 48), ("Ita-G50", "Derna (Siret el Chreiba)", "G50", 36), ("Ita-CR42", "Barce", "CR42", 48), ("Ita-SM79", "Benina", "SM79", 27), ("Ita-BR20", "Barce", "BR20", 12), ("Ita-Ca311", "Mechili", "Ca311", 9),
                                  ("Ita-Sirte", "SIRTE", "CR42", 12), ("Ita-Tripoli", "TRIPOLI", "SM79", 12), ("Ita-Sicily", "ITALY", "C200", 24), ("Ita-Sicily-Bombers", "ITALY", "Z1007", 18)):
    wing(name, A, where, kind, planes)
for name, where, kind, planes in (  # squadrons and planes [AF]; fields est. Where it only says Hurricane, the mark is est.
        ("No.2-SAAF", "Sidi Barrani", "Tomahawk", 16), ("No.4-SAAF", "Maddalena", "Tomahawk", 16), ("No.3-RAAF", "Maddalena", "Tomahawk", 18), ("No.112", "Maddalena", "Tomahawk", 18), ("No.250", "Maddalena North", "Tomahawk", 18), ("RN-Fighters", "Sidi Barrani South", "HurricaneIIA", 12),
        ("No.1-SAAF", "Maddalena East", "HurricaneIIA", 16), ("No.94", "Maddalena", "HurricaneIIB", 16), ("No.229", "Maddalena North", "HurricaneIIB", 16), ("No.238", "Sidi Barrani South", "HurricaneIIB", 16), ("No.260", "Sidi Barrani South", "HurricaneI", 16), ("No.274", "Maddalena North", "HurricaneIIB", 16),
        ("No.33", "Giarabub", "HurricaneI", 16), ("No.30", "Mersa Matruh", "HurricaneI", 16), ("No.80", "Sidi Barrani South", "HurricaneIIB/bombs", 16), ("No.272", "Matruh West", "BeaufighterIF", 16), ("No.113", "Giarabub", "BlenheimIVF", 12),
        ("No.208", "Misheifa", "HurricaneI", 12), ("No.237", "Misheifa", "HurricaneI", 12), ("No.451", "Misheifa", "HurricaneI", 12),
        ("No.11", "Fuka", "BlenheimIV", 16), ("No.14", "Gerawla", "BlenheimIV", 16), ("No.45", "Fuka", "BlenheimIV", 16), ("No.55", "Fuka", "BlenheimIV", 16), ("No.84", "Mersa Matruh", "BlenheimIV", 16), ("No.8-Lorraine", "Mersa Matruh", "BlenheimIV", 20),
        ("No.12-SAAF", "Maaten Bagush", "Maryland", 20), ("No.21-SAAF", "Maaten Bagush", "Maryland", 20), ("No.60-SAAF", "Fuka", "Maryland", 8), ("No.223", "Maaten Bagush", "Maryland", 16), ("No.24-SAAF", "Zimla", "BostonIII", 16),
        ("No.826", "Maaten Bagush", "Albacore", 12), ("No.815", "Maaten Bagush", "Swordfish", 10), ("No.805", "Sidi Barrani South", "Wildcat", 8),
        ("Wellington", "ISMAILIA", "WellingtonI", 60), ("No.216", "Heliopolis", "Bombay", 12), ("No.230", at["Alexandria"], "Sunderland", 6),
        ("Malta-Hurricane", "MALTA", "HurricaneIIB", 40), ("Malta-Blenheim", "MALTA", "BlenheimIV", 24), ("Malta-Wellington", "MALTA", "WellingtonI", 16), ("Malta-Maryland", "MALTA", "Maryland", 8), ("Malta-Swordfish", "MALTA", "Swordfish", 12), ("Malta-Albacore", "MALTA", "Albacore", 10)):  # Malta est.
    wing(name, C, where, kind, planes)
air["squadrons"] = sep.squadrons
german, arrive = race.german, full.arrive
air["reinforcements"] = sorted([  # all est.; III./JG 27 came late in the year [JG]
    german(58, "Bf109F", 12), german(60, "Bf109F", 32), german(61, "Bf109F", 24), german(59, "Ju87B", 12), german(61, "Ju88D", 24), german(63, "Bf109F", 12), german(63, "Ju87B", 12),
    arrive(58, A, "C202", 36), arrive(60, A, "C200", 12), arrive(61, A, "SM79", 9), arrive(63, A, "C202", 12),
    arrive(58, C, "HurricaneIIB", 16), arrive(59, C, "BlenheimIV", 12), arrive(60, C, "KittyhawkI", 18), arrive(61, C, "HurricaneIIB", 16), arrive(61, C, "BostonIII", 8), arrive(62, C, "KittyhawkI", 18), arrive(63, C, "BlenheimIV", 12), arrive(64, C, "KittyhawkI", 12),
], key=lambda r: r["turn"])
air["basing"] = [b for b in air["basing"] if b.get("toTurn", LAST) >= FIRST]
air["pilotArrivals"] = pilots.arrivals(FIRST, LAST)
air["malta"]["buildFrom"], air["malta"]["uses"] = FIRST, [None, None, 1, 0]  # the great raids came back only in the new year, est.

# --- The fleet. Italian divers crippled Queen Elizabeth and Valiant in Alexandria on 19 December [Wikipedia, Raid on Alexandria (1941)]; the Axis player may try
# the same. Barham, sunk on 25 November, is left out. The smaller ships est. -----------------
ships = [{"id": n.split()[0].lower(), "name": n, "kind": k, "gun": sep.GUNS[k][0], "aa": sep.GUNS[k][1], "at": "port"} for n, k in (
    ("Queen Elizabeth", "BB"), ("Valiant", "BB"), ("Ajax", "CL"), ("Galatea", "CL"), ("Naiad", "CL"), ("Euryalus", "CL"), ("Jervis", "DD"), ("Jackal", "DD"), ("Kipling", "DD"), ("Kimberley", "DD"), ("Aphis (gunboat)", "DD"))]

# --- What a player may place ---------------------------------------------------------------------------------------------------
# The Axis holds the frontier forts as far as Halfaya.
border = [f"C{r:02d}{4 if r < 25 else 9 if r < 40 else 10 if r < 44 else 13 if r < 46 else 14:02d}" for r in full.rows]
groups = [
    {"id": "ax-panzer", "side": A, "label": "The Africa Corps: within six hexes of Gambut, more than two from the enemy", "area": {"border": "west", "within": {"of": at["Gambut"], "hexes": 6}, "enemyBeyond": 2}},
    {"id": "ax-mobile", "side": A, "label": "The Italian mobile corps: within ten hexes of Bir Hacheim, more than two from the enemy", "area": {"border": "west", "within": {"of": HACHEIM, "hexes": 10}, "enemyBeyond": 2}},
    {"id": "ax-lorries", "side": A, "label": "Lorries: behind the front, with a combat unit, at a dump, or in a town or oasis", "area": {"border": "west"}},
    {"id": "ax-air", "side": A, "label": "Squadrons: any airfield behind the front with room", "area": {"border": "west", "enemyBeyond": 2}, "squadrons": True, "bases": ["SIRTE", "TRIPOLI"]},
    {"id": "cw-30", "side": C, "label": "XXX Corps: in Egypt, within eight hexes of Fort Maddalena", "area": {"border": "east", "within": {"of": at["Fort Maddalena"], "hexes": 8}}},
    {"id": "cw-13", "side": C, "label": "XIII Corps: in Egypt, within ten hexes of Sofafi", "area": {"border": "east", "within": {"of": at["Sofafi"], "hexes": 10}}},
    {"id": "cw-rear", "side": C, "label": "2nd South African Division: in Egypt, more than ten hexes from the enemy", "area": {"border": "east", "enemyBeyond": 10}},
    {"id": "cw-lorries", "side": C, "label": "Lorries: with a combat unit, at a dump, or in a town or oasis", "area": {"border": "east"}},
    {"id": "cw-air", "side": C, "label": "Squadrons: any airfield in Egypt with room", "area": {"border": "east"}, "squadrons": True},
]
logistics["convoys"] = [{**c, **({} if c["hex"] == at["Tobruk"] else {"setup": "ax-lorries" if c["side"] == A else "cw-lorries"})} for c in logistics["convoys"]]

# --- The whole -----------------------------------------------------------------------------------------------------------------
sep.own_lorries(everyone)
s = copy(race.s)
for k in ("brokenDown", "startNotes", "withdrawals", "firstStage"):
    s.pop(k, None)
dump, worth = sep.dump, full.worth
spare = lambda side, hex, count=1: {**dump(side, "Tobruk", count), "hex": hex}
ours = {at[n] for n in ("Tobruk", "Giarabub", "Fort Maddalena", "Siwa", "Buq Buq", "Sidi Barrani", "Sofafi", "Maktila", "Mersa Matruh", "Fuka", "El Daba", "El Alamein", "Alexandria", "Cairo")}
fields = [{"side": A, "hex": h} for h in (HALFAYA, at["Sidi Omar"], GHIRBA)]  # the frontier forts, est.
s.update({
    "id": "crusader-1941", "name": "Crusader",
    "description": "November 1941 to January 1942: Eighth Army crosses the frontier wire to destroy the Axis armour and relieve Tobruk. In 1941 it took five weeks of confused fighting before Rommel gave up Cyrenaica. Nine Game-Turns, from the frontier to El Agheila.",
    "firstTurn": FIRST, "lastTurn": LAST, "fixedInitiative": {str(FIRST): C},
    "units": sep.units, "reinforcements": race.landings(sorted(sep.late, key=lambda r: (r["turn"], r["stage"]))), "diversion": race.BENGHAZI, "ships": ships, "fleetFromTurn": FIRST, "chariotsFromTurn": FIRST,
    "supply": [dump(A, "Gambut", 3), spare(A, GASR), dump(A, "El Adem", 3), dump(A, "Gazala", 2), spare(A, GUBI), spare(A, HACHEIM), dump(A, "Bardia", 2), spare(A, HALFAYA), spare(A, GHIRBA), spare(A, DUDA, 2), dump(A, "Sidi Omar"), dump(A, "Derna"), dump(A, "Benghazi", 2), dump(A, "El Agheila"),
               dump(C, "Fort Maddalena", 3), spare(C, FMC_A, 2), spare(C, FMC_B, 2), spare(C, OMARS, 3), spare(C, MISHEIFA, 2), dump(C, "Sidi Barrani", 2), dump(C, "Giarabub"), dump(C, "Tobruk", 5), dump(C, "Mersa Matruh", 3), dump(C, "Alexandria", 2)],
    "setup": {"border": border, "groups": groups},
    "supplySources": {A: [EDGE, at["Benghazi"]], C: IN("Alexandria", "Cairo")}, "supplyBases": {A: [EDGE, at["Benghazi"], at["Derna"]], C: IN("Alexandria", "Cairo", "Tobruk")},
    "railhead": {C: at["Mersa Matruh"]},
    "start": {"rails": laid, "minefields": fields, "forts": {HALFAYA: 2, at["Sidi Omar"]: 1, GHIRBA: 1, at["Sollum"]: 1}},
    "convoyTrucks": {A: 220, C: 330}, "convoyTrucksAir": {A: 230, C: 345},
    "control": {h: C if h in ours else A for h in race.s["control"]}, "westLimit": {C: 3},
    "trainingHexes": {A: [EDGE, at["Benghazi"]], C: IN("Alexandria", "Cairo", "Mersa Matruh")}, "prisonerDeparture": {C: IN("Alexandria", "Cairo", "Tobruk"), A: [EDGE, at["Benghazi"]]},
    "productionFrom": FIRST, "productionHexes": {A: [EDGE, at["Benghazi"]], C: IN("Alexandria", "Cairo")},
    "repairFacilities": [{"hex": h, "kind": k} for h, k in ((at["Gambut"], "temporary"), (at["Gazala"], "temporary"), (at["Benghazi"], "temporary"), (at["Fort Maddalena"], "temporary"), (at["Tobruk"], "temporary"), (at["Mersa Matruh"], "temporary"), (at["Alexandria"], "major"), (at["Cairo"], "major"))],
    "victory": [sep.goal(A, "Axis triumph", "Alexandria")],
    # Even when Tobruk holds and Sollum has fallen, but the Axis keeps Bardia and all behind Tobruk.
    "victoryPoints": {"wipeout": {"side": A, "name": "Commonwealth triumph: Panzer Group Africa destroyed", "supplyLine": 90}, "supplyLine": 90, "name": "Narrow victory",
                      "margin": [{"atLeast": 20, "name": "Victory"}, {"atLeast": 60, "name": "Decisive victory"}],
                      "locations": [worth("Mersa Matruh", 40, 0), worth("Sidi Barrani", 15, 0), worth("Sollum", 5, 10), worth("Bardia", 10, 15), worth("Tobruk", 60, 40), worth("Gazala", 5, 5), worth("Mechili", 5, 10),
                                    worth("Derna", 5, 10), worth("Benghazi", 15, 30), worth("Agedabia", 5, 20), worth("El Agheila", 5, 30)]},
    "logistics": race.bizerta(copy(logistics)), "air": air,
    "abstractAntiAir": {"units": ["bri-4-aa", "nz-14-aa", "ger-flak-606"], "elements": [{"type": "bofors"}, {"type": "qf-37"}, {"type": "c76-aa"}]},
    "offensives": [{"side": C, "name": "Crusader", "fromTurn": 57, "toTurn": 63}, {"side": A, "name": "Rommel's counter-stroke", "fromTurn": 57, "toTurn": 59}],
})
kinds = {p["type"] for q in air["squadrons"] for p in q["planes"]} | {r["type"] for r in air["reinforcements"]}
assert kinds <= set(rules["air"]["aircraft"]), kinds - set(rules["air"]["aircraft"])
assert len({u["id"] for u in everyone}) == len(everyone)
used = present | {"guard", "ital-inf", "uk-inf", "lrdg"} | {i["type"] for i in items if "type" in i}
used |= upgrades(rules, used, LAST)
rules["training"]["costs"] = {k: v for k, v in NUMBERS["rules"]["training"]["costs"].items() if k in used}
sep.write("rail-1941.json", {"notice": MAP["notice"], "hexes": {}, "hexsides": [], "roads": [], "tracks": [], "railroads": [], "unfinishedRailroads": [list(p) for p in zip(line, line[1:])]})
sep.write("crusader-1941.json", {"maps": ["map-west.json", "map-east.json", "rail-1941.json"], "rules": rules, "terrain": NUMBERS["terrain"], "hexsideTypes": NUMBERS["hexsideTypes"],
                                 "elementTypes": {k: v for k, v in NUMBERS["elementTypes"].items() if k in used}, "places": full.places, "scenario": s})
print(len(s["units"]), "units,", len(s["reinforcements"]), "arriving later,", len(air["squadrons"]), "squadrons;", "rail", line, "to", MISHEIFA)
print({k: at.get(v, v) for k, v in dict(HALFAYA=HALFAYA, GASR=GASR, REZEGH=SIDI_REZEGH, DUDA=DUDA, GUBI=GUBI, HACHEIM=HACHEIM, WIRE=WIRE, SOUTH=SOUTH, OMARS=OMARS, FMC_A=FMC_A, FMC_B=FMC_B).items()})
print([i["id"] for i in items], {n: base[n] for n in fresh})
