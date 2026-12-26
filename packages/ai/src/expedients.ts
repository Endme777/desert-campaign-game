/**
 * The computer's field expedients in the Logistics Game, where a player would use them:
 * - blowing its own dump, and poisoning a town's well, when the enemy is about to take the hex (54.14, 52.16);
 * - sweetening a poisoned well it holds (52.17);
 * - siphoning fuel from a unit with plenty to one stranded in the same hex with none at hand (49.17);
 * - in the Construction Segment: blocking a harbor it is about to lose, clearing one it holds, and laying water
 *   pipeline where its engineers stand among thirsty troops (55.2, 52.2).
 */
import type { Command, GameContent, GameState, HexId, ProjectKind, Side, Unit } from "@desert/engine";
import {
  blowError,
  combatToe,
  constructionError,
  dummyDumpError,
  dumpError,
  fuelCapacity,
  hasEngineers,
  hexDistance,
  isCombatUnit,
  pipedHexes,
  poisonError,
  siphonError,
  unitCpa,
  limitedWell,
  wellAt,
  railroadOnly,
} from "@desert/engine";

/** Enemy combat units this close to a hex are about to reach it. */
const THREAT_RANGE = 2;
/** Our combat units this close to the hex count as its defenders. */
const DEFENCE_RANGE = 1;
/** A unit with less fuel than this share of its tanks is stranded. */
const STRANDED = 0.25;
/** A unit with more than this share of its tanks can spare the rest. */
const PLENTY = 0.6;

/** Where the combat units of each side stand, worked out once for a decision. */
interface Positions {
  readonly enemy: readonly HexId[];
  readonly own: readonly HexId[];
}

function positions(content: GameContent, state: GameState, side: Side): Positions {
  const enemy: HexId[] = [];
  const own: HexId[] = [];
  for (const u of Object.values(state.units)) {
    if (!isCombatUnit(content, u)) continue;
    if (u.side !== side) enemy.push(u.hex);
    else if (combatToe(content, u) > 0) own.push(u.hex);
  }
  return { enemy, own };
}

function within(hexes: readonly HexId[], hex: HexId, range: number): number {
  let n = 0;
  for (const h of hexes) if (hexDistance(h, hex) <= range) n++;
  return n;
}

function falls(p: Positions, hex: HexId): boolean {
  const enemy = within(p.enemy, hex, THREAT_RANGE);
  return enemy > 0 && enemy > within(p.own, hex, DEFENCE_RANGE);
}

/**
 * The hex will most likely fall: enemy combat units close by and more of them than our own combat units in and next to
 * it. Counted in units, as the computer does not know the enemy's strength.
 */
export function aboutToFall(content: GameContent, state: GameState, side: Side, hex: HexId): boolean {
  return falls(positions(content, state, side), hex);
}

/** Blow a dump, poison or sweeten a well, or siphon fuel; one order at a time, null when there is nothing to do. */
export function planExpedient(content: GameContent, state: GameState, side: Side): Command | null {
  if (!state.logistics || !content.rules.logistics?.works) return null;
  const mine = Object.values(state.units).filter((u) => u.side === side && !u.movedThisSegment);
  const p = positions(content, state, side);
  // Dumps the enemy is about to take go up, with as much of the CPA as the unit can spare.
  for (const dump of state.logistics.dumps) {
    if (dump.side !== side || dump.dummy || !falls(p, dump.hex)) continue;
    for (const u of mine.filter((x) => x.hex === dump.hex).sort((a, b) => a.id.localeCompare(b.id))) {
      for (const extra of [2, 1, 0]) if (blowError(content, state, side, u.id, extra) === null) return { type: "BlowDump", side, unitId: u.id, extraThirds: extra };
    }
  }
  for (const u of mine.sort((a, b) => a.id.localeCompare(b.id))) {
    if (!limitedWell(content, u.hex)) continue;
    // Leave the enemy a poisoned well; make our own good again once we hold it safely.
    if (falls(p, u.hex)) {
      if (poisonError(content, state, side, u.id, false) === null) return { type: "PoisonWell", side, unitId: u.id };
    } else if (within(p.enemy, u.hex, THREAT_RANGE) === 0 && poisonError(content, state, side, u.id, true) === null) {
      return { type: "PoisonWell", side, unitId: u.id, sweeten: true };
    }
  }
  // Fuel for units stranded where no dump has any: from a unit in the hex with plenty to spare.
  for (const b of mine) {
    const cap = fuelCapacity(content, b);
    if (cap <= 0 || !b.log || b.log.fuel >= cap * STRANDED || unitCpa(content, b) <= 0) continue;
    if (state.logistics.dumps.some((x) => x.hex === b.hex && x.side === side && !x.dummy && x.fuel > 0)) continue;
    for (const a of mine.filter((x) => x.hex === b.hex && x.id !== b.id).sort((x, y) => x.id.localeCompare(y.id))) {
      const capA = fuelCapacity(content, a);
      const spare = (a.log?.fuel ?? 0) - capA * PLENTY;
      if (spare <= 0) continue;
      const fuel = Math.floor(Math.min(spare, cap * PLENTY - b.log.fuel) * 100) / 100;
      if (fuel > 0 && siphonError(content, state, side, a.id, b.id, fuel) === null) return { type: "Siphon", side, from: a.id, to: b.id, fuel };
    }
  }
  return null;
}

/** Own minefields this far behind the front only slow our own troops, and are lifted. */
const MINES_REAR = 8;
/** A strip no squadron uses is made an airfield when the enemy is no nearer than this. */
const FIELD_REAR = 6;

/** Lifting our own minefields left behind the front (24.38, 26.13), and making unused strips airfields (24.79). */
export function planFieldWorks(content: GameContent, state: GameState, side: Side): Command | null {
  if (!content.rules.construction || state.clock.segment > 1) return null;
  if (Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)) return null;
  const p = positions(content, state, side);
  const engineers = Object.values(state.units)
    // Only small units of engineers: a division set to work would stop moving with the army.
    .filter((u) => u.side === side && !!u.hex && (u.size === "battalion" || u.size === "company") && !state.projects.some((x) => x.units.includes(u.id)))
    .sort((a, b) => a.id.localeCompare(b.id));
  const start = (kind: ProjectKind, u: Unit): Command | null =>
    constructionError(content, state, side, kind, [u.id]) === null ? { type: "StartConstruction", side, kind, units: [u.id] } : null;
  for (const u of engineers) {
    if (!state.minefields.some((m) => m.side === side && m.hex === u.hex && !m.dummy) || within(p.enemy, u.hex, MINES_REAR) > 0) continue;
    const cmd = start("liftMines", u);
    if (cmd) return cmd;
  }
  const air = state.air;
  if (!air) return null;
  for (const u of engineers) {
    const strip = air.facilities.find((f) => f.hex === u.hex && f.kind === "strip");
    if (!strip || state.control[u.hex] !== side || air.squadrons.some((q) => q.side === side && q.hex === u.hex)) continue;
    if (within(p.enemy, u.hex, FIELD_REAR) > 0) continue;
    const cmd = start("airfield", u);
    if (cmd) return cmd;
  }
  return null;
}

/** Harbor work and pipelines, started in the Construction Segment before anything moves. */
export function planWorks(content: GameContent, state: GameState, side: Side): Command | null {
  if (!state.logistics || !content.rules.logistics?.works || !content.rules.construction || state.clock.segment > 1) return null;
  if (Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)) return null;
  const free = (u: Unit) => u.side === side && !state.projects.some((p) => p.units.includes(u.id));
  const p = positions(content, state, side);
  const engineers = Object.values(state.units).filter((u) => free(u) && hasEngineers(content, u)).sort((a, b) => a.id.localeCompare(b.id));
  const start = (kind: ProjectKind, u: Unit): Command | null =>
    constructionError(content, state, side, kind, [u.id]) === null ? { type: "StartConstruction", side, kind, units: [u.id] } : null;
  for (const u of engineers) {
    const port = content.scenario.logistics?.ports?.find((p) => p.hex === u.hex);
    if (port) {
      // A port about to be lost is blocked for the enemy; one we hold safely is cleared.
      const cmd = falls(p, u.hex) ? start("blockHarbor", u) : within(p.enemy, u.hex, THREAT_RANGE) === 0 ? start("clearHarbor", u) : null;
      if (cmd) return cmd;
    }
  }
  // A hex of pipeline where the engineers stand among our troops without a well, well back from the enemy.
  const piped = pipedHexes(content, state, side);
  for (const u of engineers) {
    if (wellAt(content, u.hex) || piped.has(u.hex)) continue;
    if (within(p.enemy, u.hex, THREAT_RANGE + 2) > 0) continue;
    const troops = within(p.own, u.hex, 1);
    if (troops < 2) continue;
    const cmd = start("pipeline", u);
    if (cmd) return cmd;
  }
  return null;
}

/** A repair facility is worth building this close behind the front: near enough for the tanks, not under threat. */
const FACILITY_RANGE = 12;

/**
 * Roads, railroad and repair facilities (24.5, 24.6, 24.8), started in the Construction Segment by units already
 * standing where the work is: new track and mended track for the side that runs the railroad, the enemy's track
 * destroyed by our units standing on it out of his reach, our own destroyed only as the hex is about to fall; the
 * unfinished road built where it runs through quiet ground; a repair facility in a town or village behind the front.
 */
export function planSites(content: GameContent, state: GameState, side: Side): Command | null {
  const r = content.rules.construction?.sites;
  if (!r || state.clock.segment > 1) return null;
  if (Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)) return null;
  const p = positions(content, state, side);
  const free = Object.values(state.units)
    .filter((u) => u.side === side && !u.frozen && !state.projects.some((x) => x.units.includes(u.id)))
    .sort((a, b) => a.id.localeCompare(b.id));
  const start = (kind: ProjectKind, u: Unit): Command | null =>
    constructionError(content, state, side, kind, [u.id]) === null ? { type: "StartConstruction", side, kind, units: [u.id] } : null;
  const quiet = (hex: HexId) => within(p.enemy, hex, THREAT_RANGE + 1) === 0;
  const ours = r.rail.side === side;
  for (const u of free) {
    if (railroadOnly(content, u)) {
      const cmd = quiet(u.hex) ? (start("railroad", u) ?? start("railRepair", u)) : null;
      if (cmd) return cmd;
      continue;
    }
    // The railroad: the enemy's cut where we stand safely on it; our own only when the hex is lost anyway.
    const cut = ours ? (falls(p, u.hex) ? start("railCut", u) : null) : quiet(u.hex) ? start("railCut", u) : null;
    if (cut) return cut;
    if (!hasEngineers(content, u) || !quiet(u.hex)) continue;
    const cmd =
      (ours ? start("railRepair", u) : null) ??
      (within(p.enemy, u.hex, FACILITY_RANGE) > 0 ? start("repairFacility", u) : null) ??
      start("road", u);
    if (cmd) return cmd;
  }
  return null;
}

/** A new dump is worth its stores only this far from the next one. Convoys feed the troops where they stand, so a dump
 * goes wherever loads lie about, unless the enemy is right next to it. */
const DUMP_SPACING = 2;
const DUMP_THREAT = 1;
/** Stores a loose load must hold beyond a dump's cost before the computer builds one on it. */
const DUMP_MARGIN = 20;

/** Troops build a dump where trucks have come for them without finding one (24.9), or where supplies lie about. */
export function planDump(content: GameContent, state: GameState, side: Side): Command | null {
  if (!content.rules.construction?.dump || !state.logistics || state.pending.kind !== "movement") return null;
  const { dumps, convoys } = state.logistics;
  // Squadrons ready their planes only from supplies in their own hex (38.3): their fields get a dump, however near another.
  const fields = new Set((state.air?.squadrons ?? []).filter((s) => s.side === side && content.map.hexes[s.hex] && !state.air!.facilities.some((f) => f.hex === s.hex && f.supplied)).map((s) => s.hex));
  const wanted = new Set([...dumps.filter((x) => x.side === side && x.loose).map((x) => x.hex), ...convoys.filter((c) => c.side === side && c.forTroops).map((c) => c.hex), ...fields]);
  if (wanted.size === 0) return null;
  const real = dumps.filter((x) => x.side === side && !x.dummy && !x.loose);
  const enemy = positions(content, state, side).enemy;
  for (const hex of [...wanted].sort()) {
    if ((real.some((x) => hexDistance(x.hex, hex) < DUMP_SPACING) && !(fields.has(hex) && !real.some((x) => x.hex === hex))) || within(enemy, hex, DUMP_THREAT) > 0) continue;
    // The stores a dump takes come out of the loads lying there, never out of the troops' own food.
    const spare = dumps.filter((x) => x.side === side && x.loose && x.hex === hex).reduce((n, x) => n + x.stores, 0) + convoys.filter((c) => c.side === side && c.forTroops && c.hex === hex).reduce((n, c) => n + c.cargo.stores, 0);
    if (spare < content.rules.construction.dump.stores + DUMP_MARGIN) continue;
    const builder = Object.values(state.units).filter((u) => u.side === side && u.hex === hex && dumpError(content, state, side, u.id) === null).sort((a, b) => a.cpSpent - b.cpSpent || a.id.localeCompare(b.id))[0];
    if (builder) return { type: "BuildDump", side, unitId: builder.id };
  }
  return null;
}

/** Dummy dumps the computer keeps at once, to draw the enemy's eye and bombers. */
const DUMMY_DUMPS = 2;
/** Dummy minefields (built or being laid) the computer keeps at once. */
const DUMMY_MINEFIELDS = 3;
/** Real minefields are laid this close to a scoring place the side holds. */
const GUARD_RANGE = 3;
/** Dummies go no farther than this from the enemy, where his patrols and planes will see them. */
const DUMMY_RANGE = 6;


/**
 * Dummies and minefields (16.4, 24.3, 24.9): in the Construction Segment a dummy tank battalion with a unit near the
 * enemy that has no tanks, and a minefield laid by engineers near the front but not yet under attack (a real one near a
 * scoring place the side holds, a dummy elsewhere); in the movement, a dummy dump
 * by a unit near the front with none of ours in its hex.
 */
export function planDummies(content: GameContent, state: GameState, side: Side): Command | null {
  return dummyOrder(content, state, side);
}

function dummyOrder(content: GameContent, state: GameState, side: Side): Command | null {
  const enemies = Object.values(state.units).filter((u) => u.side !== side && isCombatUnit(content, u)).map((u) => u.hex);
  const far = new Map<string, number>();
  const nearestEnemy = (_c: GameContent, _s: GameState, _side: Side, hex: HexId): number => {
    let d = far.get(hex);
    if (d === undefined) {
      d = Infinity;
      for (const h of enemies) d = Math.min(d, hexDistance(h, hex));
      far.set(hex, d);
    }
    return d;
  };
  const before = state.clock.segment === 1 && !Object.values(state.units).some((u) => u.side === side && u.movedThisSegment);
  const mine = Object.values(state.units)
    .filter((u) => u.side === side && (isCombatUnit(content, u) || hasEngineers(content, u)) && !u.movedThisSegment && !state.projects.some((p) => p.units.includes(u.id)))
    .sort((a, b) => nearestEnemy(content, state, side, a.hex) - nearestEnemy(content, state, side, b.hex) || a.id.localeCompare(b.id));
  if (before && content.rules.construction) {
    for (const u of mine) {
      const d = nearestEnemy(content, state, side, u.hex);
      if (d > DUMMY_RANGE) break;
      const tanks = u.elements.some((e) => e.toe > 0 && content.elementTypes[e.type]?.kind === "tank");
      if (!tanks && d >= 2 && constructionError(content, state, side, "dummyTanks", [u.id]) === null) return { type: "StartConstruction", side, kind: "dummyTanks", units: [u.id] };
    }
    // Engineers near the front, not yet under attack, mine the ground they hold: for real close to the scoring places
    // the side holds, where the enemy must come, and where the enemy outnumbers them; elsewhere a dummy, to slow and
    // mislead him.
    const p = positions(content, state, side);
    const held = (content.scenario.victoryPoints?.locations ?? []).flatMap((l) => l.hexes).filter((h) => state.control[h] === side);
    const dummies = state.minefields.filter((m) => m.side === side && m.dummy).length + state.projects.filter((p) => p.side === side && p.kind === "dummyMinefield").length;
    for (const u of mine.filter((x) => hasEngineers(content, x))) {
      const d = nearestEnemy(content, state, side, u.hex);
      if (d > DUMMY_RANGE || d <= THREAT_RANGE) continue;
      // Real where the ground is worth holding: near a scoring place, or where the enemy around outnumbers our troops.
      const guards = held.some((h) => hexDistance(h, u.hex) <= GUARD_RANGE) || within(p.enemy, u.hex, DUMMY_RANGE) >= Math.max(1, within(p.own, u.hex, GUARD_RANGE));
      const kind = guards ? "minefield" : dummies < DUMMY_MINEFIELDS ? "dummyMinefield" : null;
      if (kind && constructionError(content, state, side, kind, [u.id]) === null) return { type: "StartConstruction", side, kind, units: [u.id] };
    }
  }
  if (state.logistics && state.pending.kind === "movement" && state.pending.side === side) {
    const dumps = state.logistics.dumps.filter((x) => x.side === side && x.dummy).length;
    if (dumps < DUMMY_DUMPS) {
      for (const u of mine) {
        const d = nearestEnemy(content, state, side, u.hex);
        if (d > DUMMY_RANGE) break;
        if (d <= THREAT_RANGE) continue;
        if (dummyDumpError(content, state, side, u.id) === null) return { type: "BuildDummyDump", side, unitId: u.id };
      }
    }
  }
  return null;
}
