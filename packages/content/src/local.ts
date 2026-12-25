/*
 * Loads the scenarios and the map from packages/content/data/. The README says
 * where that data comes from and on what terms.
 */
import type { GameContent, HexId, MapData, Place } from "@desert/engine";

export interface TracedMap {
  readonly hexes: Record<HexId, string>;
  readonly hexsides: MapData["hexsides"];
  readonly roads: [HexId, HexId][];
  readonly unfinishedRoads?: [HexId, HexId][];
  readonly tracks: [HexId, HexId][];
  readonly railroads: [HexId, HexId][];
  readonly unfinishedRailroads?: [HexId, HexId][];
}

export interface ScenarioFile {
  /** Map files under data/ this scenario is played on; map-cde.json when absent. */
  readonly maps?: readonly string[];
  readonly rules: GameContent["rules"];
  readonly terrain: GameContent["terrain"];
  readonly hexsideTypes: GameContent["hexsideTypes"];
  readonly elementTypes: GameContent["elementTypes"];
  readonly places: Place[];
  readonly scenario: GameContent["scenario"];
}

const files = import.meta.glob<unknown>("../data/*.json", { eager: true, import: "default" });

function file<T>(name: string): T | undefined {
  for (const [path, data] of Object.entries(files)) if (path.endsWith(`/${name}`)) return data as T;
  return undefined;
}

/** The map sections joined into one map; undefined if one of the files is missing. */
function joinMaps(names: readonly string[], places: Place[]): MapData | undefined {
  const parts = names.map((n) => file<TracedMap>(n));
  if (parts.some((p) => !p)) return undefined;
  const maps = parts as TracedMap[];
  const hexes = Object.assign({}, ...maps.map((m) => m.hexes)) as TracedMap["hexes"];
  // The minor villages, birs and oases of every section; only those on this map count.
  const wells = Object.entries(file<NonNullable<MapData["wells"]>>("wells.json") ?? {}).filter(([h]) => h in hexes);
  return {
    hexes,
    hexsides: maps.flatMap((m) => m.hexsides),
    roads: maps.flatMap((m) => m.roads),
    // Unfinished roads count as tracks until they are built (24.52).
    tracks: maps.flatMap((m) => [...m.tracks, ...(m.unfinishedRoads ?? [])]),
    railroads: maps.flatMap((m) => m.railroads),
    unfinishedRoads: maps.flatMap((m) => m.unfinishedRoads ?? []),
    unfinishedRailroads: maps.flatMap((m) => m.unfinishedRailroads ?? []),
    places,
    wells: Object.fromEntries(wells),
  };
}

function isScenarioFile(data: unknown): data is ScenarioFile {
  return typeof data === "object" && data !== null && "scenario" in data && "rules" in data;
}

export function loadLocalContent(): GameContent[] {
  const out: GameContent[] = [];
  for (const [, data] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    if (!isScenarioFile(data)) continue;
    const map = joinMaps(data.maps ?? ["map-cde.json"], data.places);
    if (!map) continue; // a map file it needs is missing
    out.push({
      id: data.scenario.id,
      source: "local",
      map,
      terrain: data.terrain,
      hexsideTypes: data.hexsideTypes,
      elementTypes: data.elementTypes,
      rules: data.rules,
      scenario: data.scenario,
    });
  }
  // In the order of history, the shorter first.
  return out.sort((a, b) => a.scenario.firstTurn - b.scenario.firstTurn || a.scenario.lastTurn - b.scenario.lastTurn);
}
