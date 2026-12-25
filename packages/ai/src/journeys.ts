/**
 * The computer's journeys by rail, sea and air (8.7, 30.5, 32.37, 54.4, 56.3): units far behind the front ride the
 * railroad or sail towards it; the Axis brings rolling stock once it holds enough of the line; in the Land Game a
 * supply unit is flown to the foremost division; Axis coastal ships take the kind of supply the front lacks most to
 * the working port nearest the front, if the voyage is not much longer than the usual one.
 */
import type { Command, GameContent, GameState, HexId, Side, SupplyKind, TravelOrder, Unit } from "@desert/engine";
import {
  airliftError,
  ammoAvailable,
  availableAt,
  coasterError,
  coasterPorts,
  coastersOf,
  diversionClosed,
  divertError,
  divertible,
  fuelAvailable,
  fuelPerBlock,
  hexDistance,
  isCombatUnit,
  KINDS,
  portsOf,
  productionCities,
  railDestinations,
  railOwner,
  rollingStockError,
  travelError,
  unitCpa,
  voyage,
} from "@desert/engine";
import { withdrawalGoals } from "./organizer.js";
import { onRaid } from "./commandos.js";

/** Units at least this far from the enemy take the train or the ship forward. */
const FAR_BEHIND = 15;
/** They get off no closer to the enemy than this. */
const GET_OFF = 4;
/** A coastal ship goes to a nearer port only if the voyage takes at most this many times the usual one. */
const VOYAGE_SLACK = 2;

function enemyHexes(content: GameContent, state: GameState, side: Side): HexId[] {
  return [...new Set(Object.values(state.units).filter((u) => u.side !== side && !u.raider && isCombatUnit(content, u)).map((u) => u.hex))];
}

function nearest(hex: HexId, hexes: readonly HexId[]): number {
  let n = Infinity;
  for (const h of hexes) n = Math.min(n, hexDistance(hex, h));
  return n;
}

/**
 * Reinforcements that may land at the second port, nearer the front, instead of at the end of the long road (20.15):
 * every one the rules allow is sent there, soonest first. What cannot land there when the day comes lands as planned.
 */
export function planDivert(content: GameContent, state: GameState, side: Side): Command | null {
  // While the port is closed it is not worth naming anyone: they would land as planned anyway.
  if (!content.scenario.diversion || content.scenario.diversion.side !== side || diversionClosed(content, state) !== null) return null;
  for (const r of divertible(content, state, side))
    if (!state.divert?.includes(r.unit.id) && divertError(content, state, side, r.unit.id, true) === null) return { type: "Divert", side, unitId: r.unit.id, on: true };
  return null;
}

/**
 * Where the Game-Turn's new troops and trucks land, when the side may say (20.76, 20.78): in the city of its own
 * nearest the enemy, the trucks' quarter too if that is the second city.
 */
export function productionCity(content: GameContent, state: GameState, side: Side): { city?: string; trucksToSecond?: boolean } {
  const cities = productionCities(content, side).filter((c) => (state.control[c.hexes[0]!] ?? side) === side);
  const enemies = Object.values(state.units).filter((u) => u.side !== side && u.hex && isCombatUnit(content, u)).map((u) => u.hex);
  if (cities.length < 2 || enemies.length === 0) return {};
  const front = (h: HexId) => Math.min(...enemies.map((e) => hexDistance(h, e)));
  const best = [...cities].sort((a, b) => front(a.hexes[0]!) - front(b.hexes[0]!) || a.name.localeCompare(b.name))[0]!;
  const second = productionCities(content, side)[1];
  return { city: best.name, ...(second && best.name === second.name ? { trucksToSecond: true } : {}) };
}

/** A supply unit sent to stranded troops stays with them while any of its side's fighting units is this near. */
const SUPPLY_STAYS = 3;

/**
 * Land Game supply units (32.33): the game moves those without orders to troops short of ammunition, but never closer
 * to the enemy than a few hexes, so a unit that has burnt its fuel at the front stays where it is. Such a unit, or one
 * with no ammunition in reach, gets the nearest supply unit that has what it lacks sent into its hex. A supply unit
 * that has arrived is left to the game again once no fighting unit of its side is near it.
 */
export function planSupplyOrders(content: GameContent, state: GameState, side: Side): Command | null {
  if (state.logistics || state.pending.kind !== "movement" || state.pending.side !== side) return null;
  const own = Object.values(state.units).filter((u) => u.side === side && isCombatUnit(content, u) && !u.garrison && !u.raider && unitCpa(content, u) > 0);
  const supplies = Object.values(state.supply).filter((s) => s.side === side && !s.dummy && !s.depot);
  for (const s of supplies.sort((a, b) => a.id.localeCompare(b.id)))
    if (s.order && "to" in s.order && s.order.to === null && !own.some((u) => hexDistance(u.hex, s.hex) <= SUPPLY_STAYS)) return { type: "OrderSupply", side, supplyId: s.id };
  const foes = enemyHexes(content, state, side);
  const sent = new Set(supplies.filter((s) => s.order && "to" in s.order && s.order.to !== null).map((s) => s.order && "to" in s.order ? s.order.to : null));
  const sources = new Set(content.scenario.supplySources[side]);
  const stranded = own
    .map((u) => ({ u, fuel: fuelPerBlock(content, u) > 0 && fuelAvailable(content, state, u) < fuelPerBlock(content, u), ammo: ammoAvailable(content, state, u) <= 0 }))
    .filter((x) => (x.fuel || x.ammo) && !sent.has(x.u.hex))
    .sort((a, b) => nearest(a.u.hex, foes) - nearest(b.u.hex, foes) || a.u.id.localeCompare(b.u.id));
  for (const { u, fuel, ammo } of stranded) {
    const pick = supplies
      .filter((s) => !s.order && !s.moved && !s.flown && s.hex !== u.hex && (!fuel || s.fuel >= fuelPerBlock(content, u)) && (!ammo || s.ammo > 0))
      // The last supply unit at a supply source stays there.
      .filter((s) => !sources.has(s.hex) || supplies.filter((o) => o.hex === s.hex).length > 1)
      .sort((a, b) => hexDistance(a.hex, u.hex) - hexDistance(b.hex, u.hex) || a.id.localeCompare(b.id))[0];
    if (pick) return { type: "OrderSupply", side, supplyId: pick.id, order: { to: u.hex } };
  }
  return null;
}

/** Rolling stock for the Axis on captured track, where it has the stores and fuel for it (54.43). */
export function planRollingStock(content: GameContent, state: GameState, side: Side): Command | null {
  if (!content.rules.travel?.borrowed || side === railOwner(content) || (state.logistics?.rollingTons ?? 0) > 0) return null;
  const hexes = [...new Set(Object.values(state.units).filter((u) => u.side === side).map((u) => u.hex))].sort();
  const foes = enemyHexes(content, state, side);
  for (const hex of hexes.sort((a, b) => nearest(b, foes) - nearest(a, foes) || a.localeCompare(b)))
    if (rollingStockError(content, state, side, hex) === null) return { type: "BringRollingStock", side, hex };
  return null;
}

/** Land Game: once a Game-Turn, a supply unit flown from the rear to the division or brigade nearest the enemy (32.37). */
export function planFlySupply(content: GameContent, state: GameState, side: Side): Command | null {
  if (!content.rules.travel?.airlift || state.logistics) return null;
  const foes = enemyHexes(content, state, side);
  const targets = [
    ...new Set(Object.values(state.units).filter((u) => u.side === side && ["division", "brigade", "superBrigade"].includes(u.size) && u.formation !== "battleGroup").map((u) => u.hex)),
  ].sort((a, b) => nearest(a, foes) - nearest(b, foes) || a.localeCompare(b));
  const supplies = Object.values(state.supply)
    .filter((s) => s.side === side && !s.dummy)
    .sort((a, b) => nearest(b.hex, foes) - nearest(a.hex, foes) || a.id.localeCompare(b.id));
  for (const s of supplies) {
    for (const to of targets) {
      if (nearest(to, foes) >= nearest(s.hex, foes)) break;
      if (airliftError(content, state, side, s.id, to) === null) return { type: "FlySupply", side, supplyId: s.id, to };
    }
  }
  return null;
}

/**
 * Units far from the enemy, on the railroad or in a port, travel towards the front: by rail to the stop nearest the
 * enemy that is still at least a few hexes from him, by sea (Commonwealth) to the port nearest the front.
 */
export function planTravel(content: GameContent, state: GameState, side: Side, far = FAR_BEHIND, gain = 5): Command | null {
  if (!content.rules.travel || state.clock.segment > 1) return null;
  if (Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)) return null;
  const foes = enemyHexes(content, state, side);
  if (!foes.length) return null;
  const ordered = new Set((state.travel ?? []).filter((o) => o.side === side).flatMap((o) => o.units ?? []));
  // Units due to go home (20.8) ride towards their withdrawal hex instead, and never back to the front.
  const leaving = withdrawalGoals(content, state, side);
  for (const [id, exit] of [...leaving].sort(([a], [b]) => a.localeCompare(b))) {
    const u = state.units[id];
    if (!exit || !u || u.cpSpent > 0 || ordered.has(id) || u.raider || u.held) continue;
    const stops = railDestinations(content, state, side, u.hex, [id])
      .filter((h) => hexDistance(h, exit) < hexDistance(u.hex, exit) - gain)
      .sort((a, b) => hexDistance(a, exit) - hexDistance(b, exit) || a.localeCompare(b));
    for (const to of stops.slice(0, 3)) {
      const order: TravelOrder = { side, by: "rail", to, units: [id] };
      if (travelError(content, state, side, order) === null) return { type: "OrderTravel", side, order };
    }
  }
  const units = Object.values(state.units)
    .filter((u: Unit) => u.side === side && !u.raider && !u.garrison && !u.holdUntilAssaulted && !u.held && u.cpSpent === 0 && !ordered.has(u.id) && !leaving.has(u.id) && !onRaid(content, state, u) && isCombatUnit(content, u))
    .filter((u) => nearest(u.hex, foes) >= far)
    .sort((a, b) => nearest(b.hex, foes) - nearest(a.hex, foes) || a.id.localeCompare(b.id));
  const ports = portsOf(content).map((p) => p.hex);
  for (const u of units) {
    const tries: TravelOrder[] = [];
    const stops = railDestinations(content, state, side, u.hex, [u.id])
      .filter((h) => nearest(h, foes) >= GET_OFF && nearest(h, foes) <= nearest(u.hex, foes) - gain)
      .sort((a, b) => nearest(a, foes) - nearest(b, foes) || a.localeCompare(b));
    for (const to of stops.slice(0, 3)) tries.push({ side, by: "rail", to, units: [u.id] });
    if (side === "commonwealth" && ports.includes(u.hex)) {
      const goals = ports.filter((h) => h !== u.hex && nearest(h, foes) >= GET_OFF && nearest(h, foes) <= nearest(u.hex, foes) - gain).sort((a, b) => nearest(a, foes) - nearest(b, foes) || a.localeCompare(b));
      for (const to of goals.slice(0, 3)) tries.push({ side, by: "sea", to, units: [u.id] });
    }
    for (const order of tries) if (travelError(content, state, side, order) === null) return { type: "OrderTravel", side, order };
  }
  return null;
}

/**
 * Axis coastal ships (56.3): a ship lying at a rear station, left to sail on its own, is ordered to load the kind of
 * supply the front port has least of and take it to the working port nearest the Axis front line.
 */
export function planCoasters(content: GameContent, state: GameState, side: Side): Command | null {
  const rear = content.scenario.logistics?.rear;
  if (!rear || rear.side !== side || !state.logistics?.rear) return null;
  const foes = enemyHexes(content, state, side);
  const own = Object.values(state.units).filter((u) => u.side === side && isCombatUnit(content, u) && !u.raider);
  if (!foes.length || !own.length) return null;
  const front = own.map((u) => u.hex).sort((a, b) => nearest(a, foes) - nearest(b, foes))[0]!;
  const usual = rear.shipHex ?? rear.hex;
  const ports = coasterPorts(content, state, side).filter((p) => /^[A-E]\d{4}$/.test(p) && nearest(p, foes) > 3);
  const best = ports.sort((a, b) => hexDistance(a, front) - hexDistance(b, front) || a.localeCompare(b))[0];
  if (!best || best === usual || hexDistance(best, front) >= hexDistance(usual, front)) return null;
  const tons = content.rules.logistics!.tons;
  for (const s of coastersOf(content, state)) {
    // A ship we sent that has delivered and has nothing more to do goes back to plying on its own.
    if (s.own && s.to === undefined && !s.cargo && !s.next) {
      if (coasterError(content, state, side, { shipId: s.id, auto: true }) === null) return { type: "OrderCoaster", side, shipId: s.id, auto: true };
      continue;
    }
    if (s.own || s.to !== undefined || s.cargo || s.next) continue;
    const stock = state.logistics.rear[s.at];
    if (!stock) continue;
    if (voyage(content, s.at, best) > VOYAGE_SLACK * voyage(content, s.at, usual)) continue;
    const kinds = KINDS.filter((k) => stock[k] * tons[k] >= s.tons / 2);
    const kind = kinds.sort((a: SupplyKind, b: SupplyKind) => availableAt(content, state, side, best, a) * tons[a] - availableAt(content, state, side, best, b) * tons[b])[0];
    if (!kind) continue;
    const o = { shipId: s.id, to: best, load: { kind, amount: Math.floor(s.tons / tons[kind]) } };
    if (coasterError(content, state, side, o) === null) return { type: "OrderCoaster", side, ...o };
  }
  return null;
}
