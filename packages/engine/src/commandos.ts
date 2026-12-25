/**
 * Commandos (27.7, 27.8): the battalion that lands from a warship anywhere on the coast, and the Special Air Service,
 * which goes for planes on the ground.
 *
 * A unit that starts the Stage in the fleet's home port may go aboard a ship sent out this Stage and lands in the hex
 * the ship was sent to, without trucks. For its first Stages ashore, or after a jump, it lives on what it carries. While
 * the ship waits, the unit can go back aboard, of its own accord or when it has to retreat, and both sail home. The
 * SAS may join a long-range raider in its hex and is then moved and hidden with it until it leaves it.
 */
import type { CommandoRules, GameContent, Side } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import { die } from "./draft.js";
import { one } from "./dice.js";
import type { HexId } from "./hex.js";
import { hexDistance, neighbourIds } from "./hex.js";
import { mapIndex } from "./map-index.js";
import { fitsStack, legalDestinations, stageIndex } from "./movement.js";
import type { GameState, Ship, Unit } from "./state.js";
import { TRUCK_TYPES } from "./logistics.js";
import { monthOf } from "./production.js";
import { returnTrucks } from "./repair.js";
import { combatToe, unitCpa } from "./units.js";
import { weatherAt } from "./weather.js";

type MUnit = Mut<Unit>;

const rulesFor = (content: GameContent, u: Pick<Unit, "id"> | undefined): (CommandoRules["units"][string] & { readonly all: CommandoRules }) | null => {
  const all = content.rules.commandos;
  const own = u && all?.units[u.id];
  return own ? { ...own, all: all! } : null;
};

export function isCommando(content: GameContent, u: Pick<Unit, "id">): boolean {
  return rulesFor(content, u) !== null;
}

/** Is the hex part of the fleet's home port? */
export function inHomePort(content: GameContent, hex: HexId): boolean {
  const port = content.scenario.fleetPort;
  if (!port) return false;
  if (hex === port) return true;
  const { hexes } = mapIndex(content);
  const name = hexes.get(port)?.place?.name;
  return name !== undefined && hexes.get(hex)?.place?.name === name;
}

/** Does the unit still live on what it brought with it (27.74, 27.84)? */
export function carriesItsOwn(content: GameContent, state: Pick<GameState, "clock">, u: Unit): boolean {
  return u.ashore !== undefined && stageIndex(state) - u.ashore < (content.rules.commandos?.freeStages ?? 0);
}

// ---------------------------------------------------------------- landing

/** Why the unit cannot land from this ship now, or null. */
export function landError(content: GameContent, state: GameState, side: Side, unitId: string, shipId: string): string | null {
  const u = state.units[unitId];
  const r = rulesFor(content, u);
  const ship = state.ships.find((s) => s.id === shipId);
  if (!u || u.side !== side || !r) return "Only commandos land from warships (27.7)";
  if (!ship || ship.at === "port" || ship.at === "malta") return "Send a warship to the coast first (27.77)";
  if (ship.seaStages > 0) return `${ship.name} has been at sea since before this Stage`;
  if (ship.carried !== undefined) return `${ship.name} has already carried troops this Stage`;
  if (!inHomePort(content, u.hex) || u.cpSpent > 0 || u.raider) return `${u.name} has to start the Stage in the fleet's home port`;
  if (u.pinned || u.engaged || u.held || u.frozen || u.cohesion <= content.rules.cohesion.cannotAct) return `${u.name} cannot go now`;
  if (r.wait && (u.inPort === undefined || stageIndex(state) - u.inPort < r.wait)) return `${u.name} has to spend a whole Game-Turn in the home port first (27.73)`;
  const info = mapIndex(content).hexes.get(ship.at);
  if (!info || info.terrain.water) return `${ship.name} does not lie at a hex of the coast`;
  if (Object.values(state.units).some((o) => o.side !== side && !(o.raider && !o.revealed) && o.hex === ship.at)) return "The enemy holds that hex";
  if (!fitsStack(content, state, u, ship.at)) return "There is no room for more troops there";
  if (landingCp(content, state, u, ship.at) > unitCpa(content, { ...u, trucks: { light: 0, medium: 0, heavy: 0 } })) return "The voyage is too long for its CPA";
  return null;
}

/** CP for the voyage and for the ground it lands on (27.73, 27.83). */
export function landingCp(content: GameContent, state: GameState, u: Unit, hex: HexId): number {
  const r = content.rules.commandos!;
  const info = mapIndex(content).hexes.get(hex)!;
  const ground = info.place?.majorCity ? content.rules.cityCost.foot : (info.terrain.cost.foot ?? 0);
  const storm = weatherAt(content, state.weather, hex) === "sandstorm" ? (content.rules.weather?.sandstormCostFactor ?? 1) : 1;
  return Math.ceil(hexDistance(content.scenario.fleetPort!, hex) / r.sea.hexes) * r.sea.cp + (rulesFor(content, u)?.freeGround ? 0 : ground * storm);
}

export function land(d: Draft, unitId: string, shipId: string) {
  const u = d.s.units[unitId]!;
  const ship = d.s.ships.find((s) => s.id === shipId)!;
  const from = u.hex;
  const cp = landingCp(d.content, d.s as GameState, u as Unit, ship.at);
  // The trucks stay behind (27.75, 27.81).
  for (const t of TRUCK_TYPES) {
    returnTrucks(d, u.side, from, t, u.trucks[t]);
    u.trucks[t] = 0;
  }
  if (u.log) u.log.cargo = { ammo: 0, fuel: 0, stores: 0, water: 0 };
  u.hex = ship.at;
  u.cpSpent += cp;
  u.movedThisSegment = true;
  u.ashore = stageIndex(d.s);
  delete u.onRoad;
  delete u.inPort;
  ship.carried = u.id;
  d.events.push({ type: "CommandosLanded", unitId, shipId, name: ship.name, from, to: u.hex, cp });
}

/** The ship that still waits for the unit where it landed (27.77). */
export function waitingShip(content: GameContent, state: GameState, u: Unit | undefined): Ship | null {
  if (!u || !rulesFor(content, u)?.reembark || u.raider) return null;
  return state.ships.find((s) => s.at === u.hex && s.carried === u.id) ?? null;
}

export function embarkError(content: GameContent, state: GameState, side: Side, unitId: string): string | null {
  const u = state.units[unitId];
  if (!u || u.side !== side || !isCommando(content, u)) return "Only commandos go back aboard a warship (27.77)";
  return waitingShip(content, state, u) ? null : "The ship that landed them is not there";
}

/** Back aboard, and home at once (27.77). */
export function embark(d: Draft, u: MUnit): boolean {
  const { content } = d;
  const ship = waitingShip(content, d.s as GameState, u as Unit);
  const port = content.scenario.fleetPort;
  if (!ship || !port) return false;
  const s = d.s.ships.find((x) => x.id === ship.id)!;
  const from = u.hex;
  u.hex = port;
  u.engaged = false;
  u.pinned = false;
  delete u.ashore;
  delete u.onRoad;
  // The Stages at sea still have to be rested; the end of this Stage counts one off (30.16).
  const fleet = content.rules.fleet;
  s.at = "port";
  s.portStages += (fleet?.portPerSeaStage ?? 0) + 1;
  if (s.fired) s.portStages = Math.max(s.portStages, (fleet?.portAfterBombard ?? 0) + 1);
  d.events.push({ type: "CommandosEmbarked", unitId: u.id, shipId: s.id, name: s.name, from, to: port });
  return true;
}

/** End of a Stage: who is in the home port, and since when; ships have done their carrying. */
export function commandoStageEnd(d: Draft) {
  const all = d.content.rules.commandos;
  if (!all) return;
  for (const id of Object.keys(all.units)) {
    const u = d.s.units[id];
    if (!u) continue;
    if (!inHomePort(d.content, u.hex)) delete u.inPort;
    else u.inPort ??= stageIndex(d.s);
  }
  for (const s of d.s.ships) if (s.carried !== undefined && (s.at === "port" || s.at === "malta")) delete s.carried;
}

// ---------------------------------------------------------------- planes on the ground

/** Hexes with an enemy air facility the unit could raid now: its own and those next to it. */
export function planeRaidTargets(content: GameContent, state: GameState, side: Side, unitId: string): HexId[] {
  const u = state.units[unitId];
  return u ? [u.hex, ...neighbourIds(u.hex)].filter((h) => planeRaidError(content, state, side, unitId, h) === null) : [];
}

/** Why the unit cannot raid the planes in that hex, or null (27.82-27.87). */
export function planeRaidError(content: GameContent, state: GameState, side: Side, unitId: string, target: HexId): string | null {
  const u = state.units[unitId];
  const raid = rulesFor(content, u)?.raid;
  if (!u || u.side !== side || !raid || u.raider) return "Only the Special Air Service raids airfields this way (27.8)";
  const { turn } = state.clock;
  if (u.planeRaid !== undefined) {
    if (stageIndex(state) - u.planeRaid.at < raid.restStages) return `${raid.restStages} Stages have to pass between two raids (27.87)`;
    if (monthOf(turn) === monthOf(u.planeRaid.turn)) return "One raid a month (27.87)";
  }
  const enemy = otherSide(side);
  if (!state.air?.facilities.some((f) => f.hex === target) || !state.air.squadrons.some((s) => s.side === enemy && s.hex === target)) return "There are no enemy planes there";
  if (Object.values(state.units).some((o) => o.side === enemy && o.hex === target && combatToe(content, o) > 0)) return "Enemy combat units guard it (27.82)";
  if (u.pinned || u.frozen) return `${u.name} cannot move now`;
  if (target !== u.hex) {
    const cost = legalDestinations(content, state, unitId).cost.get(target);
    if (cost === undefined || u.cpSpent + cost + raid.cp > unitCpa(content, u)) return "Not enough CP left for the raid";
  } else if (u.cpSpent + raid.cp > unitCpa(content, u)) return "Not enough CP left for the raid";
  return null;
}

/** The raid itself; the unit stands in the hex, or is about to enter it. */
export function raidPlanes(d: Draft, side: Side, unitId: string, target: HexId) {
  const u = d.s.units[unitId]!;
  const raid = rulesFor(d.content, u as Unit)!.raid!;
  const roll = die(d);
  const percent = raid.percent[roll - 1] ?? 0;
  let destroyed = 0;
  // That share of every type and make there (27.86).
  const parked = d.s.air!.squadrons.filter((s) => s.side !== side && s.hex === target).flatMap((s) => s.planes);
  for (const type of new Set(parked.map((p) => p.type))) {
    const of = parked.filter((p) => p.type === type);
    let left = Math.round((of.reduce((n, p) => n + p.ready + p.unready, 0) * percent) / 100);
    destroyed += left;
    while (left > 0) {
      const p = [...of].sort((a, b) => b.ready + b.unready - a.ready - a.unready)[0]!;
      if (p.ready > 0) p.ready--;
      else p.unready--;
      left--;
    }
  }
  u.cpSpent += raid.cp;
  u.planeRaid = { at: stageIndex(d.s), turn: d.s.clock.turn };
  d.events.push({ type: "RaidResolved", unitId, side, target, what: "planes", destroyed, percent, guardRoll: null, roll, ammoLost: 0, fuelLost: 0, dummiesExposed: 0, raiderLost: false, dice: [one("planeRaid", roll, { side, got: percent })] });
}

// ---------------------------------------------------------------- with the long-range raiders

/** The raider that would take the unit along: one of the side's own in its hex (27.88). */
export function escortFor(content: GameContent, state: GameState, side: Side, unitId: string): Unit | null {
  const u = state.units[unitId];
  if (!u || u.side !== side || !rulesFor(content, u)?.escortCpa || u.raider || u.engaged || u.pinned) return null;
  const taken = new Set(Object.values(state.units).map((o) => o.escort));
  return Object.values(state.units).find((o) => o.raider && !o.escort && o.side === side && o.hex === u.hex && !taken.has(o.id)) ?? null;
}

export function joinRaider(d: Draft, unitId: string, raiderId: string) {
  const u = d.s.units[unitId]!;
  const r = d.s.units[raiderId]!;
  u.escort = raiderId;
  u.raider = true;
  u.revealed = false;
  u.raiderSupplyTurn = r.raiderSupplyTurn;
  for (const t of TRUCK_TYPES) {
    returnTrucks(d, u.side, u.hex, t, u.trucks[t]);
    u.trucks[t] = 0;
  }
  // It lives with the raiders and is out of the supply rules for the while.
  if (u.log) {
    u.log.cargo = { ammo: 0, fuel: 0, stores: 0, water: 0 };
    u.packed = u.log;
    delete u.log;
  }
  d.events.push({ type: "RaidersEscort", unitId, raiderId, side: u.side, hex: u.hex, on: true });
}

export function leaveRaiderError(content: GameContent, state: GameState, side: Side, unitId: string): string | null {
  const u = state.units[unitId];
  if (!u || u.side !== side || !u.escort) return "The unit is not with the raiders";
  if (Object.values(state.units).some((o) => o.side !== side && o.hex === u.hex && !(o.raider && !o.revealed)) || state.air?.squadrons.some((s) => s.side !== side && s.hex === u.hex)) return "Not in a hex the enemy holds";
  if (!fitsStack(content, { ...state, units: { ...state.units, [unitId]: { ...u, hex: "" } } }, { ...u, hex: "", raider: false }, u.hex)) return "There is no room for more troops there";
  return null;
}

/** On its own again, where it stands. */
export function leaveRaider(d: Draft, unitId: string) {
  const u = d.s.units[unitId]!;
  const raiderId = u.escort!;
  delete u.escort;
  u.raider = false;
  u.revealed = false;
  if (u.packed) {
    u.log = { ...u.packed, dryStages: 0, hungryTurns: 0 };
    delete u.packed;
  }
  d.events.push({ type: "RaidersEscort", unitId, raiderId, side: u.side, hex: u.hex, on: false });
}

/** The unit a raider has with it. */
export function escorted(state: GameState, raiderId: string): Unit | undefined {
  return Object.values(state.units).find((u) => u.escort === raiderId);
}

