/**
 * Static content: loaded once, never changed during play.
 *
 * The engine holds the mechanics; every number the mechanics use comes from
 * content. This package holds only the invented demo numbers; the real
 * scenarios live in the content package (packages/content/data).
 */
import type { HexId } from "./hex.js";

export type Side = "axis" | "commonwealth";
export const SIDES: readonly Side[] = ["axis", "commonwealth"];

export function otherSide(side: Side): Side {
  return side === "axis" ? "commonwealth" : "axis";
}

/** Two movement columns: units on foot, and units on wheels or tracks. */
export type MoveClass = "foot" | "vehicle";

/** Vehicles that some ground treats differently: light ones never enter the soft desert (8.45), and light trucks, recce and motorcycles may leave the tracks in a salt marsh (8.44). */
export interface Vehicles {
  readonly cls: "vehicle";
  readonly light?: boolean;
  readonly marsh?: boolean;
}

/** Who moves: a class, or vehicles with something special about them. */
export type Mover = MoveClass | Vehicles;

/** A movement cost; null means the move is not allowed. */
export type Cost = number | null;

export interface TerrainType {
  readonly id: string;
  readonly name: string;
  readonly cost: Readonly<Record<MoveClass, Cost>>;
  /** Vehicles may enter or leave only along a road or track. */
  readonly vehiclesOnlyOnTrack?: boolean;
  /** Closed to light trucks and motorcycles, even on a track (8.45). */
  readonly noLightVehicles?: boolean;
  /** Vehicles never assault into this hex (15.34). */
  readonly noVehicleAssault?: boolean;
  /** Column shifts for an attack into this hex (negative favours the defender). */
  readonly barrageShift: number;
  readonly antiArmorShift: number;
  readonly closeAssaultShift: number;
  /** Most stacking points one side may have here. */
  readonly stackLimit: number;
  /** Breakdown points a vehicle collects entering this hex. */
  readonly breakdown?: number;
  readonly water?: boolean;
  /** Nile delta: never has sandstorms, and is closed to vehicles off road and railroad in a rainstorm (29.41, 29.58). */
  readonly delta?: boolean;
}

/** One direction of crossing a hexside feature. */
export interface HexsideCrossing {
  /** Extra movement cost; null means prohibited. */
  readonly cost: Readonly<Record<MoveClass, Cost>>;
  /** Shift for anti-armor fire across it; null means no fire is possible. */
  readonly antiArmorShift: number | null;
  readonly closeAssaultShift: number;
  /** Vehicles may cross this way only along a track (or road). */
  readonly vehiclesOnlyOnTrack?: boolean;
  /** No anti-armor fire either way unless a road or track crosses it (14.34). */
  readonly antiArmorOnlyByRoad?: boolean;
  /** Vehicles never assault this way (15.34). */
  readonly noVehicleAssault?: boolean;
  /** Breakdown points for vehicles crossing this way. */
  readonly breakdown?: number;
  /** A track does not halve these breakdown points. */
  readonly breakdownNotHalvedOnTrack?: boolean;
}

export interface HexsideType {
  readonly id: string;
  readonly name: string;
  /** Zones of control do not extend across it. */
  readonly blocksZoc?: boolean;
  /** Floods in a rainstorm: crossable only by road (29.55). */
  readonly wadi?: boolean;
  /** Impassable in a rainstorm unless a road or railroad crosses it (29.57). */
  readonly river?: boolean;
  /** Moving from the low side to the high side (or either way, if level). */
  readonly up: HexsideCrossing;
  /** Moving from the high side to the low side. */
  readonly down: HexsideCrossing;
}

export interface Place {
  readonly name: string;
  readonly hex: HexId;
  readonly kind: "city" | "town" | "village" | "fort" | "oasis" | "pass";
  /** A major city: its own movement cost, stacking and fortification. */
  readonly majorCity?: boolean;
  readonly fortification?: number;
  readonly port?: boolean;
}

export interface MapData {
  /** Terrain id for every hex on the map. */
  readonly hexes: Readonly<Record<HexId, string>>;
  /** [a, b, feature] or [a, b, feature, lowSideHex]. */
  readonly hexsides: readonly (readonly [HexId, HexId, string] | readonly [HexId, HexId, string, HexId])[];
  readonly roads: readonly (readonly [HexId, HexId])[];
  readonly tracks: readonly (readonly [HexId, HexId])[];
  readonly railroads: readonly (readonly [HexId, HexId])[];
  /** Stretches of road that can be built (24.51); they are listed among the tracks as well. */
  readonly unfinishedRoads?: readonly (readonly [HexId, HexId])[];
  /** The railroad to be built, in the order it is built in (24.67). */
  readonly unfinishedRailroads?: readonly (readonly [HexId, HexId])[];
  readonly places: readonly Place[];
  /** Wells in hexes that are not places of their own: minor villages, birs and oases (52.11, 52.3). */
  readonly wells?: Readonly<Record<HexId, WellKind>>;
}

export type WellKind = "village" | "bir" | "oasis";

/** Unit sizes, for stacking and for the organization-size combat shift. */
export type UnitSize = "division" | "superBrigade" | "brigade" | "battalion" | "company" | "hq";

export type ElementKind = "hq" | "infantry" | "tank" | "gun" | "antitank" | "antiaircraft" | "recce" | "engineer" | "machinegun";

/** Ratings of one kind of sub-unit, per TOE strength point. */
export interface ElementType {
  readonly id: string;
  readonly name: string;
  readonly kind: ElementKind;
  /** CPA of the sub-unit on its own (infantry on foot). */
  readonly cpa: number;
  /** Infantry that must be given transport before any other. */
  readonly historicallyMotorized?: boolean;
  /** On motorcycles: no way through the soft desert, but through a salt marsh (8.44, 8.45). */
  readonly motorcycles?: boolean;
  readonly barrage: number;
  readonly antiArmor: number;
  readonly armor: number;
  readonly vulnerability: number;
  readonly assaultOffense: number;
  readonly assaultDefense: number;
  /** The close assault, or anti-armor, ratings are in parentheses: they count only while nothing else in the hex has one without (14.15, 15.17). Not for engineers, whose own count beside other troops (23.11). */
  readonly bracketedAssault?: boolean;
  readonly bracketedAntiArmor?: boolean;
  /** The anti-armor rating counts from this Game-Turn on (4.48, 4.49: new ammunition for some guns in January 1942). */
  readonly antiArmorFrom?: number;
  /** Infantry that rides in half-tracks: it has its armor only while trucks carry it (4.46, 14.48). */
  readonly halftracks?: boolean;
  /** Fuel per Stage when the element moves. */
  readonly fuel: number;
  /** Logistics Game: Fuel Points per TOE point for each 5 CP of movement (49.13); vehicles without one burn 1. */
  readonly fuelRate?: number;
  /** Can never move (emplaced guns, fixed garrisons). */
  readonly immobile?: boolean;
  /**
   * Breakdown adjustment: columns shifted on the breakdown table, positive to the
   * right (worse). Only elements that have one can break down.
   */
  readonly breakdownShift?: number;
  /** A different breakdown adjustment through this Game-Turn (4.49: German tanks until GT31). */
  readonly earlyBreakdownShift?: { readonly shift: number; readonly throughTurn: number };
  /** For the destroyed tank repair table (22.44); defaults to the owning side's main nation. */
  readonly nation?: Nation;
  /** What a unit of this type counts as on the Formation Organization Chart (19.3), when not worked out from its kind. */
  readonly orgCategory?: string;
  /** A light tank that may patrol (16.11); recce elements and motorized infantry always may. */
  readonly patrol?: boolean;
  /** Size of one entry of this type when it is split off as its own counter (default battalion). */
  readonly size?: UnitSize;
  /** A tank delivery or repair squadron (22.6, 22.7), of the kind of a headquarters: no combat unit, no stacking points. */
  readonly tankSquad?: boolean;
  /** A headquarters with engineering capability (23.14). Engineer elements always have it. */
  readonly engineering?: boolean;
  /** Mine-clearing tanks: with this many of them a battalion counts as engineers against minefields, and for nothing else (23.15, 24.18). */
  readonly mineClearing?: number;
  /** Anti-aircraft points per TOE point (46.11), and whether they are heavy AA, which fighters cannot suppress (40.74). */
  readonly aa?: number;
  readonly heavyAa?: boolean;
  /** Coastal guns that cannot be turned inland: raw barrage points per TOE point that count only against ships (4.45a, 30.35). */
  readonly seaBarrage?: number;
}

/** Kinds of parent formation, for the Maximum Attachment Chart (19.5). */
export type FormationType = "armorDivision" | "infantryDivision" | "tankBrigade" | "brigade" | "battleGroup" | "artilleryHq" | "battalion";

/** How many units that are not its own a formation may take in (19.5). */
export interface AttachmentLimit {
  /** Battalion-equivalent units (three companies count as one). */
  readonly units: number;
  readonly maxInfantry?: number;
  readonly maxTank?: number;
  /** At most this many infantry and tank units together ("1 infantry or 1 tank"). */
  readonly maxInfantryOrTank?: number;
  readonly maxGun?: number;
  readonly maxRecce?: number;
  /** Artillery units, each counted as one whatever its size. */
  readonly maxArtillery?: number;
  /** Only artillery units may be attached. */
  readonly artilleryOnly?: boolean;
  /** Only companies may be attached (any battalion). */
  readonly companiesOnly?: boolean;
  /** Companies that may join over the unit limit (battle groups, 19.72, 19.73). */
  readonly extraCompanies?: number;
}

/** Organization (19): attaching and detaching units. */
export interface OrganizationRules {
  readonly limits: readonly {
    readonly nation: Nation;
    readonly formation: FormationType;
    readonly fromTurn?: number;
    readonly toTurn?: number;
    readonly limit: AttachmentLimit;
  }[];
  /** Non-shell companies a division or brigade may take in beyond its limit. */
  readonly freeCompanies: number;
  /** CP each unit pays: attaching its own (assigned) unit, attaching another, detaching. */
  readonly cp: { readonly attachAssigned: number; readonly attachOther: number; readonly detach: number };
  /**
   * Battle groups (19.7): who may form them, what they may hold, how many at once, and the counter's size. `alone`:
   * one unit is enough to form one. `guests`: units of an ally may join, up to `max` in all such groups together.
   */
  readonly battleGroups?: readonly {
    readonly nation: Nation;
    readonly limit: AttachmentLimit;
    readonly max?: number;
    readonly size: UnitSize;
    readonly alone?: boolean;
    readonly guests?: { readonly nation: Nation; readonly max: number };
  }[];
  /**
   * The Formation Organization Chart (19.3): for each kind of parent formation, the places its assigned units fill,
   * by period. Formations of a kind not on the chart keep as many places as they had units at the start.
   */
  readonly chart?: Readonly<Record<string, readonly OrgChartPeriod[]>>;
  /** Anti-tank guns added to HQs and battalions (19.8, 19.9). */
  readonly antiTank?: AntiTankAddOnRules;
  /** Battalions with only these tanks have no more than `max` points from a Game-Turn on (4.46). */
  readonly americanTanks?: { readonly side: Side; readonly fromTurn: number; readonly types: readonly string[]; readonly max: number };
  /** Units that replacement points of another kind may improve (20.5, 20.77). */
  readonly upgrades?: readonly UpgradeRule[];
  /** Regiments that may be refitted with self-propelled guns. */
  readonly refits?: readonly RefitRule[];
  /** Names of the chart's kinds of formation and categories of unit, for the log sheet. */
  readonly chartNames?: Readonly<Record<string, string>>;
}

/** A refit of whole regiments with another kind of gun, in a place in the rear. */
export interface RefitRule {
  readonly id: string;
  readonly side: Side;
  /** The regiments, as counters or as parts of a formation's counter. */
  readonly units: readonly string[];
  readonly from: readonly string[];
  readonly to: string;
  /** The town, and its hexes. */
  readonly place: string;
  readonly hexes: readonly HexId[];
  readonly fromTurn: number;
  /** Operations Stages without a break. */
  readonly stages: number;
  /** The guns cost nothing, and only one regiment gets them; otherwise replacement points of that type are used. */
  readonly free?: boolean;
  /** The regiment has to belong to a formation of this kind. */
  readonly assignedTo?: string;
  /** Not finished before this Stage, by regiment; "*" for all others. */
  readonly notBefore?: Readonly<Record<string, { readonly turn: number; readonly stage: number }>>;
}

/** Which entries may be upgraded, with what, and when. The upgraded type has the same id with a plus sign after it. */
export interface UpgradeRule {
  readonly side: Side;
  readonly fromTurn: number;
  readonly from: readonly string[];
  /** Types of replacement points that may be used. */
  readonly with: readonly string[];
  /** Every point of the unit at the same time (20.77). */
  readonly whole?: boolean;
  /** The points used need no training (20.77). */
  readonly untrained?: boolean;
  /** Not units of these formations (20.51). */
  readonly notIn?: { readonly orgTypes: readonly string[]; readonly units: readonly string[] };
}

/** One kind of formation's make-up over some Game-Turns (19.3, 19.25). */
export interface AntiTankAddOnRules {
  /** 19.8: Axis brigade-level infantry HQs (and battle groups). */
  readonly axisHq?: {
    /** Kinds of formation on the chart whose HQ may take guns. */
    readonly orgTypes: readonly string[];
    readonly maxToe: number;
    /** The first batch is at least this many points. */
    readonly firstToe: number;
    /** Every anti-tank unit must have at least this share of its full strength. */
    readonly onMapShare: number;
    /** Headquarters of airborne troops take only these light guns (20.3). */
    readonly light?: { readonly units: readonly string[]; readonly types: readonly string[] };
  };
  /** 19.9: Commonwealth infantry battalions. */
  readonly battalions?: {
    readonly fromTurn: number;
    /** The battalion's infantry CPA. */
    readonly cpa: number;
    /** Close assault ratings (offense, defense) that qualify. */
    readonly assault: readonly (readonly [number, number])[];
    /** Most points for a historically motorized battalion, and for one on foot. */
    readonly motorizedToe: number;
    readonly footToe: number;
  };
}

export interface OrgChartPeriod {
  readonly fromTurn?: number;
  readonly toTurn?: number;
  readonly places: readonly OrgPlace[];
  /** At most this many units of these categories in the formation and the formations assigned to it. */
  readonly most?: { readonly of: readonly string[]; readonly count: number };
}

/**
 * One place in a formation's make-up: a unit of any of these categories fills it. A category may be another kind of
 * formation on the chart; when that formation is not a counter of its own but carried inside this one, its own
 * places stand in for it. With `upTo`, that many units of size `small` share the place (three anti-tank companies
 * instead of a battalion); a larger unit fills it alone.
 */
export interface OrgPlace {
  readonly of: readonly string[];
  readonly upTo?: number;
  readonly small?: UnitSize;
  /** Only units of these sizes (a regiment's place takes no company). */
  readonly sizes?: readonly UnitSize[];
}

/** Patrols and reconnaissance (16). */
export interface PatrolRules {
  /** Patrol survival table 16.6, by modified die: patrol points killed and captured. */
  readonly survival: readonly { readonly upTo: number; readonly killed: number; readonly captured: number }[];
  /** Added to the survival roll when every patrol point is recce. */
  readonly allRecceModifier: number;
  /** Reconnaissance table 16.7: battalions revealed, [die - 1][patrol points - 1]; null means all. */
  readonly recon: readonly (readonly (number | null)[])[];
  /** Objective loss table 16.8, by die: TOE points the patrolled hex loses. */
  readonly objective: readonly { readonly upTo: number; readonly killed: number; readonly captured: number }[];
  readonly maxPointsPerSourceHex: number;
  readonly maxPointsPerTarget: number;
  readonly range: number;
  /** Units at or below this cohesion cannot send patrol points (16.15). */
  readonly noPatrolAtCohesion: number;
  /** Revealed TOE may differ from the truth by up to this much (16.51). */
  readonly toeLeeway: number;
  /** Dummy tank battalions (16.4): most per side, and the strength they claim when patrolled. */
  readonly maxDummyTanks?: number;
  readonly dummyTankToe?: number;
}

export type Nation = "german" | "italian" | "commonwealth";

/** A percentage result; `notForOnePoint` results count as 0% when only one TOE point is being repaired. */
export type RepairPercent = number | { readonly percent: number; readonly notForOnePoint: true };

/** Repair of broken-down and destroyed vehicles (22). */
export interface RepairRules {
  /** Broken-down vehicle repair table 22.8: rows by modified die, lowest first. Null where the column does not apply. */
  readonly brokenDown: readonly {
    readonly upTo: number;
    /** Armored car and recce points repaired in the field. */
    readonly fieldRecce: number | null;
    readonly fieldTank: RepairPercent | null;
    readonly temporary: RepairPercent;
    readonly major: RepairPercent;
  }[];
  /** Destroyed tank repair table 22.44: by modified die (index 0 is a roll of 1). R repaired, J junked, null no effect. */
  readonly destroyed: Readonly<Record<"axis.german" | "axis.italian" | "axis.commonwealth" | "commonwealth", readonly ("R" | "J" | null)[]>>;
  /** Added to the destroyed tank roll at a temporary facility. */
  readonly temporaryDestroyedModifier: number;
  /** Added to the broken-down roll at a facility in a major city, by how many levels its fortification stands below three at present (22.8). */
  readonly fortLostModifiers: readonly number[];
  /** CP a wreck is towed each Repair Phase, as a medium truck (21.63). */
  readonly towCp: number;
  /** Tank delivery and repair squadrons (22.6): CP and TOE points they tow, points they keep in reserve, rolls that repair a destroyed tank, what they take off a field repair roll, and Game-Turns until a lost one is back. */
  readonly squads?: { readonly towCp: number; readonly towToe: number; readonly reserveToe: number; readonly destroyedRolls: readonly number[]; readonly fieldModifier: number; readonly returnTurns: number };
  /** Hexes a captured wreck is moved at once (21.55, 14.53). */
  readonly captureTowHexes: number;
  /** Supplies each point takes before the roll, in the Logistics Game: tanks in the field (22.26), at a facility (22.35), destroyed tanks (22.42). */
  readonly supplies?: Readonly<Record<"fieldTank" | "facility" | "destroyed", { readonly stores: number; readonly fuel: number }>>;
}

export interface RepairFacility {
  readonly hex: HexId;
  readonly kind: "temporary" | "major";
  /** The set-up group of one that a side places itself (62.5). */
  readonly setup?: string;
}

/** One row of a two-dice table: the result applies when the roll is at most `upTo`. */
export interface RollBand<T> {
  readonly upTo: number;
  readonly result: T;
}

export interface CloseAssaultColumn {
  /** Lowest differential that uses this column. */
  readonly from: number;
  /** Loss percentage bands for the two-digit roll, smallest roll first. */
  readonly attackerLoss: readonly RollBand<number>[];
  readonly defenderLoss: readonly RollBand<number>[];
  /** Dice sums that give the result. */
  readonly attackerCaptured: readonly number[];
  readonly attackerEngaged: readonly number[];
  readonly defenderCaptured: readonly number[];
  /** Dice sums giving a retreat of 1, 2 or 3 hexes. */
  readonly defenderRetreat: readonly (readonly number[])[];
}

export type BarrageResult = "none" | "pinned" | 1 | 2;
export type BarrageTarget = "infantry" | "armor" | "gun";

export interface BarrageColumn {
  /** Lowest actual barrage strength that uses this column. */
  readonly from: number;
  readonly results: Readonly<Record<BarrageTarget, readonly RollBand<BarrageResult>[]>> & {
    /** Truck points lost by the unit fired at (12.46). */
    readonly truck?: readonly RollBand<BarrageResult>[];
  };
}

export interface AntiArmorTable {
  /** Row keys, as two-digit rolls, in order: a roll uses the last row not above it. */
  readonly rows: readonly number[];
  /** Columns: index 0 is the weak column for 1..(weakBelow-1) raw points, then actual points 1.. */
  readonly weakBelow: number;
  /** damage[row][column] */
  readonly damage: readonly (readonly number[])[];
}

export type WeatherKind = "normal" | "hot" | "sandstorm" | "rainstorm";
export type Season = "spring" | "summer" | "fall" | "winter";

/** Weather (29): rolled each Operations Stage by the side with the initiative. */
export interface WeatherRules {
  /** The season of each Game-Turn, as inclusive ranges. */
  readonly seasons: readonly { readonly from: number; readonly to: number; readonly season: Season }[];
  /** Two dice read in order, by season. */
  readonly table: Readonly<Record<Season, readonly RollBand<WeatherKind>[]>>;
  /** Map sections a sandstorm or rainstorm covers, by one die (index 0 is a roll of 1). */
  readonly stormSections: readonly (readonly string[])[];
  /** Percent of the fuel in supply lost in hot weather. */
  readonly hotFuelLossPercent: number;
  /** Movement costs in sandstorm hexes are multiplied by this. */
  readonly sandstormCostFactor: number;
  /** Extra CP to cross a flooded wadi by road. */
  readonly floodedWadiRoadCost: number;
}

/** Every number the mechanics use. */
/** The breakdown table: columns by accumulated points, each a list of roll bands giving the percentage broken down. */
export interface BreakdownTable {
  /** Lowest accumulated points of each column, ascending. */
  readonly columns: readonly number[];
  readonly bands: readonly (readonly RollBand<number>[])[];
  /** No check until a unit has more than this many points. */
  readonly checkAbove: number;
  /** Breakdown points per hex along a road; a road also cancels hexside points. */
  readonly road: number;
  /** A track multiplies hex and hexside points by this. */
  readonly trackFactor: number;
  /** Major city hexes, off road. */
  readonly city: number;
}

export interface RuleNumbers {
  readonly stagesPerTurn: number;
  /** Without it the weather is always normal. */
  readonly weather?: WeatherRules;
  /** Vehicle breakdown; without it vehicles never break down. */
  readonly breakdown?: BreakdownTable;
  /** Without it nothing is towed or repaired. */
  readonly repair?: RepairRules;
  /** Without it there are no patrols. */
  readonly patrol?: PatrolRules;
  /** Without it units cannot be attached or detached. */
  readonly organization?: OrganizationRules;
  /** Without it nothing trains, and replacement points need no training. */
  readonly training?: TrainingRules;
  /** Without it there is no construction. */
  readonly construction?: ConstructionRules;
  readonly travel?: TravelRules;
  /** Without it prisoners are only counted. */
  readonly pows?: PrisonerRules;
  /** Without it there are no desert raiders. */
  readonly raiders?: RaiderRules;
  /** Without it the commandos are ordinary infantry (27.7, 27.8). */
  readonly commandos?: CommandoRules;
  /** Without it there is no Mediterranean Fleet. */
  readonly fleet?: FleetRules;
  readonly rommel?: RommelRules;
  readonly initiative?: InitiativeChart;
  /** The Logistics Game (48-57); without it only abstract supply units are played. */
  readonly logistics?: LogisticsRules;
  /** The Air Game (33-46); played only with the Logistics Game. */
  readonly air?: AirRules;
  /** Planned replacements: the Axis Replacement Pool and Commonwealth Production (20.6, 20.7); without it only scheduled replacements arrive. */
  readonly production?: ProductionRules;
  /** Raw points per actual point, and the smallest raw total that counts. */
  readonly rawPerActual: number;
  readonly rawMinimum: number;
  readonly stackPoints: Readonly<Record<UnitSize, number>>;
  /** A unit is a shell (half its stacking points) at or below this share of its starting TOE. */
  readonly shellFraction: number;
  readonly zoc: { readonly minStackPoints: number; readonly minDefenseRaw: number; readonly leaveContactCp: number; readonly leaveEngagedCp: number };
  /** A unit further than this from the enemy after a movement segment may not move again that phase. */
  readonly freezeDistance: number;
  readonly cohesion: {
    readonly max: number;
    readonly restGain: number;
    readonly restCap: number;
    readonly cannotAct: number;
    readonly surrenderWhenAssaulted: number;
    readonly limitForOverspend: number;
    readonly heavyLossShare: number;
    readonly heavyLossPoints: number;
    readonly vacateGain: number;
  };
  /** Foot units may spend at most this multiple of their CPA in their own phase. */
  readonly footOverspend: number;
  readonly combatCp: {
    readonly assault: number;
    readonly probe: number;
    readonly barrageOnly: number;
    readonly defend: number;
    readonly defendProbe: number;
    readonly defendHopeless: number;
    readonly hopelessDifferential: number;
  };
  readonly ammo: { readonly assaultAttack: number; readonly assaultDefend: number; readonly barrageAttack: number; readonly barrageDefend: number };
  readonly fuel: { readonly perCarriedBattalion: number };
  readonly motorized: { readonly infantryCpa: number };
  readonly supply: {
    /** Supply units allowed in one hex, and in a major city. */
    readonly stackLimit: number;
    readonly cityStackLimit: number;
    /** New supply units by die roll: Axis by Convoy Level Letter, Commonwealth by the Game-Turn each period starts (32.46, 32.47). */
    readonly availability?: { readonly axis: Readonly<Record<string, readonly number[]>>; readonly commonwealth: readonly { readonly from: number; readonly results: readonly number[] }[] };
    /** Spare trucks of the units of the set-up start loaded with ammunition or fuel (59.66). */
    readonly startLoaded?: boolean;
    /** Most supply units and motorization points in one convoy lane (32.62). */
    readonly perLane?: { readonly units: number; readonly points: number };
    /** The Air Game with the simple supply rules (47). */
    readonly airGame?: {
      /** CP by truck within which squadrons draw on supply units (47.13). */
      readonly range: number;
      /** What a new depot holds, the fuel at which it is an ordinary supply unit, the motorization points that move it, and what it counts for on a train and in coastal ships (47.14, 47.31-47.34). */
      readonly depot: { readonly ammo: number; readonly fuel: number; readonly regularAt: number; readonly truckCost: number; readonly railUnits: number; readonly coasterTons: number };
      /** Tons of coastal shipping for an ordinary supply unit (32.35). */
      readonly coasterTons: number;
      readonly perLane: { readonly units: number; readonly depots: number; readonly points: number };
      /** Commonwealth depots each Game-Turn in the periods of the availability table (47.42). */
      readonly commonwealthDepots: readonly number[];
      /** Fuel for a whole squadron, ammunition for one with bombers, and ammunition for a unit's anti-aircraft fire at a group (47.2). */
      readonly refuel: { readonly fighters: number; readonly others: Readonly<Record<Side, number>> };
      readonly rearm: number;
      readonly flakAmmo: number;
      /** Transport planes that fly a dummy, a lightly loaded supply unit, or any (47.35). */
      readonly airlift: { readonly dummy: number } & Readonly<Record<Side, { readonly light: { readonly planes: number; readonly ammo: number; readonly fuel: number }; readonly full: number }>>;
    };
    /** Motorization points needed to move a real supply unit, and a dummy. */
    readonly truckCost: number;
    readonly dummyTruckCost: number;
    /** More arrivals than this in one Game-Turn spill over to the second source. */
    readonly arrivalsBeforeSpill: number;
    readonly maxAmmo: number;
    readonly maxFuel: number;
    readonly convoyCpa: number;
    /** Share of a unit's CPA within which it can draw supply. */
    readonly drawRangeShare: number;
  };
  readonly unmetZoc: { readonly retreatHexes: number; readonly cohesionLoss: number };
  readonly retreat: { readonly lossPerHexNotTaken: number };
  readonly initiativeRatings: Readonly<Record<Side, number>>;
  readonly barrageRange: number;
  readonly superiority: { readonly ratio: number; readonly shift: number };
  /** Shift for the bigger formation, keyed "attackerSize>defenderSize". */
  readonly sizeShifts: Readonly<Record<string, number>>;
  readonly unsupportedTanks: { readonly perPenalty: number; readonly maxPenalty: number };
  readonly morale: {
    readonly clamp: number;
    readonly surrenderImmuneFrom: number;
    readonly surrenderImmuneUnlessCohesion: number;
    readonly surrenderImmuneUnlessOdds: number;
    readonly immuneAs: number;
    /** By cohesion (key), the modifier bands; "S" means surrender. */
    readonly table: Readonly<Record<string, readonly RollBand<number | "S">[]>>;
  };
  readonly overrunDifferential: number;
  readonly closeAssault: readonly CloseAssaultColumn[];
  readonly antiArmor: AntiArmorTable;
  readonly barrage: readonly BarrageColumn[];
  /** Share of losses taken prisoner, by one die. */
  readonly prisoners: readonly number[];
  /** Supply units arriving each Game-Turn, by one die. */
  readonly supplyArrivals: Readonly<Record<Side, readonly number[]>>;
  readonly roadCost: Readonly<Record<MoveClass, number>>;
  readonly trackCost: Readonly<Record<MoveClass, number>>;
  readonly cityCost: Readonly<Record<MoveClass, number>>;
  readonly cityStackLimit: number;
  /** Fortification level: [barrage, anti-armor, close assault] shifts. */
  readonly fortShifts: Readonly<Record<string, readonly [number, number, number]>>;
  /** Supply units the rail line can carry forward each Stage. */
  readonly railCapacity: number;
}

export interface Trucks {
  readonly light: number;
  readonly medium: number;
  readonly heavy: number;
}

/** A unit carried in another's counter at the start. */
export interface NamedUnit {
  readonly id: string;
  readonly name: string;
  readonly short: string;
  readonly size?: UnitSize;
  /** The formation it belongs to; only attached when absent. */
  readonly assignedTo?: string;
  /** The formation inside the counter that carries it (19.46), when not the counter itself. */
  readonly under?: string;
  /** What it is as a formation, when more than a battalion. */
  readonly formation?: FormationType;
  readonly orgType?: string;
  readonly orgCategory?: string;
  /** When not those of the counter. */
  readonly morale?: number;
  readonly trainedMorale?: number;
}

export interface UnitSetup {
  readonly id: string;
  readonly name: string;
  /** Short counter label. */
  readonly short?: string;
  readonly side: Side;
  readonly size: UnitSize;
  readonly hex: HexId;
  /** Basic morale of the parent formation. */
  readonly morale: number;
  /** `max`: the most TOE the element may hold, when the set-up gives it under or over strength (U@n, O@n); its starting TOE otherwise. */
  readonly elements: readonly {
    readonly type: string;
    readonly toe: number;
    readonly max?: number;
    /** Part of the same battalion as the entry before it (a tank battalion with two types of tank). */
    readonly joined?: boolean;
    /** Anti-tank guns added to a headquarters or battalion (19.8, 19.9): they belong to the entry before them. */
    readonly addOn?: boolean;
    /** Its size when split off, when not its type's own (a company of guns that also come in battalions). */
    readonly size?: UnitSize;
    /** What this entry counts as on the Formation Organization Chart, when not its type's own (19.3). */
    readonly orgCategory?: string;
    /** A unit with a name of its own, carried in this counter; entries `joined` to this one are part of it. */
    readonly unit?: NamedUnit;
  }[];
  readonly trucks?: Trucks;
  /** A garrison: stacks free in its own hex and never moves on its own. */
  readonly garrison?: boolean;
  /** May not move until it has been assaulted. */
  readonly holdUntilAssaulted?: boolean;
  /** Trained to jump by parachute (42.41). */
  readonly airborne?: boolean;
  /** The Basic Morale it can reach by training; `morale` is then its untrained rating (17.31). */
  readonly trainedMorale?: number;
  /** What the unit turns into on completing its training: every element takes this type, its TOE unchanged (4.44B). */
  readonly trainsInto?: { readonly type: string; readonly max: number };
  /** Its kind as a parent formation; worked out from size and make-up when absent. */
  readonly formation?: FormationType;
  /** A formation with its own attachment limit, overriding the chart. */
  readonly attachLimit?: AttachmentLimit;
  readonly nation?: Nation;
  /** Its kind as a parent formation on the Formation Organization Chart (19.3). */
  readonly orgType?: string;
  /** What it counts as when assigned to a formation (19.3); defaults to its orgType, else to its main element. */
  readonly orgCategory?: string;
  /** The formation it starts assigned to (the Order of Arrival). */
  readonly assignedTo?: string;
  /** Assigned to a formation that never came to Africa (19.27). */
  readonly assignedAbroad?: boolean;
  /** The set-up group whose area the owner may place it in; its hex is then only a suggestion. */
  readonly setup?: string;
  /** A desert raider already formed (27.1). */
  readonly raider?: boolean;
}

/** A unit that enters play during the scenario. */
export interface Reinforcement {
  readonly turn: number;
  /** Operations Stage of arrival, 1 to 3. */
  readonly stage: number;
  /** Placed in the unit's own hex, or the first of these with room. */
  readonly alternatives?: readonly HexId[];
  readonly unit: UnitSetup;
  /** It comes back with the transport that left in these withdrawals (turn/stage), instead of the trucks listed, once they have been (4.43a). */
  readonly trucksFrom?: readonly string[];
  /** When it lands at the port off the map, before the way from there; another port may take it then (20.15). */
  readonly lands?: { readonly turn: number; readonly stage: number };
}

export interface SupplySetup {
  readonly side: Side;
  readonly hex: HexId;
  readonly ammo: number;
  readonly fuel: number;
  readonly count?: number;
  readonly dummy?: boolean;
  /** Only when the Air Game is played (60.93, 61.73, 62.63, 63.83). */
  readonly air?: boolean;
  /** A depot (47.14). */
  readonly depot?: boolean;
  /** The set-up group it is placed with, all of `count` in one hex (60.92). */
  readonly setup?: string;
}

/** Where a set-up lets things be placed: land hexes that meet every condition given. */
export interface SetupArea {
  readonly hexes?: readonly HexId[];
  /** Map sections, "A" to "E". */
  readonly sections?: readonly string[];
  /** One side of the set-up's border. */
  readonly border?: "west" | "east";
  /** Columns west of this hex's. */
  readonly westOf?: HexId;
  readonly within?: { readonly of: HexId; readonly hexes: number };
  /** Further than this many hexes from every enemy unit. */
  readonly enemyBeyond?: number;
}

/** Things a side may place itself (60.31-60.34, 60.41-60.44). Units, dumps, trucks and supply units name their group. */
export interface SetupGroup {
  readonly id: string;
  readonly side: Side;
  /** What the player reads: what it is and where it may go. */
  readonly label: string;
  /** Absent for points, which go to units. */
  readonly area?: SetupArea;
  /** All of the side's squadrons in Africa are in this group; they go to air facilities in the area. */
  readonly squadrons?: boolean;
  /** Those squadrons may go to these bases off the map as well (61.42, 62.43). */
  readonly bases?: readonly HexId[];
  /** Pieces of the group change places with one another, for lists with a place for each (61.36, 63.76). */
  readonly swap?: boolean;
  /** The fewest hexes between two pieces of the group (61.41). */
  readonly apart?: number;
  /** The most supply units with supplies of this group in one hex (61.72, 62.62). */
  readonly perHex?: number;
  /** Hexes that each need a piece of the group, not a dummy (63.35, 63.76). */
  readonly must?: readonly HexId[];
  /** The most trucks of the group within some hexes of a place (62.34). */
  readonly cap?: { readonly of: HexId; readonly hexes: number; readonly trucks: Trucks };
  /** The dumps' contents may be shared out anew: the largest and smallest part of the group's total in one, and the fewest points (61.36, 62.35). */
  readonly share?: { readonly max?: number; readonly min?: number; readonly least?: number };
  /** Single strength points that may each be attached to a unit, whatever its make-up, or wait in `hex` as replacements. */
  readonly points?: { readonly type: string; readonly count: number; readonly hex: HexId };
}

export interface ScenarioSetup {
  /** A border, as the first hex east of it in each row. */
  readonly border?: readonly HexId[];
  /** Sides that share out first line trucks among all their units of a nation, not only those in one hex (61.43). */
  readonly freeTrucks?: readonly Side[];
  readonly groups: readonly SetupGroup[];
}

export type VictoryCondition =
  /** `occupied`: with a combat unit in the hex, not only as the last side there. `any`: one of the hexes is enough; `atLeast`: that many are (61.8). */
  | { readonly kind: "hold"; readonly hexes: readonly HexId[]; readonly any?: boolean; readonly atLeast?: number; readonly occupied?: boolean }
  | { readonly kind: "holdSupplied"; readonly hexes: readonly HexId[]; readonly any?: boolean; readonly atLeast?: number; readonly occupied?: boolean }
  /** Combat units worth this many stacking points together in one of the hexes, supply or not (63.91). */
  | { readonly kind: "occupy"; readonly hexes: readonly HexId[]; readonly stacking: number }
  /** More TOE points on these map sections than the enemy has on those; the units listed are left out (63.91). */
  | { readonly kind: "moreToe"; readonly sections: readonly string[]; readonly enemySections: readonly string[]; readonly except?: readonly string[] };

/** What a unit must have in its hex for a place to count (62.8, 63.92, 64.73): Game-Turns of stores and water, firings, and fuel for this many CP. */
export interface HoldReadiness {
  readonly storesTurns: number;
  readonly waterTurns: number;
  readonly firings: number;
  readonly fuelCp: number;
  /** Every combat unit of the side in the hex must have it, not just one. */
  readonly everyUnit?: boolean;
}

/** What stands on the map beside the units when the scenario begins. */
export interface StartingWorks {
  /** Hexes of unfinished road, and of railroad in the order it was built, that are finished (24.5, 24.6). */
  readonly roads?: readonly HexId[];
  readonly rails?: readonly HexId[];
  /** Railroad hexes that are destroyed (24.66). */
  readonly railsCut?: readonly HexId[];
  readonly minefields?: readonly { readonly side: Side; readonly hex: HexId; readonly dummy?: boolean; readonly setup?: string }[];
  /** Fortification level by hex. */
  readonly forts?: Readonly<Record<HexId, number>>;
  /** Hexes of `forts` that are placed by a side, and their set-up group (63.75). */
  readonly fortSetup?: Readonly<Record<string, string>>;
  /** Water pipelines, in the Logistics Game (52.2). */
  readonly pipelines?: readonly { readonly side: Side; readonly hex: HexId }[];
  /** Prisoners in camps, each with the unit that guards it (28.2). */
  readonly prisoners?: readonly { readonly captor: Side; readonly hex: HexId; readonly points: number; readonly guard: string }[];
}

/** A place worth points to the side that occupies it at the end (60.82, 64.73). */
export interface VictoryLocation {
  readonly name: string;
  /** Every hex of the place; occupying any one of them counts (Siwa, Tobruk...), or with `all` only all of them together. */
  readonly hexes: readonly HexId[];
  readonly all?: boolean;
  readonly points: { readonly axis: number; readonly commonwealth: number };
}

/**
 * Victory by points (60.82): a place counts for a side that has a combat unit
 * in it able to trace supply; most points wins. A side with no combat unit
 * left that can trace supply loses outright (`wipeout`).
 */
export interface VictoryPoints {
  readonly locations: readonly VictoryLocation[];
  /**
   * The side loses when none of its combat units can trace supply. Checked at
   * the end of the game; with `fromTurn`, also at the end of every Game-Turn
   * from that one on, ending the game at once (64.72).
   */
  readonly wipeout?: { readonly side: Side; readonly name: string; readonly fromTurn?: number; readonly supplyLine?: number };
  /**
   * The side wins at once by occupying every hex listed, with supply, for one
   * full Game-Turn: at the end of two Game-Turns in a row (64.71).
   */
  readonly suddenDeath?: { readonly side: Side; readonly name: string; readonly hexes: readonly HexId[]; readonly supplyLine?: number };
  /**
   * Longest supply line for a place to count, in truck CP to a dump that is
   * itself in supply; the two results above have their own (60.82, 64.71, 64.72).
   */
  readonly supplyLine?: number;
  /**
   * A place counts only for a unit that could still hold it: with `true`, a week
   * of stores and water, three firings of ammunition, fuel for 20 CP (64.73).
   */
  readonly readiness?: boolean | HoldReadiness;
  /** Each side also scores a point for every production chart point it never planned, trucks left out (64.74). */
  readonly unusedReplacements?: boolean;
  /**
   * Levels by the ratio of the larger total to the smaller (64.76): the first
   * whose `upTo` the ratio does not exceed; the last may leave `upTo` out.
   * Equal totals are a draw.
   */
  readonly ratio?: readonly { readonly upTo?: number; readonly name: string }[];
  /** Levels by the difference between the totals instead (62.8, 63.92): the first, from the highest, that it reaches. */
  readonly margin?: readonly { readonly atLeast: number; readonly name: string }[];
  /** Who wins when the totals are equal, if it is not a draw (63.92). */
  readonly tie?: { readonly side: Side; readonly name: string };
  /**
   * Points for battalions the side takes out of the game of its own accord
   * (64.75): `perTurn` for each Game-Turn a unit is gone, at most `maxPerUnit`
   * a unit; `returnPenalty` each time one comes back, after which it may not
   * leave again for `lockTurns` Game-Turns. A unit must start the Stage in one
   * of `hexes` with at least `minShare` of its full TOE.
   */
  readonly voluntaryWithdrawal?: {
    readonly side: Side;
    readonly hexes: readonly HexId[];
    readonly minShare: number;
    readonly perTurn: number;
    readonly maxPerUnit: number;
    readonly returnPenalty: number;
    readonly lockTurns: number;
  };
  readonly name?: string;
}

export interface VictoryLevel {
  readonly side: Side;
  readonly name: string;
  readonly all: readonly VictoryCondition[];
}

/** Game-Turns during which an item may be planned at up to `max` points (20.66, 20.78C). */
export interface ProductionBand {
  readonly from: number;
  /** Last Game-Turn of the band; open-ended when absent. */
  readonly to?: number;
  readonly max: number;
  /** What the maximum counts over: each Game-Turn (the default), each half month, or each month. */
  readonly per?: "turn" | "fortnight" | "month";
}

/** One line of a side's replacement pool or production chart. */
export interface ProductionItem {
  readonly id: string;
  readonly side: Side;
  readonly label: string;
  /** The element type the points become... */
  readonly type?: string;
  /** ...and others of the same kind they may also fill (20.67). */
  readonly fits?: readonly string[];
  /** Or truck points of this kind instead (20.66a). */
  readonly truck?: TruckType;
  /** Points in the pool for the whole game. */
  readonly total: number;
  /** At most this many of the total may be planned up to this Game-Turn. */
  readonly early?: { readonly until: number; readonly number: number };
  /** Points that wait off the map: they reach this hex so many Operations Stages after they are called for (20.66). */
  readonly from?: { readonly hex: HexId; readonly stages: number };
  readonly bands: readonly ProductionBand[];
  /** Axis naval convoy tons each point takes (20.62). */
  readonly tons?: number;
}

/** A dice table for points that arrive at random (20.73): result by roll, for Game-Turns planned in `from`..`to`. */
export interface ProductionRollColumn {
  readonly from: number;
  readonly to: number;
  /** Index 0 is the lowest roll. */
  readonly results: readonly number[];
}

export interface ProductionRules {
  readonly items: readonly ProductionItem[];
  /** Game-Turns from planning to arrival, by side (20.63, 20.78). */
  readonly delay: Partial<Record<Side, number>>;
  /** Points a side gets by dice each Game-Turn instead of choosing them (20.73). */
  readonly rolled?: {
    readonly side: Side;
    /** Two dice: infantry points of this element type. */
    readonly infantry?: { readonly type: string; readonly fits?: readonly string[]; readonly columns: readonly ProductionRollColumn[] };
    /** One die for each kind of truck (20.78A). */
    readonly trucks?: Readonly<Record<TruckType, readonly ProductionRollColumn[]>>;
  };
  /** Points due in a Game-Turn are spread as evenly as possible over its Stages for these sides (20.74); others arrive in the first Stage. */
  readonly spreadStages?: readonly Side[];
}

export interface Scenario {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Warnings for the start screen, shown only to a player of `side`, and with `abstractSupply` only without the Logistics Game. */
  readonly startNotes?: readonly { readonly side?: Side; readonly abstractSupply?: boolean; readonly text: string }[];
  readonly firstTurn: number;
  /** The Operations Stage of the first Game-Turn the scenario starts in (default 1). */
  readonly firstStage?: number;
  readonly lastTurn: number;
  /** The Operations Stage the game ends after in its last Game-Turn (default the last). */
  readonly lastStage?: number;
  /** Roads, forts, minefields, prisoners... already there at the start. */
  readonly start?: StartingWorks;
  /** Game-Turns in which this side holds the initiative without a roll. */
  readonly fixedInitiative?: Readonly<Record<number, Side>>;
  readonly units: readonly UnitSetup[];
  /** Units arriving later, in Game-Turn and Stage order. */
  readonly reinforcements?: readonly Reinforcement[];
  readonly supply: readonly SupplySetup[];
  /** Where each side's new supply arrives, in order of preference. */
  readonly supplySources: Readonly<Record<Side, readonly HexId[]>>;
  /** Hexes a supply line can be traced to, for victory. */
  readonly supplyBases: Readonly<Record<Side, readonly HexId[]>>;
  /** Motorization points available to move supply units, per side. */
  readonly convoyTrucks: Readonly<Record<Side, number>>;
  /** The same with the trucks at the air facilities, when the Air Game is played (47.52). */
  readonly convoyTrucksAir?: Readonly<Record<Side, number>>;
  /** A side's railhead: supply moves along the railroad from its sources to here. */
  readonly railhead?: Partial<Record<Side, HexId>>;
  /** Who controls each objective hex at the start. */
  readonly control: Readonly<Record<HexId, Side>>;
  /** Checked in order at the end; the first that holds decides. */
  readonly victory: readonly VictoryLevel[];
  /** Points instead of (after) the levels; used when no level holds. */
  readonly victoryPoints?: VictoryPoints;
  /** Hexes a side may never enter, by side. */
  readonly forbidden?: Partial<Record<Side, readonly HexId[]>>;
  /** Columns west of which a side may not move (global column). */
  readonly westLimit?: Partial<Record<Side, number>>;
  /** Repair facilities on the map; each serves whoever controls its hex. */
  readonly repairFacilities?: readonly RepairFacility[];
  /** Where each side's units and replacement points train (17.32, 20.43). */
  readonly trainingHexes?: Partial<Record<Side, readonly HexId[]>>;
  /** Replacement points on the reinforcement schedule (20.2). */
  readonly replacementArrivals?: readonly ReplacementArrival[];
  /** Where planned replacement points and trucks arrive, by side; the first free hex is used (20.62, 20.76). */
  readonly productionHexes?: Partial<Record<Side, readonly HexId[]>>;
  /** No planned replacement points arrive before this Game-Turn (60.47). */
  readonly productionFrom?: number;
  /** A second port that small reinforcements may land at while no enemy stands at or west of a hex, its level, and the truck points a unit brings (20.15). */
  readonly diversion?: { readonly side: Side; readonly hex: HexId; readonly eastOf: HexId; readonly level: number; readonly trucks: number };
  /** Game-Turns before the first in which the side would have planned replacements still to come: it plans them at the start (62.47). */
  readonly openingPlans?: { readonly side: Side; readonly turns: readonly number[] };
  /**
   * Replacement points of a side that stay where they land (63.47): only a share of each type, rounded up, goes on to
   * the units at the start of the Stages listed. The first release needs one of these places still in the side's hands;
   * without it there are no others.
   */
  readonly heldReplacements?: {
    readonly side: Side;
    readonly share: number;
    readonly ifHeld: readonly HexId[];
    readonly releases: readonly { readonly turn: number; readonly stage: number }[];
    /** Operations Stages from the release until they reach the map. */
    readonly travelStages?: number;
  };
  /**
   * The boxes west of the map (8.8): the hex they are left from, the road units come back on, and the Stages between
   * them ("map" is the map's edge) for a CPA of 25 or more, 15 or more, or less (8.89).
   */
  readonly offMap?: {
    readonly side: Side;
    readonly edge: HexId;
    readonly road: readonly HexId[];
    readonly boxes: readonly { readonly id: string; readonly name: string }[];
    readonly stages: readonly { readonly between: readonly [string, string]; readonly stages: readonly [number, number, number] }[];
  };
  /** Mandatory withdrawals (20.8), and the hexes units leave from. */
  readonly withdrawals?: readonly Withdrawal[];
  /** Dated changes to single units (4.44B, 4.45c): a headquarters redesignated, a garrison set free, a formation disbanded. */
  readonly unitChanges?: readonly UnitChange[];
  /** Units that start held and are released a few at a time (61.38). */
  readonly holds?: readonly HoldGroup[];
  /** Optional historical shifts of assignment (19.24): the unit may join the formation in these Game-Turns (its month). */
  readonly historicalShifts?: readonly { readonly unitId: string; readonly to: string; readonly fromTurn: number; readonly toTurn: number }[];
  /** Pilots cannot make their own aces here: that rule is for the full campaign, not the shorter scenarios (40.18). */
  readonly noAces?: boolean;
  /** Fortifications a side places at the start, anywhere within `within` hexes of `around` (61.6). */
  readonly startForts?: { readonly side: Side; readonly count: number; readonly level: number; readonly around: HexId; readonly within: number };
  /** What each side may place itself before play; everything else stands where the scenario says. */
  readonly setup?: ScenarioSetup;
  /** When the side went over to the offensive historically; the computer's historical posture attacks then. Not a rule. */
  readonly offensives?: readonly { readonly side: Side; readonly name: string; readonly fromTurn: number; readonly toTurn: number }[];
  /** Anti-aircraft forces that leave play when the Air Game is not used (32.8). */
  readonly abstractAntiAir?: AntiAirRemoval;
  /** Vehicles broken down at the start, waiting for repair: a unit's own (61.38), or a side's loose ones in the workshops (60.41). */
  readonly brokenDown?: readonly { readonly unitId?: string; readonly side?: Side; readonly hex: HexId; readonly type: string; readonly toe: number }[];
  /** The first Operations Stage in which the vehicles of `brokenDown` may be repaired (62.32). */
  readonly startRepairs?: { readonly turn: number; readonly stage: number };
  readonly withdrawalHexes?: Partial<Record<Side, readonly HexId[]>>;
  /** Where each side's prisoners leave the map (28.16). */
  readonly prisonerDeparture?: Partial<Record<Side, readonly HexId[]>>;
  /** Commonwealth warships, their home port, and the first Game-Turn they may sail (60.45). */
  readonly ships?: readonly ShipSetup[];
  readonly fleetPort?: HexId;
  readonly fleetFromTurn?: number;
  /** Ships that may be put at Malta before the first Game-Turn: up to `count` of each group (30.6). */
  readonly maltaStart?: readonly { readonly ships: readonly string[]; readonly count: number }[];
  /** The first Game-Turn the Italian chariots can raid the home port; without it they never do (30.41, 30.45, 62.37). */
  readonly chariotsFromTurn?: number;
  /** Added to the dice for the number and strength of Axis attacks on the fleet in harbor when there is no Air Game (32.72, 32.74). */
  readonly harborAttackBonus?: number;
  /** The wreck that blocks a harbor and still fires at ships and planes: the San Giorgio at Tobruk (30.17, 30.39, 55.25). */
  readonly hulk?: { readonly name: string; readonly side: Side; readonly hex: HexId; readonly gun: number; readonly aa: number };
  /** Set-up for the Logistics Game; the scenario can be played with it only when given. */
  readonly logistics?: LogisticsSetup;
  /** Set-up for the Air Game (59.3, 60.5). */
  readonly air?: AirSetup;
}

export type AirFacilityKind = "airfield" | "strip" | "basin" | "alighting";

/** One type of plane (34.6). Fighters and fighter-bombers need pilots; the rest are "bombers" (41.1). */
export interface AircraftType {
  readonly id: string;
  readonly name: string;
  readonly nation: Nation;
  readonly fighter: boolean;
  readonly range: number;
  /** Parenthesized for bombers: they only fire back (34.13). */
  readonly tacair: number;
  readonly maneuver: number;
  /** Added to the maneuver rating by day, for night fighters that handle worse then (40.92). */
  readonly dayManeuver?: number;
  readonly bomb: number;
  readonly fuel: number;
  readonly flyingBoat?: boolean;
  /** Mission capabilities (34.18): CAP and strafing, scramble, recon, bombing, strafe-and-bomb together. */
  readonly cap?: boolean;
  readonly scramble?: boolean;
  readonly recon?: boolean;
  readonly bombing?: boolean;
  readonly dual?: boolean;
  /** A dive-bomber: no formation bonus, and it fires at one attacker only (45). */
  readonly dive?: boolean;
  /** May strafe but not bomb (Lysander). */
  readonly strafeOnly?: boolean;
  /** Missions it may fly at night (an "N" on the chart, 41.41), and whether it is a night fighter (40.91). */
  readonly night?: readonly ("cap" | "capOffensive" | "scramble" | "bomb")[];
  readonly nightFighter?: boolean;
  /** May scramble only at night (the Blenheim IVF's "0"). */
  readonly scrambleNightOnly?: boolean;
  /** Flies only at night over land (the Albacore's "0", 4.44A). */
  readonly nightOnly?: boolean;
  /** Its cannon pierce armor: may strafe tanks (40.65). */
  readonly armorPiercing?: boolean;
  /** Range on a transfer flight without a load, before it is doubled ("**" on the chart, 37.21). */
  readonly ferry?: number;
  /**
   * Other rows of the chart the plane may be readied as (4.44, 34.12): drop tanks, bombs, a lighter load. Each is an
   * aircraft of its own here, named "type/row", whose `base` is the plane itself.
   */
  readonly loads?: readonly string[];
  readonly base?: string;
  /** Torpedo load, for strikes on convoys (the "T" figure, 41.7). */
  readonly torpedo?: number;
  /** Transport capacity of one plane: infantry TOE points, or tons of supplies (34.15). */
  readonly transport?: { readonly toe: number; readonly tons: number; /** It carries troops only to drop them by parachute ("1P"). */ readonly dropOnly?: boolean };
}

/** Two-dice bands by column: a column applies from its lower bound, a band to rolls up to `upTo`. */
export interface ColumnTable<T> {
  readonly columns: readonly number[];
  readonly rows: readonly (readonly RollBand<T>[])[];
}

export interface AirRules {
  readonly aircraft: Readonly<Record<string, AircraftType>>;
  /** Ready and reserve planes a squadron handles (35.23), by nation and date. */
  readonly squadronCapacity: readonly { readonly nation: Nation; readonly fromTurn?: number; readonly toTurn?: number; readonly ready: number; readonly reserve: number }[];
  /** Squadrons each kind of facility handles at full level (36). */
  readonly facilityLevels: Readonly<Record<AirFacilityKind, number>>;
  /** Aircraft Refit Table by squadron (38.37 B): percent refitted by modified die from 1; the last holds above. */
  readonly refit: { readonly percent: readonly number[]; readonly italian: number; readonly german: number };
  /** Percent of the ready planes at a base that a sandstorm puts out of order (38.37). */
  readonly sandstormPercent: number;
  /** Optional refit plane by plane (38.39): the highest two-dice sum that refits a plane, by nation. */
  readonly refitPerPlane?: Readonly<Record<string, number>>;
  /** Optional aces (40.18): kills for each point of pilot rating. */
  readonly acesKillsPerRating?: number;
  /** Scramble Table (40.4): a die at or under `roll` succeeds within `upTo` hexes. */
  readonly scramble: readonly { readonly upTo: number; readonly roll: number }[];
  /** Air Reconnaissance Table (42.27): units revealed by modified die from 1 (null: all); +1 per `perPlanes` planes. */
  readonly recon: { readonly reveal: readonly (number | null)[]; readonly perPlanes: number };
  /** Maneuver Adjustment Chart (45.4). */
  readonly maneuver: readonly { readonly upTo: number; readonly adjust: number }[];
  /** TacAir Kill Table (45.5): by adjusted difference, the highest two-dice reading that kills; null: never. */
  readonly kill: readonly { readonly upTo: number; readonly max: number | null }[];
  /** Formation bonus for bombers flying together (45.36). */
  readonly formation: readonly { readonly from: number; readonly bonus: number }[];
  /** Anti-aircraft results (46.3): by flak points; planes on other missions destroyed and aborted, planes on fighter missions destroyed. */
  readonly flak: {
    readonly otherDestroyed: ColumnTable<number>;
    readonly otherAborted: ColumnTable<number>;
    readonly fighterDestroyed: ColumnTable<number>;
    /** Flak Adjustment Chart (46.4): columns in favour of the flak by planes on other missions. */
    readonly adjust: readonly { readonly from: number; readonly shift: number }[];
    /** Fighters needed to suppress one light AA point (40.74), and an air facility's own AA point (36.18). */
    readonly suppressPer: number;
    readonly facilityAa: number;
  };
  /** Air Bombardment Table (41.5) by bomb points. */
  /** The torpedo line of the Air Bombardment Table, against ships (41.72). */
  readonly torpedoes?: ColumnTable<number>;
  readonly bombing: {
    readonly units: ColumnTable<number>;
    readonly trucks: ColumnTable<number>;
    readonly dump: ColumnTable<number>;
    readonly facility: ColumnTable<number>;
    readonly fortification: ColumnTable<number>;
    readonly road?: ColumnTable<number>;
    readonly railroad?: ColumnTable<number>;
    /** Actual barrage points at the head of the same columns (12.53). */
    readonly barrageColumns?: readonly number[];
  };
  /** Strafing Table (40.8) by TacAir points. */
  readonly strafing: ColumnTable<number>;
  /** The die that lays a mine in a harbor, by the average bomb load of six planes (41.39). */
  readonly mining?: readonly { readonly upTo: number; readonly roll: number }[];
  /** Strategic missions against Axis naval convoys (41.6, 42.5): the convoy row of the Air Bombardment Table (percent lost), and the table for finding them from the air (highest two-dice reading that finds the convoy, by planes from 1). */
  readonly convoyStrike?: { readonly bombing: ColumnTable<number>; readonly recon: readonly number[]; readonly tonsPerFlak: number };
  /** Building air facilities and rebuilding a level (24.7, Construction Chart): supplies and Operations Stages. */
  readonly works?: Readonly<Record<"airfield" | "strip" | "basin" | "alighting" | "airRepair", { readonly fuel: number; readonly stores: number; readonly stages: number }>>;
  /** Terrain where airfields and strips may be built (24.73); major cities always. */
  readonly fieldTerrain?: readonly string[];
  /** Emergency flight (37.33): rolls on which a fighter, and any other plane, gets away. */
  readonly emergency?: { readonly fighter: readonly number[]; readonly other: readonly number[] };
  /** Plane and Pilot Recovery (45.6): rolls on which a shot-down fighter limps home, its pilot survives, a strafed plane can be repaired. */
  readonly recovery: { readonly fighterHome: readonly number[]; readonly pilotSaved: readonly number[]; readonly strafedRepair: readonly number[] };
}

/** Air facilities and squadrons at the start (59.3, 60.5). */
export interface AirSetup {
  /**
   * Facilities; an off-map base (Malta) has an id that is not a map hex, a
   * starting level, and may keep its planes supplied without dumps (44.16).
   */
  /**
   * Off-map bases may name the side that may use them, the Game-Turn they open
   * (Crete, 43.13), plane types that may not leave them for the map (43.1),
   * and whether their bombers fly without cover (43.24).
   */
  readonly facilities: readonly {
    readonly hex: HexId;
    readonly kind: AirFacilityKind;
    readonly level?: number;
    readonly supplied?: boolean;
    readonly name?: string;
    /** The set-up group of a facility that a side places itself (61.33, 62.33, 63.33). */
    readonly setup?: string;
    readonly side?: Side;
    readonly fromTurn?: number;
    readonly keeps?: readonly string[];
    /** Anti-aircraft points printed in the box, never destroyed (41.85), and the port there (41.83). */
    readonly aa?: number;
    readonly port?: string;
    /** Squadrons fly in here from off the map (34.81): reinforcements may be sent to it. */
    readonly rear?: boolean;
    /** The most of the side's planes that may be based here, as a share (63.46). */
    readonly share?: number;
    /**
     * An off-map base beside the map (36.5): the most squadrons it holds when undamaged. Such a base can be bombed, though
     * never for good, is rebuilt by the Malta table, and lies as far from other bases as the way over the map.
     */
    readonly room?: number;
    /** Malta: the facilities on the island, with the capacity each starts with (44.1); `level` is what they have together. */
    readonly fields?: readonly { readonly id: string; readonly name: string; readonly kind: AirFacilityKind; readonly level: number }[];
    /** Bombers from here get no fighter cover from other bases (43.24). */
    readonly noCover?: boolean;
  }[];
  readonly squadrons: readonly {
    readonly id: string;
    readonly side: Side;
    readonly nation: Nation;
    readonly hex: HexId;
    readonly planes: readonly { readonly type: string; readonly count: number; readonly ready: number }[];
    /** Pilot ratings assigned to the squadron (40.1). */
    readonly pilots?: readonly number[];
  }[];
  /** Planes arriving in the first Operations Stage of a Game-Turn (34.84). */
  /**
   * Air distances from off-map bases (Malta, Italy/Sicily, Crete) to points in
   * Africa (37.4 B, 44.11): a flight from the base goes by the point nearest its
   * target, null where the chart forbids the flight.
   */
  readonly offMapDistances?: Readonly<Record<HexId, readonly { readonly hex: HexId; readonly distance: number | null }[]>>;
  /**
   * Shares of a nation's planes that have to be at some bases (43.11-43.13): of the types named, or of all its bombers.
   * `sends`: they go there by themselves when too few are left.
   */
  readonly basing?: readonly { readonly nation: string; readonly types?: readonly string[]; readonly share: number; readonly bases: readonly HexId[]; readonly name: string; readonly fromTurn?: number; readonly toTurn?: number; readonly sends?: true }[];
  /** Stages at the start of each month in which bombers at these bases may not fly, being busy elsewhere (43.23). */
  readonly idleStages?: Readonly<Record<HexId, number>>;
  /** The first Operations Stage in which the side may make unready planes ready (63.43). */
  readonly refitFrom?: { readonly side: Side; readonly turn: number; readonly stage: number };
  /** `base`: an off-map base the planes must go to (43.1), otherwise the side chooses. */
  readonly reinforcements?: readonly { readonly turn: number; readonly side: Side; readonly nation: Nation; readonly type: string; readonly count: number; readonly base?: HexId }[];
  /**
   * Axis raids on Malta (44.2, 44.4). `uses`: Game-Turns each Availability
   * Level (I-IV) may be used, null for unlimited, 0 for not allowed (44.41).
   * `table[roll - 2][level - 1]`: percentages of the planes based at `from`
   * that may go, actually and from the strategic forces outside play, or
   * null when nothing is available (44.42). `construction[die - 1]`: levels
   * the Commonwealth rebuilds at `malta` each Game-Turn (44.5).
   */
  readonly malta?: {
    readonly malta: HexId;
    readonly from: readonly HexId[];
    readonly uses: readonly (number | null)[];
    readonly table: readonly (readonly ({ readonly actual: number; readonly strategic: number } | null)[])[];
    readonly construction: readonly number[];
    /** The Game-Turn from which the facilities may be built up (60.46, 61.34). */
    readonly buildFrom?: number;
    /** The facility at the harbor, whose ships fire there. */
    readonly harbor?: string;
    /** AA Points on the island at the start, and the most it may hold (44.18). */
    readonly aa?: number;
    readonly aaMax?: number;
    /** AA Points gained for a light and for a heavy AA replacement point diverted to the island, at most one a month (44.18). */
    readonly aaPerLight?: number;
    readonly aaPerHeavy?: number;
  };
  /**
   * Squadron withdrawals (34.85): at the start of the Game-Turn the side
   * removes `count` squadrons of at least `minPlanes` planes able to fly CAP
   * (fighter), bombing (bomber) or reconnaissance (recon), with at least
   * `minBomb` bomb load, or of the `types` listed, where given, together
   * with their pilots.
   */
  readonly withdrawals?: readonly { readonly turn: number; readonly side: Side; readonly kind: "fighter" | "bomber" | "recon"; readonly count: number; readonly minPlanes: number; readonly minBomb?: number; readonly types?: readonly string[] }[];
  /**
   * Pilot arrivals (34.83, 34.86, 34.89): in the first Operations Stage of
   * each listed Game-Turn, two dice give the number of pilots of each rating
   * (`table[roll - 2][rating - 1]`); `fixed` pilots arrive regardless.
   */
  readonly pilotArrivals?: readonly {
    readonly side: Side;
    readonly nation: Nation;
    readonly turns: readonly number[];
    readonly table: readonly (readonly number[])[];
    readonly fixed?: readonly { readonly turn: number; readonly rating: number }[];
  }[];
}

/** Amounts of the four kinds of supply, in points. */
export interface Supplies {
  readonly ammo: number;
  readonly fuel: number;
  readonly stores: number;
  readonly water: number;
}

export type SupplyKind = keyof Supplies;
export type TruckType = keyof Trucks;

/** One Truck Point of a kind (54.2). */
export interface TruckRatings {
  /** CPA when motorizing infantry, towing guns, and in convoy with supplies (53.22). */
  readonly cpa: { readonly infantry: number; readonly guns: number; readonly supplies: number };
  /** Infantry TOE points one Truck Point motorizes. */
  readonly infantry: number;
  /** Supply points of each kind one Truck Point carries. */
  readonly capacity: Supplies;
  readonly fuelCapacity: number;
  /** Fuel Points per 5 CP moved. */
  readonly fuelFactor: number;
}

/** The Logistics Game (48-57). */
export interface LogisticsRules {
  /** What convoys carry when the scenario begins, as shares of their room, unless their owner loads them otherwise (59.45). */
  readonly startLoad?: Partial<Record<SupplyKind, number>>;
  /** Fuel is burnt per this many CP of movement, or part of it (49.13). */
  readonly fuelBlockCp: number;
  /** Ammunition Points per TOE point for each use (50.2). */
  readonly ammo: {
    readonly barrage: number;
    readonly antiArmor: number;
    /** Close assault by armor, guns, machine-gun and heavy-weapon infantry. */
    readonly heavyAssault: number;
    /** Close assault by other infantry. */
    readonly infantryAssault: number;
  };
  /** Stores (51): per TOE point each Game-Turn, for headquarters and engineers, prisoners and guards. */
  readonly stores: {
    readonly perToe: number;
    readonly hqOrEngineer: number;
    /** Prisoner points fed by one Stores Point each Operations Stage. */
    readonly prisonerPoints: number;
    readonly guard: number;
    /** Infantry TOE lost for each two Game-Turns in a row without stores, in percent (51.22). */
    readonly lossPercentPerTwoTurns: number;
  };
  /** Water (52): per infantry unit and per vehicle TOE or Truck Point each Operations Stage. */
  readonly water: {
    readonly infantryUnit: number;
    readonly vehicleToe: number;
    /** Water needs are multiplied by this in hot weather (29.35). */
    readonly hotFactor: number;
    /** Extra water an Italian battalion needs with its stores (52.6). */
    readonly pasta: number;
    /** Cohesion at or below which an Italian battalion without its pasta water falls apart (52.6). */
    readonly pastaCohesion: number;
    /** Water Availability Table (52.7), by one die: points drawn from a town and from a bir. */
    readonly town: readonly number[];
    readonly bir: readonly number[];
    /** Rolls of the first die after which a second die is rolled for depletion, and the depleting roll. */
    readonly townDepleteRolls: readonly number[];
    readonly birDepleteRolls: readonly number[];
    readonly depleteRoll: number;
    readonly drawCp: number;
  };
  /** Percent of fuel and water on the map lost each Game-Turn, and again in hot weather (49.3, 29.34). */
  readonly evaporation: {
    readonly percent: number;
    readonly hotPercent: number;
    /** A different rate for one side over some Game-Turns. */
    readonly special?: readonly { readonly side: Side; readonly fromTurn: number; readonly toTurn: number; readonly percent: number }[];
  };
  /** Most supply a dump holds (54.12); major cities hold any amount. */
  readonly dumpCapacity: { readonly village: Supplies; readonly other: Supplies; /** In a hex without a dump; when absent, a dump appears wherever supplies are put down. */ readonly none?: Supplies };
  /** Share of captured ammunition (rounded up) and stores (rounded down) the captor can use (50.16, 51.16). */
  readonly captureShare: { readonly ammo: number; readonly stores: number };
  readonly trucks: Readonly<Record<TruckType, TruckRatings>>;
  /** CP to load or unload a truck (6.3). */
  readonly loadCp: number;
  /** Engineering work in the Logistics Game (52, 54.14, 55.2); without it none of it is possible. */
  readonly works?: {
    /** Stores a hex of water pipeline costs (52.24). */
    readonly pipelineStores: number;
    /** Ammunition and stores to block a harbor one level, and to clear one level (55.22, 55.26). */
    readonly blockHarbor: { readonly ammo: number; readonly stores: number };
    readonly clearHarbor: { readonly ammo: number; readonly stores: number };
    /** Poisoning a well: CP and the rolls that succeed; sweetening likewise (52.16, 52.17). */
    readonly poisonCp: number;
    readonly poisonRolls: readonly number[];
    readonly sweetenCp: number;
    readonly sweetenRolls: readonly number[];
    /** CP each unit pays to siphon fuel (49.17). */
    readonly siphonCp: number;
    /** Supply Dump Demolition Table (54.17): percent destroyed, by modified roll from `fromRoll`; the last entry holds for any higher roll. */
    readonly demolition: { readonly fromRoll: number; readonly percent: readonly number[] };
  };
  /** Breakdown table columns shifted for trucks, negative to the left (54.2). */
  readonly truckBreakdownShift?: number;
  /** Under abstract air rules (58): share of fuel the Axis loses on unloading at a port, and truck losses by Game-Turn in percent. */
  readonly abstractAir?: {
    readonly axisPortFuelLoss: number;
    /** Percent of arriving truck points that go to the air forces instead, rounded up (58.43). */
    readonly truckArrivalLoss?: number;
    readonly truckLosses: readonly { readonly turn: number; readonly commonwealth: number; readonly axis: number }[];
    /** Air Bombardment table (41.5), Axis Naval Convoy row: percent of the shipping lost, by bomb-point column. */
    readonly convoyBombing?: readonly (readonly RollBand<number>[])[];
  };
  /** Axis naval convoys (56): the convoy level of each Game-Turn and the tons each level gives (56.4, 56.5). */
  readonly naval?: {
    readonly levelByTurn: Readonly<Record<number, string>>;
    readonly capacity: Readonly<Record<string, { readonly fixed: number; readonly perPip: number }>>;
    /** Tonnage is rounded up to a multiple of this. */
    readonly roundTo: number;
  };
  /** The Commonwealth railroad (54.3): tons it carries each Operations Stage; the first Stage of each month it carries only water. */
  readonly railTons?: number;
  /** Game-Turns that begin a month, for the Stage the railroad hauls its own water (54.34). */
  readonly monthStarts?: readonly number[];
  /** Tons per point of each kind of supply (54.5). */
  readonly tons: Supplies;
}

/** A supply dump at the start (59.5). */
export interface DumpSetup {
  readonly side: Side;
  readonly hex: HexId;
  readonly ammo?: number;
  readonly fuel?: number;
  readonly stores?: number;
  readonly water?: number;
  readonly dummy?: boolean;
  /** Only with the Air Game (true) or only without it (false), e.g. the supplies for the air facilities (61.36, 61.71). */
  readonly air?: boolean;
  /** The set-up group whose area the owner may place it in. */
  readonly setup?: string;
}

/** Second- and third-line trucks at the start (59.44). */
export interface ConvoySetup {
  readonly side: Side;
  readonly hex: HexId;
  readonly trucks: Trucks;
  /** Only with the Air Game (true) or only without it (false) (61.71). */
  readonly air?: boolean;
  /** The set-up group whose area the owner may place it in. */
  readonly setup?: string;
}

export interface LogisticsSetup {
  readonly dumps: readonly DumpSetup[];
  readonly convoys: readonly ConvoySetup[];
  /** Hexes holding any amount of every kind of supply for a side (57). */
  readonly unlimited?: Partial<Record<Side, readonly HexId[]>>;
  /** Ports on the map (55.3). */
  readonly ports?: readonly PortSetup[];
  /** Axis naval convoy lanes open in this scenario (56.1, 60.37). */
  readonly lanes?: readonly LaneSetup[];
  /** A side's rear beyond the edge of the map, and how its supplies reach the map. */
  readonly rear?: RearSetup;
  /** Commonwealth coastal shipping (48, V.C.7): from this port to the others, limited only by port capacity. */
  readonly shippingFrom?: Partial<Record<Side, HexId>>;
}

export interface PortSetup {
  readonly hex: HexId;
  readonly name: string;
  /** Efficiency Level and tons a Stage at that level (55.3). */
  readonly efficiency: number;
  readonly tons: number;
  /** Levels lost to ships scuttled in the harbor at the start (55.25). */
  readonly blocked?: number;
  /** The harbor cannot be blocked (55.21). */
  readonly noBlock?: boolean;
  /** Costs that differ from the usual for this harbor, and engineer units needed to clear it (55.23, 55.26). */
  readonly blockCost?: { readonly ammo: number; readonly stores: number };
  readonly clearCost?: { readonly ammo: number; readonly stores: number };
  readonly clearEngineers?: number;
  /** Stacking Points of troops it takes in and sends out a Stage; "one": a single unit of no Stacking Points; absent: none (55.3). */
  readonly people?: { readonly in?: number | "one"; readonly out?: number };
  /** The share of its tons that troops going through it take for the Stage (30.57). */
  readonly troopShare?: number;
}

/** Rail movement and transport by sea (8.7, 30.5, 32.3, 54.3, 54.4, 56.3). */
export interface TravelRules {
  /** Stacking Points, or Land Game supply units, by rail in one direction a Stage (8.75, 32.34). */
  readonly railStack: number;
  readonly railSupplyUnits: number;
  /** What things weigh in Stacking Points, each point or unit (54.5). */
  readonly weights: { readonly truck: number; readonly replacement: number; readonly squadron: number; readonly zeroUnit: number };
  /** The other side's use of the railroad (54.4): hexes it must hold in a row, what rolling stock costs and carries, and tons that stand for one Stacking Point. */
  readonly borrowed: { readonly hexes: number; readonly stores: number; readonly fuel: number; readonly tons: number; readonly tonsPerPoint: number };
  /** Share of its Efficiency Level a port needs to handle troops (30.58). */
  readonly seaLevelShare: number;
  /** Ports between which the Commonwealth ships supply units (32.36). */
  readonly supplyPorts: readonly HexId[];
  /** Axis coastal ships in the Land Game: supply units a Stage, and how far (32.35, 56.31). */
  readonly coasterSupplyUnits: number;
  readonly coasterRange: number;
  /** A coastal ship's CP a Stage, and what loading or unloading costs (56.31, 56.34). */
  readonly coaster: { readonly cpa: number; readonly loadCp: number };
  /** Supply units by air (32.37). */
  readonly airlift: { readonly fuel: number; readonly enemyWithin: number };
}

/** A naval convoy lane: where it lands, from when, and how it is bombed under abstract air rules (32.66). */
export interface LaneSetup {
  readonly id: number;
  readonly name: string;
  /** Bizerta: closed until the Axis throws a 12 with two dice at the start of a Game-Turn (55.17). */
  readonly byDice?: boolean;
  /** A port hex on the map, or a station of the rear. */
  readonly port: string;
  readonly fromTurn?: number;
  /** Air distances for strategic missions (56.18): a plane flies to `hex`, then `extra` hexes to the rally point, then `distance` to the lane. */
  readonly rally?: readonly { readonly name: string; readonly hex: HexId; readonly extra: number; readonly distance: number }[];
  /** Distances from off-map bases (Malta) straight to the lane (56.18). */
  readonly bases?: Readonly<Record<string, number>>;
  /**
   * Simple Axis Naval Convoy Bombing Chart: in order, the column (global) of each
   * row's location; the row used is the last whose column a qualifying
   * Commonwealth division has reached, and row i uses bomb-point column i + 1.
   */
  readonly bombing: readonly number[];
}

/**
 * Supply stations off the map (the Axis rear where the map ends west of Tobruk), with
 * their stocks, and the trucks and coastal ships that carry it to `hex` on
 * the map: Operations Stages each way by truck and by ship (8.89, 56.26, 37.42).
 */
export interface RearSetup {
  readonly side: Side;
  readonly hex: HexId;
  readonly stations: readonly {
    readonly id: string;
    readonly name: string;
    readonly stock: Supplies;
    readonly truckStages: number;
    /** Land Game: Stages a supply unit needs, when its CPA makes it slower than the trucks. */
    readonly supplyStages?: number;
    readonly shipStages: number;
    /** Bizerta, closed at first. */
    readonly opensLate?: boolean;
    readonly port?: { readonly efficiency: number; readonly tons: number };
  }[];
  readonly trucks: Trucks;
  /** Tons each coastal ship carries (56.31). */
  readonly ships: readonly number[];
  /** The port where the ships unload, when it is not `hex` (where the trucks come onto the map). */
  readonly shipHex?: HexId;
}

export interface ReplacementArrival {
  readonly turn: number;
  readonly stage: number;
  readonly side: Side;
  /** Element type of the points. */
  readonly type: string;
  readonly toe: number;
  /** Placed here, or the first of these that is not in enemy hands. */
  readonly hexes: readonly HexId[];
}

/**
 * Units that may not move until released (61.38): from the Stage `from`, the
 * side may release `perStage` battalions a Stage, unused releases carrying
 * over; a counter costs as many as the battalions in it unless `cost` says
 * otherwise. A tank battalion with `tankShare` needs that share of its tanks
 * fit first.
 */
/** What the abstract air rules take out of play (32.8). */
export interface AntiAirRemoval {
  /** Whole units removed, wherever they are and when they would arrive. */
  readonly units: readonly string[];
  /** Strength points of these element types removed: for one side only, and only in the listed units, when given. */
  readonly elements: readonly { readonly type: string; readonly side?: Side; readonly units?: readonly string[] }[];
}

export interface HoldGroup {
  readonly id: string;
  readonly side: Side;
  readonly name: string;
  readonly units: readonly string[];
  readonly from: { readonly turn: number; readonly stage: number };
  readonly perStage: number;
  readonly tankShare?: number;
  readonly cost?: Readonly<Record<string, number>>;
}

export interface UnitChange {
  readonly turn: number;
  readonly stage: number;
  readonly unitId: string;
  readonly name?: string;
  readonly short?: string;
  /** The garrison may move from now on. */
  readonly free?: boolean;
  readonly attachLimit?: AttachmentLimit;
  /** The counter goes; the units in it are on their own in its hex. */
  readonly disband?: boolean;
}

export interface Withdrawal {
  readonly turn: number;
  readonly stage: number;
  readonly side: Side;
  /** These units. */
  readonly units?: readonly string[];
  /** Any units of this kind, besides those named: a formation, or size and main weapon; `prefer` go first when nobody chooses. */
  readonly any?: { readonly formation?: FormationType; readonly size?: UnitSize; readonly kind?: string; readonly count: number; readonly prefer?: readonly string[] };
  /** Transport they take along (4.43a): truck value, or motorization points without the Logistics Game. */
  readonly transport?: { readonly value: number; readonly points: number };
}

/** A Commonwealth warship (30.1): gun rating as actual barrage points, AA rating for the Air Game. */
export interface ShipSetup {
  readonly id: string;
  readonly name: string;
  readonly kind: "BB" | "CA" | "CL" | "CLAA" | "DD";
  readonly gun: number;
  readonly aa: number;
  /** Starts in the home port, or at Malta (off the map). */
  readonly at: "port" | "malta";
  /** Joins the fleet in that Stage instead of at the start (30.6). */
  readonly arrives?: { readonly turn: number; readonly stage: number };
}

/** The Mediterranean Fleet (30). */
export interface FleetRules {
  /** Ships with at least this gun rating may also fire into an adjacent hex, at this share of strength (30.21, 30.22). */
  readonly reachGun: number;
  readonly reachShare: number;
  /** Stages in port for each Stage at sea, most Stages at sea in a row, and Stages in port after bombarding (30.16, 30.25). */
  readonly portPerSeaStage: number;
  readonly maxSeaStages: number;
  readonly portAfterBombard: number;
  /** Most ships at Malta at a time (30.18). */
  readonly maltaMax?: number;
  /** Stages in a row in the home port that repair one point of the gun rating (30.37). */
  readonly repairStages?: number;
  /** Guns with at least this vulnerability can fire at ships in their hex, besides emplaced ones (30.35). */
  readonly shoreVulnerability?: number;
  /** The chariot raid (30.4): Stages planned ahead, and dice of damage by the first die. */
  readonly chariots?: { readonly planStages: number; readonly dice: readonly number[] };
  /** Ships go no farther west than this column of this map section (30.15). */
  readonly west?: { readonly section: string; readonly column: number };
}

/** Rommel (31). */
export interface RommelRules {
  /** Element type of the Rommel counter. */
  readonly type: string;
  /** CPA added to units Rommel stays with for a whole Stage, and morale added to units he fights beside. */
  readonly cpaBonus: number;
  readonly moraleBonus: number;
  /** Two-dice total at the start of a Game-Turn that sends him to Germany for that Game-Turn. */
  readonly germanyRoll: number;
  /** The Raid on Rommel by a Commonwealth desert raider (27.6). */
  readonly raid?: {
    readonly cp: number;
    /** Raids allowed in a scenario, and in the Campaign Game (27.64). */
    readonly maxPerScenario: number;
    /** Raid on Rommel Table (27.54) by two-dice total, from 2. */
    readonly results: readonly ("none" | "raiderLost" | "tempRating" | "permRating")[];
    /** The Axis Initiative Rating after a hit, and for how many Game-Turns when temporary. */
    readonly rating: number;
    readonly tempTurns: number;
  };
}

/** Initiative ratings by situation (7.2); replaces the fixed ratings when given. */
export interface InitiativeChart {
  readonly commonwealth: readonly { readonly fromTurn: number; readonly toTurn: number; readonly rating: number }[];
  readonly axis: { readonly rommel: number; readonly germans: number; readonly none: number };
}

/** Desert raiders (27). */
export interface RaiderRules {
  /** Element type of a raider counter (no combat ratings). */
  readonly raiderType: string;
  /** Most raiders in play per side, and the nations whose recce may form them (27.11, 27.2). */
  readonly maxPerSide: Readonly<Record<Side, number>>;
  readonly nations: Readonly<Record<Side, readonly Nation[]>>;
  /** Game-Turns before a lost raider can be formed again (27.16). */
  readonly reformTurns: number;
  /** A die roll that spots a raider (27.43). */
  readonly spotRolls: readonly number[];
  /** CP an enemy unit spends to look for a raider in its hex (27.44). */
  readonly spotCp: number;
  /** CP a raid costs (27.55). */
  readonly raidCp: number;
  /** Supplies a raider draws once a Game-Turn (27.35). */
  readonly supply: { readonly ammo: number; readonly fuel: number };
  /** Raid on an unguarded dump: these rolls destroy this share of its supplies; these rolls eliminate the raider if the dump was guarded (27.91). */
  readonly dumpHits: readonly number[];
  readonly dumpLossPercent: number;
  readonly guardedDumpRaiderLost: readonly number[];
  /** Raids of the Logistics and Air Games: rolls that hit a pipeline, an airfield, planes on the ground and a truck convoy (27.52-27.58, 27.91). */
  readonly pipelineHits?: readonly number[];
  readonly airfieldHits?: readonly number[];
  readonly planeHits?: readonly number[];
  readonly planeLossPercent?: number;
  readonly planeRaiderLost?: readonly number[];
  readonly convoyHits?: readonly number[];
  /** Lying in wait for convoys that drive past (27.59): how near in CP they have to come, what it costs both, and what the raider may spend on getting away. */
  readonly ambush?: { readonly reach: number; readonly cp: number; readonly awayCp: number };
  /** Without water in a Game-Turn a raider is lost (27.35). */
  readonly needsWater?: boolean;
  /** What a raider may spend on slipping out of the way of a unit that comes into its hex (27.36). */
  readonly slipCp?: number;
}

/** Commandos: landings from warships, raids on planes, trips with the long-range raiders (27.7, 27.8). */
export interface CommandoRules {
  /** CP for every so many hexes the ship sails, or part of them (27.73, 27.83). */
  readonly sea: { readonly cp: number; readonly hexes: number };
  /** CP a jump costs them (27.83). */
  readonly jumpCp: number;
  /** Stages they live on what they carry, with the one they land in (27.74, 27.84). */
  readonly freeStages: number;
  readonly units: Readonly<Record<string, {
    /** Stages in the home port before a landing (27.73). */
    readonly wait?: number;
    /** The ground it lands on costs nothing extra: only for the battalion does the book count it (27.73, 27.83). */
    readonly freeGround?: boolean;
    /** May go back aboard the ship that waits (27.77). */
    readonly reembark?: boolean;
    /** Raids on planes (27.86, 27.87, 27.93): percent destroyed by die, CP, and Stages between two of them, one a month. */
    readonly raid?: { readonly cp: number; readonly percent: readonly number[]; readonly restStages: number };
    /** Its CPA with the long-range raiders (27.88). */
    readonly escortCpa?: number;
  }>>;
}

/** Prisoners and their guards (28). */
export interface PrisonerRules {
  /** Element type of a guard point (28.22). */
  readonly guardType: string;
  /** Guard points a standing camp needs, and guard points per prisoner point on the march (28.17). */
  readonly campGuards: number;
  readonly marchGuardsPerPrisoner: number;
  /** CP prisoners and escapees move in the Truck Convoy Movement Phase (28.13). */
  readonly cpa: number;
  readonly maxPerHex: number;
  /** Escapees this close (in CP) to a friendly unit get home (28.24)... */
  readonly homeRange: number;
  /** ...and return this many Operations Stages later as replacement points of this type. */
  readonly returnStages: number;
  readonly returnType: Readonly<Record<Side, string>>;
}

/** Construction of minefields and fortifications (24), and their effects (25, 26). */
export interface ConstructionRules {
  /** Operations Stages to lay a minefield (24.32) and to build one fortification level (24.42). */
  readonly minefieldStages: number;
  /** CP a unit spends to set up a dummy supply dump (24.9). */
  readonly dummyDumpCp?: number;
  /** What a unit spends to build a supply dump (24.9). */
  readonly dump?: { readonly cp: number; readonly stores: number };
  readonly fortStages: number;
  /** TOE the infantry battalion helping to build a fortification must have (24.42). */
  readonly fortInfantryMinToe: number;
  /** Highest level that can be built outside a major city (25.13). */
  readonly maxBuiltFortLevel: number;
  /** Terrain where minefields may be laid (24.35); fortifications may not be built on `noFortTerrain` (24.44). */
  readonly minefieldTerrain: readonly string[];
  readonly noFortTerrain: readonly string[];
  /** Extra CP to enter a minefield (6.3); null means the unit's CPA. */
  readonly minefieldCost: {
    readonly friendly: { readonly withEngineer: number; readonly foot: number; readonly vehicle: number };
    readonly enemy: { readonly footWithEngineer: number; readonly vehicleWithEngineer: number; readonly foot: number; readonly vehicle: number | null };
  };
  /** One die per vehicle battalion entering an enemy minefield without engineers: these rolls cost a point (26.25). */
  readonly mineLossRolls: readonly number[];
  /** Column shift for the defender when the fight is in its own minefield (26.26). */
  readonly minefieldShift: number;
  /** Column shift for attackers with engineers against a built fortification (23.24). */
  readonly engineerFortShift: number;
  /** What the work costs in the Logistics Game, paid when it starts (16.42, 24.33, 24.34, 24.43). */
  readonly supplies?: Readonly<Partial<Record<"minefield" | "dummyMinefield" | "fortification" | "dummyTanks", { readonly stores: number; readonly ammo: number }>>>;
  /** Roads, railroads and repair facilities (24.5, 24.6, 24.8); supplies only in the Logistics Game. */
  readonly sites?: {
    /** Stores a hex of road takes, TOE an infantry battalion needs to build, and hexes an engineer battalion builds together (24.53, 24.54). */
    readonly road: { readonly stores: number; readonly infantryToe: number; readonly together: number; /** Units that work on nothing else (23.13). */ readonly only?: readonly string[] };
    /** The railroad companies and the side whose trains run (24.61), stores for a hex, Stages for one company alone, hexes mended together, and TOE for infantry that destroys track. */
    readonly rail: { readonly side: Side; readonly builders: readonly string[]; readonly stores: number; readonly stagesAlone: number; readonly repairHexes: number; readonly cutInfantryToe: number };
    readonly facility: {
      readonly most: number;
      readonly buildStages: number;
      readonly build: { readonly stores: number; readonly fuel: number };
      readonly rebuild: { readonly stores: number; readonly fuel: number };
      /** What a dismantled facility gives back (24.86). */
      readonly salvage: { readonly stores: number; readonly fuel: number };
    };
  };
  /** Water a construction site needs each Stage of hot weather, in the Logistics Game (24.21). */
  readonly hotWater?: number;
}

/** One line of the Replacement Point Conversion Chart (20.3). */
export interface RefillCost {
  /** Infantry, or reconnaissance and armored car points... */
  readonly by: "infantry" | "recce";
  readonly points: number;
  /** ...and a gun point of any kind with them (heavy weapons). */
  readonly gun?: boolean;
  /** Stages the points must have spent with the unit in the home port first (27.76, 27.89). */
  readonly drill?: number;
  /** Cheaper for a company of its own. */
  readonly company?: number;
  /** Units for which the points are different. */
  readonly except?: Readonly<Record<string, number>>;
}

/** Training (17.3) and the training of replacement points (20.43). */
export interface TrainingRules {
  /** Operations Stages of training for one point of morale. */
  readonly stagesPerMoralePoint: number;
  /** An instruction battalion must have at least this share of its TOE. */
  readonly instructorMinShare: number;
  /** Operations Stages replacement points train, by element kind; kinds not listed need none. */
  readonly replacementStages: Readonly<Partial<Record<ElementKind, number>>>;
  /** Share of full TOE a unit must have to be withdrawn (20.82). */
  readonly withdrawalMinShare: number;
  /** Replacement points absorbed per CP the unit spends (19.68). */
  readonly absorbPerCp: number;
  /** What one strength point of an element type costs in replacement points, where it is not one of its own kind (20.3). */
  readonly costs?: Readonly<Record<string, RefillCost>>;
  /** Units of these types come back this many Operations Stages after they were lost, for nothing (20.3f). */
  readonly returns?: { readonly types: readonly string[]; readonly stages: number };
}

export interface GameContent {
  readonly id: string;
  /** Shown in the UI so it is clear whether demo or scenario data is in use. */
  readonly source: "demo" | "local";
  readonly map: MapData;
  readonly terrain: Readonly<Record<string, TerrainType>>;
  readonly hexsideTypes: Readonly<Record<string, HexsideType>>;
  readonly elementTypes: Readonly<Record<string, ElementType>>;
  readonly rules: RuleNumbers;
  readonly scenario: Scenario;
}
