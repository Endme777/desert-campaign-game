/**
 * Setting up before play. A scenario names a hex for most things, but leaves
 * some to their owner: "anywhere in Libya", "within three hexes of", "at any
 * air facility". Those are the pieces of a set-up here. Each starts at the
 * place the scenario suggests; a side that sets up itself moves them within
 * their area before the first Game-Turn begins, as often as it likes.
 */
import type { GameContent, SetupArea, SetupGroup, Side, Supplies, Trucks } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { HexId } from "./hex.js";
import { canonicalHexId, hexDistance, isMapHex, parseHexId, SECTIONS } from "./hex.js";
import { aircraft } from "./air.js";
import { onWater } from "./fields.js";
import { supplySets } from "./supply.js";
import { coastalHexes } from "./fleet.js";
import { dumpLimit, KINDS, loadFraction, newUnitLogistics, totalTrucks, truckCapacity } from "./logistics.js";
import { mapIndex } from "./map-index.js";
import { fitsStack, forbiddenFor } from "./movement.js";
import { attach, attachError, detach, detachError } from "./organization.js";
import { repairFacilities, setFacilities } from "./sites.js";
import type { Decision, GameState, ReplacementPoints, SetupPiece, Squadron, Unit } from "./state.js";
import { isCombatUnit, unitCpa } from "./units.js";

type GameStateDump = NonNullable<GameState["logistics"]>["dumps"][number];
type SetupDecision = Extract<Decision, { kind: "setup" }>;

/** Can `side` place anything itself in this scenario? */
export function setupAvailable(content: GameContent, side: Side): boolean {
  return content.scenario.setup?.groups.some((g) => g.side === side) ?? false;
}

export function setupGroup(content: GameContent, id: string): SetupGroup {
  const g = content.scenario.setup?.groups.find((x) => x.id === id);
  if (!g) throw new Error(`Unknown set-up group ${id}`);
  return g;
}

const pointsId = (group: string, i: number) => `rp-setup-${group}-${i + 1}`;

/** Points a group may attach to units, waiting in its hex until they are (60.31). */
export function setupPoints(content: GameContent): ReplacementPoints[] {
  return (content.scenario.setup?.groups ?? []).flatMap((g) =>
    g.points ? Array.from({ length: g.points.count }, (_, i) => ({ id: pointsId(g.id, i), side: g.side, hex: canonicalHexId(g.points!.hex), type: g.points!.type, toe: 1, unitId: null, trainingLeft: 0 })) : [],
  );
}

/** What `side` may place in the state just created, group by group. */
export function setupPieces(content: GameContent, state: GameState, side: Side): SetupPiece[] {
  const { scenario } = content;
  const out: SetupPiece[] = [];
  for (const g of scenario.setup?.groups ?? []) {
    if (g.side !== side) continue;
    const add = (what: SetupPiece["what"], id: string, ids: readonly string[], start: HexId) => out.push({ id, group: g.id, what, ids, start });
    for (const u of scenario.units) if (u.setup === g.id && state.units[u.id]) add("unit", u.id, [u.id], state.units[u.id]!.hex);
    if (state.logistics) {
      // Numbered as createLogistics numbers them. The state does not say which were placed freely, or the enemy could read it there.
      const fits = (x: { readonly air?: boolean }) => x.air === undefined || x.air === !!state.air;
      const dumps = scenario.logistics!.dumps.filter(fits);
      dumps.forEach((x, i) => x.setup === g.id && add("dump", `dp${i + 1}`, [`dp${i + 1}`], x.hex));
      scenario.logistics!.convoys.filter(fits).forEach((c, i) => c.setup === g.id && add("convoy", `cv${dumps.length + i + 1}`, [`cv${dumps.length + i + 1}`], c.hex));
    } else {
      let n = 1;
      for (const s of supplySets(content, !!state.air)) {
        const ids = Array.from({ length: s.count ?? 1 }, () => `sup-${s.side === "axis" ? "ax" : "cw"}-${n++}`);
        if (s.setup === g.id) add("supply", ids[0]!, ids, s.hex);
      }
    }
    if (g.squadrons) for (const s of state.air?.squadrons ?? []) if (s.side === side && (isMapHex(s.hex) ? !g.area?.hexes || g.area.hexes.includes(s.hex) : g.bases?.includes(s.hex))) add("squadron", s.id, [s.id], s.hex);
    (scenario.start?.minefields ?? []).forEach((m, i) => m.setup === g.id && add("minefield", `mf-start-${i + 1}`, [`mf-start-${i + 1}`], canonicalHexId(m.hex)));
    for (const [h, group] of Object.entries(scenario.start?.fortSetup ?? {})) if (group === g.id) add("fort", `fort-${h}`, [canonicalHexId(h)], canonicalHexId(h));
    if (state.air) scenario.air!.facilities.forEach((f, i) => f.setup === g.id && add("facility", `field-${i}`, [String(i)], f.hex));
    (scenario.repairFacilities ?? []).forEach((f, i) => f.setup === g.id && add("workshop", `shop-${i}`, [String(i)], f.hex));
    if (g.points) for (let i = 0; i < g.points.count; i++) add("points", pointsId(g.id, i), [pointsId(g.id, i)], canonicalHexId(g.points.hex));
  }
  return out;
}

/** The set-up decision of the first of `sides` that has anything to place; null when none has. */
export function setupDecision(content: GameContent, state: GameState, sides: readonly Side[]): SetupDecision | null {
  for (const [i, side] of sides.entries()) {
    const pieces = setupPieces(content, state, side);
    if (pieces.length > 0) return { kind: "setup", side, pieces, then: sides.slice(i + 1) };
  }
  return null;
}

/** Where a piece is now; for points attached to a unit, the unit's hex. */
export function pieceHex(state: GameState, piece: SetupPiece): HexId {
  const id = piece.ids[0]!;
  switch (piece.what) {
    case "unit":
      return state.units[id]!.hex;
    case "supply":
      return state.supply[id]!.hex;
    case "dump":
      return state.logistics!.dumps.find((x) => x.id === id)!.hex;
    case "convoy":
      return state.logistics!.convoys.find((x) => x.id === id)!.hex;
    case "squadron":
      return state.air!.squadrons.find((x) => x.id === id)!.hex;
    case "points":
      return piece.unitId ? state.units[piece.unitId]!.hex : piece.start;
    case "minefield":
      return state.minefields.find((x) => x.id === id)!.hex;
    case "fort":
      return id;
    case "facility":
      return state.air!.facilities[Number(id)]!.hex;
    case "workshop":
      return state.workshops?.list?.[Number(id)]?.hex ?? piece.start;
  }
}

/**
 * Which side of the border a hex lies on. The border is given row by row as
 * the first hex east of it; a row without one goes by the nearest row that has.
 */
function eastOfBorder(content: GameContent): (hex: HexId) => boolean {
  const cols = new Map((content.scenario.setup?.border ?? []).map((h) => parseHexId(h)).map((c) => [c.row, c.col]));
  if (cols.size === 0) throw new Error("The scenario's set-up names no border");
  const rows = [...cols.keys()].sort((a, b) => a - b);
  return (hex) => {
    const { row, col } = parseHexId(hex);
    const near = rows.reduce((best, r) => (Math.abs(r - row) < Math.abs(best - row) ? r : best));
    return col >= cols.get(near)!;
  };
}

/** Is a hex land in the area, whatever stands there? */
function areaTest(content: GameContent, state: GameState, side: Side, area: SetupArea): (hex: HexId) => boolean {
  const only = area.hexes ? new Set(area.hexes.map(canonicalHexId)) : null;
  const east = area.border ? eastOfBorder(content) : null;
  const westOf = area.westOf ? parseHexId(area.westOf).col : null;
  const foes = [...new Set(Object.values(state.units).filter((u) => u.side !== side).map((u) => u.hex))];
  const closed = forbiddenFor(content, side);
  const gap = area.enemyBeyond ?? 0;
  const { hexes } = mapIndex(content);
  return (h) => {
    const info = hexes.get(h);
    if (!info || info.terrain.water || (only && !only.has(h)) || closed(h)) return false;
    const { col } = parseHexId(h);
    if (area.sections && !area.sections.some((s) => inSection(s, col))) return false;
    if (east && east(h) !== (area.border === "east")) return false;
    if (westOf !== null && col >= westOf) return false;
    if (area.within && hexDistance(h, area.within.of) > area.within.hexes) return false;
    return gap === 0 ? !foes.includes(h) : foes.every((f) => hexDistance(h, f) > gap);
  };
}

/** The land hexes of an area, whatever stands there. */
export function areaHexes(content: GameContent, state: GameState, side: Side, area: SetupArea): Set<HexId> {
  return new Set([...mapIndex(content).hexes.keys()].filter(areaTest(content, state, side, area)));
}

/** Each map section shares its last column with the first of the next, so such a hex is on both. */
function inSection(section: string, col: number): boolean {
  const first = SECTIONS.indexOf(section as (typeof SECTIONS)[number]) * 33 + 1;
  return col >= first && col <= first + 33;
}

/** A hex where a side's convoys may start: with a combat unit, a dump, or in a city, town or oasis (59.44). */
function convoyMayStart(content: GameContent, state: GameState, side: Side, hex: HexId): boolean {
  const place = mapIndex(content).places.get(hex);
  if (place && (place.majorCity || place.kind === "city" || place.kind === "town" || place.kind === "oasis")) return true;
  if (state.logistics!.dumps.some((x) => x.side === side && x.hex === hex)) return true;
  return Object.values(state.units).some((u) => u.side === side && u.hex === hex && isCombatUnit(content, u));
}

/** Why a piece may not stand in `hex`, given everything else where it is now; null if it may. `inArea` saves working the area out again. */
function placeError(content: GameContent, state: GameState, side: Side, piece: SetupPiece, hex: HexId, inArea?: (hex: HexId) => boolean): string | null {
  const g = setupGroup(content, piece.group);
  if (!g.area) return "These points go to a unit or wait where they are";
  const base = piece.what === "squadron" && g.bases?.includes(hex) === true;
  if (!base && !(inArea ?? areaTest(content, state, side, g.area))(hex)) return `${hex} is outside the area: ${g.label}`;
  const p = state.pending as SetupDecision;
  const same = p.kind === "setup" ? p.pieces.filter((x) => x.group === g.id && x.id !== piece.id && x.what === piece.what) : [];
  if (g.apart && same.some((x) => hexDistance(pieceHex(state, x), hex) < g.apart!)) return `They stand at least ${g.apart} hexes from each other`;
  // Pieces that change places leave the hex free for each other.
  if (g.swap && hex !== pieceHex(state, piece) && same.some((x) => pieceHex(state, x) === hex)) return null;
  const spot = siteOf(content, hex);
  switch (piece.what) {
    case "unit": {
      const u = state.units[piece.ids[0]!]!;
      return fitsStack(content, state, u, hex) ? null : `${hex} has no room for ${u.name}`;
    }
    case "supply": {
      const others = Object.values(state.supply).filter((s) => s.side === side && s.hex === hex && !piece.ids.includes(s.id)).length;
      const r = content.rules.supply;
      const limit = mapIndex(content).hexes.get(hex)?.place?.majorCity ? r.cityStackLimit : r.stackLimit;
      const depots = Object.values(state.supply).some((s) => s.side === side && s.depot && (s.hex === hex || piece.ids.includes(s.id)));
      if (g.perHex && !state.supply[piece.ids[0]!]!.dummy) {
        const real = same.filter((x) => pieceHex(state, x) === hex && !state.supply[x.ids[0]!]!.dummy).reduce((n, x) => n + x.ids.length, 0);
        if (real + piece.ids.length > g.perHex) return `No more than ${g.perHex} of these supply units go to one hex`;
      }
      return others + piece.ids.length <= limit + (depots ? 1 : 0) ? null : `${hex} has no room for more supply units`;
    }
    case "dump": {
      const dump = state.logistics!.dumps.find((x) => x.id === piece.ids[0])!;
      const here = state.logistics!.dumps.filter((x) => x.side === side && x.hex === hex && x !== dump);
      if (here.length > 0 && (dump.dummy || here.some((x) => x.dummy))) return "A dummy dump needs a hex without another dump";
      // An air facility has a dump of its own (59.53).
      if (dump.dummy && state.air?.facilities.some((f) => f.hex === hex)) return "A dummy dump may not be placed at an air facility";
      const limit = dumpLimit(content, hex);
      if (limit && KINDS.some((k) => [dump, ...here].reduce((n, x) => n + x[k], 0) > limit[k])) return `${hex} cannot hold that much supply`;
      return null;
    }
    case "convoy":
      if (g.cap && hexDistance(hex, g.cap.of) <= g.cap.hexes) {
        const { of, hexes, trucks } = g.cap;
        const near = [piece, ...same.filter((x) => hexDistance(pieceHex(state, x), of) <= hexes)].map((x) => state.logistics!.convoys.find((c) => c.id === x.id)!.trucks);
        if ((["light", "medium", "heavy"] as const).some((k) => near.reduce((n, t) => n + t[k], 0) > trucks[k])) return `No more than ${trucks.light} light, ${trucks.medium} medium and ${trucks.heavy} heavy trucks may start within ${hexes} hexes of there`;
      }
      return convoyMayStart(content, state, side, hex) ? null : "Trucks start with a combat unit, at a dump, or in a city, town or oasis";
    case "minefield":
      if (state.minefields.some((m) => m.hex === hex && m.id !== piece.id)) return "There is a minefield there already";
      return spot.mines || [piece, ...same].some((x) => x.start === hex) ? null : "Minefields go only in clear, gravel or rough hexes outside major cities (24.35)";
    case "fort":
      return hex !== piece.ids[0] && (state.fortLevels[hex] ?? 0) > 0 ? "There is a fortification there already" : spot.fort ? null : "No fortifications in that terrain (24.44)";
    case "workshop":
      return repairFacilities(content, state).some((f, i) => f.hex === hex && i !== Number(piece.ids[0])) ? "There is a repair facility there already" : spot.place ? null : "It goes to a village or city";
    case "facility": {
      const f = state.air!.facilities[Number(piece.ids[0])]!;
      if (state.air!.facilities.some((x) => x.hex === hex && x !== f && onWater(x) === onWater(f))) return "There is an air facility there already";
      if (f.kind === "basin" || f.kind === "alighting") return spot.coast || hex === piece.start ? null : "Flying boat facilities are on the coast (24.73)";
      return spot.field ? null : "Fields are only in clear, rough, desert or gravel hexes, or in major cities (24.73)";
    }
    case "squadron": {
      const f = state.air!.facilities.find((x) => x.hex === hex);
      if (!f || (f.side && f.side !== side) || (f.fromTurn ?? 0) > state.clock.turn) return "Squadrons start at air facilities";
      const sq = state.air!.squadrons.find((s) => s.id === piece.ids[0])!;
      const water = f.kind === "basin" || f.kind === "alighting";
      if (sq.planes.some((p) => p.ready + p.unready > 0 && !!aircraft(content, p.type).flyingBoat !== water)) return "Flying boats use basins and alighting areas, other planes airfields and strips";
      const others = state.air!.squadrons.filter((s) => s.hex === hex && s !== sq).length;
      return others < f.level || swapsWith(content, state, sq, hex) ? null : `The facility at ${hex} is full`;
    }
    case "points":
      return "These points go to a unit or wait where they are";
  }
}

/** What the ground of a hex allows. */
function siteOf(content: GameContent, hex: HexId) {
  const info = mapIndex(content).hexes.get(hex);
  const { construction, air } = content.rules;
  const city = info?.place?.majorCity === true;
  return {
    mines: !city && !!info && (construction?.minefieldTerrain.includes(info.terrain.id) ?? false),
    fort: !city && !!info && !construction?.noFortTerrain.includes(info.terrain.id),
    field: city || (!!info && (air?.fieldTerrain ?? []).includes(info.terrain.id)),
    coast: coastalHexes(content).includes(hex),
    place: !!info?.place,
  };
}

/** A strip has room for one squadron: another one sent there changes places with it. */
function swapsWith(content: GameContent, state: GameState, sq: Squadron, hex: HexId): Squadron | null {
  const f = state.air!.facilities.find((x) => x.hex === hex);
  const [there, ...more] = state.air!.squadrons.filter((s) => s.hex === hex && s !== sq);
  if (!f || f.level !== 1 || !there || more.length > 0 || there.side !== sq.side) return null;
  const boats = (s: Squadron) => s.planes.some((x) => aircraft(content, x.type).flyingBoat);
  return boats(there) === boats(sq) ? there : null;
}

/** Every other hex a piece may be put in now. */
export function setupHexes(content: GameContent, state: GameState, pieceId: string): Set<HexId> {
  const p = state.pending;
  const piece = p.kind === "setup" ? p.pieces.find((x) => x.id === pieceId) : undefined;
  const area = piece && setupGroup(content, piece.group).area;
  if (p.kind !== "setup" || !piece || !area) return new Set();
  const inArea = areaTest(content, state, p.side, area);
  const now = pieceHex(state, piece);
  const bases = piece.what === "squadron" ? (setupGroup(content, piece.group).bases ?? []) : [];
  return new Set([...bases, ...mapIndex(content).hexes.keys()].filter((h) => h !== now && !placeError(content, state, p.side, piece, h, inArea)));
}

/** Units a group's points may be attached to: any of the side's, but no two points to the same one (60.31). */
export function setupUnits(state: GameState, pieceId: string): Unit[] {
  const p = state.pending;
  const piece = p.kind === "setup" ? p.pieces.find((x) => x.id === pieceId) : undefined;
  if (p.kind !== "setup" || piece?.what !== "points") return [];
  const taken = new Set(p.pieces.filter((x) => x.group === piece.group && x !== piece).map((x) => x.unitId));
  return Object.values(state.units).filter((u) => u.side === p.side && !taken.has(u.id));
}

/** A piece of the same group that would change places with this one if it went to the hex. */
export function setupSwap(content: GameContent, state: GameState, pieceId: string, hex: HexId): SetupPiece | undefined {
  const p = state.pending;
  const piece = p.kind === "setup" ? p.pieces.find((x) => x.id === pieceId) : undefined;
  if (p.kind !== "setup" || !piece || !setupGroup(content, piece.group).swap) return undefined;
  return p.pieces.find((x) => x !== piece && x.group === piece.group && x.what === piece.what && pieceHex(state, x) === hex);
}

/** Pieces that may not stay where they are, with the reason: trucks whose unit or dump was moved away. */
export function setupProblems(content: GameContent, state: GameState): { readonly piece: SetupPiece; readonly error: string }[] {
  const p = state.pending;
  if (p.kind !== "setup") return [];
  const out: { piece: SetupPiece; error: string }[] = [];
  for (const piece of p.pieces) {
    const g = setupGroup(content, piece.group);
    if (!g.area) continue;
    const error = placeError(content, state, p.side, piece, pieceHex(state, piece));
    if (error) out.push({ piece, error });
    else {
      const wrong = shareError(content, state, piece, p.pieces) ?? mustError(content, state, piece, p.pieces);
      if (wrong) out.push({ piece, error: wrong });
    }
  }
  return out;
}

/** Whether anything is a dummy. */
function isDummy(state: GameState, x: SetupPiece): boolean {
  const id = x.ids[0]!;
  if (x.what === "supply") return state.supply[id]!.dummy === true;
  if (x.what === "dump") return state.logistics!.dumps.find((o) => o.id === id)!.dummy;
  return false;
}

/** The first piece of a group answers for the places that need one (63.35, 63.76). */
function mustError(content: GameContent, state: GameState, piece: SetupPiece, pieces: readonly SetupPiece[]): string | null {
  const { must } = setupGroup(content, piece.group);
  const all = pieces.filter((x) => x.group === piece.group);
  if (!must || all[0] !== piece) return null;
  const bare = must.filter((h) => !all.some((x) => pieceHex(state, x) === canonicalHexId(h) && !isDummy(state, x)));
  return bare.length > 0 ? `One of these has to be at ${bare.join(", ")}` : null;
}

/** Why a dump may not start with what it holds, or null: the largest and smallest part of the group's supplies (61.36, 61.44, 62.35). */
function shareError(content: GameContent, state: GameState, piece: SetupPiece, pieces: readonly SetupPiece[]): string | null {
  const { share } = setupGroup(content, piece.group);
  if (!share || piece.what !== "dump") return null;
  const dump = (x: SetupPiece) => state.logistics!.dumps.find((o) => o.id === x.ids[0])!;
  const own = dump(piece);
  if (own.dummy) return null;
  const all = pieces.filter((x) => x.group === piece.group && x.what === "dump").map(dump);
  for (const k of KINDS) {
    const total = all.reduce((n, x) => n + x[k], 0);
    if (total === 0) continue;
    // A point more or less for what does not divide evenly.
    if (share.max && own[k] > Math.ceil(total * share.max)) return `No more than ${Math.round(share.max * 100)}% of the ${k} may be in one dump: ${Math.ceil(total * share.max)}`;
    if (share.min && own[k] < Math.floor(total * share.min)) return `At least ${Math.round(share.min * 100)}% of the ${k} must be in each dump: ${Math.floor(total * share.min)}`;
    if (share.least && own[k] < share.least) return `Each dump needs at least ${share.least} ${k}`;
  }
  return null;
}

function put(d: Draft, piece: SetupPiece, hex: HexId, swap = false) {
  for (const id of piece.ids) {
    if (piece.what === "unit") {
      const u = d.s.units[id]!;
      u.hex = hex;
      u.homeHex = hex;
      delete u.onRoad;
    } else if (piece.what === "supply") d.s.supply[id]!.hex = hex;
    else if (piece.what === "dump") d.s.logistics!.dumps.find((x) => x.id === id)!.hex = hex;
    else if (piece.what === "convoy") d.s.logistics!.convoys.find((x) => x.id === id)!.hex = hex;
    else if (piece.what === "squadron") {
      const sq = d.s.air!.squadrons.find((x) => x.id === id)!;
      const other = swap ? swapsWith(d.content, d.s as GameState, sq as Squadron, hex) : null;
      if (other) (other as Mut<Squadron>).hex = sq.hex;
      sq.hex = hex;
    } else if (piece.what === "minefield") d.s.minefields.find((x) => x.id === id)!.hex = hex;
    else if (piece.what === "fort") {
      const { [id]: level = 1, ...rest } = d.s.fortLevels;
      d.s.fortLevels = { ...rest, [hex]: level };
      (piece as Mut<SetupPiece>).ids = [hex];
    } else if (piece.what === "workshop") setFacilities(d, repairFacilities(d.content, d.s as GameState).map((f, i) => (i === Number(id) ? { ...f, hex, side: setupGroup(d.content, piece.group).side } : f)));
    else if (piece.what === "facility") moveField(d, Number(id), hex);
  }
}

/** An air facility goes elsewhere before play, with the squadrons and the supplies that are there for it. */
function moveField(d: Draft, i: number, hex: HexId) {
  const { side } = d.content.scenario.setup!.groups.find((g) => g.id === d.content.scenario.air!.facilities[i]!.setup)!;
  const f = d.s.air!.facilities[i]!;
  const from = f.hex;
  f.hex = hex;
  for (const sq of d.s.air!.squadrons) if (sq.side === side && sq.hex === from) sq.hex = hex;
  const logi = d.s.logistics;
  if (!logi) return;
  // Numbered as createLogistics numbers them: those meant for the facility go with it.
  const start = d.content.scenario.air!.facilities[i]!.hex;
  const listed = d.content.scenario.logistics!.dumps.filter((x) => x.air === undefined || x.air);
  listed.forEach((x, n) => {
    const dump = logi.dumps.find((o) => o.id === `dp${n + 1}`);
    if (x.air && x.side === side && x.hex === start && !x.setup && dump?.hex === from) dump.hex = hex;
  });
}

const reorganized = (state: GameState, side: Side): GameState => ({ ...state, pending: { kind: "movement", side, movableUnits: [] } });

/** The state as the rules on attaching and detaching see it: before play units in one hex may be put together as their owner likes (39.2). */
export function forReorganizing(state: GameState): GameState {
  return state.pending.kind === "setup" ? reorganized(state, state.pending.side) : state;
}

/** Remember what the side started with, before its units, supplies or trucks are changed. */
function keepBefore(d: Draft) {
  const p = d.s.pending as Mut<SetupDecision>;
  if (p.before) return;
  // The points placed with units are remembered as not yet placed.
  const placed = p.pieces.flatMap((x) => (x.unitId ? [[x, x.unitId] as const] : []));
  for (const [x] of placed) attachPoint(d, x, null);
  const own = <T extends { side: Side }>(list: readonly T[]) => list.filter((x) => x.side === p.side);
  p.before = JSON.parse(
    JSON.stringify({
      pieces: p.pieces,
      units: Object.fromEntries(Object.entries(d.s.units).filter(([, u]) => u.side === p.side)),
      ...(d.s.logistics ? { dumps: own(d.s.logistics.dumps), convoys: own(d.s.logistics.convoys) } : {}),
    }),
  );
  for (const [x, unitId] of placed) attachPoint(d, x, unitId);
}

/** Attach or detach a unit before play, for nothing (39.2). */
export function reorganizeSetup(d: Draft, side: Side, cmd: { readonly type: "Attach"; readonly unitId: string; readonly parentId: string } | { readonly type: "Detach"; readonly unitId: string; readonly memberId: string }): string | null {
  const p = d.s.pending as Mut<SetupDecision>;
  if (p.kind !== "setup" || p.side !== side) return "Not setting up now";
  const state = reorganized(d.s as GameState, side);
  const err = cmd.type === "Attach" ? attachError(d.content, state, side, cmd.unitId, cmd.parentId) : detachError(d.content, state, side, cmd.unitId, cmd.memberId);
  if (err) return err;
  if (p.pieces.some((x) => x.unitId && (x.unitId === cmd.unitId || (cmd.type === "Attach" && x.unitId === cmd.parentId)))) return "Take back the points placed with it first";
  keepBefore(d);
  const pieceOf = (id: string) => p.pieces.find((x) => x.what === "unit" && x.id === id);
  const main = pieceOf(cmd.type === "Attach" ? cmd.parentId : cmd.unitId);
  const stays = cmd.type === "Attach" && main && pieceOf(cmd.unitId)?.group !== main.group;
  const had = new Set(Object.keys(d.s.units));
  const events = d.events.length;
  d.s.pending = state.pending as Mut<Decision>;
  const cpa = (u: Unit) => unitCpa(d.content, u);
  const failed = cmd.type === "Attach" ? attach(d, side, cmd.unitId, cmd.parentId, cpa) : detach(d, side, cmd.unitId, cmd.memberId, cpa);
  d.s.pending = p as Mut<Decision>;
  if (failed) return failed;
  d.events.length = events;
  for (const u of Object.values(d.s.units)) {
    if (u.side !== side) continue;
    u.cpSpent = 0;
    if (had.has(u.id)) continue;
    u.cohesion = 0;
    if (main) p.pieces.push({ id: u.id, group: main.group, what: "unit", ids: [u.id], start: main.start });
  }
  // A formation that takes in a unit with a place of its own stays with it.
  p.pieces = p.pieces.filter((x) => x.what !== "unit" || (d.s.units[x.id] && !(stays && x === main)));
  return null;
}

/** May one unit's first line trucks go to the other before play (59.42, 61.43)? */
export function mayShareTrucks(content: GameContent, from: Unit, to: Unit): boolean {
  return from.hex === to.hex || (from.nation === to.nation && content.scenario.setup?.freeTrucks?.includes(from.side) === true);
}

/** First line trucks go from one unit to another in the hex (59.42). */
export function trucksSetup(d: Draft, side: Side, fromId: string, toId: string, trucks: Trucks): string | null {
  const p = d.s.pending as Mut<SetupDecision>;
  if (p.kind !== "setup" || p.side !== side) return "Not setting up now";
  const from = d.s.units[fromId];
  const to = d.s.units[toId];
  if (!from || !to || from === to || from.side !== side || to.side !== side || !mayShareTrucks(d.content, from as Unit, to as Unit)) return "Trucks go between two of your units in one hex";
  const kinds = ["light", "medium", "heavy"] as const;
  if (kinds.some((k) => !Number.isInteger(trucks[k]) || trucks[k] < 0 || trucks[k] > from.trucks[k]) || totalTrucks(trucks) === 0) return `${from.name} does not have those trucks`;
  keepBefore(d);
  for (const k of kinds) {
    from.trucks[k] -= trucks[k];
    to.trucks[k] += trucks[k];
  }
  for (const u of [from, to]) if (u.log) u.log = newUnitLogistics(d.content, u as Unit, true) as Mut<Unit>["log"];
  return null;
}

/** Supplies go from one dump of a group to another (61.36, 62.35, 63.35). */
export function shareSetup(d: Draft, side: Side, fromId: string, toId: string, supplies: Supplies): string | null {
  const p = d.s.pending as Mut<SetupDecision>;
  if (p.kind !== "setup" || p.side !== side) return "Not setting up now";
  const [from, to] = [fromId, toId].map((id) => p.pieces.find((x) => x.id === id && x.what === "dump"));
  if (!from || !to || from === to || from.group !== to.group || !setupGroup(d.content, from.group).share) return "These two dumps do not share their supplies";
  const [a, b] = [from, to].map((x) => d.s.logistics!.dumps.find((o) => o.id === x.id)!) as [Mut<GameStateDump>, Mut<GameStateDump>];
  if (a.dummy || b.dummy) return "A dummy dump holds nothing";
  if (KINDS.some((k) => !Number.isInteger(supplies[k]) || supplies[k] < 0 || supplies[k] > a[k]) || KINDS.every((k) => supplies[k] === 0)) return "The dump does not hold that much";
  keepBefore(d);
  for (const k of KINDS) {
    a[k] -= supplies[k];
    b[k] += supplies[k];
  }
  return null;
}

/** What a convoy carries at the start: anything its trucks have room for (59.45). */
export function loadSetup(d: Draft, side: Side, pieceId: string, cargo: Supplies): string | null {
  const p = d.s.pending as Mut<SetupDecision>;
  if (p.kind !== "setup" || p.side !== side) return "Not setting up now";
  const convoy = p.pieces.some((x) => x.id === pieceId && x.what === "convoy") ? d.s.logistics!.convoys.find((c) => c.id === pieceId) : undefined;
  if (!convoy) return "Not a convoy you may load";
  if (KINDS.some((k) => !Number.isInteger(cargo[k]) || cargo[k] < 0)) return "Whole points only";
  if (loadFraction(d.content, convoy.trucks as Trucks, cargo) > 1 + 1e-9) return "Its trucks have no room for that";
  keepBefore(d);
  convoy.cargo = { ...cargo };
  return null;
}

/** Move a group's point to a unit, or back to where it waits. */
function attachPoint(d: Draft, piece: Mut<SetupPiece>, unitId: string | null) {
  const type = setupGroup(d.content, piece.group).points!.type;
  const reload = (u: Mut<Unit>) => {
    if (u.log) u.log = newUnitLogistics(d.content, u as Unit, true) as Mut<Unit>["log"];
  };
  if (piece.unitId) {
    const u = d.s.units[piece.unitId]!;
    // The point was added last, so an armoured car the unit had anyway stays.
    u.elements.splice(u.elements.map((e) => e.type === type && !e.group).lastIndexOf(true), 1);
    u.startToe -= 1;
    reload(u);
    delete piece.unitId;
  } else if (unitId) d.s.replacements = d.s.replacements.filter((r) => r.id !== piece.id);
  if (unitId) {
    const u = d.s.units[unitId]!;
    u.elements.push({ type, toe: 1, max: 1 });
    u.startToe += 1;
    reload(u);
    piece.unitId = unitId;
  } else if (!d.s.replacements.some((r) => r.id === piece.id)) {
    d.s.replacements.push(setupPoints(d.content).find((r) => r.id === piece.id)! as Mut<ReplacementPoints>);
  }
}

/** One change to the set-up: a piece to a hex (part of a convoy with `trucks`), or points to a unit or back (`unitId` null). */
export function placeSetup(d: Draft, side: Side, pieceId: string, to: { readonly hex?: HexId; readonly unitId?: string | null; readonly trucks?: Trucks }): string | null {
  const p = d.s.pending as Mut<SetupDecision>;
  if (p.kind !== "setup" || p.side !== side) return "Not setting up now";
  const piece = p.pieces.find((x) => x.id === pieceId);
  if (!piece) return "That may not be placed freely in this scenario";
  const state = d.s as GameState;
  if (piece.what === "points") {
    if (to.unitId === undefined) return "These points go to a unit or wait where they are";
    if (to.unitId !== null && !setupUnits(state, pieceId).some((u) => u.id === to.unitId)) return "That unit cannot take the point: it is not yours, or has the other one";
    attachPoint(d, piece, to.unitId);
    return null;
  }
  if (!to.hex) return "Pick a hex";
  const hex = canonicalHexId(to.hex);
  const err = placeError(d.content, state, side, piece as SetupPiece, hex);
  if (err) return err;
  if (piece.what === "convoy" && to.trucks) {
    const from = d.s.logistics!.convoys.find((c) => c.id === piece.ids[0])!;
    const t = to.trucks;
    const kinds = ["light", "medium", "heavy"] as const;
    if (kinds.some((k) => !Number.isInteger(t[k]) || t[k] < 0 || t[k] > from.trucks[k]) || totalTrucks(t) === 0) return "The convoy does not have those trucks";
    if (hex === from.hex) return "The trucks are already there";
    if (kinds.some((k) => t[k] < from.trucks[k])) {
      for (const k of kinds) from.trucks[k] -= t[k];
      const id = `cv${d.s.nextId++}`;
      // Each part keeps its share of the load.
      const part = shareOf(d.content, t, from.trucks as Trucks, from.cargo as Supplies);
      for (const k of KINDS) from.cargo[k] -= part[k];
      evenOut(d.content, t, part, from.trucks as Trucks, from.cargo as Supplies);
      evenOut(d.content, from.trucks as Trucks, from.cargo as Supplies, t, part);
      d.s.logistics!.convoys.push({ ...from, id, hex, trucks: { ...t }, cargo: part });
      p.pieces.push({ ...piece, id, ids: [id], partOf: piece.partOf ?? piece.id });
      mergeConvoys(d, hex);
      return null;
    }
  }
  const from = pieceHex(state, piece as SetupPiece);
  const other = setupGroup(d.content, piece.group).swap && hex !== from ? p.pieces.find((x) => x !== piece && x.group === piece.group && x.what === piece.what && pieceHex(state, x as SetupPiece) === hex) : undefined;
  if (other) put(d, other as SetupPiece, from);
  put(d, piece as SetupPiece, hex, true);
  if (piece.what === "convoy") mergeConvoys(d, hex);
  return null;
}

/** What part of a load goes with some of the trucks, the others being `rest`. */
function shareOf(content: GameContent, part: Trucks, rest: Trucks, cargo: Supplies): Supplies {
  const out = { ...cargo };
  for (const k of KINDS) {
    const [a, b] = [truckCapacity(content, part, k), truckCapacity(content, rest, k)];
    out[k] = a + b > 0 ? Math.floor((cargo[k] * a) / (a + b)) : 0;
  }
  return out;
}

/**
 * Kinds of truck carry different amounts of each supply, so a share by kind can leave one part over its capacity.
 * Supplies move from the overloaded part `a` to `b` while `b` has room, the kind that fits `b` best first.
 */
function evenOut(content: GameContent, ta: Trucks, a: Mut<Supplies>, tb: Trucks, b: Mut<Supplies>) {
  for (let guard = 0; guard < 8 && loadFraction(content, ta, a) > 1 + 1e-9; guard++) {
    const excess = loadFraction(content, ta, a) - 1;
    const slack = 1 - loadFraction(content, tb, b);
    const kinds = KINDS.filter((k) => a[k] > 0 && truckCapacity(content, ta, k) > 0 && truckCapacity(content, tb, k) > 0).sort(
      (x, y) => truckCapacity(content, tb, y) / truckCapacity(content, ta, y) - truckCapacity(content, tb, x) / truckCapacity(content, ta, x),
    );
    const k = kinds[0];
    if (!k || slack <= 0) return;
    // A full convoy split in two may need part of a point to fit (cargo is not whole points once trucks are lost either).
    const n = Math.min(a[k], excess * truckCapacity(content, ta, k), slack * truckCapacity(content, tb, k));
    if (n <= 0) return;
    a[k] -= n;
    b[k] += n;
  }
}

/** Trucks of the same group brought to one hex are one convoy again. */
function mergeConvoys(d: Draft, hex?: HexId) {
  const p = d.s.pending as Mut<SetupDecision>;
  const logi = d.s.logistics!;
  for (const piece of [...p.pieces]) {
    if (piece.what !== "convoy" || !piece.partOf) continue;
    const part = logi.convoys.find((c) => c.id === piece.id)!;
    if (hex && part.hex !== hex) continue;
    const root = piece.partOf;
    const into = p.pieces.find((x) => x !== piece && (x.id === root || x.partOf === root) && logi.convoys.find((c) => c.id === x.id)!.hex === part.hex);
    if (!into) continue;
    const c = logi.convoys.find((x) => x.id === into.id)!;
    for (const k of ["light", "medium", "heavy"] as const) c.trucks[k] += part.trucks[k];
    for (const k of KINDS) c.cargo[k] += part.cargo[k];
    logi.convoys = logi.convoys.filter((x) => x !== part);
    p.pieces = p.pieces.filter((x) => x !== piece);
  }
}

/** Put everything back where the scenario suggests. */
export function resetSetup(d: Draft, side: Side): string | null {
  const p = d.s.pending as Mut<SetupDecision>;
  if (p.kind !== "setup" || p.side !== side) return "Not setting up now";
  for (const piece of p.pieces) if (piece.what === "points") attachPoint(d, piece, null);
  if (p.before) {
    const { before } = p;
    d.s.units = { ...Object.fromEntries(Object.entries(d.s.units).filter(([, u]) => u.side !== side)), ...before.units };
    const logi = d.s.logistics;
    if (logi && before.dumps && before.convoys) {
      logi.dumps = [...logi.dumps.filter((x) => x.side !== side), ...before.dumps];
      logi.convoys = [...logi.convoys.filter((x) => x.side !== side), ...before.convoys];
    }
    // Pieces that are not units, dumps or trucks stand where they are until they are put back below.
    const now = new Map(p.pieces.map((x) => [x.id, x]));
    p.pieces = before.pieces.map((x) => (x.what === "fort" ? (now.get(x.id) ?? x) : x)).map(({ unitId: _, ...x }) => x);
    delete p.before;
  }
  for (const piece of p.pieces) {
    if (piece.what === "points") continue;
    else put(d, piece as SetupPiece, piece.start);
  }
  if (d.s.logistics) mergeConvoys(d);
  return null;
}

/** End this side's set-up. Returns an error, or null with the next side's set-up pending or, when `open`, play to begin. */
export function finishSetup(d: Draft, side: Side): { readonly error: string } | { readonly open: boolean } {
  const p = d.s.pending as Mut<SetupDecision>;
  if (p.kind !== "setup" || p.side !== side) return { error: "Not setting up now" };
  const bad = setupProblems(d.content, d.s as GameState)[0];
  if (bad) return { error: bad.error };
  // Supplies placed together become one dump (59.52). Dumps the scenario itself has in one hex, left there, stay as it
  // has them, so that a set-up left as suggested starts the same game.
  const logi = d.s.logistics;
  if (logi) {
    const moved = new Set(p.pieces.filter((x) => x.what === "dump" && pieceHex(d.s as GameState, x as SetupPiece) !== x.start).flatMap((x) => x.ids));
    for (const x of [...logi.dumps]) {
      const into = logi.dumps.find((o) => o.side === side && o.hex === x.hex && !o.dummy);
      if (x.side !== side || x.dummy || !into || into === x) continue;
      if (!moved.has(x.id) && !moved.has(into.id)) continue;
      for (const k of KINDS) into[k] += x[k];
      logi.dumps = logi.dumps.filter((o) => o !== x);
    }
  }
  // A field moved to ground nobody held is the side's from now on; one left where the scenario has it changes nothing.
  for (const x of p.pieces) {
    if (x.what !== "facility" && x.what !== "workshop") continue;
    const at = pieceHex(d.s as GameState, x as SetupPiece);
    if (at !== x.start) d.s.control[at] ??= side;
  }
  d.events.push({ type: "SetupDone", side });
  const next = setupDecision(d.content, d.s as GameState, p.then);
  if (next) d.s.pending = next as Mut<Decision>;
  return { open: next === null };
}
