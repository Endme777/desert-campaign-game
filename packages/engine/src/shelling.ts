/**
 * Guns and warships firing at places instead of troops (12.5): cities and
 * fortifications, roads, railroads, supply dumps, air facilities and water
 * pipelines. The dice are read on the Air Bombardment Table (41.5): with raw
 * barrage points in place of bomb points against dumps and air facilities
 * (12.54), else with actual points in columns of their own (12.53). What the
 * hit does is the same as for bombs.
 */
import { hitSite, tableResult } from "./air.js";
import { fortLevel } from "./construction.js";
import type { ColumnTable, GameContent, Side } from "./content.js";
import { otherSide } from "./content.js";
import type { DiceThrow } from "./dice.js";
import { tens } from "./dice.js";
import type { Draft } from "./draft.js";
import { twoDice } from "./draft.js";
import { bombardStrength, landGuns } from "./fleet.js";
import type { HexId } from "./hex.js";
import { neighbourIds } from "./hex.js";
import { repairFacilities } from "./sites.js";
import type { GameState, SiteKind, SiteTarget, Unit } from "./state.js";
import { combatToe } from "./units.js";
import { railAt, roadWhole } from "./works.js";

/** What of the enemy's, or of use to him, can be shot at in a hex; nothing where the side has troops itself. */
export function sitesAt(content: GameContent, state: GameState, side: Side, hex: HexId): SiteKind[] {
  if (!content.rules.air?.bombing.barrageColumns) return [];
  if (Object.values(state.units).some((u) => u.side === side && u.hex === hex)) return [];
  const enemy = otherSide(side);
  const out: SiteKind[] = [];
  const mine = state.control[hex] === side;
  const workshop = repairFacilities(content, state).some((f) => f.hex === hex && f.kind === "temporary" && (f.side ?? state.control[hex]) === enemy);
  if (!mine && (fortLevel(content, state, hex) > 0 || workshop)) out.push("fortification");
  if (state.logistics?.dumps.some((x) => x.side === enemy && x.hex === hex)) out.push("dump");
  if (state.air?.facilities.some((f) => f.hex === hex && f.level > 0 && f.kind !== "alighting" && (f.side === enemy || state.control[hex] === enemy))) out.push("facility");
  if (state.logistics?.pipelines?.some((x) => x.side === enemy && x.hex === hex)) out.push("pipeline");
  if (!mine && roadWhole(content, state.works, hex)) out.push("road");
  if (!mine && railAt(content, state.works, hex)) out.push("railroad");
  return out;
}

/** Places a unit's guns can fire at: those next to it. */
export function sitesFor(content: GameContent, state: GameState, u: Unit): SiteTarget[] {
  if (u.cohesion <= content.rules.cohesion.cannotAct || u.reserve > 0 || combatToe(content, u) <= 0 || landGuns(content, u).length === 0) return [];
  return near(content, state, u.side, neighbourIds(u.hex));
}

/** Places a warship can fire at (12.55). */
export function sitesForShip(content: GameContent, state: GameState, shipId: string): SiteTarget[] {
  const ship = state.ships.find((s) => s.id === shipId);
  if (!ship || ship.at === "port" || ship.at === "malta") return [];
  return near(content, state, "commonwealth", [ship.at, ...neighbourIds(ship.at)].filter((h) => bombardStrength(content, ship, h) > 0));
}

function near(content: GameContent, state: GameState, side: Side, hexes: readonly HexId[]): SiteTarget[] {
  return hexes.flatMap((hex) => {
    const kinds = sitesAt(content, state, side, hex);
    return kinds.length > 0 ? [{ hex, kinds }] : [];
  });
}

/** Everything the side's guns and warships can fire at now. */
export function siteTargets(content: GameContent, state: GameState, side: Side): SiteTarget[] {
  const out = new Map<HexId, SiteTarget>();
  for (const u of Object.values(state.units)) if (u.side === side) for (const t of sitesFor(content, state, u)) out.set(t.hex, t);
  if (side === "commonwealth") for (const s of state.ships ?? []) for (const t of sitesForShip(content, state, s.id)) out.set(t.hex, t);
  return [...out.values()].sort((a, b) => a.hex.localeCompare(b.hex));
}

/** Worth stopping play for: a stretch of road or track is nearly always in reach, so the player has to ask for that. */
export const worthAsking = (list: readonly SiteTarget[]): boolean => list.some((t) => t.kinds.some((k) => k !== "road" && k !== "railroad"));

export interface SiteHit {
  readonly side: Side;
  readonly hex: HexId;
  readonly site: SiteKind;
  readonly strength: number;
  readonly roll: number;
  readonly result: number;
  readonly dice: DiceThrow[];
  readonly ship?: string;
}

/** Throw for the guns, given their raw and their actual points. */
export function shootAtSite(d: Draft, side: Side, hex: HexId, site: SiteKind, raw: number, actual: number, ship?: string): SiteHit {
  const b = d.content.rules.air!.bombing;
  const bulk = site === "dump" || site === "facility";
  const own = (t: ColumnTable<number>): ColumnTable<number> => ({ ...t, columns: b.barrageColumns! });
  const table = site === "dump" ? b.dump : site === "facility" ? b.facility : own(site === "road" ? b.road! : site === "fortification" ? b.fortification : b.railroad!);
  const strength = Math.floor(bulk ? raw : actual);
  const thrown = twoDice(d);
  const result = strength > 0 ? (tableResult(table, strength, thrown.twoDigit) ?? 0) : 0;
  return { side, hex, site, strength, roll: thrown.twoDigit, result, dice: [tens("siteFire", thrown, { side, got: result })], ...(ship ? { ship } : {}) };
}

export function applySiteHit(d: Draft, h: SiteHit) {
  d.events.push({ type: "SiteShelled", side: h.side, hex: h.hex, site: h.site, strength: h.strength, roll: h.roll, result: h.result, dice: h.dice, ...(h.ship ? { ship: h.ship } : {}) });
  if (h.result > 0) hitSite(d, h.side, h.hex, h.site, h.result, h.dice, true, true);
}
