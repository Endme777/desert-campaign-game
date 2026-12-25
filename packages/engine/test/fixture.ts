import type { GameContent, HexId, UnitSetup } from "../src/index.js";
import { DEMO_ELEMENTS, DEMO_HEXSIDES, DEMO_RULES, DEMO_TERRAIN, formatHexId } from "../src/index.js";

/** A 10 x 10 block of section C (rows 01..10, columns 01..10) with a road along row 05. */
export function testContent(
  units: UnitSetup[],
  opts: {
    terrainAt?: (id: HexId) => string;
    hexsides?: GameContent["map"]["hexsides"];
    supply?: GameContent["scenario"]["supply"];
    control?: GameContent["scenario"]["control"];
    repairFacilities?: GameContent["scenario"]["repairFacilities"];
  } = {},
): GameContent {
  const hexes: Record<HexId, string> = {};
  for (let col = 1; col <= 10; col++) {
    for (let row = 1; row <= 10; row++) {
      const id = formatHexId({ col: 66 + col, row });
      hexes[id] = opts.terrainAt?.(id) ?? "clear";
    }
  }
  return {
    id: "test",
    source: "demo",
    map: {
      hexes,
      hexsides: opts.hexsides ?? [],
      roads: [
        ["C0501", "C0502"],
        ["C0502", "C0503"],
        ["C0503", "C0504"],
      ],
      tracks: [],
      railroads: [],
      places: [],
    },
    terrain: DEMO_TERRAIN,
    hexsideTypes: DEMO_HEXSIDES,
    elementTypes: DEMO_ELEMENTS,
    rules: DEMO_RULES,
    scenario: {
      id: "test",
      name: "Test",
      description: "",
      firstTurn: 1,
      lastTurn: 1,
      fixedInitiative: { 1: "axis" },
      units,
      supply: opts.supply ?? [
        { side: "axis", hex: "C0103", ammo: 40, fuel: 50 },
        { side: "commonwealth", hex: "C1003", ammo: 40, fuel: 50 },
      ],
      supplySources: { axis: [], commonwealth: [] },
      convoyTrucks: { axis: 100, commonwealth: 100 },
      supplyBases: { axis: ["C0103"], commonwealth: ["C1003"] },
      control: opts.control ?? {},
      victory: [],
      repairFacilities: opts.repairFacilities,
    },
  };
}

export function infantry(id: string, side: "axis" | "commonwealth", hex: string, toe = 6): UnitSetup {
  return { id, name: id, side, size: "battalion", hex, morale: 0, elements: [{ type: "rifles", toe }] };
}

export function tanks(id: string, side: "axis" | "commonwealth", hex: string, toe = 8): UnitSetup {
  return { id, name: id, side, size: "battalion", hex, morale: 0, elements: [{ type: "medium-tank", toe }] };
}
