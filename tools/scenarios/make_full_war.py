"""Write the public full war: September 1940 to December 1942, and the same from the end of March 1941, on the whole map.

    python tools/scenarios/make_full_war.py

It runs every other scenario script (each writes its own files as always) and joins their armies: who is there at the start comes from
the first scenario, everybody else arrives, leaves or goes back to refit by the schedule below. Strengths are those of the scenario
named beside each unit, with the sources of its script. Sources of the dates, all read on 25 December 2026:
  [xx]  Wikipedia, the article on the formation itself; "Operation Sonnenblume" for the first Germans
  [OH]  Playfair, as in the older scripts
  [AL]  Wikipedia, First Battle of El Alamein, Battle of Alam el Halfa
"est.": estimated. A Game-Turn is a week, four to a month, turn 1 the third week of September 1940.
In the war a brigade that had lost its tanks went back to the Nile and came out with new ones. That is what "refit" means here: it has to
leave, and returns under the same name.
"""
import json

import make_alamein_1942 as alamein
import pilots

crusader, race = alamein.crusader, alamein.race
full, sep = race.full, race.sep
A, C, at, copy, NUMBERS, EDGE, IN = sep.A, sep.C, sep.at, full.copy, full.NUMBERS, full.EDGE, full.IN
LAST = 110


def T(year, month, week):
    return (year - 1940) * 48 + (month - 9) * 4 + week - 2


assert [T(1940, 9, 3), T(1941, 3, 4), T(1941, 11, 3), T(1942, 10, 4), T(1942, 12, 4)] == [1, 24 + 2, 57, 102, 110]


def roster(units, late):
    return {u["id"]: u for u in [*units, *(r["unit"] for r in late)]}


I, R, X = (roster(s["units"], s["reinforcements"]) for s in (full.s, race.s, crusader.s))
E = roster(sep.units, sep.late)  # El Alamein, whose script ran last
arrivals, leaving = [], []


def comes(source, uid, turn, new=None, swap=None, stage=1, name=None):
    """A unit of one of the scenarios lands on the Nile or drives in from Tripoli. `swap`: weapons that were not out yet."""
    u = copy(source[uid])
    for k in ("setup", "garrison", "assignedTo"):
        u.pop(k, None)
    u["id"], u["name"] = new or uid, name or u["name"]
    for e in u["elements"]:
        e["type"] = (swap or {}).get(e["type"], e["type"])
    others = IN("El Agheila", "Benghazi") if u["side"] == A else IN("Cairo")
    u["hex"] = EDGE if u["side"] == A else at["Alexandria"]
    arrivals.append({"turn": turn, "stage": stage, "alternatives": [u["hex"], *others], "unit": u})


def goes(turn, *uids):
    leaving.append({"turn": turn, "stage": 1, "side": C, "units": list(uids)})


def new(uid, name, short, parts, turn, side=C, size="brigade", **k):
    sep.unit(uid, name, short, side, size, "Alexandria", parts, turn=1, **k)
    u = sep.late.pop()["unit"]
    comes({uid: u}, uid, turn)


OLD_GUNS = {"qf-6": "qf-2"}  # the 6-pounder came in May 1942
OLD_TANKS = {**OLD_GUNS, "sherman": "grant", "crusader-3": "crusader-2"}

# --- The Commonwealth ---------------------------------------------------------------------------------------------------------
# 1941. The rest of 2nd Armoured Division, which landed at the end of December; two of its regiments are in the first scenario [xx].
comes(R, "bri-2-support", 17)
comes(R, "fre-bim", 16)  # est.
comes(R, "bri-gar-tobruk", 20, name="Heavy Anti-Aircraft Regiment")  # est.
comes(R, "ind-3-motor", T(1941, 2, 2))  # Suez, 6 February [xx]
for uid in ("aus-20", "aus-24", "aus-26", "aus-2-23", "aus-pioneers"):
    comes(R, uid, T(1941, 3, 1))  # sent to Cyrenaica early in March [xx]
comes(R, "bri-krrc", 25)
# To Greece in March [xx, OH vol. II]. 7th Armoured Division went back to the Nile, its tanks worn out [OH vol. II].
goes(T(1941, 2, 4), "bri-support-group", "bri-4-armd", "bri-7-armd", "bri-2-rtr", "bri-7-rtr")
goes(T(1941, 3, 1), "nz-4", "nz-cavalry")
goes(T(1941, 3, 3), "aus-16", "aus-17", "aus-19", "aus-6-cav")
for uid, turn in (("aus-18", 27), ("bri-22-guards", 27), ("bri-1-rtr", 28), ("bri-107-rha", 28), ("bri-4-aa", 28), ("bri-7-rtr-d", 29), ("bri-layforce", 28), ("bri-7-support", 28), ("aus-21", 28), ("aus-25", 28),
                  ("pol-carpathian", 30), ("bri-4-rtr", 32), ("ind-11", 34), ("bri-field-4-ind", 34)):
    comes(R, uid, turn, new="ind-11-41" if uid == "ind-11" else None)
comes(R, "bri-2-rtr", 32, new="bri-2-rtr-41")
comes(R, "bri-4-armd", 36, new="bri-4-armd-tiger")
comes(R, "bri-7-armd", 36, new="bri-7-armd-tiger")
goes(T(1941, 5, 2), "bri-16")  # to Crete and Syria, est.
goes(34, "aus-21", "aus-25")
comes(X, "saf-5", T(1941, 5, 1))  # Suez, 3 May [xx]
comes(E, "saf-2", T(1941, 6, 2), swap=OLD_GUNS)  # 8 June [xx]
for uid in ("saf-3", "saf-4", "saf-6"):
    comes(X, uid, T(1941, 6, 2))  # 2nd South African Division, 6 June [xx]
comes(X, "saf-1", T(1941, 6, 4))  # sailed from Massawa on 12 June [xx]
comes(X, "saf-4-cars", 44)  # est.
comes(X, "saf-6-cars", 44)  # est.
goes(T(1941, 7, 4), "bri-layforce", "bri-4-armd-tiger", "bri-7-armd-tiger", "bri-2-rtr-41")  # 4th Armoured handed its tanks over on 27 July [xx]; 7th est.; Layforce broken up, est.
comes(X, "bri-1-tank", T(1941, 7, 4))  # took them over [xx]
comes(X, "nz-rail", T(1941, 7, 1))  # est.
comes(X, "ind-5", T(1941, 8, 1), new="ind-5-41")  # back from Syria, date est.
comes(X, "ind-7", T(1941, 9, 1), new="ind-7-41")  # est.
comes(X, "ind-29", T(1941, 9, 1))  # est.
comes(X, "ind-cih", T(1941, 9, 1))  # est.
for uid in ("nz-4", "nz-5", "nz-6", "nz-28", "nz-cavalry", "nz-7-at", "nz-14-aa"):
    comes(X, uid, T(1941, 9, 3), new=f"{uid}-41")  # rebuilt after Crete, in the desert again in the autumn, est.
goes(T(1941, 9, 3), "bri-1-rtr", "bri-4-rtr", "bri-7-rtr-d")
comes(X, "bri-tds-a", T(1941, 10, 1))  # this and the next two est.
comes(E, "bri-tds-b", T(1942, 2, 1))
comes(E, "bri-tds-c", T(1942, 6, 1))
comes(X, "bri-32-tank", T(1941, 9, 3))  # made of these three on 15 to 19 September [xx]
# 70th Division for the 9th Australian and its guests in Tobruk, August to October [xx].
goes(T(1941, 8, 4), "aus-18")
goes(T(1941, 9, 3), "aus-24", "aus-2-23")
goes(T(1941, 10, 2), "aus-20", "aus-26", "aus-pioneers")
comes(X, "aus-2-13", T(1941, 10, 2))
comes(X, "bri-16", T(1941, 9, 3), new="bri-16-41")
comes(X, "bri-14", T(1941, 9, 4))
comes(X, "bri-23", T(1941, 10, 2))
comes(X, "cze-11", T(1941, 10, 2))
comes(X, "bri-22-armd", T(1941, 10, 1))  # sent out in the late summer [xx], date est.
comes(X, "bri-4-armd", T(1941, 10, 2), new="bri-4-armd-41")  # with Stuarts, est.
comes(X, "bri-7-armd", T(1941, 10, 2), new="bri-7-armd-41")  # est.
comes(X, "bri-sas", T(1941, 11, 1))  # ready for its first raid, date est.
arrivals[-1]["unit"]["elements"][0]["max"] = 4  # it grew into a regiment by September 1942; its recruits are the player's own replacements
comes(E, "bri-12-lancers", T(1941, 11, 4))  # Port Tewfik, November [xx]
comes(E, "bri-royals", T(1941, 12, 1))  # [xx]
new("bri-150", "150th Infantry Brigade", "150 Bde", sep.brigade("uk-inf", "qf-25", 6), T(1941, 12, 1), morale=1, trucks=(0, 20, 0), **sep.GROUP)  # Egypt, 29 November [xx]
for uid in ("bri-2-armd", "bri-1-support"):
    comes(X, uid, 60)

# 1942. To the Far East: 7th Armoured Brigade, 70th Division, the New Zealanders to Syria for a while [xx].
goes(T(1941, 12, 4), "cze-11", "aus-2-13")
goes(T(1942, 1, 4), "bri-7-armd-41")
goes(T(1942, 2, 1), "bri-14", "bri-16-41", "bri-23", "nz-4-41", "nz-5-41", "nz-6-41", "nz-28-41", "nz-cavalry-41", "nz-7-at-41", "nz-14-aa-41")
goes(T(1942, 2, 3), "bri-1-support", "bri-7-support")  # divisions of one armoured and one motor brigade from February on [xx, 7th Armoured Division]
goes(T(1942, 3, 3), "pol-carpathian")  # 17 March [xx]
goes(T(1942, 4, 1), "ind-7-41")  # to Cyprus, est.
comes(E, "fre-1", T(1942, 1, 2), swap=OLD_GUNS)  # relieved 150th Brigade at Bir Hacheim in February [xx]
for uid in ("bri-69", "bri-151", "bri-50-div"):
    comes(E, uid, T(1942, 2, 3), swap=OLD_GUNS)  # the division together again in February [xx]
comes(E, "bri-7-motor", T(1942, 3, 1), swap=OLD_GUNS)  # est.
comes(E, "bri-7-div", T(1942, 3, 1), swap=OLD_GUNS)  # est.
comes(E, "bri-1-div", T(1942, 3, 1), swap={**OLD_GUNS, "priest": "qf-25"})  # est.
goes(T(1942, 3, 1), "bri-22-armd")  # a brigade group from 4 March, back at the front on 17 April [xx]
comes(E, "bri-22-armd", T(1942, 4, 2), new="bri-22-armd-42", swap=OLD_TANKS)
goes(T(1942, 3, 2), "bri-2-armd")  # refit est., with Grants in time for Gazala
comes(E, "bri-2-armd", T(1942, 4, 4), new="bri-2-armd-42", swap=OLD_TANKS)
comes(E, "fre-2", T(1942, 4, 2), swap=OLD_GUNS)  # from the Levant in April [xx]
comes(R, "ind-3-motor", T(1942, 5, 2), new="ind-3-motor-42")  # in Egypt since February, three months' training [xx]
indian = lambda n, turn: new(f"ind-{n}", f"{n}{'st' if n == 21 else 'th'} Indian Infantry Brigade", f"{n} Ind", sep.brigade("in-inf", "qf-25", 6), turn, morale=1, trucks=(0, 15, 0), **sep.GROUP)
indian(9, T(1942, 5, 1))  # 5th Indian Division came back to the desert for Gazala [xx], dates est.
indian(10, T(1942, 5, 1))
for n in (20, 25, 21):
    indian(n, T(1942, 6, 1) if n != 21 else T(1942, 7, 1))  # 10th Indian Division, at Halfaya on 4 June; 21st Brigade in July [xx]
indian(18, T(1942, 6, 4))  # rushed from Iraq, at Deir el Shein on 28 June [xx, AL]
for uid in ("nz-5", "nz-6", "nz-28", "nz-cavalry", "nz-2-div"):
    comes(E, uid, T(1942, 6, 3), new=uid if uid == "nz-2-div" else f"{uid}-42")  # at Minqar Qaim on 26 June [AL]
comes(X, "nz-4", T(1942, 6, 3), new="nz-4-42")
goes(T(1942, 7, 4), "nz-4-42")  # shattered on Ruweisat in July [xx]; it became an armoured brigade and did not come back in 1942
for uid in ("aus-20", "aus-24", "aus-26", "aus-9-div"):
    comes(E, uid, T(1942, 7, 1), new=uid if uid == "aus-9-div" else f"{uid}-42")  # from Syria, in the line on 4 July [AL]
comes(E, "bri-23-armd", T(1942, 7, 1))  # [xx]
comes(E, "ind-161", T(1942, 7, 2))  # [AL]
goes(T(1942, 7, 3), "bri-4-armd-41")
comes(E, "bri-4-light", T(1942, 7, 4))  # the same brigade with light tanks and armoured cars [xx], date est.
for uid in ("bri-131", "bri-132", "bri-133", "bri-44-div", "bri-44-recce"):
    comes(E, uid, T(1942, 7, 4))  # 24 July [xx]
comes(E, "bri-2-aa", T(1942, 7, 4))  # est.
goes(T(1942, 8, 2), "ind-18")  # disbanded in August [xx]
for uid in ("bri-152", "bri-153", "bri-154", "bri-51-div"):
    comes(E, uid, T(1942, 8, 2))  # August [xx]
for uid in ("bri-8-armd", "bri-10-div"):
    comes(E, uid, T(1942, 8, 4), swap={"sherman": "grant"})  # at Alam el Halfa on 30 August [AL]
comes(E, "gre-1", T(1942, 8, 4))  # August [xx]
goes(T(1942, 9, 1), "ind-9", "ind-10", "ind-20", "ind-21", "ind-25", "saf-4", "saf-6")  # what was left of these divisions was not at El Alamein in October, dates est.
comes(E, "ind-7", T(1942, 9, 1), new="ind-7-42")  # back from Cyprus before the battle [xx]
comes(E, "ind-4-div", T(1942, 9, 1))
comes(E, "saf-1-div", T(1942, 7, 1))  # est.
for uid in ("bri-24-armd", "bri-9-armd", "bri-med", "bri-8-rtr"):
    comes(E, uid, T(1942, 9, 2))  # 24th landed on 8 July [xx]; all with their new tanks and guns, est.
goes(T(1942, 9, 1), "bri-2-armd-42")
comes(E, "bri-2-armd", T(1942, 9, 4), new="bri-2-armd-sherman", swap={})  # est.

# --- The Axis -------------------------------------------------------------------------------------------------------------------
comes(R, "ger-rommel", T(1941, 2, 3))  # Tripoli, 12 February [xx]; a week for the way to the map, here and below
for uid, turn in (("ita-ariete", 20), ("ita-brescia", 20), ("ita-pavia", 21), ("ger-recce-3", 21), ("ger-pzjg-39", 21),  # 14 February; the Italians came forward with them [xx]
                  ("ger-mg-8", 23), ("ger-mg-2", 23), ("ger-pzjg-605", 24), ("ger-art-75", 24), ("ger-flak-33", 24), ("ger-flak-606", 24),  # est.
                  ("ger-pz-5", T(1941, 3, 3)), ("ger-tank-repair", T(1941, 3, 3)),  # 8 to 10 March [xx]
                  ("ger-kradsch-15", 27), ("ger-pzjg-33", 27), ("ger-recce-33", 28), ("ita-trento", 28), ("ger-104", 30), ("ger-eng-33", 30), ("ita-bologna", 30), ("ita-corps-guns-41", 30), ("ger-art-33", 31), ("ger-flak-88", 31),
                  ("ger-pz-8-i", 32), ("ger-pz-8-ii", 33), ("ger-115", 34)):
    comes(R, uid, turn)
comes(X, "ita-savona", 38)  # from Tripolitania, est.
comes(X, "ita-omars", 38)
comes(X, "ita-celere-art", 40)  # est.
comes(E, "ita-7-bers", 41)  # est.
comes(X, "ita-corps-guns-16", 42)  # est.
comes(X, "ger-eng-200", 45)  # est.
comes(X, "ger-flak-18", 45)  # est.
comes(X, "ger-art-155", 47)  # est.
comes(X, "ita-trieste", T(1941, 9, 3))  # sent in September [xx]
comes(X, "ger-155", T(1941, 9, 4))  # Division for special use, end of August to October [xx, 90th Light]
comes(X, "ger-361", T(1941, 10, 2))
for uid in ("ger-arko-104", "ger-eng-900", "ger-iii-255"):
    comes(X, uid, T(1941, 10, 1))  # est.
for uid in ("ger-iii-347", "ger-oasis-300", "ger-recce-580"):
    comes(X, uid, T(1941, 10, 3))  # with the division on 15 October [xx]
comes(X, "ita-recam", T(1941, 10, 2))  # the Young Fascists were in Libya from 29 July [xx]; the group est.
comes(X, "ger-pz-8-new", 63)
# Two tank regiments came out with flails in October [OB of El Alamein].
goes(T(1942, 8, 1), "bri-1-tank")
for uid in ("bri-42-rtr", "bri-44-rtr"):
    comes(E, uid, T(1942, 10, 1))
comes(X, "ger-flak-new", 63)
comes(E, "ger-flak-135", T(1942, 3, 1))  # est.
comes(E, "ger-288", T(1942, 4, 1))  # est.
comes(E, "ger-200", T(1942, 4, 1), swap=None)  # est.
comes(E, "ger-art-190", T(1942, 4, 2), swap={"pak-76": "pak-50"})  # est.
comes(E, "ita-corps-guns-8", T(1942, 4, 4))  # est.
new("ger-pz-42", "Panzer Companies of 1942", "Pz 42", [("pz-3l", 4), ("pz-4l", 2), ("pz-3h", 4)], T(1942, 5, 2), side=A, size="battalion", morale=3, nation="german", trucks=(0, 6, 0))  # the first long guns before Gazala; numbers est.
comes(E, "ita-littorio", T(1942, 6, 1))  # sent from January on [xx], whole at the front in June, est.
new("ita-sabratha-42", "60th Infantry Division Sabratha", "Sabr", sep.foot_division("ital-inf"), T(1942, 5, 3), side=A, size="division", morale=0, trucks=(5, 20, 5), **sep.FOOT)  # rebuilt; at El Alamein on 1 July [xx]
comes(E, "ger-382", T(1942, 7, 2))  # 164th Division, from Crete in the summer [xx], dates est.
comes(E, "ger-125", T(1942, 7, 3))
comes(E, "ger-433", T(1942, 7, 4))
comes(E, "ger-art-220", T(1942, 7, 4))
comes(E, "ger-flak-102", T(1942, 7, 4))  # est.
comes(E, "ita-folgore", T(1942, 7, 4))  # July [xx]
comes(E, "ger-ramcke", T(1942, 8, 1))  # est.
comes(E, "ita-pistoia", T(1942, 9, 3))  # September [xx]
comes(E, "ita-giovani", T(1942, 9, 1))  # est.

arrivals += [r for r in copy(full.s["reinforcements"])]
arrivals.sort(key=lambda r: (r["turn"], r["stage"]))
departures = sorted(copy(full.s["withdrawals"]) + leaving, key=lambda w: w["turn"])

# --- Ships --------------------------------------------------------------------------------------------------------------------------
ships = copy(full.s["ships"])
FROM = {"queen": T(1941, 5, 3), "gnat": 22, "waterhen": 14, "vendetta": 14, "decoy": 14, "defender": 14, "galatea": 45, "naiad": 35, "euryalus": 51, "jervis": 33, "jackal": 34, "kipling": 34, "kimberley": 34,
        "cleopatra": 69, "dido": 33, "javelin": 90, "kelvin": 85, "pakenham": 100, "paladin": 80, "petard": 98}  # est.; there is no rule for ships that leave
for s in (race.s, crusader.s, alamein.crusader.s, {"ships": alamein.ships}):
    for ship in s["ships"]:
        if ship["id"] not in {x["id"] for x in ships}:
            ships.append({**ship, "arrives": {"turn": FROM[ship["id"]], "stage": 1}})

# --- In the air ----------------------------------------------------------------------------------------------------------------------
planes = lambda squadrons: {k: sum(p["count"] for q in squadrons for p in q["planes"] if (q["side"], q["nation"], p["type"]) == k) for k in {(q["side"], q["nation"], p["type"]) for q in squadrons for p in q["planes"]}}
# The scripts share one list of squadrons and each empties it, so the earlier ones are read back from what they wrote.
WINGS = {n: json.loads(open(f"{sep.OUT}/{n}.json", encoding="utf-8").read())["scenario"]["air"]["squadrons"] for n in ("italian-campaign-1940", "race-to-tobruk-1941", "crusader-1941", "el-alamein-1942")}


def build_up(before, after, turns):
    """What has to come between two scenarios, est.: all of the types that were new, half as many as there were at the end of the others, spread over these turns."""
    had, out = planes(before), []
    for (side, nation, kind), n in sorted(planes(after).items()):
        n = n if (side, nation, kind) not in had else n // 2
        part = max(6, -(-n // len(turns)))
        for t in turns:
            if n <= 0:
                break
            out.append({"turn": t, "side": side, "nation": nation, "type": kind, "count": min(part, n)})
            n -= part
    return out


flights = copy(full.air["reinforcements"]) + build_up(WINGS["italian-campaign-1940"], WINGS["race-to-tobruk-1941"], [21, 23, 25]) + copy(race.air["reinforcements"])
flights += build_up(WINGS["race-to-tobruk-1941"], WINGS["crusader-1941"], [40, 43, 46, 49, 52, 55]) + copy(crusader.air["reinforcements"])
flights += build_up(WINGS["crusader-1941"], WINGS["el-alamein-1942"], [68, 72, 76, 80, 84, 88, 92, 96, 100]) + copy(alamein.arrivals)
flights.sort(key=lambda r: r["turn"])
gone = lambda t, kind, n: {"turn": t, "side": C, "kind": kind, "count": n, "minPlanes": 8}
# To Greece in February and March 1941, to the Far East in January and February 1942 [OH]; numbers est.
squadrons_leave = copy(full.air["withdrawals"]) + [gone(22, "fighter", 1), gone(23, "bomber", 2), gone(64, "bomber", 2), gone(65, "fighter", 2), gone(67, "bomber", 1), gone(67, "fighter", 1)]
fields = {}
for f in [*full.air["facilities"], *race.air["facilities"], *crusader.air["facilities"], *alamein.air["facilities"]]:
    fields.setdefault(f["hex"], f)

# --- Rules ---------------------------------------------------------------------------------------------------------------------------
OFFENSIVES = copy(full.s["offensives"]) + copy(race.s["offensives"]) + copy(crusader.s["offensives"]) + [
    {"side": A, "name": "Rommel's second advance", "fromTurn": 65, "toTurn": 68}, {"side": A, "name": "Gazala and Tobruk", "fromTurn": 82, "toTurn": 88}, {"side": A, "name": "Alam el Halfa", "fromTurn": 94, "toTurn": 95},
    {"side": C, "name": "Lightfoot and Supercharge", "fromTurn": 102, "toTurn": LAST}]
FITS = {**crusader.FITS, "ital-inf": ["ital-motor", "blackshirt", "libyan", "bersaglieri", "bers-moto"], "uk-cars": ["nz-cav"], "matilda": [],
        # A better mark also fills the place of an older one.
        "m14": ["m13"], "pz-3h": ["pz-3e"], "pz-3l": ["pz-3h", "pz-3e"], "pz-4e": ["pz-4d"], "pz-4l": ["pz-4d"], "qf-6": ["qf-2"], "crusader-2": ["crusader-1"]}


# Battalions sent home of the player's own accord count for the Commonwealth: a rule of the game.
WITHDRAWALS = {"side": C, "hexes": IN("Alexandria", "Cairo"), "minShare": 0.75, "perTurn": 0.5, "maxPerUnit": 3, "returnPenalty": 2, "lockTurns": 26}


def write(uid, name, description, base, first, points, margins, notes=None):
    s, coming = copy(base.s), [r for r in arrivals if r["turn"] > first or first == 1]
    here = {u["id"] for u in s["units"]}
    if first > 1:
        # What the shorter scenario brings by sea to Tobruk or to Alexandria comes as it does there.
        later = {r["unit"]["id"] for r in s["reinforcements"]}
        aliases = {"ind-11-41": "ind-11", "bri-2-rtr-41": "bri-2-rtr", "bri-4-armd-tiger": "bri-4-armd", "bri-7-armd-tiger": "bri-7-armd"}
        coming = [r for r in coming if r["unit"]["id"] not in here | later and aliases.get(r["unit"]["id"]) not in later and r["unit"]["id"] not in I]
        rename = {v: k for k, v in aliases.items()}
        for r in s["reinforcements"]:
            r["unit"]["id"] = rename.get(r["unit"]["id"], r["unit"]["id"])
        coming = sorted(coming + s["reinforcements"], key=lambda r: (r["turn"], r["stage"]))
    everyone = s["units"] + [r["unit"] for r in coming]
    ids = [u["id"] for u in everyone]
    assert len(set(ids)) == len(ids), sorted(i for i in ids if ids.count(i) > 1)
    out = [w for w in ([{**w, "units": [i for i in w["units"] if i in ids]} for w in departures]) if w["turn"] > first and w["units"]]
    for w in out:
        for i in w["units"]:
            assert all(r["turn"] < w["turn"] for r in coming if r["unit"]["id"] == i), (i, w["turn"])
    if first == 1:
        assert {i for w in departures for i in w["units"]} <= set(ids), {i for w in departures for i in w["units"]} - set(ids)
    present = {e["type"] for u in everyone for e in u["elements"]}
    rules = copy(alamein.crusader.rules)
    rules["rommel"], rules["commandos"], rules["raiders"] = copy(race.rules["rommel"]), copy(race.rules["commandos"]), copy(race.rules["raiders"])
    rules["commandos"]["units"].update(copy(race.SAS))
    running = lambda bands: [b for b in bands if b["from"] <= LAST and b.get("to", LAST) >= first]
    production, items = copy(NUMBERS["rules"]["production"]), []
    for i in production["items"]:
        fits, due = [t for t in FITS.get(i.get("type")) or [] if t in present], running(i["bands"])
        if due and ("type" not in i or i["type"] in present or fits):
            items.append({**i, "bands": due, **({"fits": fits} if fits else {})})
    rules["production"]["items"] = items
    rules["production"]["rolled"]["infantry"] = {"type": "uk-inf", "fits": ["uk-motor", "in-inf", "nz-inf", "sa-inf", "aus-inf", "pol-inf", "fr-inf", "gr-inf"], "columns": running(production["rolled"]["infantry"])}
    rules["production"]["rolled"]["trucks"] = {k: running(v) for k, v in production["rolled"]["trucks"].items()}
    air = copy(base.air)
    air["squadrons"] = copy(WINGS[base.s["id"]])
    known = {f["hex"] for f in air["facilities"]}
    air["facilities"] += [copy(f) for h, f in fields.items() if h not in known]
    air["offMapDistances"] = copy(alamein.air["offMapDistances"])
    air["reinforcements"] = [f for f in flights if f["turn"] > first]
    air["withdrawals"] = [w for w in squadrons_leave if w["turn"] > first]
    air["basing"], air["idleStages"] = copy(race.air["basing"]), copy(race.air["idleStages"])
    air["pilotArrivals"] = pilots.arrivals(first, LAST)
    air["malta"]["uses"] = [None, None, 6, 3]  # est.
    kinds = {p["type"] for q in air["squadrons"] for p in q["planes"]} | {r["type"] for r in air["reinforcements"]}
    assert kinds <= set(rules["air"]["aircraft"]), kinds - set(rules["air"]["aircraft"])
    if base is full:
        s["logistics"] = race.bizerta(s["logistics"])
    s.pop("noAces", None)  # the full campaign makes its own aces
    s.update({
        "id": uid, "name": name, "description": description, "lastTurn": LAST, "reinforcements": race.landings(coming), "diversion": race.BENGHAZI, "withdrawals": out, "withdrawalHexes": {C: IN("Alexandria", "Cairo")},
        "ships": [x for x in (ships if first == 1 else copy(s["ships"]) + [x for x in ships if x["id"] not in {y["id"] for y in s["ships"]} and x.get("arrives", {"turn": 0})["turn"] > first])],
        "supplyBases": {A: [EDGE, *IN("Benghazi", "Tobruk")], C: IN("Alexandria", "Cairo", "Tobruk")},
        "offensives": [o for o in OFFENSIVES if o["toTurn"] >= first], "chariotsFromTurn": crusader.s["chariotsFromTurn"], "air": air,
        "abstractAntiAir": {"units": [i for i in ("ita-vii-aa", "bri-2-aa", "bri-gar-tobruk", "bri-gar-benghazi", "bri-4-aa", "ger-flak-606") if i in ids], "elements": [{"type": "bofors"}, {"type": "qf-37"}, {"type": "c76-aa"}]},
        "victory": [sep.goal(A, "Axis triumph", "Alexandria")],
        "victoryPoints": {**s["victoryPoints"], "wipeout": {"side": A, "name": "Commonwealth triumph: the Axis army in Africa destroyed", "supplyLine": 90},
                          "voluntaryWithdrawal": WITHDRAWALS, "margin": [{"atLeast": margins[0], "name": "Victory"}, {"atLeast": margins[1], "name": "Decisive victory"}], "locations": [full.worth(n, a, c) for n, a, c in points]},
        **({"startNotes": notes} if notes else {}),
    })
    used = present | {"guard", "ital-inf", "uk-inf", "lrdg"} | {i["type"] for i in items if "type" in i} | {"bishop"}
    used |= crusader.upgrades(rules, used, LAST)
    # One regiment of horse artillery may change its guns for self-propelled ones in Cairo within a month: a rule of the game.
    rules["organization"]["refits"] = [{"id": "horse", "side": C, "units": ["bri-107-rha"], "from": ["qf-25"], "to": "bishop", "place": "Cairo", "hexes": IN("Cairo"), "fromTurn": T(1942, 7, 2), "stages": 12, "free": True,
                                        "notBefore": {"*": {"turn": 94, "stage": 3}}}]
    rules["training"]["costs"] = {k: v for k, v in NUMBERS["rules"]["training"]["costs"].items() if k in used}
    sep.write(f"{uid}.json", {"maps": ["map-west.json", "map-east.json", "rail-1941.json"], "rules": rules, "terrain": NUMBERS["terrain"], "hexsideTypes": NUMBERS["hexsideTypes"],
                              "elementTypes": {k: v for k, v in NUMBERS["elementTypes"].items() if k in used}, "places": full.places, "scenario": s})
    print(uid, len(s["units"]), "units,", len(coming), "arriving,", sum(len(w["units"]) for w in out), "leaving,", len(air["reinforcements"]), "flights")


POINTS = [("Mersa Matruh", 40, 0), ("Sidi Barrani", 20, 0), ("Sollum", 10, 5), ("Bardia", 10, 5), ("Tobruk", 40, 20), ("Derna", 10, 10), ("Benghazi", 20, 20), ("Agedabia", 10, 10), ("El Agheila", 10, 20)]
write("full-war-1940", "The Whole War",
      "September 1940 to December 1942: every campaign in one game, from Graziani's march on Sidi Barrani to the end of the long retreat from El Alamein. Formations arrive and leave when they did in the war. In 1942 it ended with the Axis driven out of Cyrenaica. A hundred and ten Game-Turns.",
      full, 1, POINTS, (30, 90))
write("full-war-1941", "The War from Rommel's Arrival",
      "The end of March 1941 to December 1942: it begins like the Race to Tobruk and goes on to the end of the long retreat from El Alamein. Formations arrive and leave when they did in the war. In 1942 it ended with the Axis driven out of Cyrenaica. Eighty-five Game-Turns.",
      race, 26, POINTS, (30, 90))
