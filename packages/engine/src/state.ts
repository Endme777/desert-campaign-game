import type { StandingRolls } from "./dice.js";
import type { Command } from "./commands.js";
import type { HexId } from "./hex.js";
import type { RngState } from "./rng.js";
import type { AttachmentLimit, BarrageTarget, FormationType, Nation, RepairFacility, Season, Side, Supplies, TruckType, Trucks, UnitSize, WeatherKind, SupplyKind } from "./content.js";

/** This Operations Stage's weather. Storms cover only some map sections. */
export interface Weather {
  readonly kind: WeatherKind;
  readonly season: Season;
  /** Map sections under a sandstorm or rainstorm; empty otherwise. */
  readonly sections: readonly string[];
}

/** The parts of an Operations Stage that the engine stops in. */
export type Phase = "initiative" | "movement" | "combat" | "retreatBeforeAssault";

export interface Clock {
  readonly turn: number;
  /** Operations Stage within the Game-Turn, 1..3. */
  readonly stage: number;
  /** Whose movement and combat phase is running. */
  readonly activeSide: Side;
  /** 0 while the first player is active, 1 for the second. */
  readonly half: 0 | 1;
  /** Movement segment within the phase, from 1. */
  readonly segment: number;
}

export interface Element {
  readonly type: string;
  readonly toe: number;
  /** Full strength: replacements cannot take it above this. */
  readonly max: number;
  /** The member unit (battalion or company) this entry belongs to; absent for the formation's own HQ. */
  readonly group?: string;
  /** Anti-tank guns added to an HQ or battalion (19.8, 19.9): filled only by points sent to it, and no part of its shell. */
  readonly addOn?: boolean;
  /** Captured weapons standing in for lost points of this type of the unit's own (15.86). */
  readonly standsFor?: string;
  /** What these guns fired at this Stage: at ships and at land units do not go together (30.35). */
  readonly firedAt?: "ships" | "land";
  /** Pinned by a barrage for the rest of the Combat Segment (12.44). */
  readonly pinned?: boolean;
  /** Pinned by air bombardment this Stage (41.9). */
  readonly airPinned?: boolean;
  /** Guns placed Forward this Combat Segment, where a close assault can reach them (12.1). */
  readonly forward?: boolean;
}

/** A regiment waiting for its new guns: how many it gets, and the Stages it has waited. */
export interface Refit {
  readonly ruleId: string;
  readonly regimentId: string;
  readonly toe: number;
  readonly done: number;
}

/** A battalion or company inside a formation's counter, which can be split off as its own counter. */
export interface Member {
  readonly id: string;
  readonly name: string;
  readonly short: string;
  readonly size: UnitSize;
  /** The formation it belongs to (19.1), or null if it is only attached. */
  readonly assignedTo: string | null;
  /** What it counts as on the Formation Organization Chart (19.3). */
  readonly category?: string;
  /** Attached in the place of a unit the formation is missing (19.45): it takes no room among the attached units. */
  readonly substitute?: boolean;
  /** What it is as a formation, when more than a battalion. */
  readonly formation?: FormationType;
  /** The formation inside this counter that carries it (19.46); directly in the counter when absent. */
  readonly under?: string;
  /** Its own kind as a parent formation, kept for when it leaves the counter. */
  readonly orgType?: string;
  /** Assigned to a formation that never came to Africa (19.27). */
  readonly abroad?: boolean;
  /** Its own morale and training when they differ from the formation's, for when it leaves the counter (17.3). */
  readonly own?: { readonly morale: number; readonly trainedMorale: number; readonly trainsInto?: { readonly type: string; readonly max: number } };
}

/** A unit and its log sheet. The map counter is just `hex`. */
export interface Unit {
  readonly id: string;
  readonly name: string;
  readonly short: string;
  readonly side: Side;
  readonly size: UnitSize;
  readonly hex: HexId;
  /** Where a garrison belongs; it stacks free there. */
  readonly homeHex: HexId;
  readonly morale: number;
  readonly elements: readonly Element[];
  readonly startToe: number;
  readonly trucks: Trucks;
  readonly garrison: boolean;
  readonly holdUntilAssaulted: boolean;
  readonly cohesion: number;
  /** Capability Points spent this Operations Stage. */
  readonly cpSpent: number;
  /** CP up to which fuel has been paid this Stage. */
  readonly fuelPaidTo: number;
  /** Moving without fuel: infantry on foot, vehicles left behind. */
  readonly dismounted: boolean;
  readonly movedThisSegment: boolean;
  /** Came into its hex along a road or track and stands on it (9.33). */
  readonly onRoad?: boolean;
  readonly frozen: boolean;
  /** Every battalion in it is pinned (12.44); single ones are marked in `elements`. */
  readonly pinned: boolean;
  /** What the current Combat Segment has cost it so far (11.24). */
  readonly combatCp?: number;
  /** Pinned at some time this Operations Stage: halts construction for the Stage (24.23). */
  readonly pinnedThisStage?: boolean;
  readonly engaged: boolean;
  readonly outOfAmmo: boolean;
  /** Share of its TOE points it has ammunition for in the fight being resolved, when not for all (50.14). */
  readonly ammoShare?: number;
  /** Breakdown points collected this Operations Stage. */
  readonly breakdownPoints: number;
  /** Breakdown table column of the last check this Stage, or -1. */
  readonly breakdownColumn: number;
  /** CP spent moving into sandstorm hexes this Stage (21.37d). */
  readonly sandstormCp: number;
  /** CP spent this Stage on the ground it moved over, which that is measured against. */
  readonly groundCp?: number;
  /** Reserve status this Stage (18): 0 none, 1 Reserve I, 2 Reserve II. */
  readonly reserve: 0 | 1 | 2;
  /** The reserve status the unit was released from this Stage, which limits it. */
  readonly releasedFrom: 0 | 1 | 2;
  /** Offensive close assaults (and probes) made this Stage. */
  readonly stageAssaults: number;
  /** Already took the cohesion point for fighting after Reserve II this Stage (18.24). */
  readonly reserveDisorganized: boolean;
  /** Battalions and companies carried in this counter. */
  readonly members: readonly Member[];
  /** For a counter split off from a formation: the formation it is assigned to. */
  readonly assignedTo: string | null;
  /** How many units the formation may have assigned (19.2) when its kind is not on the chart: its make-up at the start. */
  readonly assignSlots?: number;
  /** Its troops were lost and only the headquarters is left (19.62), until new ones join it. */
  readonly cadre?: boolean;
  /** TOE its lost battalions had at full strength, until others take their places; part of startToe. */
  readonly lostToe?: number;
  /** Its kind as a parent formation on the Formation Organization Chart (19.3). */
  readonly orgType?: string;
  /** What it counts as when assigned to a formation (19.3). */
  readonly orgCategory?: string;
  /** Assigned to a formation that never came to Africa (19.27). */
  readonly abroad?: boolean;
  /** Its kind as a parent formation, for the attachment limits (19.5). */
  readonly formation: FormationType;
  readonly nation: Nation;
  /** Its own attachment limit, when the scenario gives one. */
  readonly attachLimit: AttachmentLimit | null;
  /** The Basic Morale training can bring it to (17.31). */
  readonly trainedMorale: number;
  /** What its elements turn into when its training is complete (4.44B). */
  readonly trainsInto?: { readonly type: string; readonly max: number };
  /** Operations Stages trained since its morale last rose. */
  readonly trainingStages: number;
  /** A desert raider (27): hidden from the enemy unless revealed. */
  readonly raider: boolean;
  /** Held where it stands until released (61.38). */
  readonly held?: boolean;
  readonly revealed: boolean;
  /** The last Game-Turn a raider drew its supplies (27.35). */
  readonly raiderSupplyTurn: number;
  /** Already raided, or looked for a raider, this Stage. */
  readonly raidedThisStage: boolean;
  /** Its last raid this Stage, after which only planes or the airfield there are left to it (27.54). */
  readonly lastRaid?: { readonly hex: HexId; readonly what: RaidTarget };
  /** The last Game-Turn it drew water (27.35). */
  readonly raiderWaterTurn?: number;
  /** Told to let convoys pass (27.59). */
  /** It left its vehicles in a salt marsh in this phase (53.31). */
  readonly stranded?: boolean;
  readonly letsPass?: boolean;
  /** Commandos (27.7, 27.8): the Stages, counted from the first, since when it is in the home port, and in which it landed or jumped. */
  readonly inPort?: number;
  readonly ashore?: number;
  /** Its last raid on planes: Stage and Game-Turn (27.87). */
  readonly planeRaid?: { readonly at: number; readonly turn: number };
  /** The raider it travels with (27.88), and its supplies set aside for the while. */
  readonly escort?: string;
  readonly packed?: UnitLogistics;
  /** Extra CPA this Stage because Rommel is with the unit (31). */
  readonly cpaBonus: number;
  /** A tank delivery or repair squadron told to tow instead of repairing (22.65). */
  readonly towing?: boolean;
  /** Land Game: ammunition and fuel its spare trucks have carried since the start (59.66). */
  readonly kit?: { readonly ammo: number; readonly fuel: number };
  /** Replacement points standing up to defend themselves for a Combat Segment (20.42). */
  readonly points?: ReplacementPoints;
  /** Prisoner guards: the units their points came from, and may return to (28.22). */
  readonly guardsFrom?: Readonly<Record<string, number>>;
  /** Such a squadron went past its CPA the Stage before and may not repair (22.66). */
  readonly overworked?: boolean;
  /** Parachute troops (42.41), and the Operations Stage, counted from the first, in which they last jumped (42.48). */
  readonly airborne?: boolean;
  readonly jumped?: number;
  /** Logistics Game only: what the unit carries and how it is doing for supplies. */
  readonly log?: UnitLogistics;
}

/** A unit's supplies in the Logistics Game (49-52). */
export interface UnitLogistics {
  /** Fuel Points in its own tanks (49.14). */
  readonly fuel: number;
  /** Ammunition carried by the TOE points themselves: enough to fire once (50.0). */
  readonly ammo: number;
  /** Supplies on its first-line trucks (53.11). */
  readonly cargo: Supplies;
  /** Its vehicles have had their water this Stage (52.42). */
  readonly vehiclesWatered: boolean;
  /** Its infantry went without water this Stage, and for how many Stages in a row (52.52, 52.53). */
  readonly dryStages: number;
  /** Game-Turns in a row without stores (51.21, 51.22). */
  readonly hungryTurns: number;
  /** Italian battalions without their pasta water this Game-Turn (52.6), and the cohesion the unit had if it fell apart for it. */
  readonly noPasta?: { readonly cohesion?: number };
  /** On half rations this Game-Turn (51.23). */
  readonly halfRations?: boolean;
}

/** A supply dump (54.1). Fuel and water are non-denominational; whoever holds the hex uses it. */
export interface Dump {
  readonly id: string;
  /** The side that holds it. */
  readonly side: Side;
  readonly hex: HexId;
  readonly ammo: number;
  readonly fuel: number;
  readonly stores: number;
  readonly water: number;
  readonly dummy: boolean;
  /** Supplies lying in the hex without a dump having been built (24.9): little fits, and convoys may not load it. */
  readonly loose?: boolean;
  /** When it last changed hands (Game-Turn x 10 + Stage), for blowing it at once (54.17). */
  readonly captured?: number;
  /** What convoys unloaded here this Stage: no other convoy may drive on with it (53.25). */
  readonly fresh?: Supplies;
}

/** Second- or third-line trucks moving as a convoy (53.12, 53.13). */
export interface Convoy {
  readonly id: string;
  readonly side: Side;
  readonly hex: HexId;
  readonly trucks: Trucks;
  readonly cargo: Supplies;
  /** Part of the load kept for the troops in its hex, which has no dump to put it in: they take it at the next distribution. */
  readonly forTroops?: Supplies;
  /** CP spent this Stage, against the convoy CPA (53.22). */
  readonly cpSpent: number;
  /** CP of it spent driving, which fuel is counted by (49.13), once it has moved. */
  readonly driven?: number;
}

/** What desert raiders may go for (27.5). */
export type RaidTarget = "dump" | "pipeline" | "airfield" | "planes" | "convoy";

export type AirMissionKind = "cap" | "capOffensive" | "scramble" | "suppress" | "strafe" | "bomb" | "recon" | "transport" | "drop";
export type AirTargetKind = "units" | "convoy" | "dump" | "facility" | "port" | "fortification" | "planes" | "pipeline" | "ships" | "flak" | "mines" | "road" | "railroad" | "tanks" | "trucks";

/** Planes of one squadron and type sent on a mission (39). */
export interface AirMission {
  readonly side: Side;
  readonly squadronId: string;
  readonly type: string;
  readonly planes: number;
  readonly kind: AirMissionKind;
  /** Target hex; for a scramble, the hex the squadron waits in (its base). */
  readonly target: HexId;
  readonly targetKind?: AirTargetKind;
  /** The enemy unit strafed, or whose trucks are attacked (40.61, 40.62); otherwise the biggest in the hex. */
  readonly targetId?: string;
  /** Loaded with torpedoes instead of bombs, for ships and ports (41.7). */
  readonly torpedoes?: boolean;
  /** Flown at night (39.4). */
  readonly night?: boolean;
  /** Transport and supply drops (42.3, 42.4): the supplies carried from the base's dump, or the infantry unit flown in. */
  readonly cargo?: Supplies;
  readonly unitId?: string;
  /** The supply unit carried, with the transports of the other missions that name it (47.35). */
  readonly supplyId?: string;
  /** The transports stay where they land, which may be twice as far away (42.32). */
  readonly stay?: boolean;
}

/** Optional rules the players chose at the start. */
export interface OptionalRules {
  /** 19.24: the historical shifts of assignment listed on the arrival sheets may be made, in the month given. */
  readonly historicalShifts?: boolean;
  /** 38.39: refit rolled plane by plane on two dice. */
  readonly refitPerPlane?: boolean;
  /** 40.18: pilots start unrated, no pilot reinforcements; every few kills raise a pilot's rating. */
  readonly aces?: boolean;
}

/** A squadron and its ground support unit (35). */
export interface Squadron {
  readonly id: string;
  readonly side: Side;
  readonly nation: string;
  readonly hex: HexId;
  /** Planes by type: ready (refitted, fueled, armed) and not. */
  readonly planes: readonly { readonly type: string; readonly ready: number; readonly unready: number }[];
  readonly pilots: readonly number[];
  /** Pilots who bailed out and return after some Operations Stages (45.66). */
  readonly returning: readonly { readonly rating: number; readonly stages: number }[];
  /** On Malta: the facility it is at, when its owner put it there (44.15). */
  readonly field?: string;
  /** What the owner wants planes of a type readied as: another row of the aircraft chart (4.44). */
  readonly loads?: Readonly<Record<string, string>>;
  /** Planes under repair, and the maintenance segments until they are unready planes again (37.23, 45.62). */
  readonly repairing?: readonly { readonly type: string; readonly planes: number; readonly stages: number }[];
}

/** A unit in a box off the map, or on the way from there to `to`: `gone` of `stages` marched. */
export interface OffMapUnit {
  readonly unit: Unit;
  readonly at: string;
  readonly to?: string;
  readonly gone?: number;
  readonly stages?: number;
  readonly halted?: true;
}

/** What a port has lost and handled. */
export interface PortState {
  readonly blocked: number;
  readonly used: number;
  readonly bombed?: number;
  readonly mined?: number;
  readonly hitThisStage?: boolean;
}

export interface AirState {
  /** Bombed ports, when the Logistics Game does not keep them. */
  readonly ports?: Readonly<Record<string, PortState>>;
  readonly facilities: readonly { readonly hex: HexId; readonly kind: string; readonly level: number; readonly max: number; readonly supplied?: boolean; readonly side?: Side; readonly fromTurn?: number; readonly keeps?: readonly string[]; readonly noCover?: boolean; readonly room?: number; readonly aa?: number; readonly port?: string; /** Malta: its several facilities; `level` and `max` are theirs together (44.1). */ readonly fields?: readonly { readonly id: string; readonly name: string; readonly kind: string; readonly level: number; readonly max: number }[] }[];
  readonly squadrons: readonly Squadron[];
  /** Missions assigned this Stage, kept secret from the enemy until flown. */
  readonly missions: readonly AirMission[];
  /** Squadrons that moved this Stage, and those whose planes already tried an emergency flight. */
  readonly moved?: readonly string[];
  readonly emergency?: readonly string[];
  /** Planes left on the ground when their ground unit had to leave (35.12). */
  readonly stranded?: readonly { readonly side: Side; readonly nation: string; readonly hex: HexId; readonly type: string; readonly planes: number }[];
  /** Captured planes, `side`'s now, and the Game-Turn from which they fly (35.27). */
  readonly captured?: readonly { readonly side: Side; readonly nation: string; readonly type: string; readonly planes: number; readonly turn: number }[];
  /** Ground units lost, which may be replaced only after a full Game-Turn (34.82). */
  readonly lostUnits?: readonly { readonly side: Side; readonly nation: string; readonly turn: number }[];
  /** Airfields desert raiders have tried this Game-Turn, as "turn:hex" (27.53). */
  readonly raided?: readonly string[];
  /** Strategic missions this Game-Turn (39.13): the squadrons committed, and their planes on each convoy lane. */
  readonly strategic?: { readonly turn: number; readonly squadrons: readonly string[]; readonly missions: readonly StrategicMission[] };
  /** Game-Turns each Malta Availability Level has been used (44.23). */
  readonly maltaUses?: readonly number[];
  /** AA Points on Malta (44.18), and the month an AA replacement point was last diverted there. */
  readonly maltaAa?: number;
  readonly maltaAaMonth?: number;
  /** How the owner spread them over the facilities. */
  readonly maltaAaAt?: Readonly<Record<string, number>>;
  /** Set by the first raid. */
  readonly maltaRaided?: true;
  /** New planes sent to Malta this month (34.81). */
  readonly maltaSent?: { readonly month: number; readonly planes: number };
}

export interface StrategicMission {
  readonly squadronId: string;
  readonly type: string;
  readonly planes: number;
  readonly lane: number;
  /** Fighter cover over or against the convoys, only from bases off the map (40.24). */
  readonly role: "recon" | "bomb" | "cap" | "suppress";
  /** Loaded with torpedoes instead of bombs (41.73). */
  readonly torpedoes?: boolean;
  /** The planes took off: scouts always, the others once the convoy was found (41.65). */
  readonly flew?: boolean;
}

/** The Logistics Game's own state. */
export interface LogisticsState {
  readonly dumps: readonly Dump[];
  readonly convoys: readonly Convoy[];
  /** Supplies landed by transport planes, handed out in the next Organization Phase (42.35). */
  readonly landed?: readonly ({ readonly side: Side; readonly hex: HexId } & Supplies)[];
  /** Wells drawn dry, until the next rainstorm on their map section (52.15). */
  readonly depleted: readonly HexId[];
  /** Who drew each of those wells dry, and whether the enemy has found out by trying it (52.14). */
  readonly depletedBy?: readonly { readonly hex: HexId; readonly side: Side; readonly revealed: boolean }[];
  /** Water pipelines (52.2). */
  readonly pipelines?: readonly { readonly side: Side; readonly hex: HexId }[];
  /** Poisoned wells (52.16): who poisoned them, and whether the enemy has found out. */
  readonly poisoned?: readonly { readonly hex: HexId; readonly side: Side; readonly revealed: boolean }[];
  /** Hexes where a well was tried for poisoning, or a dump for blowing, this Stage (52.16, 54.14). */
  readonly tried?: readonly string[];
  /** Ports: levels blocked by scuttled ships, and tons handled this Stage (55). */
  readonly ports?: Readonly<Record<string, PortState>>;
  /** Axis naval convoys planned for coming Game-Turns (56.2), by Game-Turn. */
  readonly navalPlans?: readonly NavalPlan[];
  /** Convoys that have sailed and wait to unload at their port, Stage by Stage. */
  readonly atSea?: readonly { readonly lane: number; readonly port: string; readonly cargo: Supplies }[];
  /** Stocks at the off-map stations of the rear. */
  readonly rear?: Readonly<Record<string, Supplies>>;
  /** The kind the rear's trucks load first, if its owner has a wish. */
  readonly rearFirst?: SupplyKind;
  readonly coasters?: readonly Coaster[];
  /** Tons the Axis rolling stock on the enemy's railroad carries a Stage (54.43). */
  readonly rollingTons?: number;
  /** The month (by its first Game-Turn) in which each side's railroad last hauled its own water (54.34). */
  readonly railRested?: Partial<Record<Side, number>>;
}

/** The tonnage a Game-Turn's Axis naval convoys may carry, and what was put on each lane. */
export interface NavalPlan {
  readonly turn: number;
  readonly tons: number;
  /** Absent until planned. */
  readonly lanes?: readonly { readonly lane: number; readonly cargo: Supplies }[];
  /** The lane that Game-Turn's replacement points sail in. */
  readonly people?: number;
  readonly sailed: boolean;
}

/**
 * A wreck: vehicles that broke down (21.4) or tanks destroyed by anti-armor
 * fire (14.46). It cannot move or fight; it can be captured, towed and repaired.
 */
export interface BrokenDown {
  readonly id: string;
  /** Who controls it now: the owner, or whoever captured it. */
  readonly side: Side;
  /** The side whose vehicles these were. */
  readonly origin: Side;
  readonly hex: HexId;
  /** The unit it came from, which repaired points rejoin; empty for vehicles that belonged to none (60.41). */
  readonly unitId: string;
  readonly type: string;
  readonly toe: number;
  /** Fuel left in their tanks (49.17). */
  readonly fuel?: number;
  /** Left behind in a salt marsh: in this phase, or before (53.3). */
  readonly abandoned?: "fresh" | "left";
  /** A destroyed tank rather than a breakdown. */
  readonly destroyed: boolean;
  /** Left alone in this Repair Phase, as its owner ordered. */
  readonly idle?: true;
  /** Towed this Operations Stage: no repair until the next (22.32). */
  readonly towed: boolean;
}

/** Replacement points (20.4), here from repaired vehicles: they travel to their unit and join it. */
/** A unit that was lost but may be rebuilt (19.62, 19.63, 23.12). */
export interface LostUnit {
  /** The unit as it comes back, without strength. */
  readonly unit: Unit;
  /** A headquarters: the units assigned to it that stood on their own when it was lost, and how many it had in all. */
  readonly assigned: readonly string[];
  readonly of: number;
}

export interface ReplacementPoints {
  readonly id: string;
  readonly side: Side;
  readonly hex: HexId;
  readonly type: string;
  /** Other element types of the same kind the points may fill (20.67). */
  readonly fits?: readonly string[];
  readonly toe: number;
  /** The unit they are assigned to, if one has room for them. */
  readonly unitId: string | null;
  /** Sent to the unit's added anti-tank guns (19.83, 19.95), of the battalion inside it named by group if any. */
  readonly addOn?: boolean;
  readonly group?: string;
  /** Sent to improve the unit, or the battalion in it named by group (20.5, 20.77). */
  readonly upgrade?: boolean;
  /** Operations Stages of training still needed before they may move (20.43). */
  readonly trainingLeft: number;
  /** Broken-down vehicles of that same unit, repaired and on their way back to it (21.4). */
  readonly repaired?: true;
  /** Stages spent training with a commando unit (27.76, 27.89). */
  readonly drill?: number;
  /** Mended vehicles: they fill a place like their own at one for one, whatever new points would cost. */
  readonly mended?: true;
  /** Vehicles: fuel left in their tanks, full when it does not say (49.14). */
  readonly tank?: number;
  /** CP spent falling back this Stage, and whether they ever went beyond their CPA (20.42d). */
  readonly cpSpent?: number;
  readonly spent?: true;
  /** The owner's orders: where to go, or to stay (null); without any they travel to their unit. */
  readonly order?: HexId | null;
  /** The convoy whose trucks they ride in (20.44). */
  readonly ride?: string;
}

/** Planned replacement points or trucks on their way (20.6, 20.7). */
export interface ProductionDue {
  readonly id: string;
  readonly side: Side;
  /** The pool item, or null for points the dice gave. */
  readonly item: string | null;
  readonly label: string;
  readonly type?: string;
  readonly fits?: readonly string[];
  readonly truck?: TruckType;
  readonly points: number;
  /** When they arrive. */
  readonly turn: number;
  readonly stage: number;
  /** Game-Turn they were planned in. */
  readonly planned: number;
  /** Axis naval convoy tons they take. */
  readonly tons: number;
  /** The Axis port they were landed at. */
  readonly hex?: HexId;
  /** They came to that hex by land, whoever controls it on paper. */
  readonly byLand?: true;
}

export interface ProductionState {
  /** Points planned so far: item, Game-Turn planned, points. */
  readonly log: readonly { readonly item: string; readonly turn: number; readonly points: number }[];
  readonly due: readonly ProductionDue[];
  /** The last Game-Turn each side planned in. */
  readonly done: Partial<Record<Side, number>>;
  /** Points that have landed but may not go on yet, and whether some have been let go (63.47). */
  readonly held?: readonly ProductionDue[];
  readonly released?: boolean;
}

/** An item a side may plan now, and how many points at most. */
export interface ProductionOption {
  readonly item: string;
  readonly label: string;
  readonly max: number;
  readonly tons: number;
}

export interface SupplyUnit {
  readonly id: string;
  readonly side: Side;
  readonly hex: HexId;
  readonly ammo: number;
  readonly fuel: number;
  readonly dummy: boolean;
  /** A large stock for the air force only (47.14). */
  readonly depot?: boolean;
  /** Motorization points still standing beside it from its last move, which planes may attack (47.51). */
  readonly parked?: number;
  /** Flown in this Stage: it stays where it is until the next (32.37). */
  readonly flown?: boolean;
  /** Its owner's orders: to a hex, to stay (null), or along with a unit (32.33). */
  readonly order?: { readonly to: HexId | null } | { readonly with: string };
  /** Drawn on before, or after, the others in reach. */
  readonly use?: "first" | "last";
  /** Moved this Stage, with the motorization points it keeps, and the CP they have spent (32.33, 32.58). */
  readonly moved?: boolean;
  readonly cpSpent?: number;
  /** The segment in which its destruction was last tried (32.17). */
  readonly tried?: string;
}

/** A journey by rail or sea ordered for this Stage (8.7, 30.5, 54.3): troops, supply units, or supplies. */
export interface TravelOrder {
  readonly side: Side;
  readonly by: "rail" | "sea";
  readonly to: HexId;
  readonly units?: readonly string[];
  readonly replacements?: readonly string[];
  readonly squadrons?: readonly string[];
  /** Empty trucks. */
  readonly convoys?: readonly string[];
  /** Land Game supply units. */
  readonly supply?: readonly string[];
  /** Logistics Game supplies, taken up at `from`. */
  readonly cargo?: Supplies;
  readonly from?: HexId;
}

/** An Axis coastal ship (56.3): in port at `at` (a port hex, or a station of the rear), or under way to `to`. */
export interface Coaster {
  readonly id: string;
  readonly tons: number;
  readonly at: string;
  readonly to?: string;
  /** CP of sailing left until it is there. */
  readonly left?: number;
  readonly cargo?: { readonly kind: SupplyKind; readonly amount: number };
  /** Its owner gives it orders; without this it plies between the rear and its usual port. */
  readonly own?: boolean;
  /** What it does next once in port. */
  readonly next?: { readonly to?: string; readonly load?: { readonly kind: SupplyKind; readonly amount: number } };
}

export interface AssaultOrder {
  readonly target: HexId;
  /** A second enemy hex next to the first, attacked at the same time (15.24). */
  readonly also?: HexId;
  /** TOE points sent, for each entry of a unit that does not go with all it has (15.16). */
  readonly toe?: Readonly<Record<string, readonly number[]>>;
  readonly units: readonly string[];
  readonly probe?: boolean;
  /** Units whose anti-armor weapons fire instead of joining the assault; when absent the engine decides. */
  readonly antiArmor?: readonly string[];
}

/** Places that guns can fire at instead of troops (12.5); a temporary repair facility counts as a fortification. */
export type SiteKind = "fortification" | "dump" | "facility" | "pipeline" | "road" | "railroad";
export interface SiteTarget {
  readonly hex: HexId;
  readonly kinds: readonly SiteKind[];
}

export interface BarrageOrder {
  readonly target: HexId;
  /** Fire at this unit, which a patrol has reported (12.23). */
  readonly at?: string;
  /** Entries of a unit's list whose guns fire here, when not all of them do (12.15). */
  readonly guns?: Readonly<Record<string, readonly number[]>>;
  readonly units: readonly string[];
  /** At the warships in the guns' own hex, which is the target, instead of at land units (30.35). */
  readonly atShips?: true;
  /** At this instead of at troops (12.51). */
  readonly site?: SiteKind;
  /** Fire together at one battalion of this class; when absent the gunners spread their fire (12.2). */
  readonly aim?: BarrageTarget;
}

export interface CombatOrders {
  readonly side: Side;
  readonly assaults: readonly AssaultOrder[];
  readonly barrages: readonly BarrageOrder[];
  readonly ships?: readonly { readonly shipId: string; readonly target: HexId; readonly site?: SiteKind }[];
  /** Hexes whose units the guns hold off well enough to need no assault (10.34); worked out as they fire. */
  readonly heldOff?: readonly HexId[];
}

/** An enemy hex with a zone of control that the units in it have to attack (10.31). */
export interface Obligation {
  readonly hex: HexId;
  readonly units: readonly string[];
  /** The barrage points it takes to hold the enemy there off without an assault (10.34). */
  readonly holdOff: number;
}

export interface RetreatChoice {
  readonly hex: HexId;
  readonly units: readonly string[];
  /** Expected close-assault differential, shown to help the decision. */
  readonly differential: number;
}

export interface Minefield {
  readonly id: string;
  /** The side that laid it. */
  readonly side: Side;
  readonly hex: HexId;
  readonly dummy: boolean;
  /** The enemy has entered it and knows what it is (26.15). */
  readonly revealed: boolean;
}

/** A Commonwealth warship and where it is this Stage (30). */
export interface Ship {
  readonly id: string;
  readonly name: string;
  readonly kind: "BB" | "CA" | "CL" | "CLAA" | "DD";
  readonly gun: number;
  /** The printed gun rating; below half of it a ship may not leave port (30.36). */
  readonly faceGun: number;
  readonly aa: number;
  /** The printed AA rating, if damage has lowered it (30.13). */
  readonly faceAa?: number;
  /** Has fallen below half its guns: it stays in port until it is repaired to more than half (30.36). */
  readonly crippled?: true;
  /** On its way to or from Malta this Stage: in neither port (30.18). */
  readonly sailing?: boolean;
  /** Stages in a row spent under repair in the home port (30.37). */
  readonly repair?: number;
  /** "port" (the home port), "malta", or the coastal or sea hex it is assigned to. */
  readonly at: string;
  /** Stages at sea in a row, and Stages it must still spend in port. */
  readonly seaStages: number;
  /** The commandos it landed (27.77). */
  readonly carried?: string;
  readonly portStages: number;
  /** Has bombarded this Stage (30.24). */
  readonly fired: boolean;
}

/** Prisoners held by `captor`, or escapees of `side` making for home (28). */
export interface PrisonerGroup {
  readonly id: string;
  /** Held by this side; null for escapees. */
  readonly captor: Side | null;
  /** Whose soldiers they are. */
  readonly side: Side;
  readonly hex: HexId;
  readonly points: number;
  /** The guard counter watching them. */
  readonly guardId: string | null;
  /** Where the captor has them marched, null to stay; without an order they go to the departure point as soon as they have guards enough. */
  readonly order?: { readonly to: HexId | null; /** In the trucks of this convoy (28.18). */ readonly convoyId?: string };
}

export type ProjectKind =
  | "minefield"
  | "dummyMinefield"
  | "liftMines"
  | "fortification"
  | "dummyTanks"
  | "pipeline"
  | "blockHarbor"
  | "clearHarbor"
  | "sweepMines"
  | "airfield"
  | "strip"
  | "basin"
  | "alighting"
  | "airRepair"
  | "road"
  | "railroad"
  | "railRepair"
  | "railCut"
  | "repairFacility"
  | "dismantleFacility"
  | "rebuildFacility";

/** Roads and railroad built, and railroad destroyed, since the start (24.5, 24.6). Every change makes new lists. */
export interface Works {
  readonly roads?: readonly HexId[];
  /** In the order they were built. */
  readonly rails?: readonly HexId[];
  readonly railsCut?: readonly HexId[];
  /** Road hexes bombed or shelled to a track (24.52, 41.38). */
  readonly roadsCut?: readonly HexId[];
  /** Railroad last crossed by a combat unit of the side it does not belong to (54.41). */
  readonly railHeld?: readonly HexId[];
}

/** What the cost of moving depends on beside the map: storms, and what has been built. */
export type Ground = Partial<Pick<GameState, "weather" | "works">>;

/** Repair facilities as they are now (22.3, 24.8). */
export interface Workshops {
  /** All of them, once any was built, dismantled or destroyed; `side` built it. Until then the scenario's stand. */
  readonly list?: readonly (RepairFacility & { readonly side?: Side })[];
  /** The lowest level a city's fortification was brought down to while its facility has not been rebuilt (24.84). */
  readonly damage?: Readonly<Record<HexId, number>>;
  /** Put out of action by bombing this Stage (22.34b, 41.37). */
  readonly out?: readonly HexId[];
}

/** Construction under way (24.1). */
export interface Project {
  readonly id: string;
  readonly side: Side;
  readonly hex: HexId;
  readonly kind: ProjectKind;
  readonly units: readonly string[];
  /** A squadron's ground support unit doing air facility work (24.72). */
  readonly squadronId?: string;
  /** The road or railroad hexes being worked on, when not just the builders' own (24.53, 24.63). */
  readonly hexes?: readonly HexId[];
  /** Operations Stages counted so far. */
  readonly stages: number;
  readonly needed: number;
}

/** What a side has learned about an enemy unit, from a patrol (16.51). */
export interface IntelReport {
  readonly turn: number;
  readonly stage: number;
  /** The kind of sub-unit with the most TOE. */
  readonly kind: string;
  readonly motorized: boolean;
  /** TOE as reported: within a couple of points of the truth. */
  readonly toe: number;
  /** Where it was seen; kept for reports that belong to no counter (dummy tanks). */
  readonly hex?: HexId;
  /** A battalion inside a counter: its name, and the counter it was with. */
  readonly name?: string;
  readonly of?: string;
}

export interface PatrolOrder {
  readonly target: HexId;
  /** Patrol points sent from each hex. */
  readonly from: readonly { readonly hex: HexId; readonly points: number }[];
  /** Units (or battalions in them) it does not want to hear about (16.55). */
  readonly skip?: readonly string[];
}

/** Something a side may place itself before play. */
export interface SetupPiece {
  readonly id: string;
  /** The scenario's set-up group, which says where it may go. */
  readonly group: string;
  readonly what: "unit" | "supply" | "dump" | "convoy" | "squadron" | "points" | "minefield" | "fort" | "facility" | "workshop";
  /** The units, supply units, dump, convoy, squadron or replacement point it stands for; they move together. */
  readonly ids: readonly string[];
  /** Where the scenario suggests it. */
  readonly start: HexId;
  /** Points: the unit they are attached to. */
  readonly unitId?: string;
  /** Trucks split off this convoy. */
  readonly partOf?: string;
}

export interface SetupBefore {
  readonly pieces: readonly SetupPiece[];
  readonly units: Readonly<Record<string, Unit>>;
  readonly dumps?: LogisticsState["dumps"];
  readonly convoys?: LogisticsState["convoys"];
}

/** Kinds of choices in the middle of a command that a side may make itself. */
export type Topic = "losses" | "retreat" | "assignment" | "barrage" | "captures" | "patrol" | "announce" | "repair" | "replacements" | "supply" | "fleet" | "air" | "withdrawals";

/** What hit the ships. */
export type ShipHitCause = "bombs" | "torpedoes" | "shore" | "chariots" | "harborAttack";

/** A unit or squadron that may leave the theatre; `able`: it can leave as it is, otherwise it is lost. */
export interface Leaver {
  readonly id: string;
  readonly name: string;
  readonly hex: HexId;
  /** TOE points now and at full strength; planes for a squadron. */
  readonly toe: number;
  readonly max: number;
  readonly able: boolean;
}

export type Question =
  /** Which units or squadrons go home (20.82, 20.85, 34.85); `instead`: the unit named in the schedule that cannot leave. */
  | { readonly ask: "withdraw"; readonly what: "units" | "squadrons"; readonly count: number; readonly instead?: string; readonly options: readonly Leaver[]; readonly suggested: Extract<Answer, { ask: "withdraw" }> }
  /** One of a few ways to go; `about` says what it is. */
  | {
      readonly ask: "pick";
      readonly about: "supplyFlees" | "secondPort" | "harborAttack" | "raiderSlips" | "maltaFlak" | "maltaDefence" | "raidedTruck" | "raidedCargo" | "raidedPlanes" | "searchRaider" | "convoyReacts";
      readonly hex: HexId;
      readonly options: readonly { readonly hex?: HexId; readonly n?: number; /** A type of plane. */ readonly type?: string }[];
      readonly suggested: Extract<Answer, { ask: "pick" }>;
    }
  /** Who raids Malta, and what (44.24-44.29): planes by type from the bases ("base"), from the strategic forces ("outside") or from a squadron in Africa. */
  | {
      readonly ask: "maltaRaid";
      readonly level: number;
      readonly rows: readonly { readonly type: string; readonly from: string; readonly max: number; readonly can: readonly ("bomb" | "flak" | "strafe" | "escort")[] }[];
      /** By type: the most that may come from Africa in all (44.27). */
      readonly limits: Readonly<Record<string, number>>;
      readonly fields: readonly { readonly id: string; readonly name: string; readonly kind: string; readonly level: number }[];
      readonly suggested: Extract<Answer, { ask: "maltaRaid" }>;
    }
  /** Any of a list: the missions the flak over a hex fires at (46.27), or whom bombs pin, until `most` is used up (41.31). */
  | {
      readonly ask: "choose";
      readonly about: "flak" | "pins";
      readonly hex: HexId;
      readonly most?: number;
      readonly items: readonly { /** A kind of mission, or the class of the unit. */ readonly kind: string; readonly planes?: number; readonly night?: true; /** The unit it belongs to, when that is known to be there. */ readonly unitId?: string; readonly worth: number }[];
      readonly suggested: Extract<Answer, { ask: "choose" }>;
    }
  /** How damage points are spread over ships (30.4, 32.74, 41.34). */
  | {
      readonly ask: "shipDamage";
      readonly cause: ShipHitCause;
      readonly points: number;
      readonly ships: readonly { readonly id: string; readonly gun: number }[];
      readonly suggested: Extract<Answer, { ask: "shipDamage" }>;
    }
  /** What sails in which convoy lane in the Land Game (32.6). */
  | {
      readonly ask: "lanes";
      readonly turn: number;
      readonly units: number;
      /** Depots, with the Air Game (47.62). */
      readonly depots?: number;
      readonly points: number;
      readonly people: number;
      readonly lanes: readonly number[];
      readonly max: { readonly units: number; readonly points: number; readonly depots?: number };
      readonly suggested: Extract<Answer, { ask: "lanes" }>;
    }
  /** Who takes losses worth at least `points` (12.45, 14.43, 15.83, 15.84). */
  | {
      readonly ask: "losses";
      readonly hex: HexId;
      readonly cause: "barrage" | "antiArmor" | "assault" | "guns" | "standing" | "patrol";
      readonly points: number;
      /** `at`: the place of the entry in the unit's list; `worth`: points each TOE point absorbs. */
      readonly items: readonly { readonly unitId: string; readonly at: number; readonly toe: number; readonly worth: number; /** Together these may take a quarter of the losses at most (15.17). */ readonly quarter?: true }[];
      readonly suggested: Extract<Answer, { ask: "losses" }>;
    }
  /** How far a unit goes back that has to, and what the hexes it does not take cost it (15.82). */
  | {
      readonly ask: "fallBack";
      readonly unitId: string;
      readonly hexes: number;
      readonly options: readonly { readonly to: HexId; readonly extraPct: number; /** Across a salt marsh, without its vehicles (8.44). */ readonly abandons?: true }[];
      readonly suggested: Extract<Answer, { ask: "fallBack" }>;
    }
  /** Which TOE points fire at tanks and which join the close assault; the rest are held back (14.26, 15.16). */
  | {
      readonly ask: "assignment";
      readonly target: HexId;
      readonly attacking: boolean;
      /** Does the side know of anything there with armor? It may be wrong (14.23). */
      readonly enemyArmor: boolean;
      readonly rows: readonly { readonly unitId: string; readonly at: number; readonly toe: number; readonly antiArmor: number; readonly assault: boolean; readonly rating: number }[];
      readonly suggested: Extract<Answer, { ask: "assignment" }>;
    }
  /** Which of the points a side has just lost are the ones the enemy captured, worth at least `points` (15.86). */
  | {
      readonly ask: "handOver";
      readonly hex: HexId;
      readonly points: number;
      readonly items: readonly { readonly type: string; readonly toe: number; readonly worth: number }[];
      readonly suggested: Extract<Answer, { ask: "handOver" }>;
    }
  /** Where captured vehicles or prisoners are taken at once, up to three hexes away (14.53, 21.55, 28.12); wrecks may be destroyed instead (14.52). */
  | {
      readonly ask: "place";
      readonly what: "wreck" | "prisoners";
      readonly from: HexId;
      readonly points: number;
      /** The kind of vehicle. */
      readonly type?: string;
      readonly options: readonly HexId[];
      readonly suggested: Extract<Answer, { ask: "place" }>;
    }
  /** What an enemy patrol is told: about `count` of these, with strengths between `least` and `most` (16.51, 16.52, 16.45). */
  | {
      readonly ask: "describe";
      /** Seen from the air, not by a patrol (42.24). */
      readonly planes?: true;
      readonly hex: HexId;
      readonly count: number;
      readonly items: readonly { readonly id: string; readonly name: string; readonly toe: number; readonly least: number; readonly most: number; readonly dummy?: true }[];
      readonly suggested: Extract<Answer, { ask: "describe" }>;
    }
  /** Does the unit announce an assault on these slower units next to it, so that they cannot react (8.53b)? It has to make it then. */
  | {
      /** Fighters standing by: which enemy mission to go for, or none (40.33). `need`: the die that finds it. */
      readonly ask: "scramble";
      readonly squadronId: string;
      readonly planes: number;
      readonly night: boolean;
      readonly options: readonly { readonly hex: HexId; readonly need: number; readonly fighters: boolean; readonly others: boolean }[];
      readonly suggested: Extract<Answer, { ask: "scramble" }>;
    }
  | {
      /** Offensive patrol: which mission in the next hexes to attack (40.26), or, unless `must`, which one passing by, or none (40.27). */
      readonly ask: "intercept";
      readonly hex: HexId;
      readonly planes: number;
      readonly must: boolean;
      readonly options: readonly { readonly target: HexId; readonly fighters: boolean; readonly others: boolean }[];
      readonly suggested: Extract<Answer, { ask: "intercept" }>;
    }
  | {
      /** Planes of both sides over a hex: fight or go home (39.3, 45.14, 45.7). */
      readonly ask: "airBattle";
      readonly hex: HexId;
      readonly night: boolean;
      /** Fighters on offensive patrol have to fight (40.26). */
      readonly must: boolean;
      /** One row for each mission: whether its planes may turn back, only behind a screen (39.36), and what they can drop. */
      readonly rows: readonly { readonly squadronId: string; readonly type: string; readonly kind: AirMissionKind; readonly planes: number; readonly mayAbort: boolean; readonly behindScreen: boolean; readonly canDrop: "tanks" | "bombs" | null }[];
      /** Fighters that have to stay as the screen if others turn back behind them (39.37). */
      readonly screen: number;
      readonly enemy: { readonly fighters: number; readonly others: number };
      readonly suggested: Extract<Answer, { ask: "airBattle" }>;
    }
  /** Fighter against fighter: whom each attacker takes on; every defender needs one before any gets two (45.23). */
  | { readonly ask: "matchUp"; readonly hex: HexId; readonly attackers: readonly { readonly type: string; readonly rating: number }[]; readonly defenders: readonly string[]; readonly suggested: Extract<Answer, { ask: "matchUp" }> }
  | {
      /** The enemy is next to a squadron's ground unit: where it drives (35.12); staying loses it. */
      readonly ask: "groundUnit";
      readonly squadronId: string;
      readonly hex: HexId;
      readonly options: readonly HexId[];
      readonly suggested: Extract<Answer, { ask: "groundUnit" }>;
    }
  /** The enemy is next to an air facility: whether its ready planes try to get away (37.3). */
  | { readonly ask: "escape"; readonly squadronId: string; readonly hex: HexId; readonly planes: number; readonly suggested: Extract<Answer, { ask: "escape" }> }
  | {
      /** New planes: the base each type flies in to (34.81). `limit`: bases that take only so many. */
      readonly ask: "newPlanes";
      readonly rows: readonly { readonly type: string; readonly planes: number; readonly bases: readonly HexId[] }[];
      readonly limit: Readonly<Record<HexId, number>>;
      readonly suggested: Extract<Answer, { ask: "newPlanes" }>;
    }
  | { readonly ask: "announce"; readonly unitId: string; readonly against: readonly string[]; readonly suggested: Extract<Answer, { ask: "announce" }> }
  /** Repair Phase: which wrecks are worked on, which are towed and where to (21.61-21.67, 22.42, 22.65). */
  | {
      readonly ask: "repair";
      readonly rows: readonly { readonly id: string; readonly hex: HexId; readonly type: string; readonly toe: number; readonly destroyed: boolean; /** It can be worked on where it is. */ readonly repair: boolean; /** Hexes nearer to the nearest facility that it can be towed to. */ readonly options: readonly HexId[] }[];
      readonly suggested: Extract<Answer, { ask: "repair" }>;
    }
  /** Which trucks a lucky roll in the field mends (22.23). */
  | { readonly ask: "mend"; readonly hex: HexId; readonly options: readonly Trucks[]; readonly suggested: Extract<Answer, { ask: "mend" }> }
  /** Which units replacement points are meant for (20.41). */
  | { readonly ask: "assign"; readonly hex: HexId; readonly type: string; readonly toe: number; readonly options: readonly string[]; readonly suggested: Extract<Answer, { ask: "assign" }> }
  /** Defensive barrage: what the guns fire at (12.1, 12.2). */
  | {
      readonly ask: "barrage";
      readonly guns: readonly { readonly unitId: string; readonly targets: readonly HexId[]; /** It can fire at ships in its hex (30.35). */ readonly ships?: true; /** Places it can fire at (12.5). */ readonly sites?: readonly SiteTarget[] }[];
      /** Warships that have not fired this Stage, and what they reach (30.24). */
      readonly warships?: readonly { readonly shipId: string; readonly targets: readonly HexId[] }[];
      readonly suggested: Extract<Answer, { ask: "barrage" }>;
    };

/** `rest`: the engine makes the other choices of this kind until the command is done. */
export type Answer = { readonly rest?: true } & (
  | { readonly ask: "losses"; readonly take: readonly number[] }
  | { readonly ask: "fallBack"; readonly to: HexId }
  | { readonly ask: "assignment"; readonly antiArmor: readonly number[]; readonly assault: readonly number[] }
  | { readonly ask: "announce"; readonly assault: boolean }
  | { readonly ask: "scramble"; readonly pick: number | null }
  | { readonly ask: "intercept"; readonly pick: number | null }
  /** Whether to seek battle, and for each row how many turn back and whether they drop tanks or bombs. */
  | { readonly ask: "airBattle"; readonly fight: boolean; readonly abort: readonly number[]; readonly drop: readonly boolean[] }
  | { readonly ask: "groundUnit"; readonly to: HexId | null }
  | { readonly ask: "escape"; readonly fly: boolean }
  | { readonly ask: "matchUp"; readonly foe: readonly number[] }
  /** Null: straight to the squadrons that need them, the rest to the base suggested. */
  | { readonly ask: "newPlanes"; readonly to: readonly (HexId | null)[] }
  /** By row: points to repair, points to tow and where to; the rest is left alone. */
  | { readonly ask: "repair"; readonly orders: readonly { readonly repair: number; readonly tow: number; readonly to?: HexId }[] }
  | { readonly ask: "mend"; readonly pick: number }
  /** Points for each of the units offered. */
  | { readonly ask: "assign"; readonly shares: readonly number[] }
  | { readonly ask: "pick"; readonly pick: number }
  | { readonly ask: "withdraw"; readonly ids: readonly string[] }
  | { readonly ask: "lanes"; readonly load: readonly { readonly lane: number; readonly units: number; readonly points: number; readonly depots?: number }[]; readonly people: number }
  | { readonly ask: "handOver"; readonly take: readonly number[] }
  /** Null: the vehicles are destroyed. */
  | { readonly ask: "place"; readonly to: HexId | null }
  /** No groups: the raid is called off (44.29). */
  | { readonly ask: "maltaRaid"; readonly groups: readonly { readonly row: number; readonly planes: number; readonly role: "bomb" | "flak" | "strafe" | "escort"; readonly field: string }[] }
  | { readonly ask: "choose"; readonly picks: readonly number[] }
  | { readonly ask: "describe"; readonly told: readonly { readonly id: string; readonly toe: number }[] }
  | { readonly ask: "barrage"; readonly barrages: readonly BarrageOrder[]; readonly ships?: readonly { readonly shipId: string; readonly target: HexId }[] }
  /** Points for each ship. */
  | { readonly ask: "shipDamage"; readonly take: readonly number[] }
);

/** What the engine is waiting for. Play stops only here. */
export type Decision =
  | { readonly kind: "initiative"; readonly side: Side }
  /** Before play: the side places what the scenario leaves to it; then the sides in `then`, and the first Game-Turn begins. */
  | { readonly kind: "setup"; readonly side: Side; readonly pieces: readonly SetupPiece[]; readonly then: readonly Side[]; /** What the side had before it reorganized units, shared out supplies or loaded trucks, for starting over. */ readonly before?: SetupBefore }
  /** Before play: fortifications the scenario lets a side place (61.6); then the game goes on to `next`. */
  | { readonly kind: "startForts"; readonly side: Side; readonly hexes: readonly HexId[]; readonly count: number; readonly level: number; readonly next: Decision }
  | { readonly kind: "movement"; readonly side: Side; readonly movableUnits: readonly string[] }
  | {
      readonly kind: "combat";
      readonly side: Side;
      /** Enemy hexes that can be assaulted or barraged. */
      readonly targets: readonly HexId[];
      /** Enemy hexes that must be attacked, or the units next to them fall back. */
      readonly obligations: readonly Obligation[];
      /** Units whose guns can fire at enemy ships in their hex (30.35). */
      readonly shore?: readonly string[];
      /** Places in reach of the guns and warships (12.5). */
      readonly sites?: readonly SiteTarget[];
      /** The player asked for a Combat Segment, whatever is in reach. */
      readonly asked?: true;
    }
  | { readonly kind: "retreatBeforeAssault"; /** Units that blew up a dump and have to leave their hex now (54.14). */ readonly mustGo?: readonly string[]; readonly side: Side; readonly choices: readonly RetreatChoice[]; readonly others?: readonly string[] }
  /** Reaction (8.5): the non-phasing side's units next to the enemy unit that just moved may get out of the way. */
  | { readonly kind: "reaction"; readonly side: Side; readonly units: readonly string[]; readonly trigger: HexId; /** Battalions that could leave their formation to react (8.56). */ readonly parts?: readonly { readonly unitId: string; readonly memberId: string }[] }
  /** Commonwealth Fleet Phase: where each ship that may sail goes this Stage. */
  | { readonly kind: "fleet"; readonly side: Side; readonly ships: readonly string[]; readonly hexes: readonly HexId[]; /** Ships may go to Malta (30.18). */ readonly malta?: boolean }
  /** Patrol Phase: patrol points available in each hex, and the enemy hexes each can reach. */
  | {
      readonly kind: "patrol";
      readonly side: Side;
      readonly sources: readonly { readonly hex: HexId; readonly points: number; readonly targets: readonly HexId[] }[];
    }
  /** Strategic Air Planning Stage: Commonwealth planes for reconnaissance and bombing of Axis convoy lanes (41.6, 42.5). */
  | { readonly kind: "strategicAir"; readonly side: Side; readonly squadrons: readonly string[]; readonly lanes: readonly number[] }
  /** The Axis picks the Malta Availability Level for this Game-Turn's raid (44.23); `levels` are those still usable. */
  | { readonly kind: "maltaRaid"; readonly side: Side; readonly levels: readonly number[] }
  /** Land Support Air Phase: missions for the side's ready planes (39). */
  | { readonly kind: "airMissions"; readonly side: Side; readonly squadrons: readonly string[] }
  /** Naval Convoy Schedule Phase: what the Axis ships on each open lane in a coming Game-Turn (56.2). */
  | { readonly kind: "navalConvoys"; readonly side: Side; readonly turn: number; readonly tons: number; readonly lanes: readonly number[] }
  /** Planning replacements from the pool or production charts, for Game-Turn `turn` (20.63, 20.72). */
  | { readonly kind: "production"; readonly side: Side; readonly turn: number; readonly options: readonly ProductionOption[] }
  /** Truck Convoy Movement Phase in the Logistics Game: orders for the side's convoys. */
  | { readonly kind: "convoys"; readonly side: Side; readonly convoys: readonly string[] }
  /** Reserve Release Segment: which reserves to release. In the first one, the rest drop to Reserve II. */
  | { readonly kind: "reserveRelease"; readonly side: Side; readonly units: readonly string[]; readonly first: boolean }
  /** A choice in the middle of a command. */
  | { readonly kind: "question"; readonly side: Side; readonly question: Question }
  | { readonly kind: "gameOver" };

export interface VictoryResult {
  readonly winner: Side | null;
  readonly level: string;
}

export interface SideTotals {
  /** TOE strength points lost. */
  readonly toeLost: number;
  readonly prisoners: number;
  readonly unitsLost: number;
}

export interface VoluntaryState {
  /** Units out of the game now, as they left, with the Game-Turn they left. */
  readonly out: Readonly<Record<string, { readonly unit: Unit; readonly turn: number }>>;
  /** Points banked for each unit for the time it was out, before any return penalty. */
  readonly earned: Readonly<Record<string, number>>;
  /** Points lost for units brought back. */
  readonly penalties: number;
  /** The Game-Turn from which each returned unit may leave again. */
  readonly lockedUntil: Readonly<Record<string, number>>;
}

export interface GameState {
  readonly scenarioId: string;
  readonly lastTurn: number;
  readonly clock: Clock;
  /** Absent when the content has no weather rules: always normal. */
  readonly weather?: Weather;
  readonly rng: RngState;
  /** The dice behind what stands now; for show only. */
  readonly rolls?: StandingRolls;
  readonly units: Readonly<Record<string, Unit>>;
  readonly supply: Readonly<Record<string, SupplyUnit>>;
  /** Land Game motorization points left to carry supply units, once the first monthly losses are taken (32.57). */
  readonly motorization?: Readonly<Record<Side, number>>;
  /** Land Game: supply units and motorization points planned for a Game-Turn, and the lanes they sail in (32.43, 32.6); `people`: the lane of that Game-Turn's replacement points. */
  readonly supplyDue?: readonly {
    readonly side: Side;
    readonly turn: number;
    readonly units: number;
    readonly points: number;
    /** Depots, with the Air Game (47.41, 47.42). */
    readonly depots?: number;
    readonly lanes?: readonly { readonly lane: number; readonly units: number; readonly points: number; readonly depots?: number }[];
    readonly people?: number;
  }[];
  /** The last Game-Turn each side has planned supply for, and the supply units that have reached it since the start (32.18). */
  readonly supplyPlanned?: Partial<Readonly<Record<Side, number>>>;
  readonly supplyLanded?: Readonly<Record<Side, number>>;
  /** Supply units ashore but not yet on the map, with the Stages they still need. */
  readonly supplyRoad?: readonly { readonly side: Side; readonly hex: HexId; readonly units: number; readonly depots?: number; readonly stages: number }[];
  /** The Axis may use Bizerta (55.17). */
  readonly bizerta?: boolean;
  /** Present when the Air Game is played. */
  readonly air?: AirState;
  /** Optional rules in play (absent: none). */
  readonly optional?: OptionalRules;
  /** Present when the full Logistics Game is played instead of abstract supply units. */
  readonly logistics?: LogisticsState;
  readonly brokenDown: readonly BrokenDown[];
  readonly replacements: readonly ReplacementPoints[];
  /** Regiments being refitted with self-propelled guns; absent while there are none. */
  readonly refits?: readonly Refit[];
  /** Refits that can be had only once and are used up. */
  readonly refitted?: readonly string[];
  /** Lost units that replacement points may rebuild; absent while there are none. */
  readonly lost?: readonly LostUnit[];
  readonly works?: Works;
  /** Journeys by rail and sea ordered this Stage; absent while there are none. */
  readonly travel?: readonly TravelOrder[];
  /** The Game-Turn each side last flew a supply unit (32.37). */
  readonly airlifted?: Partial<Record<Side, number>>;
  readonly workshops?: Workshops;
  /** Tank delivery and repair squadrons that were lost, and when they come back (22.63). */
  readonly squadsLost?: readonly { readonly id: string; readonly side: Side; readonly turn: number; readonly stage: number }[];
  /** Present when the content has production rules. */
  readonly production?: ProductionState;
  readonly minefields: readonly Minefield[];
  /** Dummy tank battalions: no counters, only lies told to patrols (16.4). */
  readonly dummyTanks: readonly { readonly id: string; readonly side: Side; readonly hex: HexId }[];
  /** Fortification levels that differ from the map: built forts, and cities knocked down. */
  readonly fortLevels: Readonly<Record<HexId, number>>;
  readonly projects: readonly Project[];
  /** This is not the whole game but what that side sees of it, as another player's browser gets it. */
  readonly seenBy?: Side;
  /** Only in a side's view: the hexes from which the enemy exerts a zone of control, and those it reaches, as found on the map. */
  readonly zocSeen?: Partial<Record<Side, Readonly<Record<HexId, readonly HexId[]>>>>;
  /** Hexes the phasing side's enemy left in combat, by reacting or by falling back before an assault, and in which round (10.24). */
  readonly vacated?: readonly { readonly hex: HexId; readonly segment: number }[];
  readonly prisoners: readonly PrisonerGroup[];
  readonly ships: readonly Ship[];
  /** What the Axis has in store for the fleet in harbor: the Stage the chariots raid it, attacks left when there is no Air Game, and one ordered for this Stage. The Commonwealth knows only what has happened (30.42, 32.72, 32.73). */
  readonly fleetRaids?: { readonly raid?: { readonly turn: number; readonly stage: number }; readonly raided?: true; readonly attacks?: number; readonly attack?: true };
  /** Trucks that went with withdrawn units, by turn/stage, for their return (4.43a). */
  /** Reinforcements told to land at the second port, and those that have (20.15). */
  readonly divert?: readonly string[];
  readonly diverted?: readonly string[];
  readonly takenAlong?: Readonly<Record<string, Trucks>>;
  /** The wreck in the harbor has been destroyed (30.17). */
  readonly hulkGone?: true;
  /** Rommel has been called to Germany for this Game-Turn (31). */
  readonly rommelAway: boolean;
  /** Raids on Rommel made so far, and an Axis Initiative Rating they forced (27.6). */
  readonly rommelRaid?: { readonly made: number; readonly axisRating?: { readonly rating: number; readonly untilTurn: number | null } };
  /** Raiders lost, so a new one waits a while (27.16). */
  readonly raidersLost: readonly { readonly side: Side; readonly turn: number; readonly stage?: number }[];
  /** Escapees who got home, back as replacement points later (28.24). */
  readonly returning: readonly { readonly side: Side; readonly points: number; readonly turn: number; readonly stage: number }[];
  /** What each side has learned about enemy units. */
  readonly intel: Readonly<Record<Side, Readonly<Record<string, IntelReport>>>>;
  /** This Stage: sides that made an anti-armor or close assault attack, and hexes barraged (16.21). */
  readonly stageCombat: { readonly assaulted: readonly Side[]; readonly barraged: readonly HexId[]; /** Hexes that lost a level of fortification (41.37). */ readonly razed?: readonly HexId[] };
  /** Who controls each objective hex. */
  readonly control: Readonly<Record<HexId, Side>>;
  /** Side holding the initiative this Game-Turn. */
  readonly initiative: Side;
  /** Sides in the order they act this Stage. */
  readonly order: readonly Side[];
  /** The active side's last round of movement and combat passed with nothing moved and no attack ordered. */
  readonly quietRound?: boolean;
  /** Orders waiting while the defender decides on retreat before assault. */
  /** The unit that was stopped on its way because the enemy could react, and where it was going (8.51). Only its owner knows. */
  readonly halted?: { readonly unitId: string; readonly to: HexId };
  /** Close assaults the phasing side has announced for its coming Combat Segment: the unit, and those it keeps from reacting (8.53b). */
  readonly announced?: readonly { readonly unitId: string; readonly against: readonly string[] }[];
  readonly pendingCombat: CombatOrders | null;
  /** The choices in the middle of a command each side makes itself; the engine makes the others. */
  readonly asks?: Partial<Readonly<Record<Side, readonly Topic[]>>>;
  /** A command stopped at such a choice: where it began, the answers so far, and how many of its events are told. */
  readonly resume?: { readonly start: GameState; readonly cmd: Command; readonly answers: readonly Answer[]; readonly told: number };
  readonly totals: Readonly<Record<Side, SideTotals>>;
  /** Next id number for supply units created during play. */
  readonly nextId: number;
  readonly result: VictoryResult | null;
  /** Game-Turn ends in a row at which the sudden-death hexes were held (64.71). */
  readonly suddenDeathHeld?: number;
  /** Battalions released so far from each hold group (61.38). */
  readonly releasesUsed?: Readonly<Record<string, number>>;
  /** Units taken out of the game of the side's own accord (64.75), and the points banked for them. */
  readonly voluntary?: VoluntaryState;
  /** Units in the boxes west of the map, or between them (8.8). */
  readonly offMap?: readonly OffMapUnit[];
  readonly pending: Decision;
}
