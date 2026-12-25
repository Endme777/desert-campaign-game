/*
 * DEMO CONTENT: an invented stretch of desert coast with fictional places
 * and a handful of units, so the game runs from a clean checkout. Nothing
 * here is traced or copied from another game. The real scenarios are
 * loaded from the data folder (see local.ts).
 */
import type { GameContent, HexId, MapData, Place, UnitSetup } from "@desert/engine";
import { DEMO_ELEMENTS, DEMO_HEXSIDES, DEMO_RULES, DEMO_TERRAIN, formatHexId, hexLine, neighbourIds, parseHexId } from "@desert/engine";

const FIRST_COL = 70; // global columns
const LAST_COL = 100;
const FIRST_ROW = 18;
const LAST_ROW = 36;

const id = (col: number, row: number) => formatHexId({ col, row });

/** Small deterministic hash so the rough ground is the same on every build. */
function noise(col: number, row: number): number {
  let h = Math.imul(col, 0x9e3779b1) ^ Math.imul(row, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) % 100;
}

/** Northernmost land row in each column. */
const coastRow = (col: number) => 32 + Math.round(2 * Math.sin(col / 4));
/** The escarpment runs a few rows inland of the coast. */
const escarpmentRow = (col: number) => coastRow(col) - 4;

const PLACES: Place[] = [
  { name: "Port Arden", hex: id(72, coastRow(72)), kind: "city", majorCity: true, fortification: 2, port: true },
  { name: "Fort Ruwa", hex: id(78, escarpmentRow(78) - 1), kind: "fort" },
  { name: "Ras Tamir", hex: id(84, coastRow(84)), kind: "town", port: true },
  { name: "Bir Sefra", hex: id(86, 24), kind: "village" },
  { name: "Sidi Kalem", hex: id(92, coastRow(92)), kind: "village" },
  { name: "El Natra", hex: id(99, coastRow(99)), kind: "town", port: true },
];
const at = (name: string): HexId => PLACES.find((p) => p.name === name)!.hex;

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
    for (let row = FIRST_ROW; row <= LAST_ROW; row++) {
      let t = "clear";
      if (row > coastRow(col)) t = "sea";
      else if (noise(col, row) < 10) t = "rough";
      else if (row < 22 && noise(row, col) < 30) t = "desert";
      hexes[id(col, row)] = t;
    }
  }
  const roads = line(at("Port Arden"), id(78, coastRow(78)), at("Ras Tamir"), at("Sidi Kalem"), at("El Natra"));
  for (const [a, b] of roads) {
    hexes[a] = hexes[a] === "sea" ? "clear" : hexes[a]!;
    hexes[b] = hexes[b] === "sea" ? "clear" : hexes[b]!;
  }
  for (const p of PLACES) hexes[p.hex] = "clear";
  // Escarpment: the high ground lies south; the coastal plain is the low side.
  const hexsides: MapData["hexsides"][number][] = [];
  const roadHexes = new Set(roads.flat());
  for (let col = FIRST_COL + 3; col <= LAST_COL - 2; col++) {
    const low = id(col, escarpmentRow(col) + 1);
    for (const n of neighbourIds(low)) {
      const { row } = parseHexId(n);
      if (row !== escarpmentRow(col) || !(n in hexes)) continue;
      if (roadHexes.has(low) && roadHexes.has(n)) continue;
      hexsides.push([low, n, "escarpment", low]);
    }
  }
  const tracks = [...line(at("Fort Ruwa"), at("Bir Sefra"), id(97, 22)), ...line(at("Ras Tamir"), at("Bir Sefra"))];
  return { hexes, hexsides, roads, tracks, railroads: [], places: PLACES };
}

const unit = (u: Omit<UnitSetup, "morale"> & { morale?: number }): UnitSetup => ({ morale: 0, ...u });

const units: UnitSetup[] = [
  unit({ id: "ax-1", name: "1st Rifle Brigade (demo)", short: "1 Rifle", side: "axis", size: "brigade", hex: id(76, 30), elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe: 6 }, { type: "rifles", toe: 6 }, { type: "field-gun", toe: 6 }], trucks: { light: 0, medium: 6, heavy: 0 } }),
  unit({ id: "ax-2", name: "2nd Rifle Brigade (demo)", short: "2 Rifle", side: "axis", size: "brigade", hex: id(75, 28), elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe: 6 }, { type: "rifles", toe: 6 }, { type: "at-gun", toe: 4 }] }),
  unit({ id: "ax-3", name: "3rd Tank Battalion (demo)", short: "3 Tank", side: "axis", size: "battalion", hex: id(74, 31), elements: [{ type: "light-tank", toe: 8 }], setup: "ax-tanks" }),
  unit({ id: "ax-4", name: "4th Motor Battalion (demo)", short: "4 Motor", side: "axis", size: "battalion", hex: id(77, 25), elements: [{ type: "motor-rifles", toe: 6 }], trucks: { light: 0, medium: 6, heavy: 0 } }),
  unit({ id: "ax-gar", name: "Port Arden Garrison (demo)", short: "Arden Gar.", side: "axis", size: "battalion", hex: at("Port Arden"), garrison: true, elements: [{ type: "rifles", toe: 4 }, { type: "fort-gun", toe: 4 }] }),
  unit({ id: "cw-1", name: "1st Guards Battalion (demo)", short: "1 Guards", side: "commonwealth", size: "battalion", hex: at("Ras Tamir"), morale: 1, elements: [{ type: "rifles", toe: 6 }], trucks: { light: 0, medium: 6, heavy: 0 } }),
  unit({ id: "cw-2", name: "2nd Cruiser Tank Battalion (demo)", short: "2 Cruiser", side: "commonwealth", size: "battalion", hex: id(88, 29), morale: 1, elements: [{ type: "medium-tank", toe: 7 }] }),
  unit({ id: "cw-3", name: "3rd Armoured Car Squadron (demo)", short: "3 ArmCar", side: "commonwealth", size: "battalion", hex: id(83, 24), morale: 1, elements: [{ type: "armoured-car", toe: 6 }] }),
  unit({ id: "cw-4", name: "4th Field Regiment (demo)", short: "4 Field", side: "commonwealth", size: "battalion", hex: at("Sidi Kalem"), morale: 1, elements: [{ type: "field-gun", toe: 6 }], setup: "cw-guns" }),
  unit({ id: "cw-5", name: "5th Rifle Battalion (demo)", short: "5 Rifle", side: "commonwealth", size: "battalion", hex: at("El Natra"), morale: 1, elements: [{ type: "rifles", toe: 6 }, { type: "mg", toe: 2 }] }),
];

export const demoContent: GameContent = {
  id: "demo",
  source: "demo",
  map: buildMap(),
  terrain: DEMO_TERRAIN,
  hexsideTypes: DEMO_HEXSIDES,
  elementTypes: DEMO_ELEMENTS,
  rules: DEMO_RULES,
  scenario: {
    id: "demo-coast",
    name: "Demo: the coast road",
    description: "An invented scenario on an invented map, with made-up numbers. It shows how the game plays when the local scenario data is not installed.",
    firstTurn: 1,
    lastTurn: 3,
    fixedInitiative: { 1: "axis" },
    units,
    supply: [
      { side: "axis", hex: at("Port Arden"), ammo: 40, fuel: 50, count: 2 },
      { side: "axis", hex: id(75, 29), ammo: 40, fuel: 50, setup: "ax-supply" },
      { side: "axis", hex: id(74, 27), ammo: 0, fuel: 0, dummy: true, setup: "ax-supply" },
      { side: "commonwealth", hex: at("El Natra"), ammo: 40, fuel: 50, count: 2 },
      { side: "commonwealth", hex: at("Sidi Kalem"), ammo: 40, fuel: 50 },
    ],
    supplySources: { axis: [at("Port Arden")], commonwealth: [at("El Natra")] },
    convoyTrucks: { axis: 40, commonwealth: 60 },
    supplyBases: { axis: [at("Port Arden")], commonwealth: [at("El Natra")] },
    control: { [at("Port Arden")]: "axis", [at("Fort Ruwa")]: "axis", [at("Ras Tamir")]: "commonwealth", [at("Sidi Kalem")]: "commonwealth", [at("El Natra")]: "commonwealth" },
    victory: [
      { side: "axis", name: "Axis victory", all: [{ kind: "holdSupplied", hexes: [at("Ras Tamir"), at("Sidi Kalem")] }] },
      { side: "commonwealth", name: "Commonwealth victory", all: [{ kind: "hold", hexes: [at("Fort Ruwa")] }] },
    ],
    setup: {
      groups: [
        { id: "ax-tanks", side: "axis", label: "Tanks: within six hexes of Port Arden", area: { within: { of: at("Port Arden"), hexes: 6 } } },
        { id: "ax-supply", side: "axis", label: "Reserve supply and a dummy: within eight hexes of Port Arden, more than four from the enemy", area: { within: { of: at("Port Arden"), hexes: 8 }, enemyBeyond: 4 } },
        { id: "cw-guns", side: "commonwealth", label: "Guns: within five hexes of Sidi Kalem", area: { within: { of: at("Sidi Kalem"), hexes: 5 } } },
      ],
    },
    // For the Air Game option: invented airfields and squadrons.
    air: {
      facilities: [
        { hex: at("Port Arden"), kind: "airfield" },
        { hex: id(76, 27), kind: "strip" },
        { hex: at("El Natra"), kind: "airfield" },
      ],
      squadrons: [
        { id: "ax-sq1", side: "axis", nation: "italian", hex: at("Port Arden"), planes: [{ type: "demo-bomber", count: 9, ready: 7 }] },
        { id: "ax-sq2", side: "axis", nation: "italian", hex: id(76, 27), planes: [{ type: "demo-fighter", count: 10, ready: 8 }], pilots: [2, 1, 1] },
        { id: "cw-sq1", side: "commonwealth", nation: "commonwealth", hex: at("El Natra"), planes: [{ type: "demo-interceptor", count: 8, ready: 6 }], pilots: [2, 2, 1] },
        { id: "cw-sq2", side: "commonwealth", nation: "commonwealth", hex: at("El Natra"), planes: [{ type: "demo-scout", count: 4, ready: 3 }] },
      ],
    },
    // For the Logistics Game option: invented dumps and truck convoys.
    logistics: {
      dumps: [
        { side: "axis", hex: at("Port Arden"), ammo: 300, fuel: 1500, stores: 800 },
        { side: "axis", hex: id(75, 29), ammo: 150, fuel: 600, stores: 300, water: 300 },
        { side: "axis", hex: id(74, 27), dummy: true },
        { side: "commonwealth", hex: at("El Natra"), ammo: 300, fuel: 1500, stores: 800 },
        { side: "commonwealth", hex: at("Sidi Kalem"), ammo: 150, fuel: 600, stores: 300, water: 200 },
      ],
      convoys: [
        { side: "axis", hex: at("Port Arden"), trucks: { light: 0, medium: 20, heavy: 5 } },
        { side: "commonwealth", hex: at("El Natra"), trucks: { light: 5, medium: 15, heavy: 5 } },
      ],
    },
  },
};
