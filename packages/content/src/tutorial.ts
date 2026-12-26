/*
 * The practice ground of the tutorial: an invented stretch of coast with
 * invented places and a handful of units. The ratings and rules are those of
 * the real scenarios, so what is learnt here holds there too. Only the
 * weather is left out, because a sandstorm would upset the lesson.
 */
import type { GameContent, HexId, MapData, Place, UnitSetup } from "@desert/engine";
import { formatHexId, hexLine } from "@desert/engine";

const FIRST_COL = 43; // global columns
const LAST_COL = 67;
const FIRST_ROW = 18;
const LAST_ROW = 34;

const id = (col: number, row: number) => formatHexId({ col, row });

/** Northernmost land row in each column. */
const COAST = [28, 28, 28, 29, 29, 29, 28, 28, 28, 27, 27, 27, 27, 28, 28, 28, 28, 27, 27, 28, 28, 28, 28, 27, 27];
const coastRow = (col: number) => COAST[col - FIRST_COL]!;

/** The hexes the lesson talks about. */
export const TUTORIAL_HEXES = {
  port: id(46, 28),
  camp: id(51, 27),
  gate: id(54, 26),
  village: id(55, 26),
  far: id(64, 27),
  /** The enemy's roadblock in the lesson on supply. */
  block: id(56, 26),
  /** The airfields of the lesson on the Air Game. */
  field: id(48, 27),
  enemyField: id(60, 26),
  farGate: id(63, 26),
} as const;
const H = TUTORIAL_HEXES;

export const TUTORIAL_PLACES: readonly Place[] = [
  { name: "Port Halim", hex: H.port, kind: "town", port: true },
  { name: "Bir Nuri", hex: H.village, kind: "village" },
  { name: "Ras Selim", hex: H.far, kind: "town", port: true },
];

/** Broken ground, by hand so that none lies in the way. */
const ROUGH = [[49, 23], [50, 23], [50, 22], [56, 23], [57, 23], [57, 24], [58, 23], [61, 24], [61, 25], [62, 24], [46, 22], [47, 21], [65, 22], [66, 22]] as const;
const GRAVEL = [[52, 24], [53, 24], [53, 23], [59, 25], [60, 25], [48, 25], [47, 25], [63, 23], [64, 23]] as const;

function line(...waypoints: HexId[]): [HexId, HexId][] {
  const out: [HexId, HexId][] = [];
  for (let i = 1; i < waypoints.length; i++) {
    const seg = hexLine(waypoints[i - 1]!, waypoints[i]!);
    for (let j = 1; j < seg.length; j++) out.push([seg[j - 1]!, seg[j]!]);
  }
  return out;
}

function buildMap(): MapData {
  const hexes: Record<HexId, string> = {};
  for (let col = FIRST_COL; col <= LAST_COL; col++) {
    for (let row = FIRST_ROW; row <= LAST_ROW; row++) hexes[id(col, row)] = row > coastRow(col) ? "sea" : row < 20 ? "desert" : "clear";
  }
  for (const [c, r] of ROUGH) hexes[id(c, r)] = "rough";
  for (const [c, r] of GRAVEL) hexes[id(c, r)] = "gravel";
  return {
    hexes,
    hexsides: [],
    roads: line(H.port, H.camp, H.gate, H.village, id(60, 26), H.far),
    tracks: line(H.camp, id(54, 22), id(60, 22), H.far),
    railroads: [],
    places: TUTORIAL_PLACES,
    wells: {},
  };
}

const UNITS: readonly UnitSetup[] = [
  { id: "tut-tanks", name: "I Tank Battalion", short: "I Tank", side: "axis", size: "battalion", nation: "italian", hex: H.camp, morale: 0, elements: [{ type: "m11", toe: 7 }], trucks: { light: 0, medium: 2, heavy: 0 } },
  { id: "tut-infantry", name: "1st Lorried Brigade", short: "1 Lorried", side: "axis", size: "brigade", nation: "italian", hex: id(50, 27), morale: 0, elements: [{ type: "ital-hq", toe: 1 }, { type: "ital-motor", toe: 6 }, { type: "ital-motor", toe: 6 }, { type: "ital-motor", toe: 6 }], trucks: { light: 0, medium: 18, heavy: 0 } },
  { id: "tut-guns", name: "1st Artillery Battalion", short: "1 Art", side: "axis", size: "battalion", nation: "italian", hex: id(50, 27), morale: 0, elements: [{ type: "c105", toe: 6 }], trucks: { light: 0, medium: 6, heavy: 0 } },
  { id: "tut-foot", name: "2nd Infantry Battalion", short: "2 Inf", side: "axis", size: "battalion", nation: "italian", hex: id(49, 26), morale: 0, elements: [{ type: "ital-inf", toe: 6 }] },
  { id: "tut-outpost", name: "Bir Nuri Outpost", short: "Outpost", side: "commonwealth", size: "battalion", nation: "commonwealth", hex: H.village, morale: 0, garrison: true, elements: [{ type: "uk-inf", toe: 5 }] },
  { id: "tut-cars", name: "Armoured Car Squadron", short: "Arm Cars", side: "commonwealth", size: "battalion", nation: "commonwealth", hex: id(59, 26), morale: 1, elements: [{ type: "uk-cars", toe: 4 }], trucks: { light: 1, medium: 1, heavy: 0 } },
  { id: "tut-rifles", name: "3rd Rifle Battalion", short: "3 Rifles", side: "commonwealth", size: "battalion", nation: "commonwealth", hex: H.far, morale: 1, elements: [{ type: "uk-inf", toe: 6 }] },
];

type Scenario = GameContent["scenario"];

/** A practice scenario, with the rules and ratings of a real one. */
function practice(base: GameContent, rules: Partial<GameContent["rules"]>, scenario: Pick<Scenario, "id" | "name" | "description" | "units" | "supply" | "convoyTrucks" | "control" | "victory"> & Partial<Scenario>): GameContent {
  const { weather: _weather, ...rest } = base.rules;
  return {
    id: scenario.id,
    source: base.source,
    map: buildMap(),
    terrain: base.terrain,
    hexsideTypes: base.hexsideTypes,
    elementTypes: base.elementTypes,
    rules: {
      ...rest,
      // No patrols deep in the desert and no dummy tanks either: they would only puzzle a beginner.
      ...(rest.raiders ? { raiders: { ...rest.raiders, maxPerSide: { axis: 0, commonwealth: 0 } } } : {}),
      ...(rest.patrol ? { patrol: { ...rest.patrol, maxDummyTanks: 0 } } : {}),
      ...rules,
    },
    scenario: {
      firstTurn: 1,
      lastTurn: 1,
      fixedInitiative: { 1: "axis" },
      supplySources: { axis: [H.port], commonwealth: [H.far] },
      supplyBases: { axis: [H.port], commonwealth: [H.far] },
      ...scenario,
    },
  };
}

/** First steps: moving, fighting, simple supply and patrols. */
export function makeTutorial(base: GameContent): GameContent {
  return practice(base, {}, {
    id: "tutorial",
    name: "First steps",
    description: "A practice battle of one week on an invented stretch of coast. Everything is explained as you play.",
    units: UNITS,
    supply: [
      { side: "axis", hex: H.port, ammo: 40, fuel: 60 },
      { side: "axis", hex: H.camp, ammo: 40, fuel: 60 },
      { side: "commonwealth", hex: H.village, ammo: 6, fuel: 0 },
      { side: "commonwealth", hex: H.far, ammo: 40, fuel: 60 },
    ],
    convoyTrucks: { axis: 60, commonwealth: 0 },
    control: { [H.port]: "axis", [H.village]: "commonwealth", [H.far]: "commonwealth" },
    victory: [
      { side: "axis", name: "Axis victory: Bir Nuri and Ras Selim are taken", all: [{ kind: "hold", hexes: [H.village, H.far] }] },
      { side: "axis", name: "Axis victory: Bir Nuri is taken", all: [{ kind: "hold", hexes: [H.village] }] },
      { side: "commonwealth", name: "Commonwealth victory: Bir Nuri held out", all: [{ kind: "hold", hexes: [H.village] }] },
    ],
  });
}

const placed = (id: string, hex: HexId): UnitSetup => ({ ...UNITS.find((u) => u.id === id)!, hex });

/** The Logistics Game: the same army a little later, with Bir Nuri in its hands and little left in its dump. */
export function makeSupplyTutorial(base: GameContent): GameContent {
  const logistics = base.rules.logistics!;
  const { axisPortFuelLoss: _loss, ...abstractAir } = logistics.abstractAir ?? { axisPortFuelLoss: 0, truckLosses: [] };
  return practice(
    base,
    // Few ships for a small army, and none of their fuel for an air force that is not there.
    { logistics: { ...logistics, startLoad: { ammo: 0, fuel: 0.05, stores: 0.1, water: 0.1 }, abstractAir: { ...abstractAir, axisPortFuelLoss: 0 }, naval: { levelByTurn: { 1: "A" }, capacity: { A: { fixed: 600, perPip: 50 } }, roundTo: 50 } } },
    {
      id: "tutorial-supply",
      name: "The long road",
      description: "A practice week with the Logistics Game: ships, dumps, trucks and everything they carry.",
      units: [
        placed("tut-tanks", H.village),
        placed("tut-infantry", H.village),
        placed("tut-guns", H.village),
        { ...placed("tut-outpost", H.block), name: "Roadblock", short: "Block", garrison: false },
        placed("tut-rifles", H.far),
      ],
      supply: [],
      convoyTrucks: { axis: 0, commonwealth: 0 },
      control: { [H.port]: "axis", [H.village]: "axis", [H.far]: "commonwealth" },
      victory: [
        { side: "axis", name: "Axis victory: Ras Selim is taken", all: [{ kind: "hold", hexes: [H.far] }] },
        { side: "commonwealth", name: "Commonwealth victory: Ras Selim held out", all: [{ kind: "hold", hexes: [H.far] }] },
      ],
      logistics: {
        dumps: [
          { side: "axis", hex: H.port, ammo: 300, fuel: 900, stores: 300, water: 300 },
          { side: "axis", hex: H.village, ammo: 0, fuel: 20, stores: 60, water: 40 },
          { side: "commonwealth", hex: H.far, ammo: 60, fuel: 60, stores: 100, water: 200 },
        ],
        convoys: [{ side: "axis", hex: H.port, trucks: { light: 0, medium: 30, heavy: 0 } }],
        ports: [{ hex: H.port, name: "Port Halim", efficiency: 2, tons: 300 }],
        lanes: [{ id: 1, name: "Italy to Port Halim", port: H.port, bombing: [] }],
      },
    },
  );
}

/** The Air Game with simple supply: two airfields, and a village that is easier to take with help from above. */
export function makeAirTutorial(base: GameContent): GameContent {
  return practice(base, {}, {
    id: "tutorial-air",
    name: "Wings over the coast",
    description: "A practice week with the Air Game: scouting, bombing, escorts and what comes back.",
    units: [
      { id: "tut-tanks", hex: H.camp },
      { id: "tut-infantry", hex: H.camp },
      { id: "tut-guns", hex: H.camp },
      { id: "tut-foot", hex: id(50, 27) },
      { id: "tut-rifles", hex: H.far },
    ].map((x) => placed(x.id, x.hex)).concat([
      { ...placed("tut-outpost", H.village), elements: [{ type: "uk-inf", toe: 6 }, { type: "uk-inf", toe: 6 }] },
      { id: "tut-flak", name: "Anti-Aircraft Battery", short: "AA", side: "commonwealth", size: "battalion", nation: "commonwealth", hex: H.village, morale: 0, elements: [{ type: "bofors", toe: 4 }], trucks: { light: 0, medium: 4, heavy: 0 } },
    ]),
    supply: [
      { side: "axis", hex: H.port, ammo: 40, fuel: 60 },
      { side: "axis", hex: H.camp, ammo: 40, fuel: 60 },
      { side: "commonwealth", hex: H.village, ammo: 40, fuel: 0 },
      { side: "commonwealth", hex: H.far, ammo: 40, fuel: 60 },
    ],
    convoyTrucks: { axis: 60, commonwealth: 0 },
    control: { [H.port]: "axis", [H.village]: "commonwealth", [H.far]: "commonwealth" },
    victory: [
      { side: "axis", name: "Axis victory: Bir Nuri is taken", all: [{ kind: "hold", hexes: [H.village] }] },
      { side: "commonwealth", name: "Commonwealth victory: Bir Nuri held out", all: [{ kind: "hold", hexes: [H.village] }] },
    ],
    // The Air Game asks for a logistics set-up even where simple supply is played.
    logistics: { dumps: [], convoys: [] },
    air: {
      facilities: [
        { hex: H.field, kind: "airfield", name: "Port Halim" },
        { hex: H.enemyField, kind: "airfield", name: "Ras Selim" },
      ],
      squadrons: [
        { id: "1-Scouts", side: "axis", nation: "italian", hex: H.field, planes: [{ type: "Ro37bis", count: 6, ready: 6 }] },
        { id: "2-Fighters", side: "axis", nation: "italian", hex: H.field, planes: [{ type: "CR42", count: 9, ready: 9 }], pilots: [1, 1] },
        { id: "3-Bombers", side: "axis", nation: "italian", hex: H.field, planes: [{ type: "SM79", count: 9, ready: 9 }] },
        { id: "4-Fighters", side: "commonwealth", nation: "commonwealth", hex: H.enemyField, planes: [{ type: "Gladiator", count: 5, ready: 5 }], pilots: [] },
      ],
    },
  });
}
