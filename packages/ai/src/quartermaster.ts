/**
 * The computer's quartermaster for the Logistics Game: orders for its truck
 * convoys in the Truck Convoy Movement Phase. Players can use it too, to
 * hand the trucking over to the computer.
 *
 * Each unit wants a tank refill, two firings of ammunition, a few Stages of
 * water and a Game-Turn of stores on hand; what its hex lacks is demand.
 * Empty convoys go to the nearest dump with something to spare and load what
 * the front needs; loaded convoys drive to the hex that needs it most and
 * unload into a dump there. Convoys keep away from the enemy unless friendly
 * troops hold the hex they stop in. Large convoys are split so that several
 * hexes can be served at once.
 */
import type { Convoy, ConvoyOrder, GameContent, GameState, HexId, ProductionOption, Side, Supplies, SupplyKind, Trucks } from "@desert/engine";
import {
  aircraft,
  ammoCapacity,
  availableAt,
  convoyCpa,
  convoyFuelRate,
  convoyReach,
  freeWater,
  fuelCapacity,
  fuelRate,
  hexDistance,
  isCombatUnit,
  KINDS,
  leastWellDraw,
  limitedWell,
  loadFraction,
  portWeek,
  realDumpAt,
  sharingMoveMaps,
  storesNeed,
  tonsOf,
  totalTrucks,
  truckCapacity,
  TRUCK_TYPES,
  unitCpa,
  vehicleToe,
  vehiclesCanDrink,
} from "@desert/engine";

/** Truck Points sent out together when a big convoy is split. */
const CHUNK = 20;
/** Hexes from an enemy combat unit a convoy will not stop in without friendly troops. */
const SAFE = 2;

type Need = Record<SupplyKind, number>;

function zero(): Need {
  return { ammo: 0, fuel: 0, stores: 0, water: 0 };
}

/** Tons, to weigh different kinds of supply against each other. */
function tons(content: GameContent, s: Supplies): number {
  const t = content.rules.logistics!.tons;
  return KINDS.reduce((n, k) => n + s[k] * t[k], 0);
}

/**
 * How badly a load is wanted, for choosing where trucks go: tons, except that water counts a stores ton a point. Water
 * weighs little, but troops without it lose strength within Stages (52.53); by tons alone the trucks would always
 * prefer the heavy kinds and leave the water at the wells.
 */
function urgency(content: GameContent, s: Supplies): number {
  const t = content.rules.logistics!.tons;
  return s.ammo * t.ammo + s.fuel * t.fuel + s.stores * t.stores + s.water * Math.max(t.water, t.stores);
}

/** What the units in each hex want on hand, before counting what is already there. */
function wantsByHex(content: GameContent, state: GameState, side: Side): Map<HexId, Need> {
  const r = content.rules.logistics!;
  const out = new Map<HexId, Need>();
  for (const u of Object.values(state.units)) {
    if (u.side !== side || !u.log) continue;
    const need = out.get(u.hex) ?? zero();
    const infantry = u.elements.filter((e) => e.toe > 0 && ["infantry", "machinegun", "engineer"].includes(content.elementTypes[e.type]?.kind ?? "")).length;
    const hot = state.weather?.kind === "hot" ? r.water.hotFactor : 1;
    const water = (infantry * r.water.infantryUnit + (vehicleToe(content, u) + totalTrucks(u.trucks)) * r.water.vehicleToe) * 3 * hot;
    need.fuel += Math.max(0, fuelCapacity(content, u) * 1.5 - u.log.fuel - u.log.cargo.fuel);
    need.ammo += Math.max(0, ammoCapacity(content, u) * 2 - u.log.ammo - u.log.cargo.ammo);
    need.water += Math.max(0, water - u.log.cargo.water);
    need.stores += Math.max(0, storesNeed(content, u) * 1.5 - u.log.cargo.stores);
    out.set(u.hex, need);
  }
  return out;
}

/** Game-Turns of upkeep and refits an airfield with squadrons is stocked for. */
const AIRFIELD_TURNS = 2;

/** What the hexes squadrons are based in still need to keep them flying, after what lies there (38.3). */
export function airfieldNeeds(content: GameContent, state: GameState, side: Side): Map<HexId, Need> {
  const out = new Map<HexId, Need>();
  if (!state.air || !state.logistics) return out;
  const stages = content.rules.stagesPerTurn ?? 3;
  for (const sq of state.air.squadrons) {
    if (sq.side !== side || !content.map.hexes[sq.hex] || state.air.facilities.some((f) => f.hex === sq.hex && f.supplied)) continue;
    const need = out.get(sq.hex) ?? zero();
    let planes = 0;
    let fuel = 0;
    for (const p of sq.planes) {
      const n = p.ready + p.unready;
      planes += n;
      fuel += n * aircraft(content, sq.loads?.[p.type] ?? p.type).fuel;
    }
    // Upkeep each Stage, stores once a Game-Turn and for each refit, and fuel and ammunition for every plane once.
    need.fuel += (stages + fuel) * AIRFIELD_TURNS;
    need.water += stages * AIRFIELD_TURNS;
    need.stores += (1 + stages) * AIRFIELD_TURNS;
    need.ammo += (stages + planes) * AIRFIELD_TURNS;
    out.set(sq.hex, need);
  }
  for (const [hex, need] of out) {
    if (content.scenario.logistics?.unlimited?.[side]?.includes(hex)) {
      out.delete(hex);
      continue;
    }
    for (const x of state.logistics.dumps) {
      if (x.hex !== hex || x.side !== side || x.dummy) continue;
      for (const k of KINDS) need[k] = Math.max(0, need[k] - x[k]);
    }
  }
  return out;
}

/** What each hex holding friendly units still needs, after what is already there. */
function demandByHex(content: GameContent, state: GameState, side: Side, wants: Map<HexId, Need>): Map<HexId, Need> {
  const out = new Map<HexId, Need>();
  for (const [hex, w] of wants) out.set(hex, { ...w });
  // What sits in a dump in the hex already counts.
  for (const [hex, need] of out) {
    if (content.scenario.logistics?.unlimited?.[side]?.includes(hex)) {
      out.delete(hex);
      continue;
    }
    for (const x of state.logistics!.dumps) {
      if (x.hex !== hex || x.side !== side || x.dummy) continue;
      for (const k of KINDS) need[k] = Math.max(0, need[k] - x[k]);
    }
    if (tons(content, need) < 2) out.delete(hex);
  }
  return out;
}

/** Stock a hex can spare: dumps beyond what the troops in their own hex want, and unlimited bases. */
function sources(content: GameContent, state: GameState, side: Side, wants: Map<HexId, Need>): Map<HexId, Need> {
  const out = new Map<HexId, Need>();
  for (const h of content.scenario.logistics?.unlimited?.[side] ?? []) out.set(h, { ammo: Infinity, fuel: Infinity, stores: Infinity, water: Infinity });
  for (const x of state.logistics!.dumps) {
    if (x.side !== side || x.dummy || x.loose || out.has(x.hex) && !Number.isFinite(out.get(x.hex)!.ammo)) continue;
    const s = out.get(x.hex) ?? zero();
    for (const k of KINDS) s[k] += x[k];
    out.set(x.hex, s);
  }
  // Water without limit: wells in major cities and oases, and for the Commonwealth the railroad.
  const enemyHere = new Set(Object.values(state.units).filter((u) => u.side !== side).map((u) => u.hex));
  const wells = [...content.map.places.filter((p) => p.majorCity || p.kind === "oasis").map((p) => p.hex), ...Object.keys(content.map.wells ?? {}), ...content.map.railroads.flat()];
  for (const h of new Set(wells)) {
    if (enemyHere.has(h) || !freeWater(content, side, h)) continue;
    const s = out.get(h) ?? zero();
    s.water = Infinity;
    out.set(h, s);
  }
  for (const [h, s] of out) {
    // A dump that feeds troops in its own hex keeps what they want, twice over.
    const local = wants.get(h);
    if (local) for (const k of KINDS) s[k] = Math.max(0, s[k] - local[k] * 2);
    // Small leftovers at the front are not worth a trip.
    if (tons(content, { ammo: Math.min(s.ammo, 1e6), fuel: Math.min(s.fuel, 1e6), stores: Math.min(s.stores, 1e6), water: Math.min(s.water, 1e6) }) < MIN_SOURCE_TONS) out.delete(h);
  }
  return out;
}

/** Hexes from a convoy through a well to a stranded unit, at most, for a water run. */
const WATER_RUN_RANGE = 40;
/** Least water worth driving to troops whose vehicles have none. */
const MIN_WATER_DROP = 10;
/** Hexes a convoy already carrying water goes, at most, to bring it to such troops. */
const WATER_DROP_RANGE = 20;
/** How much more a hex with units stranded for want of vehicle water counts when choosing where trucks go. */
const STUCK_WEIGHT = 3;
/** The same for hexes beside the enemy whose troops are short of ammunition. */
const CONTACT_WEIGHT = 3;
/** Hexes from the enemy within which troops count as in contact for that. */
const CONTACT_RANGE = 3;

/** Share of a full load nobody wants that sends a convoy to swap it in a dump for what is wanted. */
const SWAP_SHARE = 0.1;

/** A dump needs at least this many tons to spare to be worth loading at. */
const MIN_SOURCE_TONS = 60;

/**
 * Fuel and water a convoy keeps for itself: two full CPAs' fuel, and two Stages of water. What it unloads is worked
 * out before it drives, and the drive burns from its own load first (49.18), so one CPA's fuel goes on the way out and
 * the other is left to bring it back; with only one it arrived dry and stayed where it stopped.
 */
export function reserve(content: GameContent, c: { readonly trucks: Trucks }): Need {
  const r = content.rules.logistics!;
  const blocks = Math.ceil(convoyCpa(content, c) / r.fuelBlockCp);
  return { ammo: 0, fuel: convoyFuelRate(content, c) * blocks * 2, stores: 0, water: totalTrucks(c.trucks) * r.water.vehicleToe * r.water.hotFactor * 2 };
}

/**
 * A load for these trucks: first topping up the convoy's own reserve, then
 * the rest in the proportions the hex needs, limited by what the source has.
 */
function loadFor(content: GameContent, trucks: Trucks, aboard: Supplies, keep: Need, need: Need, stock: Need): Supplies {
  const cap = (k: SupplyKind) => truckCapacity(content, trucks, k);
  const load = zero();
  for (const k of ["fuel", "water"] as const) load[k] = Math.max(0, Math.min(keep[k] - aboard[k], stock[k]));
  const after = { ammo: aboard.ammo, fuel: aboard.fuel + load.fuel, stores: aboard.stores, water: aboard.water + load.water };
  const free = Math.max(0, 1 - loadFraction(content, trucks, after));
  // Share of the free room each kind gets: by how much of a full load the need is. All of it, when it fits.
  const shares = KINDS.map((k) => (cap(k) > 0 ? Math.min(1, need[k] / cap(k)) : 0));
  const total = shares.reduce((a, b) => a + b, 0);
  if (total <= 0) return load;
  KINDS.forEach((k, i) => {
    const part = shares[i]! * Math.min(1, free / total);
    load[k] += Math.floor(Math.min(cap(k) * part, need[k], stock[k] - load[k]));
  });
  return load;
}

/** What to unload: everything but the convoy's own reserve. */
function payload(c: Convoy, keep: Need): Supplies {
  return { ammo: c.cargo.ammo, fuel: Math.max(0, c.cargo.fuel - keep.fuel), stores: c.cargo.stores, water: Math.max(0, c.cargo.water - keep.water) };
}

function nearestEnemy(state: GameState, side: Side, hex: HexId, content: GameContent): number {
  let best = Infinity;
  for (const u of Object.values(state.units)) if (u.side !== side && isCombatUnit(content, u)) best = Math.min(best, hexDistance(u.hex, hex));
  return best;
}

function held(content: GameContent, state: GameState, side: Side, hex: HexId): boolean {
  return Object.values(state.units).some((u) => u.side === side && u.hex === hex && isCombatUnit(content, u));
}

/** Split a convoy's trucks into chunks of about CHUNK points, keeping the mix of kinds. */
function chunks(c: Convoy): Trucks[] {
  const total = totalTrucks(c.trucks);
  const n = Math.max(1, Math.round(total / CHUNK));
  const out: Trucks[] = [];
  const left = { ...c.trucks };
  for (let i = 0; i < n; i++) {
    const t = { light: 0, medium: 0, heavy: 0 };
    for (const type of TRUCK_TYPES) {
      const share = i === n - 1 ? left[type] : Math.floor(c.trucks[type] / n);
      t[type] = share;
      left[type] -= share;
    }
    if (totalTrucks(t) > 0) out.push(t);
  }
  return out;
}

/** Hexes around the forward depot whose dumps count towards the stock for an offensive. */
const DEPOT_RANGE = 8;
/** Game-Turns of stores, and loads of ammunition and fuel, the army wants at the front before it attacks. */
const STOCK = { stores: 1, ammo: 1, fuel: 1 };
/** Units within this many hexes of the forward depot make up the force an offensive must supply. */
const ATTACK_FORCE_RANGE = 15;

/**
 * Supplies for an offensive (Logistics Game): the forward depot is the biggest own dump within reach of the front but
 * at least three hexes from the enemy; the stock is what the dumps within reach of it hold, against what the army's combat units would
 * use. Returns the depot and what is still short, or null outside the Logistics Game.
 */
export function offensiveStock(content: GameContent, state: GameState, side: Side): { depot: HexId; short: Supplies; need: Supplies } | null {
  if (!content.rules.logistics || !state.logistics) return null;
  const foes = Object.values(state.units).filter((u) => u.side !== side && isCombatUnit(content, u)).map((u) => u.hex);
  if (foes.length === 0) return null;
  const near = (h: HexId) => Math.min(...foes.map((f) => hexDistance(h, f)));
  const dumps = state.logistics.dumps.filter((x) => x.side === side && !x.dummy && near(x.hex) >= 3);
  if (dumps.length === 0) return null;
  // The biggest dump within reach of the front, else the nearest one to it.
  const forward = dumps.filter((x) => near(x.hex) <= ATTACK_FORCE_RANGE);
  const depot = forward.length > 0
    ? forward.reduce((a, b) => (tonsOf(content, a) > tonsOf(content, b) || (tonsOf(content, a) === tonsOf(content, b) && a.hex < b.hex) ? a : b)).hex
    : dumps.reduce((a, b) => (near(a.hex) < near(b.hex) || (near(a.hex) === near(b.hex) && a.hex < b.hex) ? a : b)).hex;
  const need = zero();
  for (const u of Object.values(state.units)) {
    // Only the units near the front take part; garrisons far behind eat from their own dumps.
    if (u.side !== side || !isCombatUnit(content, u) || !u.log || hexDistance(u.hex, depot) > ATTACK_FORCE_RANGE) continue;
    need.stores += storesNeed(content, u) * STOCK.stores;
    need.ammo += ammoCapacity(content, u) * STOCK.ammo;
    need.fuel += fuelCapacity(content, u) * STOCK.fuel;
  }
  const have = zero();
  for (const x of state.logistics.dumps) if (x.side === side && !x.dummy && hexDistance(x.hex, depot) <= DEPOT_RANGE) for (const k of KINDS) have[k] += x[k];
  const short = zero();
  for (const k of KINDS) short[k] = Math.max(0, need[k] - have[k]);
  return { depot, short, need };
}

/** Whether the forward dumps hold enough for an offensive: nine tenths of it is enough. */
export function stockedForOffensive(content: GameContent, state: GameState, side: Side): boolean {
  const s = offensiveStock(content, state, side);
  if (!s) return true;
  return tons(content, s.short) <= tons(content, s.need) * 0.1;
}

/** What a side's convoys do this phase. The plan only reads the state, so the maps its many searches need are worked out once. */
export function planConvoys(content: GameContent, state: GameState, side: Side, stockpile = false): ConvoyOrder[] {
  return sharingMoveMaps(() => convoyPlan(content, state, side, stockpile));
}

function convoyPlan(content: GameContent, state: GameState, side: Side, stockpile: boolean): ConvoyOrder[] {
  const r = content.rules.logistics;
  if (!r || !state.logistics) return [];
  // Many convoys stand in the same hexes and look at the same stops: each question is worked out once.
  const once = <T>(make: (h: HexId) => T) => {
    const known = new Map<HexId, T>();
    return (h: HexId): T => {
      if (!known.has(h)) known.set(h, make(h));
      return known.get(h)!;
    };
  };
  const enemyNear = once((h) => nearestEnemy(state, side, h, content));
  const ours = once((h) => held(content, state, side, h));
  const reaches = new Map<string, ReturnType<typeof convoyReach>>();
  const reachOf = (c: Convoy, budget: number) => {
    // All that a convoy's reach depends on besides the state.
    const key = `${c.hex} ${budget} ${convoyCpa(content, c)} ${c.trucks.light > 0} ${c.trucks.medium + c.trucks.heavy <= 0}`;
    const reach = reaches.get(key) ?? convoyReach(content, state, c, budget);
    reaches.set(key, reach);
    return reach;
  };
  const wants = wantsByHex(content, state, side);
  const demand = demandByHex(content, state, side, wants);
  // Airfields: a squadron readies its planes only with fuel, water, stores and ammunition in its own hex (38.3), so
  // its base wants enough for two Game-Turns, after what lies there.
  for (const [h, need] of airfieldNeeds(content, state, side)) {
    const d = demand.get(h) ?? zero();
    for (const k of KINDS) d[k] += need[k];
    demand.set(h, d);
  }
  // Building up for an offensive: the forward depot wants what is still short, after the troops' own needs.
  if (stockpile) {
    const s = offensiveStock(content, state, side);
    if (s && tons(content, s.short) > 0) {
      const d = demand.get(s.depot) ?? zero();
      for (const k of KINDS) d[k] += s.short[k];
      demand.set(s.depot, d);
    }
  }
  const stock = sources(content, state, side, wants);
  // A hex still short of something gives none of it away: else trucks would load at an airfield what it lacks itself.
  // A well without limit has enough for all, whatever the troops there still want in their cans.
  for (const [h, st] of stock) {
    const d = demand.get(h);
    if (!d) continue;
    for (const k of KINDS) if (d[k] > 0 && Number.isFinite(st[k])) st[k] = 0;
    if (tons(content, { ammo: Math.min(st.ammo, 1e6), fuel: Math.min(st.fuel, 1e6), stores: Math.min(st.stores, 1e6), water: Math.min(st.water, 1e6) }) < MIN_SOURCE_TONS) stock.delete(h);
  }
  const orders: ConvoyOrder[] = [];
  // Trucks that take replacements to the front have their work.
  const busy = new Set(state.replacements.map((x) => x.ride));
  const convoys = state.logistics.convoys.filter((c) => c.side === side && !busy.has(c.id) && c.cpSpent < convoyCpa(content, c)).sort((a, b) => a.id.localeCompare(b.id));
  // Units whose vehicles have no water cannot move at all (52.51), not even back to their supplies: they come first.
  const stuck = new Set(
    Object.values(state.units)
      .filter((u) => u.side === side && u.log && !vehiclesCanDrink(content, state, u))
      .map((u) => u.hex),
  );
  // Troops beside the enemy with less than one fight's ammunition on them and in their hex give up once it is gone
  // (50.12): ammunition for them comes before other loads.
  // Those with none left at all come first of all.
  const contact = new Map<HexId, number>();
  for (const u of Object.values(state.units)) {
    if (u.side !== side || !u.log || !isCombatUnit(content, u) || enemyNear(u.hex) > CONTACT_RANGE) continue;
    const has = u.log.ammo + availableAt(content, state, side, u.hex, "ammo");
    if (has < ammoCapacity(content, u)) contact.set(u.hex, Math.max(contact.get(u.hex) ?? 1, has <= 0 ? CONTACT_WEIGHT * 2 : CONTACT_WEIGHT));
  }
  const weight = (h: HexId, need: Need) => {
    if (stuck.has(h)) return STUCK_WEIGHT;
    return need.ammo > 0 ? (contact.get(h) ?? 1) : 1;
  };
  // Pick the hex a load should go to: most tons needed, not too far away.
  const target = (from: HexId): HexId | null => {
    let best: HexId | null = null;
    let score = -Infinity;
    for (const [h, need] of demand) {
      if (tons(content, need) < 2) continue;
      const s = (urgency(content, need) * weight(h, need)) / (4 + hexDistance(from, h));
      if (s > score) {
        score = s;
        best = h;
      }
    }
    return best;
  };
  /** The reachable hex closest to `goal` where the convoy may stop safely, or null. */
  // Trucks leave a load short of where it is wanted only in a dump: without one, just a little may lie about and the
  // rest stays aboard, the trucks tied up (24.9).
  const leaveAt = (stop: HexId, goal: HexId) => stop === goal || realDumpAt(content, state, side, stop);
  const stopTowards = (c: Convoy, goal: HexId, budget: number): HexId | null => {
    const reach = reachOf(c, budget);
    // Trucks left alone beside the enemy are taken (10.29): the goal itself has to be safe too.
    if (reach.cost.has(goal) && (enemyNear(goal) > SAFE || ours(goal))) return goal;
    let best: HexId | null = null;
    let bd = hexDistance(c.hex, goal);
    for (const h of reach.cost.keys()) {
      if (enemyNear(h) <= SAFE && !ours(h)) continue;
      const dd = hexDistance(h, goal);
      if (dd < bd) {
        bd = dd;
        best = h;
      }
    }
    return best;
  };
  // Big convoys split first, so the new convoys' ids are the next free ones and later orders can name them.
  let nextId = state.nextId;
  const fleet: Convoy[] = [];
  for (const c of convoys) {
    if (totalTrucks(c.trucks) <= CHUNK * 1.5 || demand.size <= 1) {
      fleet.push(c);
      continue;
    }
    const parts = chunks(c);
    let rest: Convoy = c;
    for (const trucks of parts.slice(0, -1)) {
      orders.push({ convoyId: c.id, trucks });
      const cargo = zero();
      for (const k of KINDS) {
        const all = truckCapacity(content, rest.trucks, k);
        cargo[k] = all > 0 ? Math.floor(((rest.cargo[k] * truckCapacity(content, trucks, k)) / all) * 100) / 100 : 0;
      }
      fleet.push({ ...c, id: `cv${nextId++}`, trucks, cargo });
      rest = {
        ...rest,
        trucks: { light: rest.trucks.light - trucks.light, medium: rest.trucks.medium - trucks.medium, heavy: rest.trucks.heavy - trucks.heavy },
        cargo: { ammo: rest.cargo.ammo - cargo.ammo, fuel: rest.cargo.fuel - cargo.fuel, stores: rest.cargo.stores - cargo.stores, water: rest.cargo.water - cargo.water },
      };
    }
    fleet.push(rest);
  }
  // Water runs first: for each stranded hex, the empty convoy with the shortest way through a well fills up and
  // drives straight there (or as far towards it as it safely can, leaving the water for the next convoy).
  const used = new Set<string>();
  // Town wells and birs a convoy can fill up at (52.13): not known to be dry or poisoned, and safe to stand in.
  const known = state.logistics.poisoned ?? [];
  const drawable = stuck.size === 0 ? [] : Object.keys(content.map.hexes).filter(
    (w) =>
      limitedWell(content, w) &&
      !state.logistics!.depleted.includes(w) &&
      !known.some((p) => p.hex === w && (p.side === side || p.revealed)) &&
      (enemyNear(w) > SAFE || ours(w)),
  );
  for (const h of [...stuck].sort()) {
    const need = demand.get(h)?.water ?? 0;
    if (need <= 0) continue;
    // A convoy that already carries water to spare takes it there, the nearest first (convoys' loads are no use to
    // troops until they are unloaded, 49.16).
    let carrier: Convoy | null = null;
    let cd = Infinity;
    for (const c of fleet) {
      if (used.has(c.id) || c.cargo.water - reserve(content, c).water < Math.min(need, MIN_WATER_DROP)) continue;
      const dd = hexDistance(c.hex, h);
      if (dd < cd && dd <= WATER_DROP_RANGE) [carrier, cd] = [c, dd];
    }
    if (carrier) {
      used.add(carrier.id);
      const water = Math.min(need, Math.max(0, carrier.cargo.water - reserve(content, carrier).water));
      const stop = carrier.hex === h ? h : stopTowards(carrier, h, convoyCpa(content, carrier) - carrier.cpSpent - r.loadCp);
      claim(h, { ammo: 0, fuel: 0, stores: 0, water });
      const unload = { ammo: 0, fuel: 0, stores: 0, water };
      if (stop === carrier.hex) orders.push({ convoyId: carrier.id, ...(leaveAt(stop, h) ? { unload } : {}) });
      else if (stop) orders.push({ convoyId: carrier.id, to: stop, ...(leaveAt(stop, h) ? { unload } : {}) });
      continue;
    }
    const wells = [...new Set([...[...stock].filter(([, s]) => s.water >= need).map(([w]) => w), ...drawable])];
    if (wells.length === 0) continue;
    const wellFor = (from: HexId) => wells.reduce((a, b) => (hexDistance(from, a) + hexDistance(a, h) <= hexDistance(from, b) + hexDistance(b, h) ? a : b));
    let pick: Convoy | null = null;
    let pd = Infinity;
    for (const c of fleet) {
      if (used.has(c.id) || loadFraction(content, c.trucks, payload(c, reserve(content, c))) >= 0.25) continue;
      const w = wellFor(c.hex);
      const dd = hexDistance(c.hex, w) + hexDistance(w, h);
      if (dd < pd || (dd === pd && pick && c.id < pick.id)) [pick, pd] = [c, dd];
    }
    if (!pick || pd > WATER_RUN_RANGE) continue;
    used.add(pick.id);
    const budget = convoyCpa(content, pick) - pick.cpSpent;
    const keep = reserve(content, pick);
    const here = stock.get(pick.hex);
    if (here && here.water >= need) {
      const load = loadFor(content, pick.trucks, pick.cargo, keep, { ammo: 0, fuel: 0, stores: 0, water: need }, here);
      if (load.water <= 0) continue;
      take(pick.hex, load);
      const water = Math.max(0, pick.cargo.water + load.water - keep.water);
      const stop = stopTowards(pick, h, budget - 2 * r.loadCp);
      claim(h, { ammo: 0, fuel: 0, stores: 0, water });
      const unload = { ammo: 0, fuel: 0, stores: 0, water };
      orders.push({ convoyId: pick.id, load, ...(stop && stop !== pick.hex ? { to: stop, ...(leaveAt(stop, h) ? { unload } : {}) } : {}) });
    } else if (drawable.includes(pick.hex) && !freeWater(content, side, pick.hex, state)) {
      // Fill up at the well here, by roll, and take what it gives on.
      const stop = stopTowards(pick, h, budget - (content.rules.logistics?.water.drawCp ?? 0) - r.loadCp);
      const water = Math.min(leastWellDraw(content, pick.hex), truckCapacity(content, pick.trucks, "water"));
      claim(h, { ammo: 0, fuel: 0, stores: 0, water });
      orders.push({ convoyId: pick.id, drawWell: true, ...(stop && stop !== pick.hex ? { to: stop, ...(leaveAt(stop, h) ? { unload: { ammo: 0, fuel: 0, stores: 0, water: truckCapacity(content, pick.trucks, "water") } } : {}) } : {}) });
    } else {
      const stop = stopTowards(pick, wellFor(pick.hex), budget);
      if (stop && stop !== pick.hex) orders.push({ convoyId: pick.id, to: stop });
    }
  }
  for (const c of fleet) if (!used.has(c.id)) orders.push(...planTrip(c, convoyCpa(content, c) - c.cpSpent));
  // Trucks with nothing to do at a source fill their own tanks and water cans, and so do trucks that carry men to the
  // front (20.44): with nothing aboard they would get no further than the first hex without fuel, and stand there.
  const riding = state.logistics.convoys.filter((c) => c.side === side && busy.has(c.id) && c.cpSpent === 0);
  for (const c of [...fleet, ...riding]) {
    if (orders.some((o) => o.convoyId === c.id)) continue;
    const here = stock.get(c.hex);
    if (!here) continue;
    const keep = reserve(content, c);
    const load = { ammo: 0, stores: 0, fuel: Math.max(0, Math.min(keep.fuel - c.cargo.fuel, here.fuel)), water: Math.max(0, Math.min(keep.water - c.cargo.water, here.water)) };
    if (load.fuel + load.water < 1) continue;
    take(c.hex, load);
    orders.push({ convoyId: c.id, load });
  }
  // Trucks without water for their own next drive cannot move (52.51): where none is to hand, they first fill up at
  // the town well or bir they stand at, before anything else they are told (and before a split, so both parts share it).
  const thirst = (c: Convoy) => totalTrucks(c.trucks) * r.water.vehicleToe * (state.weather?.kind === "hot" ? r.water.hotFactor : 1);
  for (const c of [...fleet, ...convoys]) {
    if (orders.some((o) => o.convoyId === c.id && o.drawWell)) continue;
    if (c.cargo.water >= thirst(c) || availableAt(content, state, side, c.hex, "water") >= thirst(c)) continue;
    if (!limitedWell(content, c.hex) || state.logistics.depleted.includes(c.hex) || known.some((p) => p.hex === c.hex && (p.side === side || p.revealed))) continue;
    const at = orders.findIndex((o) => o.convoyId === c.id);
    if (at >= 0) orders.splice(at, 0, { convoyId: c.id, drawWell: true });
  }
  // A convoy that still has no water for its drive would not move at all: it is given no drive, and so no load
  // to carry about either (only splits stand).
  const dumpWater = (h: HexId) => availableAt(content, state, side, h, "water");
  const dryIds = new Set<string>();
  for (const c of [...fleet, ...convoys]) {
    const mine = orders.filter((o) => o.convoyId === c.id);
    if (c.driven !== undefined || !mine.some((o) => o.to && o.to !== c.hex) || mine.some((o) => o.drawWell)) continue;
    // It drinks from its load and what lies in its hex (52.51), as the engine has it.
    if (c.cargo.water + dumpWater(c.hex) < thirst(c)) dryIds.add(c.id);
  }
  if (dryIds.size > 0) return orders.filter((o) => !dryIds.has(o.convoyId) || (o.trucks && !o.to && !o.load && o.unload === undefined));
  // A convoy given nothing to do that stands alone near the enemy drives back to the nearest safe hex (10.29).
  for (const c of fleet) {
    if (orders.some((o) => o.convoyId === c.id) || enemyNear(c.hex) > SAFE || ours(c.hex)) continue;
    const reach = reachOf(c, convoyCpa(content, c) - c.cpSpent);
    let best: HexId | null = null;
    let bd = Infinity;
    for (const h of reach.cost.keys()) {
      if (enemyNear(h) <= SAFE && !ours(h)) continue;
      const dd = hexDistance(c.hex, h);
      if (dd < bd) [best, bd] = [h, dd];
    }
    if (best) orders.push({ convoyId: c.id, to: best });
  }
  return orders;

  /** Ammunition still wanted by troops beside the enemy. */
  function contactAmmo(): number {
    let n = 0;
    for (const [h, need] of demand) if (contact.has(h)) n += need.ammo;
    return n;
  }

  /** What of a load no hex still asks for. */
  function surplus(goods: Supplies): Need {
    const out = zero();
    for (const k of KINDS) {
      let wanted = 0;
      for (const need of demand.values()) wanted += need[k];
      out[k] = Math.max(0, Math.floor(goods[k] - wanted));
    }
    return out;
  }

  /** Is something the convoy does not carry wanted, and to be had from a source? */
  function wantedElse(cargo: Supplies): boolean {
    return KINDS.some((k) => {
      let wanted = 0;
      for (const n of demand.values()) wanted += n[k];
      return (wanted - cargo[k]) * content.rules.logistics!.tons[k] >= 2 && [...stock.values()].some((x) => x[k] > 0);
    });
  }

  /** Demand that overlaps what the convoy carries, in tons. */
  function overlap(need: Need, cargo: Supplies): number {
    return tons(content, { ammo: Math.min(need.ammo, cargo.ammo), fuel: Math.min(need.fuel, cargo.fuel), stores: Math.min(need.stores, cargo.stores), water: Math.min(need.water, cargo.water) });
  }

  /** One convoy's orders: load if it is empty at a source, then drop what each hex needs at the nearest ones it can reach. */
  function planTrip(c: Convoy, budget: number): ConvoyOrder[] {
    const keep = reserve(content, c);
    const out: ConvoyOrder[] = [];
    let aboard: Supplies = c.cargo;
    let left = budget;
    let pos = c.hex;
    // Trucks still loaded with what nobody needs, while troops wait for something else, put it into a dump within
    // reach, a source if they can, and load what is wanted there instead.
    const goods = payload(c, keep);
    const extra = surplus(goods);
    // Troops beside the enemy short of ammunition come first: room is made for theirs by putting other loads down.
    const short = Math.max(0, contactAmmo() - c.cargo.ammo);
    let forContact = 0;
    if (short > 0 && [...stock.values()].some((x) => x.ammo > 0)) {
      const capAmmo = truckCapacity(content, c.trucks, "ammo");
      forContact = Math.min(short, capAmmo);
      let lack = forContact / capAmmo - Math.max(0, 1 - loadFraction(content, c.trucks, { ammo: c.cargo.ammo, fuel: c.cargo.fuel - extra.fuel, stores: c.cargo.stores - extra.stores, water: c.cargo.water - extra.water }));
      for (const k of ["fuel", "stores"] as const) {
        if (lack <= 0) break;
        const cap = truckCapacity(content, c.trucks, k);
        const more = Math.min(goods[k] - extra[k], Math.ceil(lack * cap));
        if (more <= 0) continue;
        extra[k] += more;
        lack -= more / cap;
      }
    }
    let emptied = false;
    if (loadFraction(content, c.trucks, extra) >= SWAP_SHARE && (forContact > 0 || wantedElse(c.cargo))) {
      const reach = reachOf(c, Math.max(0, left - r!.loadCp));
      const safe = (h: HexId) => enemyNear(h) > SAFE || ours(h);
      const dumps = [...new Set(state.logistics!.dumps.filter((x) => x.side === side && !x.dummy && reach.cost.has(x.hex) && safe(x.hex) && realDumpAt(content, state, side, x.hex)).map((x) => x.hex))];
      const has = (h: HexId) => (forContact > 0 ? (stock.get(h)?.ammo ?? 0) > 0 : stock.has(h));
      const into = dumps.sort((a, b) => Number(!has(a)) - Number(!has(b)) || reach.cost.get(a)! - reach.cost.get(b)! || a.localeCompare(b))[0];
      if (into) {
        out.push({ convoyId: c.id, ...(into !== pos ? { to: into } : {}), unload: extra });
        left -= reach.cost.get(into)! + r!.loadCp;
        pos = into;
        aboard = { ammo: aboard.ammo - extra.ammo, fuel: aboard.fuel - extra.fuel, stores: aboard.stores - extra.stores, water: aboard.water - extra.water };
        const st = stock.get(into);
        if (st) for (const k of KINDS) st[k] += extra[k];
        emptied = true;
      }
    }
    if (emptied || loadFraction(content, c.trucks, payload({ ...c, cargo: aboard }, keep)) < 0.25) {
      const here = stock.get(pos);
      if (!here || left <= r!.loadCp) {
        if (pos !== c.hex) return out;
        const go = planOne(c, budget);
        return go ? [go] : [];
      }
      // Load for the hexes this trip can serve, nearest first, or else for the neediest.
      const area = zero();
      const reach = reachOf({ ...c, hex: pos }, Math.max(0, left - 2 * r!.loadCp));
      const near = [...demand].filter(([h, need]) => reach.cost.has(h) && tons(content, need) >= 2).sort((a, b) => reach.cost.get(a[0])! - reach.cost.get(b[0])!);
      if (emptied && forContact > 0) area.ammo = forContact;
      else for (const [, need] of near.slice(0, 4)) for (const k of KINDS) area[k] += need[k];
      if (tons(content, area) < 2) {
        const goal = target(pos);
        if (!goal) return out;
        for (const k of KINDS) area[k] += demand.get(goal)![k];
      }
      const load = loadFor(content, c.trucks, aboard, keep, area, here);
      if (tons(content, load) <= 0) return out;
      take(pos, load);
      out.push({ convoyId: c.id, load });
      left -= r!.loadCp;
      aboard = { ammo: aboard.ammo + load.ammo, fuel: aboard.fuel + load.fuel, stores: aboard.stores + load.stores, water: aboard.water + load.water };
    }
    let cargo = payload({ ...c, cargo: aboard }, keep);
    let drove = false;
    for (let stops = 0; stops < 4 && left > r!.loadCp && tons(content, cargo) >= 1; stops++) {
      const reach = reachOf({ ...c, hex: pos }, left - r!.loadCp);
      let best: HexId | null = null;
      let bestCost = Infinity;
      for (const [h, need] of demand) {
        const cost = reach.cost.get(h);
        if (cost === undefined || tons(content, need) < 2 || overlap(need, cargo) < 1) continue;
        const rank = cargo.ammo > 0 && need.ammo > 0 && contact.has(h) ? cost / (contact.get(h)! * 2) : cost;
        if (rank < bestCost) {
          bestCost = rank;
          best = h;
        }
      }
      if (!best) break;
      bestCost = reach.cost.get(best)!;
      const need = demand.get(best)!;
      const drop = { ammo: Math.min(need.ammo, cargo.ammo), fuel: Math.min(need.fuel, cargo.fuel), stores: Math.min(need.stores, cargo.stores), water: Math.min(need.water, cargo.water) };
      out.push({ convoyId: c.id, ...(best !== pos ? { to: best } : {}), unload: drop });
      if (best !== pos) drove = true;
      claim(best, drop);
      cargo = { ammo: cargo.ammo - drop.ammo, fuel: cargo.fuel - drop.fuel, stores: cargo.stores - drop.stores, water: cargo.water - drop.water };
      left -= bestCost + r!.loadCp;
      pos = best;
    }
    // Nothing more in reach: head on towards where the rest is needed.
    if (!drove && tons(content, cargo) >= 2 && left > r!.loadCp) {
      const goal = target(pos);
      if (goal && goal !== pos) {
        const stop = stopTowards({ ...c, hex: pos }, goal, left - r!.loadCp);
        // Out of reach this phase: leave the load in a forward dump for the next convoys to carry on (54.16).
        if (stop && stop !== pos) out.push({ convoyId: c.id, to: stop, ...(leaveAt(stop, goal) ? { unload: cargo } : {}) });
      }
    }
    return out;
  }

  function planOne(c: Convoy, budget: number): ConvoyOrder | null {
    const keep = reserve(content, c);
    const goods = payload(c, keep);
    if (loadFraction(content, c.trucks, goods) >= 0.25) {
      const goal = target(c.hex);
      if (!goal) return null;
      if (goal === c.hex) return { convoyId: c.id, unload: goods };
      const stop = stopTowards(c, goal, budget - r!.loadCp);
      if (!stop) return null;
      claim(goal, goods);
      return { convoyId: c.id, to: stop, ...(leaveAt(stop, goal) ? { unload: goods } : {}) };
    }
    // Empty: load here if there is stock, then head for the front.
    const here = stock.get(c.hex);
    if (here) {
      const goal = target(c.hex);
      if (!goal) return null;
      const want = demand.get(goal)!;
      const load = loadFor(content, c.trucks, c.cargo, keep, want, here);
      if (tons(content, load) <= 0) return null;
      take(c.hex, load);
      const goodsLoaded = { ammo: load.ammo, fuel: Math.max(0, c.cargo.fuel + load.fuel - keep.fuel), stores: load.stores, water: Math.max(0, c.cargo.water + load.water - keep.water) };
      claim(goal, goodsLoaded);
      const stop = stopTowards(c, goal, budget - 2 * r!.loadCp);
      return { convoyId: c.id, load, ...(stop && stop !== c.hex ? { to: stop } : {}), ...(stop && stop !== c.hex && leaveAt(stop, goal) ? { unload: goodsLoaded } : {}) };
    }
    // Go to the source with most of what the front needs, not too far away.
    const wanted = zero();
    for (const need of demand.values()) for (const k of KINDS) wanted[k] += need[k];
    let src: HexId | null = null;
    let best = 0;
    for (const [h, s] of stock) {
      const useful = urgency(content, { ammo: Math.min(s.ammo, wanted.ammo), fuel: Math.min(s.fuel, wanted.fuel), stores: Math.min(s.stores, wanted.stores), water: Math.min(s.water, wanted.water) });
      const score = useful / (5 + hexDistance(c.hex, h));
      if (score > best) {
        best = score;
        src = h;
      }
    }
    if (!src) return null;
    // It loads there next phase.
    const stop = stopTowards(c, src, budget);
    return stop && stop !== c.hex ? { convoyId: c.id, to: stop } : null;
  }

  function take(hex: HexId, load: Supplies) {
    const s = stock.get(hex);
    if (!s) return;
    for (const k of KINDS) s[k] = Math.max(0, s[k] - load[k]);
  }

  function claim(hex: HexId, load: Supplies) {
    const need = demand.get(hex);
    if (!need) return;
    for (const k of KINDS) need[k] = Math.max(0, need[k] - load[k]);
  }
}

/** Ranks a rear-area port behind every port on the map. */
const REAR_PORT = 10_000;
/** Game-Turns of the rear trucks' driving that a convoy to a rear station brings in fuel (one to use, one in hand). */
const REAR_FUEL_TURNS = 2;

/** Fuel the rear's trucks burn in one Operations Stage, driving their full CPA (as the engine charges it). */
function rearTruckFuel(content: GameContent, trucks: Trucks): number {
  const r = content.rules.logistics!;
  return (["light", "medium", "heavy"] as const).reduce((n, k) => n + trucks[k] * r.trucks[k].fuelFactor * Math.ceil(r.trucks[k].cpa.supplies / r.fuelBlockCp), 0);
}
/** Share of a naval convoy's tons given to each kind of supply. */
/** Shares of the convoy tons: fuel gets at most `fuel` and at least `leastFuel`; the rest goes to ammunition and stores in proportion. */
const NAVAL_MIX = { ammo: 0.2, fuel: 0.3, stores: 0.5, leastFuel: 0.1 };
/** Game-Turns of driving the computer likes to have in fuel; it weighs little, so beyond that the room is better used for the rest. */
const FUEL_WEEKS = 6;

/** What part of a Game-Turn's convoy tons to give each kind of supply. */
export function navalMix(content: GameContent, state: GameState, side: Side, tons: number): { ammo: number; fuel: number; stores: number } {
  const r = content.rules.logistics!;
  const own = <T extends { side: Side }>(xs: readonly T[] | undefined) => (xs ?? []).filter((x) => x.side === side);
  const block = r.fuelBlockCp;
  let drive = 0;
  for (const u of own(Object.values(state.units))) drive += fuelRate(content, u) * Math.ceil(unitCpa(content, u) / block);
  for (const c of own(state.logistics?.convoys)) drive += convoyFuelRate(content, c) * Math.ceil(convoyCpa(content, c) / block);
  // Without the Air Game most of what lands goes to the air force (58.3).
  const lands = state.air ? 1 : 1 - (r.abstractAir?.axisPortFuelLoss ?? 0);
  const have =
    own(state.logistics?.dumps).reduce((n, x) => n + (x.dummy ? 0 : x.fuel), 0) +
    Object.values(state.logistics?.rear ?? {}).reduce((n, x) => n + x.fuel, 0) +
    (state.logistics?.atSea ?? []).reduce((n, x) => n + x.cargo.fuel * lands, 0);
  const lack = drive * content.rules.stagesPerTurn * FUEL_WEEKS - have;
  const wanted = tons > 0 && lands > 0 ? ((lack / lands) * r.tons.fuel) / tons : 0;
  const fuel = Math.min(NAVAL_MIX.fuel, Math.max(NAVAL_MIX.leastFuel, wanted));
  const rest = (1 - fuel) / (NAVAL_MIX.ammo + NAVAL_MIX.stores);
  return { ammo: NAVAL_MIX.ammo * rest, fuel, stores: NAVAL_MIX.stores * rest };
}

/**
 * Naval Convoy Schedule: fill the nearest port in friendly hands first, up to
 * what it can unload in that Game-Turn after the ships still waiting there, then the
 * ports further back; the mix of supplies by `navalMix`.
 */
export function planNavalConvoys(content: GameContent, state: GameState, tons: number, lanes: readonly number[]): { lane: number; cargo: Supplies }[] {
  const setup = content.scenario.logistics;
  const rear = setup?.rear;
  const t = content.rules.logistics!.tons;
  // Ports on the map nearest the front first, so the trucks haul as short a way as they can; the rear areas last.
  const side = rear?.side ?? "axis";
  const foes = Object.values(state.units).filter((u) => u.side !== side && isCombatUnit(content, u)).map((u) => u.hex);
  const turn = state.pending.kind === "navalConvoys" ? state.pending.turn : state.clock.turn;
  const station = (port: string) => rear?.stations.find((s) => s.id === port);
  const distance = (port: string) => {
    const s = station(port);
    if (s) return REAR_PORT + s.truckStages;
    return foes.length ? Math.min(...foes.map((h) => hexDistance(port, h))) : 0;
  };
  // Of two lanes to one port, the one the enemy bombs less (32.66).
  const danger = (l: { readonly bombing: readonly number[] }) => l.bombing.reduce((n, c) => n + c, 0);
  const open = (setup?.lanes ?? []).filter((l) => lanes.includes(l.id)).sort((a, b) => distance(a.port) - distance(b.port) || danger(a) - danger(b) || a.id - b.id);
  const planned = new Map<string, number>();
  const out: { lane: number; cargo: Supplies }[] = [];
  let left = tons;
  const mix = navalMix(content, state, side, tons);
  for (const lane of open) {
    if (left <= 0) break;
    const room = Math.max(0, portWeek(content, state, side, lane.port, turn).room - (planned.get(lane.port) ?? 0));
    const share = lane === open[open.length - 1] ? left : Math.min(left, room);
    if (share <= 0) continue;
    let m = mix;
    const s = station(lane.port);
    if (s && rear) {
      // The rear's trucks pay for every Stage's drive out of the station's own fuel; when it runs out they stand
      // still and what waits there goes on only by ship. So a convoy to a station brings the trucks' fuel too.
      const lack = rearTruckFuel(content, rear.trucks) * content.rules.stagesPerTurn * REAR_FUEL_TURNS - (state.logistics?.rear?.[s.id]?.fuel ?? 0);
      const fuel = Math.min(1, Math.max(mix.fuel, (lack * t.fuel) / share));
      const rest = mix.ammo + mix.stores > 0 ? (1 - fuel) / (mix.ammo + mix.stores) : 0;
      m = { ammo: mix.ammo * rest, fuel, stores: mix.stores * rest };
    }
    out.push({ lane: lane.id, cargo: { ammo: Math.floor((share * m.ammo) / t.ammo), fuel: Math.floor((share * m.fuel) / t.fuel), stores: Math.floor((share * m.stores) / t.stores), water: 0 } });
    left -= share;
    planned.set(lane.port, (planned.get(lane.port) ?? 0) + share);
  }
  return out;
}

function scaled(s: Supplies, f: number): Supplies {
  return { ammo: s.ammo * f, fuel: s.fuel * f, stores: s.stores * f, water: s.water * f };
}

/** Share of the last convoy tonnage the computer gives to replacements, so supplies still get across. */
const REPLACEMENT_SHARE = 0.25;
/** Trucks the computer plans a Game-Turn at most, when it has any convoys at all. */
const TRUCK_PLAN = 10;

/** The order in which kinds of replacement points get scarce shipping space. */
const PRODUCTION_ORDER = ["tank", "antitank", "recce", "gun", "antiaircraft", "infantry", "machinegun", "engineer"];

/**
 * Planned replacements (20.6, 20.7): points of each kind up to the room its
 * units have for them, less what is already on its way; trucks a few at a
 * time. The Axis keeps the tonnage they take to a share of its convoys.
 */
export function planProduction(content: GameContent, state: GameState, side: Side, options: readonly ProductionOption[]): { item: string; points: number }[] {
  const items = content.rules.production?.items ?? [];
  const plans = state.logistics?.navalPlans ?? [];
  let tons = side === "axis" && plans.length > 0 ? plans[plans.length - 1]!.tons * REPLACEMENT_SHARE : Infinity;
  const out: { item: string; points: number }[] = [];
  // Shipping space is short for the Axis: tanks and anti-tank guns go first, infantry last.
  const rank = (o: ProductionOption) => {
    const item = items.find((i) => i.id === o.item);
    const kind = item?.type ? content.elementTypes[item.type]?.kind : undefined;
    return item?.truck ? 0 : (PRODUCTION_ORDER.indexOf(kind ?? "") + 1 || PRODUCTION_ORDER.length + 1);
  };
  const ordered = [...options].sort((a, b) => rank(a) - rank(b));
  for (const o of ordered) {
    const item = items.find((i) => i.id === o.item);
    if (!item) continue;
    let want: number;
    if (item.truck) want = TRUCK_PLAN;
    else {
      const fits = (t: string) => t === item.type || (item.fits?.includes(t) ?? false);
      let room = 0;
      for (const u of Object.values(state.units)) if (u.side === side) for (const e of u.elements) if (fits(e.type)) room += Math.max(0, e.max - e.toe);
      for (const r of state.replacements) if (r.side === side && fits(r.type)) room -= r.toe;
      for (const x of state.production?.due ?? []) if (x.side === side && x.type && fits(x.type)) room -= x.points;
      want = room;
    }
    let points = Math.max(0, Math.min(o.max, want));
    if (o.tons > 0) points = Math.min(points, Math.floor(tons / o.tons));
    if (points <= 0) continue;
    tons -= points * o.tons;
    out.push({ item: o.item, points });
  }
  return out;
}
