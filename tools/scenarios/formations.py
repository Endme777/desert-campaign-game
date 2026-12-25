"""What belonged to each kind of formation, September 1940 to December 1942: which units may be assigned to it in the game.

Drawn up from the orders of battle on Wikipedia, read on 25 December 2026, each named beside its formation; [OH] is
Playfair, as in the scenario scripts. Only kinds of formation that a scenario uses are here. Those that were built like
nothing else (the Maletti Group, garrisons) have none: they keep as many units as they start with.

An establishment on paper, not a day's strength: single units may lack parts of it. A Game-Turn is a week, turn 1 the
third week of September 1940, four to a month.
"""
OCT_1940, DEC_1940, MAR_1941, AUTUMN_1941, JUN_1942 = 4, 11, 23, 51, 83


def units(n, *kinds):
    """Room for n units, each of any of these kinds."""
    return [{"of": list(kinds)} for _ in range(n)]


def companies(n, kind):
    """Room for n companies, or one battalion instead."""
    return [{"of": [kind], "upTo": n, "small": "company"}]


# The two regiments' own 65 mm guns together, and three groups of field guns.
ITALIAN_GUNS = units(1 + 3, "artillery")
CHART = {
    # "63rd Infantry Division Cirene", "62nd Infantry Division Marmarica", "17th Infantry Division Pavia": two regiments of three battalions; 1 anti-tank
    # company; 2 light anti-aircraft batteries; machine-gun, engineer and light tank battalions; a company of motorcyclists.
    "ital-infantry-division": [{"places": units(6, "infantry") + ITALIAN_GUNS + units(1, "antitank") + companies(2, "laa") + units(1, "machinegun") + units(1, "engineer") + units(1, "tank") + units(1, "brsMc")}],
    # "2nd CC.NN. Division 28 Ottobre": two legions of three battalions; no motorcyclists; light tanks attached.
    "ital-blackshirt-division": [{"places": units(6, "infantry") + ITALIAN_GUNS + units(1, "antitank") + companies(2, "laa") + units(1, "machinegun") + units(1, "engineer") + units(1, "tank")}],
    # "1st Libyan Division", "2nd Libyan Division": two groupings of three battalions, two groups of field guns, no machine-gun battalion; tankettes attached.
    "ital-libyan-division": [{"places": units(6, "infantry") + units(2, "artillery") + units(1, "antitank") + companies(2, "laa") + units(1, "engineer") + units(1, "tank")}],
    # "102nd Motorized Division Trento": as an infantry division, with three anti-tank companies, the 7th Bersaglieri (one of its three battalions on motorcycles) and,
    # from March 1941, a group of heavy anti-aircraft guns; no tanks.
    "ital-motorised-division": [
        {"toTurn": MAR_1941 - 1, "places": units(6, "infantry") + units(2, "brs") + units(1, "brsMc") + ITALIAN_GUNS + companies(3, "antitank") + companies(2, "laa") + units(1, "machinegun") + units(1, "engineer")},
        {"fromTurn": MAR_1941, "toTurn": JUN_1942 - 1, "places": units(6, "infantry") + units(2, "brs") + units(1, "brsMc") + ITALIAN_GUNS + companies(3, "antitank") + companies(2, "laa") + units(1, "haa") + units(1, "machinegun") + units(1, "engineer")},
        # Italian Wikipedia, "Ordine di battaglia della seconda battaglia di El Alamein": Trieste with a medium tank battalion and armoured cars, Trento with seven groups of guns.
        {"fromTurn": JUN_1942, "places": units(6, "infantry") + units(2, "brs") + units(1, "brsMc") + units(7, "artillery") + companies(3, "antitank") + companies(2, "laa") + units(1, "haa") + units(1, "machinegun") + units(1, "engineer") + units(1, "tank") + units(1, "recce", "armdCar")},
    ],
    # "132nd Armored Division Ariete": three light tank battalions, and three medium ones that came between March and July 1941; the 8th Bersaglieri;
    # two groups of field guns; two anti-tank companies and the Bersaglieri's own; engineers.
    "ital-armoured-division": [
        {"toTurn": JUN_1942 - 1, "places": units(6, "tank") + units(2, "brs") + units(1, "brsMc") + units(2, "artillery") + companies(3, "antitank") + companies(2, "laa") + units(1, "engineer")},
        # Italian Wikipedia, as above: Ariete and Littorio with three medium tank battalions, two groups of self-propelled guns among six or seven of artillery, heavy
        # anti-aircraft guns and a squadron of armoured cars or light tanks. The motorcyclists of June 1942 est.
        {"fromTurn": JUN_1942, "places": units(4, "tank") + units(2, "brs") + units(1, "brsMc") + units(7, "artillery") + companies(3, "antitank") + companies(2, "laa") + units(2, "haa") + units(1, "recce", "armdCar") + units(1, "engineer")},
    ],
    # "10th Bersaglieri Regiment": a fourth battalion until 30 October 1940; a company of 47 mm guns. The 65 mm guns in its place are est.
    "ital-bersaglieri-regiment": [
        {"toTurn": 6, "places": units(4, "brs", "brsMc") + units(1, "antitank", "artillery")},
        {"fromTurn": 7, "places": units(3, "brs", "brsMc") + units(1, "antitank", "artillery")},
    ],
    # "4th Armoured Brigade", "List of orders of battle for the British 7th Armoured Division": two regiments, three from 13 October 1940, with horse artillery [OH].
    "uk-armoured-brigade": [
        {"toTurn": OCT_1940 - 1, "places": units(2, "tank") + units(1, "artillery")},
        {"fromTurn": OCT_1940, "toTurn": AUTUMN_1941 - 1, "places": units(3, "tank") + units(1, "artillery")},
        # "Operation Crusader orders of battle": 4th Armoured Brigade had 2nd Scots Guards too, 22nd a company of riflemen, guns against tanks and planes; since when is est.
        {"fromTurn": AUTUMN_1941, "places": units(3, "tank") + units(1, "infantry") + units(1, "artillery") + units(1, "antitank") + [{"of": ["laa"], "sizes": ["company"]}]},
    ],
    # The same page, "1st Army Tank Brigade", "32nd Army Tank Brigade": three regiments and nothing else.
    "uk-army-tank-brigade": [{"places": units(3, "tank")}],
    # The same list, and "7th Support Group": two motor battalions, a battalion of Guards and a French company attached until Operation Compass; horse and medium
    # artillery; anti-tank guns; light anti-aircraft guns and, with 2nd Support Group, a machine-gun company [OH].
    "uk-support-group": [
        {"toTurn": DEC_1940 - 1, "places": units(3, "infantry") + [{"of": ["infantry"], "sizes": ["company"]}] + units(2, "artillery") + units(1, "antitank")},
        {"fromTurn": DEC_1940, "places": units(2, "infantry") + units(2, "artillery") + units(1, "antitank") + units(1, "laa") + units(1, "machinegun")},
    ],
    # "16th Brigade (Australia)", "22nd Guards Brigade", "5th Indian Infantry Brigade": three battalions and an anti-tank company. As a group of its own a brigade had
    # a regiment of field guns, a company of engineers and at times machine guns [OH]; a troop of light anti-aircraft guns est.
    "uk-brigade-group": [{"places": units(3, "infantry") + units(1, "artillery") + units(1, "antitank") + units(1, "engineer") + units(1, "machinegun") + [{"of": ["laa"], "sizes": ["company"]}]}],
    # "Polish Independent Carpathian Rifle Brigade": three battalions, three battalions of guns, an anti-tank battalion, a regiment of lancers, sappers.
    "polish-brigade": [{"places": units(3, "infantry") + units(3, "artillery") + units(1, "antitank") + units(1, "recce") + units(1, "engineer")}],
    # "15th Panzer Division": regiments of two battalions in March 1941. An anti-tank and an infantry gun company each est.
    "ger-panzer-regiment": [{"places": units(2, "tank")}],
    "ger-rifle-regiment": [{"places": units(2, "infantry") + units(1, "antitank") + units(1, "artillery")}],
    # "Operation Crusader orders of battle", "90th Light Infantry Division": 155th Regiment with three battalions, 361st with two. Anti-tank and infantry gun companies est.
    "ger-infantry-regiment": [{"places": units(3, "infantry") + units(1, "antitank") + units(1, "artillery")}],
}
NAMES = {
    "ital-infantry-division": "infantry division", "ital-blackshirt-division": "Blackshirt division", "ital-libyan-division": "Libyan division", "ital-motorised-division": "motorised division",
    "ital-armoured-division": "armoured division", "ital-bersaglieri-regiment": "Bersaglieri regiment", "uk-armoured-brigade": "armoured brigade", "uk-support-group": "support group",
    "uk-brigade-group": "brigade group", "polish-brigade": "Polish brigade", "ger-panzer-regiment": "panzer regiment", "ger-rifle-regiment": "rifle regiment",
    "uk-army-tank-brigade": "army tank brigade", "ger-infantry-regiment": "infantry regiment",
    "infantry": "infantry", "machinegun": "machine guns", "tank": "tanks", "artillery": "artillery", "antitank": "anti-tank guns", "laa": "light anti-aircraft guns", "haa": "heavy anti-aircraft guns",
    "recce": "reconnaissance troops", "armdCar": "armoured cars", "engineer": "engineers", "brs": "Bersaglieri", "brsMc": "Bersaglieri motorcyclists",
}
# Regiments on foot or in lorries, whose headquarters may take anti-tank guns of their own.
WITH_GUNS = ["ital-bersaglieri-regiment", "ger-rifle-regiment", "ger-infantry-regiment"]


def fill(organization):
    """The numbers of the rules with these tables."""
    guns = organization["antiTank"]
    return {**organization, "chart": CHART, "chartNames": NAMES, "antiTank": {**guns, "axisHq": {**guns["axisHq"], "orgTypes": WITH_GUNS}}}
