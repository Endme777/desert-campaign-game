/**
 * INVENTED DEMO NUMBERS. Everything in this file is made up so that the
 * engine runs out of the box and the tests have something to work with.
 * None of it is taken from another game. Real values are loaded from a
 * data folder, packages/content/data.
 */
import type {
  AirRules,
  AntiArmorTable,
  ColumnTable,
  BarrageColumn,
  CloseAssaultColumn,
  ElementType,
  HexsideType,
  RollBand,
  RuleNumbers,
  TerrainType,
  WeatherKind,
} from "./content.js";

/** All two-digit readings of two dice, larger die first, in increasing order. */
const READINGS: number[] = [];
for (let hi = 1; hi <= 6; hi++) for (let lo = 1; lo <= hi; lo++) READINGS.push(hi * 10 + lo);
READINGS.sort((a, b) => a - b);

/** Bands so that roughly `shares[i]` of readings give `results[i]`. */
function bands<T>(results: readonly T[], shares: readonly number[]): RollBand<T>[] {
  const out: RollBand<T>[] = [];
  let used = 0;
  for (let i = 0; i < results.length; i++) {
    used += Math.round((shares[i] ?? 0) * READINGS.length);
    if (used <= 0) continue;
    const upTo = READINGS[Math.min(READINGS.length - 1, used - 1)]!;
    if (out.length > 0 && out[out.length - 1]!.upTo >= upTo) continue;
    out.push({ upTo, result: results[i]! });
  }
  return out;
}

function closeAssaultColumns(): CloseAssaultColumn[] {
  const cols: CloseAssaultColumn[] = [];
  for (let from = -12; from <= 18; from += 3) {
    const t = (from + 12) / 30; // 0 (worst for the attacker) .. 1 (best)
    const attShare = 0.9 - 0.6 * t;
    const defShare = 0.3 + 0.6 * t;
    cols.push({
      from,
      attackerLoss: bands([40, 25, 15, 5], [attShare * 0.1, attShare * 0.2, attShare * 0.3, attShare * 0.4]),
      defenderLoss: bands([40, 25, 15, 5], [defShare * 0.1, defShare * 0.2, defShare * 0.3, defShare * 0.4]),
      attackerCaptured: t < 0.3 ? [2] : [],
      attackerEngaged: t > 0.2 && t < 0.8 ? [6, 7, 8] : [],
      defenderCaptured: t > 0.6 ? [12] : [],
      defenderRetreat: t > 0.4 ? [[5, 9], t > 0.7 ? [11] : [], t > 0.9 ? [12] : []] : [[], [], []],
    });
  }
  return cols;
}

function antiArmorTable(): AntiArmorTable {
  const rows = [11, 21, 31, 41, 51, 61];
  const damage = rows.map((_, r) => Array.from({ length: 18 }, (_, c) => Math.floor((c * (r + 2)) / 5)));
  return { rows, weakBelow: 5, damage };
}

function barrageColumns(): BarrageColumn[] {
  const out: BarrageColumn[] = [];
  for (let i = 0; i < 6; i++) {
    const hit = 0.1 + i * 0.1;
    out.push({
      from: 1 + i * 3,
      results: {
        infantry: bands(["none", "pinned", 1, 2], [1 - hit, hit * 0.5, hit * 0.3, hit * 0.2]),
        armor: bands(["none", "pinned", 1], [1 - hit, hit * 0.7, hit * 0.3]),
        gun: bands(["none", 1, 2], [1 - hit, hit * 0.7, hit * 0.3]),
      },
    });
  }
  return out;
}

function moraleTable(): Record<string, RollBand<number | "S">[]> {
  const out: Record<string, RollBand<number | "S">[]> = {};
  for (let c = -20; c <= 10; c++) {
    if (c <= -15) out[String(c)] = bands<number | "S">([-2, "S"], [0.6, 0.4]);
    else if (c < 0) out[String(c)] = bands<number | "S">([0, -1, -2], [0.5, 0.3, 0.2]);
    else out[String(c)] = bands<number | "S">([1, 0], [0.3, 0.7]);
  }
  return out;
}

/** Columns of two-dice bands from rows of results: rows[r][c] is the highest reading giving result r in column c (0 = never). */
function columnTable(columns: number[], rows: number[][], results: number[]): ColumnTable<number> {
  return {
    columns,
    rows: columns.map((_, c) => rows.map((row, r) => ({ upTo: row[c]!, result: results[r]! })).filter((b) => b.upTo > 0)),
  };
}

function demoAir(): AirRules {
  const cols = [1, 10, 20, 40, 80];
  return {
    aircraft: {
      "demo-fighter": { id: "demo-fighter", name: "Demo fighter", nation: "italian", fighter: true, range: 30, tacair: 3, maneuver: 25, bomb: 0, fuel: 1, cap: true, scramble: true },
      "demo-bomber": { id: "demo-bomber", name: "Demo bomber", nation: "italian", fighter: false, range: 60, tacair: 2, maneuver: 15, bomb: 8, fuel: 2, bombing: true, night: ["bomb"] },
      "demo-scout": { id: "demo-scout", name: "Demo scout", nation: "commonwealth", fighter: false, range: 40, tacair: 1, maneuver: 18, bomb: 0, fuel: 1, recon: true, transport: { toe: 1, tons: 8 } },
      "demo-interceptor": { id: "demo-interceptor", name: "Demo interceptor", nation: "commonwealth", fighter: true, range: 35, tacair: 4, maneuver: 30, bomb: 0, fuel: 1, cap: true, scramble: true },
    },
    squadronCapacity: [
      { nation: "italian", ready: 8, reserve: 2 },
      { nation: "commonwealth", ready: 10, reserve: 3 },
    ],
    facilityLevels: { airfield: 4, strip: 1, basin: 2, alighting: 1 },
    refit: { percent: [100, 75, 60, 50, 40, 30], italian: 1, german: 0 },
    sandstormPercent: 25,
    scramble: [
      { upTo: 3, roll: 5 },
      { upTo: 8, roll: 3 },
      { upTo: 12, roll: 1 },
    ],
    recon: { reveal: [0, 1, 1, 2, 3, 4, null], perPlanes: 3 },
    maneuver: [
      { upTo: 0, adjust: 0 },
      { upTo: 5, adjust: 1 },
      { upTo: 12, adjust: 2 },
      { upTo: 99, adjust: 3 },
    ],
    kill: [
      { upTo: -10, max: null },
      { upTo: -3, max: 12 },
      { upTo: 0, max: 15 },
      { upTo: 3, max: 25 },
      { upTo: 6, max: 35 },
      { upTo: 99, max: 50 },
    ],
    formation: [
      { from: 5, bonus: 1 },
      { from: 15, bonus: 2 },
    ],
    flak: {
      otherDestroyed: columnTable(cols, [[50, 40, 30, 20, 11], [66, 62, 55, 45, 35], [0, 66, 66, 62, 55], [0, 0, 0, 66, 66]], [0, 1, 2, 3]),
      otherAborted: columnTable(cols, [[50, 40, 30, 20, 11], [66, 66, 60, 50, 40], [0, 0, 66, 66, 66]], [0, 1, 2]),
      fighterDestroyed: columnTable(cols, [[60, 50, 40, 30, 20], [66, 66, 66, 60, 50], [0, 0, 0, 66, 66]], [0, 1, 2]),
      adjust: [{ from: 20, shift: 1 }],
      suppressPer: 2,
      facilityAa: 1,
    },
    bombing: {
      units: columnTable([1, 15, 30, 60, 100], [[55, 45, 30, 20, 11], [66, 62, 55, 45, 30], [0, 66, 66, 62, 55], [0, 0, 0, 66, 66]], [0, 1, 2, 3]),
      trucks: columnTable([1, 15, 30, 60, 100], [[55, 45, 30, 20, 11], [66, 62, 55, 45, 30], [0, 66, 66, 62, 55], [0, 0, 0, 66, 66]], [0, 1, 2, 3]),
      dump: columnTable([1, 15, 30, 60, 100], [[55, 45, 30, 20, 11], [66, 62, 55, 45, 30], [0, 66, 66, 66, 66]], [0, 10, 20]),
      facility: columnTable([1, 15, 30, 60, 100], [[60, 50, 40, 30, 20], [66, 66, 62, 55, 45], [0, 0, 66, 66, 66]], [0, 1, 2]),
      fortification: columnTable([1, 15, 30, 60, 100], [[64, 60, 55, 45, 35], [66, 66, 66, 66, 66]], [0, 1]),
      road: columnTable([1, 15, 30, 60, 100], [[62, 55, 45, 30, 11], [66, 66, 66, 66, 66]], [0, 1]),
      railroad: columnTable([1, 15, 30, 60, 100], [[62, 50, 40, 20, 0], [66, 66, 66, 66, 66]], [0, 1]),
      barrageColumns: [1, 3, 6, 10, 15],
    },
    strafing: columnTable([1, 8, 16, 30], [[60, 50, 40, 30], [66, 64, 60, 55], [0, 66, 66, 66]], [0, 1, 2]),
    recovery: { fighterHome: [1], pilotSaved: [2, 3], strafedRepair: [1, 2] },
    emergency: { fighter: [1, 2, 3, 4], other: [1, 2] },
    works: {
      airfield: { fuel: 40, stores: 80, stages: 2 },
      strip: { fuel: 8, stores: 16, stages: 1 },
      basin: { fuel: 20, stores: 40, stages: 2 },
      alighting: { fuel: 8, stores: 8, stages: 1 },
      airRepair: { fuel: 8, stores: 16, stages: 1 },
    },
    fieldTerrain: ["clear", "rough"],
    convoyStrike: {
      bombing: columnTable([1, 15, 30, 60, 100], [[55, 45, 30, 20, 11], [66, 62, 55, 45, 30], [0, 66, 66, 66, 66]], [0, 10, 20]),
      recon: [22, 33, 44, 55, 66],
      tonsPerFlak: 1000,
    },
  };
}

export const DEMO_RULES: RuleNumbers = {
  stagesPerTurn: 3,
  weather: {
    seasons: [
      { from: 1, to: 10, season: "summer" },
      { from: 11, to: 20, season: "winter" },
    ],
    table: {
      spring: bands<WeatherKind>(["normal", "hot", "sandstorm", "rainstorm"], [0.6, 0.2, 0.1, 0.1]),
      summer: bands<WeatherKind>(["normal", "hot", "sandstorm"], [0.5, 0.35, 0.15]),
      fall: bands<WeatherKind>(["normal", "hot", "sandstorm", "rainstorm"], [0.6, 0.2, 0.1, 0.1]),
      winter: bands<WeatherKind>(["normal", "rainstorm"], [0.75, 0.25]),
    },
    stormSections: [["A"], ["B"], ["C"], ["D"], ["C", "D"], ["B", "C", "D"]],
    hotFuelLossPercent: 4,
    sandstormCostFactor: 2,
    floodedWadiRoadCost: 1,
  },
  repair: {
    brokenDown: [
      { upTo: 2, fieldRecce: 1, fieldTank: 30, temporary: 60, major: 80 },
      { upTo: 4, fieldRecce: 0, fieldTank: { percent: 15, notForOnePoint: true }, temporary: 30, major: 50 },
      { upTo: 9, fieldRecce: 0, fieldTank: 0, temporary: 10, major: 30 },
    ],
    destroyed: {
      "axis.german": ["R", "R", null, null, null, "J", "J"],
      "axis.italian": ["R", "R", null, null, null, "J", "J"],
      "axis.commonwealth": ["R", null, null, null, null, "J", "J"],
      commonwealth: ["R", "R", null, null, null, "J", "J"],
    },
    temporaryDestroyedModifier: 1,
    fortLostModifiers: [0, 1, 1, 2],
    towCp: 8,
    squads: { towCp: 16, towToe: 2, reserveToe: 2, destroyedRolls: [1], fieldModifier: -1, returnTurns: 2 },
    captureTowHexes: 2,
  },
  patrol: {
    survival: [
      { upTo: 3, killed: 0, captured: 0 },
      { upTo: 5, killed: 1, captured: 0 },
      { upTo: 6, killed: 1, captured: 1 },
    ],
    allRecceModifier: -1,
    recon: [
      [0, 1, 1],
      [1, 1, 2],
      [1, 2, 2],
      [1, 2, 3],
      [2, 3, null],
      [2, null, null],
    ],
    objective: [
      { upTo: 4, killed: 0, captured: 0 },
      { upTo: 6, killed: 1, captured: 0 },
    ],
    maxPointsPerSourceHex: 2,
    maxPointsPerTarget: 3,
    range: 4,
    noPatrolAtCohesion: -10,
    toeLeeway: 2,
    maxDummyTanks: 2,
    dummyTankToe: 8,
  },
  organization: {
    limits: [
      { nation: "italian", formation: "infantryDivision", limit: { units: 2, maxTank: 1 } },
      { nation: "italian", formation: "brigade", limit: { units: 1 } },
      { nation: "commonwealth", formation: "infantryDivision", limit: { units: 2, maxTank: 0 } },
      { nation: "commonwealth", formation: "brigade", limit: { units: 1 } },
    ],
    freeCompanies: 1,
    cp: { attachAssigned: 1, attachOther: 3, detach: 1 },
    battleGroups: [{ nation: "italian", size: "brigade", max: 1, limit: { units: 2, maxTank: 1, extraCompanies: 1 } }],
  },
  construction: {
    minefieldStages: 1,
    dummyDumpCp: 3,
    fortStages: 2,
    fortInfantryMinToe: 3,
    maxBuiltFortLevel: 2,
    minefieldTerrain: ["clear", "gravel", "rough"],
    noFortTerrain: ["mountain", "saltmarsh"],
    minefieldCost: { friendly: { withEngineer: 0, foot: 1, vehicle: 3 }, enemy: { footWithEngineer: 2, vehicleWithEngineer: 3, foot: 3, vehicle: null } },
    mineLossRolls: [6],
    minefieldShift: 1,
    engineerFortShift: 1,
    sites: {
      road: { stores: 3, infantryToe: 3, together: 3 },
      rail: { side: "commonwealth", builders: [], stores: 2, stagesAlone: 2, repairHexes: 3, cutInfantryToe: 3 },
      facility: { most: 2, buildStages: 2, build: { stores: 100, fuel: 60 }, rebuild: { stores: 30, fuel: 20 }, salvage: { stores: 40, fuel: 20 } },
    },
  },
  travel: {
    railStack: 3,
    railSupplyUnits: 2,
    weights: { truck: 0.1, replacement: 0.25, squadron: 0.5, zeroUnit: 0.5 },
    borrowed: { hexes: 4, stores: 100, fuel: 40, tons: 200, tonsPerPoint: 400 },
    seaLevelShare: 0.6,
    supplyPorts: [],
    coasterSupplyUnits: 1,
    coasterRange: 30,
    coaster: { cpa: 40, loadCp: 5 },
    airlift: { fuel: 10, enemyWithin: 4 },
  },
  rommel: {
    type: "general",
    cpaBonus: 4,
    moraleBonus: 1,
    germanyRoll: 12,
    raid: { cp: 8, maxPerScenario: 1, results: ["tempRating", "raiderLost", "none", "none", "none", "none", "none", "raiderLost", "none", "none", "permRating"], rating: 2, tempTurns: 2 },
  },
  initiative: {
    commonwealth: [{ fromTurn: 1, toTurn: 99, rating: 2 }],
    axis: { rommel: 4, germans: 2, none: 1 },
  },
  fleet: { reachGun: 3, reachShare: 0.5, portPerSeaStage: 1, maxSeaStages: 2, portAfterBombard: 1 },
  raiders: {
    raiderType: "raider",
    maxPerSide: { commonwealth: 1, axis: 1 },
    nations: { commonwealth: ["commonwealth"], axis: ["italian", "german"] },
    reformTurns: 2,
    spotRolls: [6],
    spotCp: 1,
    raidCp: 4,
    supply: { ammo: 1, fuel: 1 },
    dumpHits: [1, 2, 3],
    dumpLossPercent: 20,
    guardedDumpRaiderLost: [6],
  },
  pows: {
    guardType: "guard",
    campGuards: 1,
    marchGuardsPerPrisoner: 1,
    cpa: 6,
    maxPerHex: 30,
    homeRange: 6,
    returnStages: 6,
    returnType: { axis: "rifles", commonwealth: "rifles" },
  },
  training: {
    stagesPerMoralePoint: 2,
    instructorMinShare: 0.5,
    replacementStages: { gun: 1, infantry: 2, tank: 3 },
    withdrawalMinShare: 0.6,
    absorbPerCp: 3,
  },
  logistics: {
    fuelBlockCp: 4,
    ammo: { barrage: 3, antiArmor: 2, heavyAssault: 2, infantryAssault: 1 },
    stores: { perToe: 3, hqOrEngineer: 1, prisonerPoints: 4, guard: 2, lossPercentPerTwoTurns: 3 },
    water: {
      infantryUnit: 1,
      vehicleToe: 1,
      hotFactor: 2,
      pasta: 1,
      pastaCohesion: -8,
      town: [80, 120, 160, 240, 300, 400],
      bir: [40, 80, 120, 160, 240, 320],
      townDepleteRolls: [6],
      birDepleteRolls: [5, 6],
      depleteRoll: 1,
      drawCp: 1,
    },
    evaporation: { percent: 5, hotPercent: 4, special: [{ side: "commonwealth", fromTurn: 1, toTurn: 3, percent: 8 }] },
    dumpCapacity: { village: { ammo: 2000, fuel: 6000, stores: 2500, water: 800 }, other: { ammo: 1200, fuel: 4000, stores: 800, water: 800 } },
    captureShare: { ammo: 0.25, stores: 0.5 },
    trucks: {
      light: { cpa: { infantry: 20, guns: 0, supplies: 35 }, infantry: 0.5, capacity: { ammo: 2, fuel: 40, stores: 5, water: 30 }, fuelCapacity: 6, fuelFactor: 1 },
      medium: { cpa: { infantry: 20, guns: 12, supplies: 25 }, infantry: 1, capacity: { ammo: 3, fuel: 100, stores: 12, water: 80 }, fuelCapacity: 5, fuelFactor: 1 },
      heavy: { cpa: { infantry: 20, guns: 12, supplies: 25 }, infantry: 2, capacity: { ammo: 6, fuel: 200, stores: 25, water: 160 }, fuelCapacity: 5, fuelFactor: 1 },
    },
    loadCp: 2,
    works: {
      pipelineStores: 8,
      blockHarbor: { ammo: 20, stores: 8 },
      clearHarbor: { ammo: 40, stores: 20 },
      poisonCp: 1,
      poisonRolls: [1, 2],
      sweetenCp: 4,
      sweetenRolls: [1, 2],
      siphonCp: 2,
      demolition: { fromRoll: 0, percent: [0, 15, 25, 40, 60, 80, 100] },
    },
    tons: { ammo: 3, fuel: 0.1, stores: 1, water: 0.2 },
  },
  air: demoAir(),
  rawPerActual: 10,
  rawMinimum: 5,
  stackPoints: { division: 4, superBrigade: 3, brigade: 2, battalion: 1, company: 0, hq: 0 },
  shellFraction: 0.4,
  zoc: { minStackPoints: 0, minDefenseRaw: 5, leaveContactCp: 2, leaveEngagedCp: 4 },
  freezeDistance: 3,
  cohesion: {
    max: 10,
    restGain: 4,
    restCap: 0,
    cannotAct: -25,
    surrenderWhenAssaulted: -20,
    limitForOverspend: -20,
    heavyLossShare: 25,
    heavyLossPoints: 2,
    vacateGain: 2,
  },
  footOverspend: 1.5,
  combatCp: { assault: 4, probe: 2, barrageOnly: 2, defend: 2, defendProbe: 1, defendHopeless: 1, hopelessDifferential: -6 },
  ammo: { assaultAttack: 2, assaultDefend: 1, barrageAttack: 2, barrageDefend: 1 },
  fuel: { perCarriedBattalion: 1 },
  motorized: { infantryCpa: 20 },
  supply: { stackLimit: 4, cityStackLimit: 6, truckCost: 20, dummyTruckCost: 5, arrivalsBeforeSpill: 2, maxAmmo: 40, maxFuel: 50, convoyCpa: 15, drawRangeShare: 0.5,
    airGame: {
      range: 15,
      depot: { ammo: 30, fuel: 100, regularAt: 50, truckCost: 40, railUnits: 2, coasterTons: 2000 },
      coasterTons: 1000,
      perLane: { units: 2, depots: 1, points: 20 },
      commonwealthDepots: [1],
      refuel: { fighters: 1, others: { axis: 2, commonwealth: 3 } },
      rearm: 1,
      flakAmmo: 1,
      airlift: { dummy: 4, axis: { light: { planes: 6, ammo: 5, fuel: 10 }, full: 12 }, commonwealth: { light: { planes: 5, ammo: 5, fuel: 10 }, full: 10 } },
    } },
  unmetZoc: { retreatHexes: 2, cohesionLoss: 2 },
  retreat: { lossPerHexNotTaken: 10 },
  initiativeRatings: { axis: 1, commonwealth: 2 },
  barrageRange: 2,
  superiority: { ratio: 2, shift: 1 },
  sizeShifts: { "division>battalion": 2, "division>company": 3, "brigade>battalion": 1, "brigade>company": 2, "battalion>company": 1 },
  unsupportedTanks: { perPenalty: 4, maxPenalty: 3 },
  morale: { clamp: 3, surrenderImmuneFrom: 1, surrenderImmuneUnlessCohesion: -12, surrenderImmuneUnlessOdds: 3, immuneAs: -3, table: moraleTable() },
  overrunDifferential: 12,
  closeAssault: closeAssaultColumns(),
  antiArmor: antiArmorTable(),
  barrage: barrageColumns(),
  prisoners: [10, 20, 30, 40, 50, 60],
  supplyArrivals: { axis: [1, 1, 1, 2, 2, 2], commonwealth: [1, 1, 2, 2, 2, 3] },
  roadCost: { foot: 1, vehicle: 0.5 },
  trackCost: { foot: 1, vehicle: 1 },
  cityCost: { foot: 1, vehicle: 1 },
  cityStackLimit: 8,
  fortShifts: { "1": [-1, -1, -1], "2": [-1, -1, -2] },
  railCapacity: 2,
};

const t = (id: string, name: string, foot: number | null, vehicle: number | null, extra: Partial<TerrainType> = {}): TerrainType => ({
  id,
  name,
  cost: { foot, vehicle },
  barrageShift: 0,
  antiArmorShift: 0,
  closeAssaultShift: 0,
  stackLimit: 6,
  ...extra,
});

export const DEMO_TERRAIN: Record<string, TerrainType> = {
  sea: t("sea", "Sea", null, null, { water: true }),
  clear: t("clear", "Clear", 2, 2),
  gravel: t("gravel", "Rock and gravel", 2, 3),
  desert: t("desert", "Sand desert", 3, 5),
  rough: t("rough", "Rough", 3, 4, { barrageShift: -1, antiArmorShift: -1, closeAssaultShift: -1 }),
  mountain: t("mountain", "Mountain", 4, 7, { barrageShift: -1, antiArmorShift: -2, closeAssaultShift: -2, stackLimit: 3 }),
  saltmarsh: t("saltmarsh", "Salt marsh", 3, 3, { vehiclesOnlyOnTrack: true, noVehicleAssault: true }),
  delta: t("delta", "Delta", 2, 3, { delta: true }),
};

const level = (foot: number | null, vehicle: number | null, aa: number | null, ca: number) => ({ cost: { foot, vehicle }, antiArmorShift: aa, closeAssaultShift: ca });

export const DEMO_HEXSIDES: Record<string, HexsideType> = {
  escarpment: {
    id: "escarpment",
    name: "Escarpment",
    blocksZoc: true,
    up: { ...level(5, null, null, -2), noVehicleAssault: true },
    down: { ...level(3, 6, -1, 0), vehiclesOnlyOnTrack: true, antiArmorOnlyByRoad: true },
  },
  ridge: { id: "ridge", name: "Ridge", up: { ...level(1, 3, -1, -1), antiArmorOnlyByRoad: true }, down: { ...level(1, 3, -1, -1), antiArmorOnlyByRoad: true } },
  slope: { id: "slope", name: "Slope", up: level(1, 3, -1, -1), down: { ...level(1, 1, 0, 0), antiArmorOnlyByRoad: true } },
  wadi: { id: "wadi", name: "Wadi", wadi: true, up: level(1, 3, 0, -1), down: level(1, 3, 0, -1) },
  minorRiver: { id: "minorRiver", name: "Minor river", river: true, up: level(2, 5, 0, -2), down: level(2, 5, 0, -2) },
  majorRiver: { id: "majorRiver", name: "Major river", river: true, up: level(6, null, 0, -4), down: level(6, null, 0, -4) },
};

const e = (id: string, name: string, kind: ElementType["kind"], cpa: number, r: Partial<ElementType> = {}): ElementType => ({
  id,
  name,
  kind,
  cpa,
  barrage: 0,
  antiArmor: 0,
  armor: 0,
  vulnerability: 0,
  assaultOffense: 0,
  assaultDefense: 0,
  fuel: 0,
  ...r,
});

export const DEMO_ELEMENTS: Record<string, ElementType> = {
  hq: e("hq", "Headquarters", "hq", 25),
  rifles: e("rifles", "Rifle battalion", "infantry", 10, { assaultOffense: 1, assaultDefense: 2 }),
  "motor-rifles": e("motor-rifles", "Motor rifle battalion", "infantry", 10, { historicallyMotorized: true, assaultOffense: 2, assaultDefense: 2 }),
  mg: e("mg", "Machine-gun battalion", "machinegun", 8, { assaultOffense: 2, assaultDefense: 4 }),
  "light-tank": e("light-tank", "Light tank", "tank", 30, { antiArmor: 1, armor: 1, assaultOffense: 2, assaultDefense: 2, fuel: 1, patrol: true }),
  "medium-tank": e("medium-tank", "Medium tank", "tank", 20, { antiArmor: 3, armor: 2, assaultOffense: 3, assaultDefense: 3, fuel: 2, fuelRate: 2 }),
  "field-gun": e("field-gun", "Field gun", "gun", 15, { barrage: 7, antiArmor: 1, vulnerability: 4, assaultOffense: 1, assaultDefense: 1, fuel: 1 }),
  "at-gun": e("at-gun", "Anti-tank gun", "antitank", 15, { antiArmor: 4, vulnerability: 2, assaultOffense: 1, assaultDefense: 1, fuel: 1 }),
  "aa-gun": e("aa-gun", "Anti-aircraft gun", "antiaircraft", 15, { antiArmor: 2, vulnerability: 2, assaultDefense: 1, bracketedAssault: true, bracketedAntiArmor: true, fuel: 1, aa: 2 }),
  "armoured-car": e("armoured-car", "Armoured car", "recce", 40, { armor: 1, assaultOffense: 2, assaultDefense: 3, fuel: 1 }),
  "tank-squad": e("tank-squad", "Tank repair squadron", "hq", 25, { tankSquad: true }),
  general: e("general", "Commanding general", "hq", 50, { nation: "german" }),
  raider: e("raider", "Desert raider", "hq", 40, { size: "company" }),
  guard: e("guard", "Prisoner guards", "infantry", 10, { assaultDefense: 1, size: "company" }),
  sappers: e("sappers", "Engineer company", "engineer", 10, { assaultDefense: 1, size: "company" }),
  "fort-gun": e("fort-gun", "Emplaced gun", "gun", 0, { barrage: 5, vulnerability: 3, assaultDefense: 1, immobile: true }),
};
