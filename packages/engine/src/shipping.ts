/**
 * Supply by sea and rail in the Logistics Game (54.3, 55, 56, 57, 58).
 *
 * - Ports (55): each unloads at most its tons a Stage, scaled by its
 *   Efficiency Level less any levels blocked by scuttled ships (55.14, 55.25).
 * - Axis naval convoys (56): at the start of each Game-Turn the Axis rolls
 *   the tonnage for the next Game-Turn (56.4, 56.5) and plans what each open
 *   lane carries; the scenario's first Game-Turn is planned at the start
 *   (60.37). Convoys sail at the start of their Game-Turn and unload Stage by
 *   Stage as their port allows. A convoy for a port the enemy holds never
 *   sails (56.15).
 * - Under abstract air rules the Commonwealth bombs every convoy as it sails
 *   (32.63-32.66, 58.1), and the Axis loses three quarters of the fuel it
 *   unloads at a port (58.3).
 * - The Axis rear off the map (a scenario may be played on map sections
 *   C to E): stations with stocks, from which the rear's trucks and the Axis
 *   coastal ships carry supplies to the map, at the pace of their round trips.
 *   This stands in for driving and sailing off the map, until the western
 *   map sections are in.
 * - Commonwealth coastal shipping is limited only by port capacities (48 V.C.7);
 *   the Commonwealth railroad carries 1,500 tons a Stage of one kind of supply,
 *   except in one Stage each month, when it hauls its own water
 *   (54.31-54.35). Journeys the player orders come first (travel.ts).
 *
 * Choices a player would make that the computer makes here: the rear's
 * trucks and ships carry in proportion to what each station holds; the
 * Commonwealth ships and railroads supplies to bring each port and the
 * railhead up to a working stock, the kind most short first.
 */
import type { GameContent, LaneSetup, Side, Supplies, SupplyKind, RearSetup } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { DiceThrow } from "./dice.js";
import { added, one, tens } from "./dice.js";
import { die, keepRolls, twoDice } from "./draft.js";
import { sinkPeople } from "./depots.js";
import type { HexId } from "./hex.js";
import { hexDistance, parseHexId } from "./hex.js";
import { mapIndex } from "./map-index.js";
import { railheadOf, railNetwork } from "./works.js";
import type { Coaster, GameState, NavalPlan } from "./state.js";
import { KINDS, NO_SUPPLIES, availableAt, dumpLimit, putInDump, takeAt } from "./logistics.js";
import { strikeConvoy } from "./air.js";
import { portStates } from "./airsupply.js";
import type { ConvoyMakeUp } from "./depots.js";
import { shipProduction } from "./production.js";
import { shellToe, totalToe } from "./units.js";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** A working stock the computer keeps at ports and the railhead for the Commonwealth. */
const STOCK_TARGET: Supplies = { ammo: 1000, fuel: 4000, stores: 3000, water: 500 };

export function tonsOf(content: GameContent, s: Supplies): number {
  const t = content.rules.logistics!.tons;
  return KINDS.reduce((n, k) => n + s[k] * t[k], 0);
}

function scale(s: Supplies, f: number): Mut<Supplies> {
  return { ammo: Math.floor(s.ammo * f), fuel: Math.floor(s.fuel * f), stores: Math.floor(s.stores * f), water: Math.floor(s.water * f) };
}

// ------------------------------------------------------------ ports

interface PortInfo {
  readonly efficiency: number;
  readonly tons: number;
  /** Levels lost to scuttled ships and to mines (55.25, 55.27). */
  readonly blocked: number;
}

function portInfo(content: GameContent, state: GameState, port: string): PortInfo | null {
  const setup = content.scenario.logistics;
  const p = setup?.ports?.find((x) => x.hex === port);
  const now = portStates(state)?.[port];
  const blocked = (now?.blocked ?? 0) + (now?.mined ?? 0);
  if (p) return { efficiency: p.efficiency, tons: p.tons, blocked };
  const station = setup?.rear?.stations.find((s) => s.id === port);
  if (station?.port) return { ...station.port, blocked };
  return null;
}

/** Tons the port takes in a Stage at its present Efficiency Level (55.14). */
export function portCapacity(content: GameContent, state: GameState, port: string): number {
  const info = portInfo(content, state, port);
  if (!info) return 0;
  const level = Math.max(0, info.efficiency - info.blocked - (portStates(state)?.[port]?.bombed ?? 0));
  return Math.ceil((info.tons * level) / info.efficiency);
}

/** Tons the port can still take in this Stage. */
export function portRoom(content: GameContent, state: GameState, port: string): number {
  return Math.max(0, portCapacity(content, state, port) - (state.logistics?.ports?.[port]?.used ?? 0));
}

/** Tons a port loses for the Stage to troops going through it (30.57), as far as it has any left. */
export function troopTons(content: GameContent, state: GameState, port: string): number {
  const share = content.scenario.logistics?.ports?.find((p) => p.hex === port)?.troopShare ?? 0;
  return Math.min(portRoom(content, state, port), Math.ceil(portCapacity(content, state, port) * share));
}

export function usePort(d: Draft, port: string, tons: number) {
  const ports = (d.s.logistics!.ports ??= {});
  const p = (ports[port] ??= { blocked: 0, used: 0 });
  p.used = r2(p.used + tons);
}

/** Does `side` hold this hex: no enemy combat unit in it, and not marked as the enemy's? */
function holds(content: GameContent, state: GameState, side: Side, hex: HexId): boolean {
  if (state.control[hex] === otherSide(side)) return false;
  return !Object.values(state.units).some((u) => u.side !== side && u.hex === hex && totalToe(u) > 0 && !u.raider);
}

/** A lane's port is a station of the rear, or a hex on the map. */
function isStation(content: GameContent, port: string): boolean {
  return content.scenario.logistics?.rear?.stations.some((s) => s.id === port) ?? false;
}

// ------------------------------------------------------------ Axis naval convoys

/**
 * What a port can still unload in a Game-Turn, in tons: what it takes in a Stage times the Stages left, less the
 * convoys already waiting there. For the coming Game-Turn, the Stages left in this one clear part of the queue first.
 * Asked while convoys are planned, when this Stage's unloading is done or about to be.
 */
export function portWeek(content: GameContent, state: GameState, side: Side, port: string, turn: number): { held: boolean; stage: number; week: number; waiting: number; room: number } {
  const held = isStation(content, port) || holds(content, state, side, port);
  const stage = portCapacity(content, state, port);
  const week = stage * content.rules.stagesPerTurn;
  let waiting = (state.logistics?.atSea ?? []).filter((s) => s.port === port).reduce((n, s) => n + tonsOf(content, s.cargo), 0);
  if (turn > state.clock.turn) waiting = Math.max(0, waiting - stage * Math.max(0, content.rules.stagesPerTurn - state.clock.stage));
  return { held, stage, week, waiting, room: held ? Math.max(0, week - waiting) : 0 };
}

/** Lanes open on a Game-Turn. */
export function openLanes(content: GameContent, turn: number, state?: GameState): LaneSetup[] {
  return (content.scenario.logistics?.lanes ?? []).filter((l) => (l.fromTurn ?? -Infinity) <= turn && (!l.byDice || state?.bizerta === true));
}

/** Open lanes on which a convoy can sail: none does while the enemy has the lane's port. */
export function sailableLanes(content: GameContent, turn: number, state: GameState): LaneSetup[] {
  return openLanes(content, turn, state).filter((l) => hasPort(content, state, l));
}

const hasPort = (content: GameContent, state: GameState, lane: LaneSetup): boolean => isStation(content, lane.port) || holds(content, state, "axis", lane.port);

/** Start of a Game-Turn: the Axis may be let into Bizerta (55.17). */
export function openBizerta(d: Draft) {
  if (d.s.bizerta) return;
  const lane = d.content.scenario.logistics?.lanes?.find((l) => l.byDice);
  if (!lane || (lane.fromTurn ?? -Infinity) > d.s.clock.turn) return;
  const thrown = twoDice(d);
  if (thrown.sum < 12) return;
  d.s.bizerta = true;
  d.events.push({ type: "BizertaOpened", side: "axis", dice: [added("bizerta", thrown, { side: "axis", atLeast: 12, got: true })] });
}

/** Roll the tonnage for a Game-Turn's convoys (56.21). */
function rollTonnage(d: Draft, turn: number): NavalPlan | null {
  const naval = d.content.rules.logistics?.naval;
  const level = naval?.levelByTurn[turn];
  const row = level ? naval!.capacity[level] : undefined;
  if (!naval || !level || !row) return null;
  const roll = die(d);
  const tons = Math.ceil((row.fixed + row.perPip * roll) / naval.roundTo) * naval.roundTo;
  const dice = [one("tonnage", roll, { side: "axis", got: tons })];
  // Only the convoys still to sail are of interest.
  const kept = Object.entries(d.s.rolls?.tonnage ?? {}).filter(([t]) => Number(t) >= d.s.clock.turn);
  keepRolls(d, { tonnage: { ...Object.fromEntries(kept), [turn]: dice } });
  d.events.push({ type: "NavalTonnage", side: "axis", turn, level, roll, tons, dice });
  // Planned replacement points take their tons before any supplies (20.62, 20.64).
  return { turn, tons: shipProduction(d, turn, tons), sailed: false };
}

/**
 * Naval Convoy Stage at the start of a Game-Turn: this Game-Turn's convoys
 * sail, and the next one's tonnage is rolled. Returns the planning decision
 * the Axis must answer, if any.
 */
export function navalStage(d: Draft): { turn: number; tons: number; lanes: number[] } | null {
  const logi = d.s.logistics;
  if (!logi || openLanes(d.content, d.s.clock.turn, d.s as GameState).length === 0 && openLanes(d.content, d.s.clock.turn + 1, d.s as GameState).length === 0) return null;
  const plans = (logi.navalPlans ??= []);
  const turn = d.s.clock.turn;
  for (const t of [turn, turn + 1]) {
    if (t > d.s.lastTurn || openLanes(d.content, t, d.s as GameState).length === 0) continue;
    let plan = plans.find((p) => p.turn === t);
    if (!plan) {
      const rolled = rollTonnage(d, t);
      if (!rolled) continue;
      plans.push(rolled as Mut<NavalPlan>);
      plan = plans[plans.length - 1]!;
    }
    if (!plan.lanes) return { turn: t, tons: plan.tons, lanes: openLanes(d.content, t, d.s as GameState).map((l) => l.id) };
    if (t === turn && !plan.sailed) sail(d, plan);
  }
  return null;
}

export function navalPlanError(content: GameContent, state: GameState, side: Side, lanes: readonly { lane: number; cargo: Supplies }[]): string | null {
  const p = state.pending;
  if (p.kind !== "navalConvoys" || p.side !== side) return "Not the Naval Convoy Schedule Phase";
  let tons = 0;
  for (const l of lanes) {
    if (!p.lanes.includes(l.lane)) return `Lane ${l.lane} is not open`;
    for (const k of KINDS) if (l.cargo[k] < 0) return "Amounts cannot be negative";
    if (l.cargo.water > 0) return "Water is not shipped by naval convoy";
    tons += tonsOf(content, l.cargo);
  }
  if (tons > p.tons + 1e-6) return `That is ${Math.ceil(tons)} tons; the convoys carry ${p.tons}`;
  return null;
}

export function planNaval(d: Draft, lanes: readonly { lane: number; cargo: Supplies }[], people?: number) {
  const p = d.s.pending;
  if (p.kind !== "navalConvoys") return;
  const plan = d.s.logistics!.navalPlans!.find((x) => x.turn === p.turn)!;
  plan.lanes = lanes.filter((l) => tonsOf(d.content, l.cargo) > 0).map((l) => ({ lane: l.lane, cargo: { ...l.cargo } }));
  if (people !== undefined && p.lanes.includes(people)) plan.people = people;
}

/** The westernmost column reached by a qualifying Commonwealth division (32.66): a full division with another at or west of it. */
function qualifyingColumn(content: GameContent, state: GameState): number | null {
  const cols = Object.values(state.units)
    .filter((u) => u.side === "commonwealth" && u.size === "division" && shellToe(u) > u.startToe * content.rules.shellFraction)
    .map((u) => parseHexId(u.hex).col)
    .sort((a, b) => a - b);
  return cols.length >= 2 ? cols[1]! : null;
}

/** The bombs on one lane: under abstract air rules as far west as the Commonwealth stands (32.66), in the Air Game its strategic missions (41.6). */
export function bombLane(d: Draft, lane: LaneSetup, tons: number, aboard?: ConvoyMakeUp): { lost: number; roll: number | null; bombs: string | null; dice?: DiceThrow[] } {
  const { content } = d;
  const air = content.rules.logistics?.abstractAir;
  if (d.s.air) return { lost: strikeConvoy(d, lane.id, tons, aboard), roll: null, bombs: null };
  const col = qualifyingColumn(content, d.s as GameState);
  // Abstract bombing only when the Air Game is not played (58.1).
  if (!air?.convoyBombing || col === null) return { lost: 0, roll: null, bombs: null };
  let row = -1;
  lane.bombing.forEach((c, i) => {
    if (col <= c) row = i;
  });
  if (row < 0) return { lost: 0, roll: null, bombs: null };
  const thrown = twoDice(d);
  const roll = thrown.twoDigit;
  const lost = air.convoyBombing[row + 1]?.find((b) => roll <= b.upTo)?.result ?? 0;
  return { lost, roll, bombs: `column ${row + 2}`, dice: [tens("laneBombing", thrown, { side: "commonwealth", got: lost })] };
}

/** A Game-Turn's convoys sail: each lane is bombed under abstract air rules, then waits at its port. */
function sail(d: Draft, plan: Mut<NavalPlan>) {
  const { content } = d;
  const state = d.s as GameState;
  plan.sailed = true;
  const people = plan.people ?? [...(plan.lanes ?? [])].sort((a, b) => tonsOf(content, b.cargo) - tonsOf(content, a.cargo))[0]?.lane;
  for (const l of plan.lanes ?? []) {
    const lane = content.scenario.logistics!.lanes!.find((x) => x.id === l.lane)!;
    if (!hasPort(content, state, lane)) {
      d.events.push({ type: "NavalConvoyCancelled", side: "axis", lane: lane.id });
      continue;
    }
    let cargo = { ...l.cargo };
    const { lost, roll, bombs, dice } = bombLane(d, lane, tonsOf(content, cargo));
    if (lost > 0) cargo = scale(cargo, 1 - lost / 100);
    // Replacement points sail with the most tons, unless the plan says otherwise.
    if (lane.id === people) sinkPeople(d, plan.turn, lane, lost);
    d.events.push({ type: "NavalConvoySailed", side: "axis", lane: lane.id, tons: Math.round(tonsOf(content, cargo)), bombPoints: bombs, roll, lostPercent: lost, ...(dice ? { dice } : {}) });
    (d.s.logistics!.atSea ??= []).push({ lane: lane.id, port: lane.port, cargo });
  }
}

/** Naval Convoy Arrival Phase: ships at sea unload what their port can take this Stage. */
export function unloadShips(d: Draft) {
  const logi = d.s.logistics;
  if (!logi?.atSea) return;
  const { content } = d;
  const fuelLoss = d.s.air ? 0 : (content.rules.logistics?.abstractAir?.axisPortFuelLoss ?? 0);
  for (const ship of logi.atSea) {
    const state = d.s as GameState;
    const station = isStation(content, ship.port);
    if (!station && !holds(content, state, "axis", ship.port)) {
      // The port fell while the convoy waited: it turns back.
      ship.cargo = { ...NO_SUPPLIES };
      continue;
    }
    const room = portRoom(content, state, ship.port);
    const tons = tonsOf(content, ship.cargo);
    if (room <= 0 || tons <= 0) continue;
    const f = Math.min(1, room / tons);
    const out = f >= 1 ? { ...ship.cargo } : scale(ship.cargo, f);
    for (const k of KINDS) ship.cargo[k] = r2(ship.cargo[k] - out[k]);
    usePort(d, ship.port, tonsOf(content, out));
    // Under abstract air rules three quarters of the fuel goes to the air force (58.3).
    const burnt = Math.floor(out.fuel * fuelLoss);
    out.fuel -= burnt;
    if (station) {
      const stock = (logi.rear ??= {})[ship.port] ?? { ...NO_SUPPLIES };
      for (const k of KINDS) stock[k] = r2(stock[k] + out[k]);
      logi.rear[ship.port] = stock;
    } else putInDump(d, "axis", ship.port, out);
    d.events.push({ type: "ShipUnloaded", side: "axis", port: ship.port, supplies: { ...out }, fuelLost: burnt });
  }
  logi.atSea = logi.atSea.filter((s) => tonsOf(content, s.cargo) > 0.5);
}

/** New Stage: ports handle their tonnage afresh. */
export function resetPorts(d: Draft) {
  for (const p of Object.values(d.s.logistics?.ports ?? {})) p.used = 0;
}

// ------------------------------------------------------------ the rear off the map

/** The rear's trucks and ships bring supplies from its stations to the map, at the pace of their round trips. */
export function rearDeliveries(d: Draft, side: Side) {
  const rear = d.content.scenario.logistics?.rear;
  const logi = d.s.logistics;
  if (!rear || rear.side !== side || !logi?.rear) return;
  const { content } = d;
  const state = d.s as GameState;
  if (!holds(content, state, side, rear.hex)) return;
  const r = content.rules.logistics!;
  let delivered = { ...NO_SUPPLIES } as Mut<Supplies>;
  const stations = [...rear.stations].filter((s) => tonsOf(content, logi.rear![s.id] ?? NO_SUPPLIES) > 0);
  // Trucks: tons per round trip, and the fuel they burn driving a full CPA each Stage.
  const truckTons = (["light", "medium", "heavy"] as const).reduce((n, t) => n + rear.trucks[t] * r.trucks[t].capacity.stores * r.tons.stores, 0);
  const truckFuel = (["light", "medium", "heavy"] as const).reduce(
    (n, t) => n + rear.trucks[t] * r.trucks[t].fuelFactor * Math.ceil(r.trucks[t].cpa.supplies / r.fuelBlockCp),
    0,
  );
  const byTruck = [...stations].sort((a, b) => a.truckStages - b.truckStages)[0];
  if (byTruck && truckTons > 0) {
    const stock = logi.rear[byTruck.id]!;
    // The drive is paid for out of the station's fuel; short of fuel, fewer trucks run.
    const fuelShare = truckFuel > 0 ? Math.min(1, stock.fuel / truckFuel) : 1;
    stock.fuel = r2(stock.fuel - truckFuel * fuelShare);
    carry(stock, (truckTons * fuelShare) / (2 * byTruck.truckStages));
  }
  unload(rear.hex);

  function unload(hex: HexId) {
    if (KINDS.some((k) => delivered[k] > 0)) {
      putInDump(d, side, hex, delivered);
      d.events.push({ type: "RearDelivered", side, hex, supplies: { ...delivered } });
    }
    delivered = { ...NO_SUPPLIES } as Mut<Supplies>;
  }

  /**
   * Take up to `tons` from a station's stock, and nothing the dump at the end of the road has no room for: the kind
   * asked for first, the rest shared out by how empty the dump is of each kind, so that what the troops use up comes
   * instead of what lies about. The wells of the rear never run dry (52.11), so water needs no stock there, but it takes
   * up room on the lorries like the rest (52.45).
   */
  function carry(stock: Mut<Supplies>, tons: number) {
    const limit = dumpLimit(content, rear!.hex);
    const there = logi!.dumps.find((x) => x.hex === rear!.hex && x.side === side && !x.dummy);
    const inStock = (k: SupplyKind) => (k === "water" ? Infinity : stock[k]);
    const wanted = (k: SupplyKind) => Math.max(0, Math.min(inStock(k), limit ? limit[k] - (there?.[k] ?? 0) - delivered[k] : Infinity));
    const first = logi!.rearFirst;
    if (first) {
      const n = Math.min(wanted(first), Math.floor(tons / r.tons[first]));
      if (first !== "water") stock[first] = r2(stock[first] - n);
      delivered[first] += n;
      tons -= n * r.tons[first];
    }
    const share = (k: SupplyKind) => (limit ? wanted(k) / limit[k] : stock[k] * r.tons[k]);
    // What one kind cannot fill goes to the others.
    let kinds = KINDS.filter((k) => share(k) > 0);
    const shares = Object.fromEntries(kinds.map((k) => [k, share(k)])) as Record<SupplyKind, number>;
    while (kinds.length > 0 && tons > 0.01) {
      const all = kinds.reduce((n, k) => n + shares[k], 0);
      const full = kinds.filter((k) => wanted(k) * r.tons[k] <= (tons * shares[k]) / all);
      const now = full.length > 0 ? full : kinds;
      const each = tons / all;
      for (const k of now) {
        const n = Math.min(wanted(k), (each * shares[k]) / r.tons[k]);
        if (k !== "water") stock[k] = r2(stock[k] - n);
        delivered[k] = r2(delivered[k] + n);
        tons -= n * r.tons[k];
      }
      kinds = full.length > 0 ? kinds.filter((k) => !full.includes(k)) : [];
    }
  }
}

// ------------------------------------------------------------ Axis coastal ships (56.3)

/** The coastal ships' home: the farthest port of the rear that is open from the start. */
function homePort(rear: RearSetup | undefined): RearSetup["stations"][number] | undefined {
  return [...(rear?.stations ?? [])].filter((s) => !s.opensLate).sort((a, b) => b.shipStages - a.shipStages)[0];
}

/** The coastal ships; they start empty in the farthest port of the rear (59.54, 60.35). */
export function coastersOf(content: GameContent, state: GameState): readonly Coaster[] {
  if (state.logistics?.coasters) return state.logistics.coasters;
  const rear = content.scenario.logistics?.rear;
  const base = homePort(rear);
  if (!rear || !base) return [];
  return rear.ships.map((tons, i) => ({ id: String.fromCharCode(65 + i), tons, at: base.id }));
}

/** CP of sailing between two ports: what fits the Stages a voyage from the rear takes, and one for each hex along the map. */
export function voyage(content: GameContent, a: string, b: string): number {
  const rear = content.scenario.logistics?.rear;
  const c = content.rules.travel?.coaster ?? { cpa: 50, loadCp: 5 };
  const sa = rear?.stations.find((s) => s.id === a);
  const sb = rear?.stations.find((s) => s.id === b);
  const net = (stages: number) => Math.max(1, stages * c.cpa - 2 * c.loadCp);
  if (sa && sb) return net(Math.max(1, Math.abs(sa.shipStages - sb.shipStages)));
  const s = sa ?? sb;
  if (!s) return hexDistance(a, b);
  return net(s.shipStages) + hexDistance(rear!.shipHex ?? rear!.hex, sa ? b : a);
}

/** Ports a coastal ship may make for: held, and not put out of use (56.33). */
export function coasterPorts(content: GameContent, state: GameState, side: Side): string[] {
  const setup = content.scenario.logistics;
  return [...(setup?.rear?.stations ?? []).map((s) => s.id), ...(setup?.ports ?? []).map((p) => p.hex).filter((h) => holds(content, state, side, h) && portCapacity(content, state, h) > 0)];
}

/** What of a kind lies in a port for ships to load. */
export function portStock(content: GameContent, state: GameState, side: Side, port: string, kind: SupplyKind): number {
  return isStation(content, port) ? (state.logistics?.rear?.[port]?.[kind] ?? 0) : availableAt(content, state, side, port, kind);
}

export function coasterError(content: GameContent, state: GameState, side: Side, o: { shipId: string; auto?: true; to?: string; load?: { kind: SupplyKind; amount: number } }): string | null {
  if (state.pending.kind !== "movement" || state.pending.side !== side) return "Only in your own movement";
  const ship = coastersOf(content, state).find((s) => s.id === o.shipId);
  if (!ship || !state.logistics || content.scenario.logistics?.rear?.side !== side) return "No such coastal ship of yours";
  if (o.auto) return null;
  if (!o.to && !o.load) return null;
  if (o.to && !coasterPorts(content, state, side).includes(o.to)) return "Coastal ships use ports you hold that are in working order (56.33)";
  const port = ship.to ?? ship.at;
  if (o.to === port) return "It is there already, or on its way";
  if (o.load) {
    if (!(o.load.amount > 0)) return "Load something";
    if (o.load.amount * content.rules.logistics!.tons[o.load.kind] > ship.tons + 1e-6) return `The ship carries ${ship.tons} tons`;
    if (!ship.to && o.load.amount > portStock(content, state, side, port, o.load.kind)) return `Not enough ${o.load.kind} in the port`;
  }
  return null;
}

export function orderCoaster(d: Draft, o: { shipId: string; auto?: true; to?: string; load?: { kind: SupplyKind; amount: number } }) {
  const list = coastersOf(d.content, d.s as GameState).map((s) => {
    if (s.id !== o.shipId) return { ...s };
    const { own: _own, next: _next, ...rest } = s;
    if (o.auto) return rest;
    return { ...rest, own: true, ...(o.to || o.load ? { next: { ...(o.to ? { to: o.to } : {}), ...(o.load ? { load: { ...o.load } } : {}) } } : {}) };
  });
  d.s.logistics!.coasters = list as Mut<Coaster>[];
}

/** Truck Convoy Phase: the coastal ships unload, load and sail with the CP they have (56.32-56.35). */
export function sailCoasters(d: Draft, side: Side) {
  const { content } = d;
  const rear = content.scenario.logistics?.rear;
  const logi = d.s.logistics;
  const c = content.rules.travel?.coaster ?? { cpa: 50, loadCp: 5 };
  if (!rear || rear.side !== side || !logi?.rear) return;
  logi.coasters = coastersOf(content, d.s as GameState).map((s) => ({ ...s })) as Mut<Coaster>[];
  const tons = content.rules.logistics!.tons;
  const state = () => d.s as GameState;
  const usable = (p: string) => coasterPorts(content, state(), side).includes(p);
  const base = homePort(rear)!.id;
  const usual = rear.shipHex ?? rear.hex;
  for (const s of logi.coasters) {
    let cp = c.cpa;
    // Sail, unload, load: as long as the ship has CP and something to do.
    for (let i = 0; i < 6 && cp > 0; i++) {
      if (s.to !== undefined) {
        if (!usable(s.to) && s.to !== base) {
          // The port fell or was put out of use: turn for home.
          s.left = s.at === base ? Math.max(1, voyage(content, base, s.to) - (s.left ?? 0)) : voyage(content, s.at, base);
          s.to = base;
        }
        const go = Math.min(cp, s.left ?? 0);
        s.left = (s.left ?? 0) - go;
        cp -= go;
        if (s.left > 0) break;
        s.at = s.to;
        delete s.to;
        delete s.left;
        continue;
      }
      if (s.cargo) {
        if (cp < c.loadCp) break;
        const landed = land(s);
        if (landed <= 0 && !s.next?.to) break;
        if (landed > 0) cp -= c.loadCp;
        if (s.cargo && !s.next?.to) break;
      }
      const next = s.next ?? (s.own ? undefined : ply(s));
      if (!next) break;
      if (next.load && !s.cargo) {
        if (cp < c.loadCp) break;
        const kind = next.load.kind;
        const room = isStation(content, s.at) ? Infinity : portRoom(content, state(), s.at) / tons[kind];
        const amount = Math.floor(Math.min(next.load.amount, s.tons / tons[kind], portStock(content, state(), side, s.at, kind), room));
        if (amount > 0) {
          if (isStation(content, s.at)) logi.rear[s.at]![kind] = r2(logi.rear[s.at]![kind] - amount);
          else {
            takeAt(d, side, s.at, kind, amount);
            usePort(d, s.at, amount * tons[kind]);
          }
          s.cargo = { kind, amount };
          cp -= c.loadCp;
        }
      }
      delete s.next;
      if (!next.to || next.to === s.at || !usable(next.to)) break;
      s.to = next.to;
      s.left = voyage(content, s.at, next.to);
    }
  }

  /** Put ashore what the port can still take; returns the points landed. */
  function land(s: Mut<Coaster>): number {
    const { kind, amount } = s.cargo!;
    const station = isStation(content, s.at);
    if (!station && !usable(s.at)) return 0;
    const n = station ? amount : Math.min(amount, Math.floor(portRoom(content, state(), s.at) / tons[kind]));
    if (n <= 0) return 0;
    if (station) {
      const stock = (logi!.rear![s.at] ??= { ...NO_SUPPLIES });
      stock[kind] = r2(stock[kind] + n);
    } else {
      const load = { ...NO_SUPPLIES, [kind]: n };
      usePort(d, s.at, n * tons[kind]);
      putInDump(d, side, s.at, load);
      d.events.push({ type: "RearDelivered", side, hex: s.at, supplies: load });
    }
    if (n >= amount) delete s.cargo;
    else s.cargo!.amount = r2(amount - n);
    return n;
  }

  /** What a ship without orders does next: fetch the bulkiest stock of the rear to the usual port. */
  function ply(s: Mut<Coaster>): Mut<Coaster>["next"] {
    if (!usable(usual)) return undefined;
    const stock = (p: string) => tonsOf(content, logi!.rear![p] ?? NO_SUPPLIES);
    if (isStation(content, s.at) && stock(s.at) > 0) {
      const here = logi!.rear![s.at]!;
      const want = logi!.rearFirst && here[logi!.rearFirst] > 0 ? logi!.rearFirst : undefined;
      const kind = want ?? [...KINDS].sort((a, b) => here[b] * tons[b] - here[a] * tons[a])[0]!;
      return { to: usual, load: { kind, amount: Math.floor(s.tons / tons[kind]) } };
    }
    const best = rear!.stations.filter((x) => x.id !== s.at && stock(x.id) > 0).sort((a, b) => stock(b.id) / b.shipStages - stock(a.id) / a.shipStages)[0];
    return best ? { to: best.id } : undefined;
  }
}

// ------------------------------------------------------------ Commonwealth coastal shipping and railroad

/** What a dump in the hex lacks against the working stock, in tons by kind. */
function shortfall(state: GameState, side: Side, hex: HexId): Supplies {
  const have = { ...NO_SUPPLIES } as Mut<Supplies>;
  for (const x of state.logistics?.dumps ?? []) if (x.hex === hex && x.side === side && !x.dummy) for (const k of KINDS) have[k] += x[k];
  return { ammo: Math.max(0, STOCK_TARGET.ammo - have.ammo), fuel: Math.max(0, STOCK_TARGET.fuel - have.fuel), stores: Math.max(0, STOCK_TARGET.stores - have.stores), water: Math.max(0, STOCK_TARGET.water - have.water) };
}

/** Coastal shipping from the side's base port to its other ports, limited only by port capacity. */
export function coastalShipping(d: Draft, side: Side) {
  const { content } = d;
  const from = content.scenario.logistics?.shippingFrom?.[side];
  const ports = content.scenario.logistics?.ports ?? [];
  if (!from) return;
  for (const p of ports) {
    const state = d.s as GameState;
    if (p.hex === from || !holds(content, state, side, p.hex) || !holds(content, state, side, from)) continue;
    const room = Math.min(portRoom(content, state, p.hex), portRoom(content, state, from));
    const want = shortfall(state, side, p.hex);
    const tons = tonsOf(content, want);
    if (room <= 0 || tons <= 0) continue;
    const load = tons <= room ? { ...want } : scale(want, room / tons);
    if (tonsOf(content, load) <= 0) continue;
    usePort(d, p.hex, tonsOf(content, load));
    usePort(d, from, tonsOf(content, load));
    putInDump(d, side, p.hex, load);
    d.events.push({ type: "ShipUnloaded", side, port: p.hex, supplies: { ...load }, fuelLost: 0 });
  }
}

/** Hexes joined to `from` by railroad the side can use: no enemy units, no enemy zone of control without friends. */
function railLine(content: GameContent, state: GameState, side: Side, from: HexId): Set<HexId> {
  return railNetwork(content, state.works, from, (h) => holds(content, state, side, h));
}

/** The Commonwealth railroad carries one kind of supply to the railhead each Stage, except when it hauls its own water (54.3). */
export function railHaul(d: Draft, side: Side) {
  const { content } = d;
  const tons = content.rules.logistics?.railTons;
  const railhead = railheadOf(content, d.s as GameState, side, (h) => holds(content, d.s as GameState, side, h));
  const bases = content.scenario.logistics?.unlimited?.[side] ?? [];
  if (!tons || !railhead) return;
  const state = d.s as GameState;
  const line = railLine(content, state, side, railhead);
  const from = bases.find((b) => line.has(b));
  if (!from) return;
  const want = shortfall(state, side, railhead);
  // One kind at a time: the one the railhead is most short of, by tons.
  const t = content.rules.logistics!.tons;
  const kind = (["ammo", "fuel", "stores"] as SupplyKind[]).sort((a, b) => want[b] * t[b] - want[a] * t[a])[0]!;
  const amount = Math.min(want[kind], Math.floor(tons / t[kind]));
  if (amount <= 0) return;
  const load = { ...NO_SUPPLIES, [kind]: amount };
  putInDump(d, side, railhead, load);
  d.events.push({ type: "RailCarried", side, from, to: railhead, supplies: load });
}

// ------------------------------------------------------------ set-up

export function initShipping(content: GameContent): { ports: Record<string, { blocked: number; used: number }>; rear?: Record<string, Supplies>; navalPlans: NavalPlan[]; atSea: [] } {
  const setup = content.scenario.logistics;
  const ports: Record<string, { blocked: number; used: number }> = {};
  for (const p of setup?.ports ?? []) ports[p.hex] = { blocked: p.blocked ?? 0, used: 0 };
  for (const s of setup?.rear?.stations ?? []) if (s.port) ports[s.id] = { blocked: 0, used: 0 };
  const rear = setup?.rear ? Object.fromEntries(setup.rear.stations.map((s) => [s.id, { ...s.stock }])) : undefined;
  return { ports, ...(rear ? { rear } : {}), navalPlans: [], atSea: [] };
}
