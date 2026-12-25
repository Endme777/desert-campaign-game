import type { HexId } from "./hex.js";
import { canonicalHexId, edgeKey, hexDistance } from "./hex.js";
import type { GameContent, Place, TerrainType, WellKind } from "./content.js";

export interface HexInfo {
  readonly id: HexId;
  readonly terrain: TerrainType;
  readonly place?: Place;
}

export interface SideFeature {
  readonly type: string;
  /** The low side of a slope or escarpment. */
  readonly low?: HexId;
}

export interface EdgeLinks {
  readonly road: boolean;
  readonly track: boolean;
  readonly rail: boolean;
}

/** Lookup structures derived once from static map content. */
export interface MapIndex {
  readonly hexes: ReadonlyMap<HexId, HexInfo>;
  readonly sides: ReadonlyMap<string, SideFeature>;
  readonly links: ReadonlyMap<string, EdgeLinks>;
  /** Hexes with a road, or railroad, from the start. */
  readonly roadHexes: ReadonlySet<HexId>;
  readonly railHexes: ReadonlySet<HexId>;
  /** What can be built (24.5, 24.6): the stretches, and the hexes the unfinished roads run through. */
  readonly unfinished: { readonly roads: ReadonlySet<string>; readonly rails: ReadonlySet<string>; readonly roadHexes: ReadonlySet<HexId> };
  readonly places: ReadonlyMap<HexId, Place>;
  readonly placesByName: ReadonlyMap<string, Place>;
  readonly wells: ReadonlyMap<HexId, WellKind>;
}

export { edgeKey };

const cache = new WeakMap<GameContent, MapIndex>();

export function mapIndex(content: GameContent): MapIndex {
  let idx = cache.get(content);
  if (!idx) {
    idx = buildIndex(content);
    cache.set(content, idx);
  }
  return idx;
}

function buildIndex(content: GameContent): MapIndex {
  const { map } = content;
  const places = new Map<HexId, Place>();
  const placesByName = new Map<string, Place>();
  for (const p of map.places) {
    const id = canonicalHexId(p.hex);
    const place = { ...p, hex: id };
    if (!places.has(id)) places.set(id, place);
    placesByName.set(p.name, place);
  }
  const hexes = new Map<HexId, HexInfo>();
  for (const [raw, terrainId] of Object.entries(map.hexes)) {
    const id = canonicalHexId(raw);
    const terrain = content.terrain[terrainId];
    if (!terrain) throw new Error(`Hex ${id}: unknown terrain ${terrainId}`);
    const place = places.get(id);
    hexes.set(id, place ? { id, terrain, place } : { id, terrain });
  }
  for (const p of places.values()) {
    if (!hexes.has(p.hex)) throw new Error(`Place ${p.name} is off the map (${p.hex})`);
  }
  const pair = (a: HexId, b: HexId, what: string): [HexId, HexId] => {
    const ca = canonicalHexId(a);
    const cb = canonicalHexId(b);
    if (hexDistance(ca, cb) !== 1) throw new Error(`${what} ${ca}-${cb}: hexes are not adjacent`);
    return [ca, cb];
  };
  const sides = new Map<string, SideFeature>();
  for (const s of map.hexsides) {
    const [a, b] = pair(s[0], s[1], "Hexside");
    if (!content.hexsideTypes[s[2]]) throw new Error(`Hexside ${a}-${b}: unknown feature ${s[2]}`);
    const low = s[3] ? canonicalHexId(s[3]) : undefined;
    sides.set(edgeKey(a, b), low ? { type: s[2], low } : { type: s[2] });
  }
  const links = new Map<string, EdgeLinks>();
  const link = (list: readonly (readonly [HexId, HexId])[], kind: keyof EdgeLinks) => {
    for (const [ra, rb] of list) {
      const [a, b] = pair(ra, rb, kind);
      const k = edgeKey(a, b);
      const old = links.get(k) ?? { road: false, track: false, rail: false };
      links.set(k, { ...old, [kind]: true });
    }
  };
  link(map.roads, "road");
  link(map.tracks, "track");
  link(map.railroads, "rail");
  const wells = new Map(Object.entries(map.wells ?? {}).map(([h, kind]) => [canonicalHexId(h), kind]));
  const ends = (list: readonly (readonly [HexId, HexId])[] | undefined) => new Set((list ?? []).flat().map(canonicalHexId));
  const keys = (list: readonly (readonly [HexId, HexId])[] | undefined, what: string) => new Set((list ?? []).map(([a, b]) => edgeKey(...pair(a, b, what))));
  const unfinished = { roads: keys(map.unfinishedRoads, "unfinished road"), rails: keys(map.unfinishedRailroads, "unfinished railroad"), roadHexes: ends(map.unfinishedRoads) };
  return { hexes, sides, links, roadHexes: ends(map.roads), railHexes: ends(map.railroads), unfinished, places, placesByName, wells };
}
