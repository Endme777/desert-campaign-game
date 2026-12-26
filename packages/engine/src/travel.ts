/**
 * Rail movement and transport by sea (8.7, 30.5, 32.34-32.37, 54.3, 54.4).
 *
 * A side orders these journeys in its own movement; they take place after its
 * truck convoys have driven, when the railroad and the ships move. Until then
 * an order can be taken back, and a unit that spends any CP first stays
 * behind: whoever travels must have done nothing else this Stage.
 *
 * - The railroad carries two Stacking Points each way a Stage, or in that
 *   direction supplies of one kind. Troops may get on and off anywhere along
 *   the line, so two loads that never share a stretch both fit.
 * - The Axis runs trains once it holds five hexes of the line in a row and
 *   has brought rolling stock from Europe to it.
 * - One Stage a month the railroad only hauls its own water. That is the
 *   month's first Stage in which nothing is ordered, and at the latest its last.
 * - Only the Commonwealth ships troops between ports, one shipment a Stage
 *   from or to each; they land with their whole CPA spent.
 */
import type { GameContent, PortSetup, Side, Supplies, SupplyKind } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { HexId } from "./hex.js";
import { hexDistance, parseHexId } from "./hex.js";
import { mapIndex } from "./map-index.js";
import { enemyCombatHexes, fitsStack, heldHexes, zocMap } from "./movement.js";
import { defends } from "./recruits.js";
import type { GameState, TravelOrder, Unit } from "./state.js";
import { KINDS, NO_SUPPLIES, availableAt, putInDump, takeAt } from "./logistics.js";
import { portRoom, tonsOf, troopTons, usePort } from "./shipping.js";
import { moveSquadron, moveSquadronError } from "./air.js";
import { bombed, isCombatUnit, stackPoints, totalToe, unitCpa } from "./units.js";
import { railAt, railLaid, railNetwork } from "./works.js";
import { portStates } from "./airsupply.js";
import { railLoad, supplyRoom } from "./supply.js";

const rulesOf = (content: GameContent) => content.rules.travel;
const totalTrucks = (t: { readonly light: number; readonly medium: number; readonly heavy: number }) => t.light + t.medium + t.heavy;
const near = (a: number, b: number) => a <= b + 1e-6;

/** The side whose railroad it is (8.71). */
export function railOwner(content: GameContent): Side | null {
  return content.rules.construction?.sites?.rail.side ?? ((Object.keys(content.scenario.railhead ?? {})[0] as Side | undefined) ?? null);
}

/** Which way a journey goes; the two directions are counted separately (8.74). */
export function wayOf(from: HexId, to: HexId): "west" | "east" {
  return parseHexId(to).col < parseHexId(from).col ? "west" : "east";
}

/** Does the side hold the hex: no enemy combat unit in it, and not marked as the enemy's? */
export function heldBy(content: GameContent, state: GameState, side: Side, hex: HexId): boolean {
  if (state.control[hex] === otherSide(side)) return false;
  // Enemy replacement points that defend themselves hold their hex like troops (20.42).
  if (state.replacements.some((r) => r.side !== side && r.hex === hex && defends(content, state, r))) return false;
  return !Object.values(state.units).some((u) => u.side !== side && u.hex === hex && totalToe(u) > 0 && !u.raider);
}

// ------------------------------------------------------------ the line

/** Railroad last crossed by a combat unit of the side it does not belong to (54.41). */
export function railHeld(state: Pick<GameState, "works">): readonly HexId[] {
  return state.works?.railHeld ?? [];
}

/** Combat units passed through these hexes: whose the railroad there is now (54.41). */
export function passRail(d: Draft, side: Side, hexes: readonly HexId[]) {
  if (!rulesOf(d.content)) return;
  const owner = railOwner(d.content);
  if (!owner) return;
  const held = new Set(railHeld(d.s as GameState));
  const before = held.size;
  let changed = false;
  for (const h of hexes) {
    if (side === owner) changed = held.delete(h) || changed;
    else if (!held.has(h) && railLaid(d.content, d.s.works, h)) held.add(h);
  }
  if (!changed && held.size === before) return;
  d.s.works = { ...d.s.works, railHeld: [...held].sort() };
  checkRollingStock(d);
}

/** The stretches of working railroad the borrower holds that are long enough to run trains on (54.41). */
export function borrowedLines(content: GameContent, state: GameState, ruined = false): Set<HexId>[] {
  // Destroyed track still counts as held; it only cannot be run on.
  const works = ruined && state.works ? { ...state.works, railsCut: [] } : state.works;
  const need = rulesOf(content)?.borrowed.hexes ?? Infinity;
  const held = new Set(railHeld(state));
  const out: Set<HexId>[] = [];
  const seen = new Set<HexId>();
  for (const h of held) {
    if (seen.has(h) || !railAt(content, works, h)) continue;
    const line = railNetwork(content, works, h, (x) => held.has(x) && railAt(content, works, x));
    for (const x of line) seen.add(x);
    if (line.size >= need) out.push(line);
  }
  return out;
}

/** Without enough of the line the rolling stock is lost (54.45). */
export function checkRollingStock(d: Draft) {
  if (!d.s.logistics?.rollingTons || borrowedLines(d.content, d.s as GameState, true).length > 0) return;
  const side = otherSide(railOwner(d.content)!);
  d.events.push({ type: "RollingStockLost", side, tons: d.s.logistics.rollingTons });
  d.s.logistics.rollingTons = 0;
}

/** Why rolling stock cannot be put on the line here, or null (54.43). */
export function rollingStockError(content: GameContent, state: GameState, side: Side, hex: HexId): string | null {
  const r = rulesOf(content)?.borrowed;
  const owner = railOwner(content);
  if (!r || !owner) return "There is no railroad in this scenario";
  if (state.pending.kind !== "movement" || state.pending.side !== side) return "Only in your own movement";
  if (side === owner) return "The railroad has its own rolling stock";
  if (!state.logistics) return "Only in the Logistics Game (54.4)";
  if (!borrowedLines(content, state).some((l) => l.has(hex))) return `It takes ${r.hexes} hexes of working railroad in a row that you hold, this one among them (54.41)`;
  for (const k of ["stores", "fuel"] as const) if (availableAt(content, state, side, hex, k) < r[k]) return `That takes ${r.stores} stores and ${r.fuel} fuel in the hex`;
  return null;
}

export function bringRollingStock(d: Draft, side: Side, hex: HexId) {
  const r = rulesOf(d.content)!.borrowed;
  for (const k of ["stores", "fuel"] as const) takeAt(d, side, hex, k, r[k]);
  const logi = d.s.logistics!;
  logi.rollingTons = (logi.rollingTons ?? 0) + r.tons;
  d.events.push({ type: "RollingStockBrought", side, hex, tons: logi.rollingTons });
}

/** Hexes the side's trains can use now, with the hexes next to the enemy left out. */
export function railOpen(content: GameContent, state: GameState, side: Side, leaving: readonly string[] = []): (h: HexId) => boolean {
  const enemies = enemyCombatHexes(content, state, side);
  // No train stops where the enemy holds the hex: troops, headquarters that defend themselves, replacement points that do (3.33, 20.42).
  const held = heldHexes(content, state, side);
  const zoc = zocMap(content, state, otherSide(side));
  // A hex with other friendly combat units is no longer the enemy's; the travellers do not free their own.
  const friends = new Set(Object.values(state.units).filter((u) => u.side === side && !leaving.includes(u.id) && isCombatUnit(content, u)).map((u) => u.hex));
  const owner = railOwner(content);
  const taken = new Set(railHeld(state));
  // Nothing runs past an enemy on the line, on the side he came from (8.78).
  const west = side === "commonwealth";
  let limit: number | null = null;
  for (const h of enemies) {
    if (!railLaid(content, state.works, h)) continue;
    const { col } = parseHexId(h);
    if (limit === null || (west ? col > limit : col < limit)) limit = col;
  }
  return (h) => {
    if (held.has(h) || (zoc.has(h) && !friends.has(h)) || !railAt(content, state.works, h)) return false;
    if (side !== owner && !taken.has(h)) return false;
    if (limit === null) return true;
    const { col } = parseHexId(h);
    return west ? col >= limit : col <= limit;
  };
}

/** The line between two hexes, both ends included, or null if no train gets through. */
function railPath(content: GameContent, state: GameState, side: Side, from: HexId, to: HexId, leaving: readonly string[] = []): HexId[] | null {
  const open = railOpen(content, state, side, leaving);
  if (!open(from) || !open(to)) return null;
  // Network distances outwards from the goal, so the way is walked downhill from the start.
  const line = railNetwork(content, state.works, from, open);
  if (!line.has(to)) return null;
  const prev = new Map<HexId, HexId>();
  const queue = [from];
  const seen = new Set(queue);
  for (let i = 0; i < queue.length && !seen.has(to); i++) {
    for (const n of railNeighbours(content, state, queue[i]!)) {
      if (seen.has(n) || !line.has(n)) continue;
      seen.add(n);
      prev.set(n, queue[i]!);
      queue.push(n);
    }
  }
  const path = [to];
  while (prev.has(path[0]!)) path.unshift(prev.get(path[0]!)!);
  return path[0] === from ? path : null;
}

function railNeighbours(content: GameContent, state: GameState, hex: HexId): HexId[] {
  const out: HexId[] = [];
  for (const [a, b] of [...content.map.railroads, ...(content.map.unfinishedRailroads ?? [])]) {
    const n = a === hex ? b : b === hex ? a : null;
    if (n && railAt(content, state.works, n)) out.push(n);
  }
  return out;
}

/** Hexes a train could take something from here. */
export function railDestinations(content: GameContent, state: GameState, side: Side, from: HexId, leaving: readonly string[] = []): HexId[] {
  const open = railOpen(content, state, side, leaving);
  if (!open(from)) return [];
  return [...railNetwork(content, state.works, from, open)].filter((h) => h !== from).sort();
}

// ------------------------------------------------------------ the month's rest

/** The month a Game-Turn is in, by its first Game-Turn. */
function monthOf(content: GameContent, turn: number): number | null {
  let out: number | null = null;
  for (const t of content.rules.logistics?.monthStarts ?? []) if (t <= turn) out = t;
  return out;
}

/** Has the railroad still to spend a Stage this month hauling its own water, and is this the last chance (54.34)? */
export function railRestDue(content: GameContent, state: GameState, side: Side): { due: boolean; last: boolean } {
  const month = monthOf(content, state.clock.turn);
  if (!state.logistics || month === null || state.logistics.railRested?.[side] === month) return { due: false, last: false };
  // A game that starts within a month starts with that month's rest behind it.
  if (month < content.scenario.firstTurn) return { due: false, last: false };
  const last = state.clock.stage === content.rules.stagesPerTurn && monthOf(content, state.clock.turn + 1) !== month;
  return { due: true, last };
}

// ------------------------------------------------------------ what travels

/** Everything but supplies that a journey carries. */
function riders(content: GameContent, state: GameState, side: Side, o: TravelOrder): { hexes: Set<HexId>; points: number; zero: number; count: number; error: string | null } {
  const r = rulesOf(content)!;
  const hexes = new Set<HexId>();
  let points = 0;
  let zero = 0;
  let count = 0;
  const bad = (error: string) => ({ hexes, points, zero, count, error });
  for (const id of o.units ?? []) {
    const u = state.units[id];
    if (!u || u.side !== side) return bad(`No unit ${id} of yours`);
    if (u.cpSpent > 0) return bad(`${u.name} has already spent CP this Stage`);
    if (u.garrison || u.held) return bad(`${u.name} is held where it is`);
    if (u.pinned || bombed(u)) return bad(`${u.name} is pinned`);
    const sp = stackPoints(content, u, null);
    // Attached trucks beyond one for each TOE point take room of their own (54.5).
    const extra = Math.max(0, totalTrucks(u.trucks) - totalToe(u));
    points += (sp > 0 ? sp : r.weights.zeroUnit) + extra * r.weights.truck;
    if (sp === 0) zero++;
    count++;
    hexes.add(u.hex);
  }
  for (const id of o.replacements ?? []) {
    const x = state.replacements.find((y) => y.id === id && y.side === side);
    if (!x) return bad("No such replacement points of yours");
    if (x.trainingLeft > 0) return bad("Replacement points in training do not travel");
    points += x.toe * r.weights.replacement;
    count++;
    hexes.add(x.hex);
  }
  for (const id of o.squadrons ?? []) {
    const s = state.air?.squadrons.find((y) => y.id === id && y.side === side);
    if (!s) return bad("No such squadron of yours");
    const err = moveSquadronError(content, { ...state, pending: { kind: "movement", side, movableUnits: [] } }, side, id, o.to, true);
    if (err) return bad(err);
    points += r.weights.squadron;
    count++;
    hexes.add(s.hex);
  }
  for (const id of o.convoys ?? []) {
    const c = state.logistics?.convoys.find((y) => y.id === id && y.side === side);
    if (!c) return bad("No such trucks of yours");
    if (KINDS.some((k) => c.cargo[k] > 0)) return bad("The trucks must be empty");
    if (c.cpSpent > 0) return bad("The trucks have already driven this Stage");
    points += totalTrucks(c.trucks) * r.weights.truck;
    count++;
    hexes.add(c.hex);
  }
  return { hexes, points, zero, count, error: null };
}

/** Where a journey starts, or null when what it carries is not in one hex. */
export function startOf(content: GameContent, state: GameState, o: TravelOrder): HexId | null {
  if (o.from) return o.from;
  const hexes = new Set<HexId>();
  for (const id of o.units ?? []) if (state.units[id]) hexes.add(state.units[id]!.hex);
  for (const id of o.replacements ?? []) for (const x of state.replacements) if (x.id === id) hexes.add(x.hex);
  for (const id of o.squadrons ?? []) for (const x of state.air?.squadrons ?? []) if (x.id === id) hexes.add(x.hex);
  for (const id of o.convoys ?? []) for (const x of state.logistics?.convoys ?? []) if (x.id === id) hexes.add(x.hex);
  for (const id of o.supply ?? []) if (state.supply[id]) hexes.add(state.supply[id]!.hex);
  return hexes.size === 1 ? [...hexes][0]! : null;
}

const people = (o: TravelOrder) => (o.units?.length ?? 0) + (o.replacements?.length ?? 0) + (o.squadrons?.length ?? 0) + (o.convoys?.length ?? 0) > 0;

/** Why this journey cannot be made, or null. `others`: the journeys already ordered for the same Stage. */
export function travelError(content: GameContent, state: GameState, side: Side, order: TravelOrder, others: readonly TravelOrder[] = (state.travel ?? []).filter((x) => x.side === side)): string | null {
  const r = rulesOf(content);
  if (!r) return "Not in this scenario";
  if (order.side !== side) return "Not your order";
  const loads = [people(order), (order.supply?.length ?? 0) > 0, !!order.cargo && KINDS.some((k) => order.cargo![k] > 0)].filter(Boolean).length;
  if (loads === 0) return "Nothing to carry";
  if (loads > 1) return "Troops and supplies do not travel together (54.31)";
  if (!mapIndex(content).hexes.has(order.to)) return `No hex ${order.to}`;
  const ids = (o: TravelOrder) => [...(o.units ?? []), ...(o.replacements ?? []), ...(o.squadrons ?? []), ...(o.convoys ?? []), ...(o.supply ?? [])];
  const mine = ids(order);
  if (new Set(mine).size !== mine.length || others.some((o) => ids(o).some((id) => mine.includes(id)))) return "It already has a journey ordered this Stage";
  const from = startOf(content, state, order);
  if (!from) return "All of it must be in one hex";
  if (from === order.to) return "It is there already";
  if (order.cargo) {
    if (!state.logistics) return "Only in the Logistics Game";
    for (const k of KINDS) {
      const n = order.cargo[k];
      if (!(n >= 0)) return "Amounts cannot be negative";
      const promised = others.reduce((sum, o) => sum + (o.cargo && o.from === from ? o.cargo[k] : 0), 0);
      if (n > 0 && n + promised > availableAt(content, state, side, from, k)) return `Not enough ${k} there`;
    }
  }
  for (const id of order.supply ?? []) {
    const s = state.supply[id];
    if (!s || s.side !== side) return "No such supply unit of yours";
    if (!supplyRoom(content, state, side, order.to, s.depot)) return "No room for more supply units there";
  }
  const load = riders(content, state, side, order);
  if (load.error) return load.error;
  const err = order.by === "rail" ? railError(content, state, side, order, from, load.points, others) : seaError(content, state, side, order, from, load, others);
  if (err) return err;
  // Everyone needs room where they get off.
  let arrived = state;
  for (const id of order.units ?? []) {
    const u = state.units[id]!;
    if (!fitsStack(content, arrived, u, order.to)) return `No room for ${u.name} there`;
    arrived = { ...arrived, units: { ...arrived.units, [id]: { ...u, hex: order.to } } };
  }
  return null;
}

function railError(content: GameContent, state: GameState, side: Side, o: TravelOrder, from: HexId, points: number, others: readonly TravelOrder[]): string | null {
  const r = rulesOf(content)!;
  const owner = railOwner(content);
  if (!owner) return "There is no railroad in this scenario";
  if (o.cargo && KINDS.filter((k) => o.cargo![k] > 0).length !== 1) return "A train carries one kind of supply (54.33)";
  if (o.cargo && o.cargo.water > 0) return "The railroad carries no water: it brings its own (54.33)";
  let tons = content.rules.logistics?.railTons ?? 0;
  let stack = r.railStack;
  const rail = others.filter((x) => x.by === "rail");
  if (side !== owner) {
    tons = state.logistics?.rollingTons ?? 0;
    if (tons <= 0) return "You have no rolling stock on the line (54.43)";
    if (!borrowedLines(content, state).some((l) => l.has(from))) return `It takes ${r.borrowed.hexes} hexes of working railroad in a row that you hold (54.41)`;
    stack = Math.min(stack, tons / r.borrowed.tonsPerPoint);
    if (rail.some((x) => wayOf(startOf(content, state, x) ?? x.to, x.to) !== wayOf(from, o.to))) return "Your rolling stock runs in one direction a Stage (54.43)";
  }
  const { due, last } = railRestDue(content, state, side);
  if (due && last) return "The railroad hauls its own water in this last Stage of the month (54.34)";
  const leaving = o.units ?? [];
  if (!railAt(content, state.works, from)) return "There is no working railroad where it stands";
  const path = railPath(content, state, side, from, o.to, leaving);
  if (!path) return "No train gets there: the line is broken, or the enemy is on it or too near (8.73, 8.78)";
  const way = wayOf(from, o.to);
  const same = rail.filter((x) => wayOf(startOf(content, state, x) ?? x.to, x.to) === way);
  if (o.cargo || o.supply) {
    if (same.length > 0) return `The train going ${way} is taken (54.31)`;
    if (o.supply && o.supply.reduce((n, id) => n + railLoad(content, state.supply[id]!), 0) > r.railSupplyUnits) return `No more than ${r.railSupplyUnits} supply units by rail a Stage (32.34)`;
    if (o.supply && rail.some((x) => x.supply)) return "Supply units go in one direction a Stage (32.34)";
    if (o.cargo && !near(tonsOf(content, o.cargo), tons)) return `That is ${Math.ceil(tonsOf(content, o.cargo))} tons; the railroad carries ${tons}`;
    return null;
  }
  if (same.some((x) => x.cargo || x.supply)) return `The train going ${way} carries supplies (54.31)`;
  // The load on each stretch: troops get on and off along the way (8.77).
  const stretches = (p: readonly HexId[]) => p.slice(1).map((h, i) => `${p[i]!}>${h}`);
  const on = new Map(stretches(path).map((s) => [s, points]));
  for (const x of same) {
    const start = startOf(content, state, x);
    const p = start && railPath(content, state, side, start, x.to, x.units);
    if (!p) continue;
    const weight = riders(content, state, side, x).points;
    for (const s of stretches(p)) if (on.has(s)) on.set(s, on.get(s)! + weight);
  }
  if (!near(Math.max(...on.values()), stack)) return `The railroad carries ${Math.floor(stack * 100) / 100} Stacking Points in each direction (8.75)`;
  return null;
}

/** The ports of the scenario, whether or not the Logistics Game is played. */
export function portsOf(content: GameContent): readonly PortSetup[] {
  return content.scenario.logistics?.ports ?? [];
}

/** The port's Efficiency Level now, and at its best. */
function levels(content: GameContent, state: GameState, hex: HexId): { best: number; blocked: number; bombed: number } | null {
  const p = portsOf(content).find((x) => x.hex === hex);
  if (!p) return null;
  const now = portStates(state)?.[hex];
  return { best: p.efficiency, blocked: now?.blocked ?? p.blocked ?? 0, bombed: now?.bombed ?? 0 };
}

/** Stacking Points a port can take in or send out this Stage (30.54, 30.58, 55.14); "one" stands for a single unit of no Stacking Points. */
export function portPeople(content: GameContent, state: GameState, hex: HexId, way: "in" | "out"): number | "one" {
  const p = portsOf(content).find((x) => x.hex === hex);
  const l = levels(content, state, hex);
  const r = rulesOf(content);
  if (!p || !l || !r) return 0;
  const cap = p.people?.[way] ?? 0;
  // Below two thirds of its level it handles no troops; until then scuttled ships and mines do not matter to them.
  const now = Math.max(0, l.best - l.blocked - l.bombed);
  if (now === 0 || now < Math.ceil(l.best * r.seaLevelShare - 1e-9)) return 0;
  if (cap === "one") return "one";
  return Math.ceil((cap * (l.best - l.bombed)) / l.best);
}

function seaError(content: GameContent, state: GameState, side: Side, o: TravelOrder, from: HexId, load: { points: number; zero: number; count: number }, others: readonly TravelOrder[]): string | null {
  const r = rulesOf(content)!;
  const ports = portsOf(content);
  const name = (h: HexId) => ports.find((p) => p.hex === h)?.name ?? h;
  const sea = others.filter((x) => x.by === "sea");
  for (const h of [from, o.to]) {
    if (!ports.some((p) => p.hex === h)) return `${h} is not a port`;
    if (!heldBy(content, state, side, h)) return `You do not hold ${name(h)} (30.56)`;
  }
  if (o.cargo) {
    if (content.scenario.logistics?.shippingFrom?.[side] === undefined) return "Give the orders to your coastal ships (56.3)";
    const tons = tonsOf(content, o.cargo);
    for (const h of [from, o.to]) {
      const troops = sea.some((x) => people(x) && [startOf(content, state, x), x.to].includes(h)) ? troopTons(content, state, h) : 0;
      const used = troops + sea.reduce((n, x) => n + (x.cargo && (x.from === h || x.to === h) ? tonsOf(content, x.cargo) : 0), 0);
      if (!near(tons + used, portRoom(content, state, h))) return `${name(h)} handles only ${Math.max(0, Math.floor(portRoom(content, state, h) - used))} more tons this Stage (55.14)`;
    }
    return null;
  }
  const busy = (h: HexId) => sea.some((x) => !x.cargo && [startOf(content, state, x), x.to].includes(h));
  if (o.supply && side === "axis") {
    // Old coasters: 2,000 tons for each supply unit (32.35).
    const air = content.rules.supply.airGame;
    // A depot fills more of them (47.34).
    const load = (ids: readonly string[] = []) => ids.reduce((n, id) => n + (state.supply[id]?.depot && air ? air.depot.coasterTons / air.coasterTons : 1), 0);
    if (sea.reduce((n, x) => n + load(x.supply), 0) + load(o.supply) > r.coasterSupplyUnits + 1e-9) return `Your coastal ships carry ${r.coasterSupplyUnits} supply units a Stage (32.35)`;
    if (hexDistance(from, o.to) > r.coasterRange) return `Too far for one Stage: ${r.coasterRange} hexes (56.31)`;
    const l = levels(content, state, o.to)!;
    return l.best - l.blocked - l.bombed <= 0 ? `${name(o.to)} is out of use (56.33)` : null;
  }
  if (side !== "commonwealth") return "Only the Commonwealth ships troops by sea (30.5)";
  for (const h of [from, o.to]) if (busy(h)) return `One shipment a Stage from or to ${name(h)} (30.52)`;
  if (o.supply) {
    if (o.supply.some((id) => state.supply[id]?.depot)) return "The Commonwealth ships no depots (47.33)";
    if (o.supply.length > 1 || sea.some((x) => x.supply)) return "One supply unit a Stage by sea (32.36)";
    for (const h of [from, o.to]) if (!r.supplyPorts.includes(h)) return `Supply units are shipped between ${r.supplyPorts.map(name).join(", ")} only (32.36)`;
    const l = levels(content, state, o.to)!;
    return (l.best - l.blocked - l.bombed) * 2 < l.best ? `${name(o.to)} works at less than half its capacity (32.36)` : null;
  }
  const out = portPeople(content, state, from, "out");
  const into = portPeople(content, state, o.to, "in");
  if (out === 0) return `${name(from)} can send no troops now (30.58)`;
  if (into === 0) return `${name(o.to)} can take in no troops now (30.58)`;
  if (into === "one") return load.count === 1 && load.zero === 1 ? null : `${name(o.to)} takes in only one unit of no Stacking Points (55.3)`;
  const most = Math.min(out === "one" ? 0 : out, into);
  if (!near(load.points, most)) return `${most} Stacking Points at most between ${name(from)} and ${name(o.to)} (30.54)`;
  return null;
}

// ------------------------------------------------------------ giving orders

export function orderTravel(d: Draft, order: TravelOrder) {
  d.s.travel = [...((d.s.travel as TravelOrder[] | undefined) ?? []), order] as Mut<TravelOrder>[];
  const from = startOf(d.content, d.s as GameState, order);
  d.events.push({ type: "TravelOrdered", side: order.side, by: order.by, from: from ?? order.to, to: order.to });
}

/** Take back a journey, counted among the side's own. */
export function cancelTravel(d: Draft, side: Side, index: number): string | null {
  const all = (d.s.travel ?? []) as TravelOrder[];
  const own = all.filter((o) => o.side === side);
  const gone = own[index];
  if (!gone) return "No such order";
  d.s.travel = all.filter((o) => o !== gone) as Mut<TravelOrder>[];
  return null;
}

/** The ordered journeys take place. Returns the directions in which the railroad was used. */
export function carryOut(d: Draft, side: Side): Set<"west" | "east"> {
  const used = new Set<"west" | "east">();
  const orders = ((d.s.travel ?? []) as TravelOrder[]).filter((o) => o.side === side);
  const { content } = d;
  const made: { order: TravelOrder; from: HexId }[] = [];
  const state = () => d.s as GameState;
  if (d.s.travel) d.s.travel = (d.s.travel as TravelOrder[]).filter((o) => o.side !== side) as Mut<TravelOrder>[];
  if (d.s.travel?.length === 0) delete d.s.travel;
  // Everything is checked against where it stands before the first journey, so orders do not depend on their order.
  for (const order of orders) {
    const from = startOf(content, state(), order);
    const err = travelError(content, state(), side, order, made.map((m) => m.order));
    if (err || !from) d.events.push({ type: "TravelFailed", side, by: order.by, to: order.to, reason: err ?? "It is no longer in one hex" });
    else made.push({ order, from });
  }
  const { due } = railRestDue(content, state(), side);
  if (due && !made.some((m) => m.order.by === "rail") && (side === railOwner(content) || (d.s.logistics!.rollingTons ?? 0) > 0)) {
    d.s.logistics!.railRested = { ...d.s.logistics!.railRested, [side]: monthOf(content, d.s.clock.turn)! };
    d.events.push({ type: "RailRested", side });
    used.add("west").add("east");
  }
  for (const { order, from } of made) {
    if (order.by === "rail") used.add(wayOf(from, order.to));
    if (order.units?.some((id) => !fitsStack(content, state(), state().units[id]!, order.to))) {
      d.events.push({ type: "TravelFailed", side, by: order.by, to: order.to, reason: "No room there any more" });
      continue;
    }
    for (const id of order.units ?? []) {
      const u = d.s.units[id]!;
      u.hex = order.to;
      u.engaged = false;
      delete u.onRoad;
      if (order.by === "sea") u.cpSpent = Math.max(u.cpSpent, unitCpa(content, u as Unit));
    }
    for (const x of d.s.replacements) if (order.replacements?.includes(x.id)) x.hex = order.to;
    for (const x of d.s.logistics?.convoys ?? []) if (order.convoys?.includes(x.id)) x.hex = order.to;
    for (const id of order.squadrons ?? []) moveSquadron(d, id, order.to);
    for (const id of order.supply ?? []) d.s.supply[id]!.hex = order.to;
    if (order.by === "sea" && people(order) && d.s.logistics) for (const h of [from, order.to]) usePort(d, h, troopTons(content, state(), h));
    if (order.cargo) {
      const load = { ...NO_SUPPLIES } as Mut<Supplies>;
      for (const k of KINDS as readonly SupplyKind[]) load[k] = takeAt(d, side, from, k, order.cargo[k]);
      putInDump(d, side, order.to, load);
      if (order.by === "sea") for (const h of [from, order.to]) usePort(d, h, tonsOf(content, load));
    }
    d.events.push({
      type: "Travelled",
      side,
      by: order.by,
      from,
      to: order.to,
      ...(order.units?.length ? { units: order.units } : {}),
      ...(order.cargo ? { supplies: order.cargo } : {}),
      others: (order.replacements?.length ?? 0) + (order.squadrons?.length ?? 0) + (order.convoys?.length ?? 0) + (order.supply?.length ?? 0),
    });
  }
  return used;
}

// ------------------------------------------------------------ supply units by air (32.37)

/** Why a supply unit cannot be flown, or null. */
export function airliftError(content: GameContent, state: GameState, side: Side, supplyId: string, to: HexId): string | null {
  const r = rulesOf(content)?.airlift;
  const s = state.supply[supplyId];
  if (!r || state.logistics) return "Not in this scenario";
  if (state.air) return "With the Air Game your transport planes carry supply units (47.35)";
  if (!s || s.side !== side) return "No such supply unit of yours";
  if (state.pending.kind !== "movement" || state.pending.side !== side) return "Only in your own movement";
  if (state.clock.segment > 1 || Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)) return "Only before any of your units has moved this phase";
  if (state.airlifted?.[side] === state.clock.turn) return "One supply unit a Game-Turn by air (32.37)";
  if (to === s.hex) return "It is there already";
  const { places, wells, hexes } = mapIndex(content);
  if (!hexes.has(to)) return `No hex ${to}`;
  const landing = (h: HexId) => places.get(h)?.majorCity === true || ["city", "town", "village"].includes(places.get(h)?.kind ?? "") || wells.get(h) === "village";
  if (!landing(s.hex) || !landing(to)) return "Supply units are flown between major cities and villages (32.37)";
  const fuel = Object.values(state.supply).filter((x) => x.side === side && x.hex === s.hex && !x.dummy).reduce((n, x) => n + x.fuel, 0);
  if (fuel < r.fuel) return `That takes ${r.fuel} fuel from supply units in the hex`;
  for (const h of enemyCombatHexes(content, state, side)) if (hexDistance(h, s.hex) <= r.enemyWithin) return `An enemy combat unit is within ${r.enemyWithin} hexes`;
  const divisions = Object.values(state.units).filter((u) => u.side === side && u.size === "division").map((u) => parseHexId(u.hex).col);
  if (divisions.length === 0) return "No division of yours is that far forward (32.37)";
  const { col } = parseHexId(to);
  if (side === "axis" ? col > Math.max(...divisions) : col < Math.min(...divisions)) return "Not beyond your foremost division (32.37)";
  if (!Object.values(state.units).some((u) => u.side === side && u.hex === to && ["division", "brigade", "superBrigade"].includes(u.size) && u.formation !== "battleGroup")) return "A division or brigade of yours must be there (32.37)";
  if (!supplyRoom(content, state, side, to)) return "No room for more supply units there";
  return null;
}

export function airlift(d: Draft, side: Side, supplyId: string, to: HexId) {
  const s = d.s.supply[supplyId]!;
  let fuel = rulesOf(d.content)!.airlift.fuel;
  const from = s.hex;
  for (const x of Object.values(d.s.supply).sort((a, b) => Number(a.id === supplyId) - Number(b.id === supplyId))) {
    if (x.side !== side || x.hex !== from || x.dummy) continue;
    const t = Math.min(x.fuel, fuel);
    x.fuel -= t;
    fuel -= t;
  }
  s.hex = to;
  s.flown = true;
  d.s.airlifted = { ...d.s.airlifted, [side]: d.s.clock.turn };
  d.events.push({ type: "SupplyFlown", side, from, to });
}
