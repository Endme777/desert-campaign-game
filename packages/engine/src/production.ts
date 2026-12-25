/**
 * Planned replacements (20.6, 20.7).
 *
 * - Axis Replacement Pool (20.6): each Game-Turn the Axis plans points from
 *   the pool to arrive two Game-Turns later. Every item has a total for the
 *   game, sometimes a smaller total up to a date, and a maximum per
 *   Game-Turn, half month or month in each band of dates. Each point takes
 *   naval convoy tons in the Game-Turn it arrives, before any supplies
 *   (20.62, 20.64): when that Game-Turn's tonnage is rolled and falls short,
 *   the last points planned stay home and go back to the pool.
 * - Commonwealth Production (20.7): the same kind of chart without shipping,
 *   plus infantry and trucks rolled on dice tables each Game-Turn (20.73).
 *   Points arrive four Game-Turns later in Cairo or Alexandria, spread as
 *   evenly as possible over the Stages (20.74, 20.76).
 * - Points arrive as replacement points that must train like any others
 *   (20.43); truck points arrive as an empty convoy in the Logistics Game.
 *
 * Game-Turns are weeks, four to a month; the scenario calendar's first two
 * Game-Turns are the last two weeks of a month.
 *
 * The Axis says in which Stage of the Game-Turn each kind of point arrives
 * (20.63), the first unless told otherwise. The Commonwealth picks the city
 * its points of a Game-Turn come to, and may have a quarter of the new trucks
 * brought to the other one, Alexandria (20.76, 20.78). Without a word from
 * the player everything goes to the first free arrival hex.
 */
import { antiAirAllowed } from "./antiair.js";
import type { GameContent, ProductionItem, ProductionRollColumn, Side, TruckType } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { DiceThrow } from "./dice.js";
import { added, one } from "./dice.js";
import { die, twoDice } from "./draft.js";
import type { HexId } from "./hex.js";
import { hexDistance } from "./hex.js";
import { mapIndex } from "./map-index.js";
import type { GameState, ProductionDue, ProductionOption, ProductionState } from "./state.js";
import { NO_SUPPLIES, TRUCK_TYPES } from "./logistics.js";
import { pool, setPool } from "./depots.js";
import { replacementTraining } from "./training.js";
import { shareOut } from "./repair.js";

const SIDES: readonly Side[] = ["axis", "commonwealth"];

/** Month of a Game-Turn: the first two Game-Turns close month 0, then four to a month. */
export function monthOf(turn: number): number {
  return turn <= 2 ? 0 : Math.floor((turn - 3) / 4) + 1;
}

/** Half month of a Game-Turn: weeks I-II, then III-IV. */
export function fortnightOf(turn: number): number {
  if (turn <= 2) return 1;
  return monthOf(turn) * 2 + ((turn - 3) % 4 >= 2 ? 1 : 0);
}

function emptyState(): ProductionState {
  return { log: [], due: [], done: {} };
}

/** Points of an item planned in Game-Turns that pass the test. */
function planned(state: GameState, item: string, test: (turn: number) => boolean): number {
  let n = 0;
  for (const l of state.production?.log ?? []) if (l.item === item && test(l.turn)) n += l.points;
  return n;
}

/** Most points of an item the side may plan in this Game-Turn. */
export function itemMax(state: GameState, item: ProductionItem, turn: number): number {
  const band = item.bands.find((b) => turn >= b.from && (b.to === undefined || turn <= b.to));
  if (!band) return 0;
  let left = item.total - planned(state, item.id, () => true);
  if (item.early && turn <= item.early.until) left = Math.min(left, item.early.number - planned(state, item.id, (t) => t <= item.early!.until));
  const per = band.per ?? "turn";
  const same = per === "month" ? (t: number) => monthOf(t) === monthOf(turn) : per === "fortnight" ? (t: number) => fortnightOf(t) === fortnightOf(turn) : (t: number) => t === turn;
  // Only points planned under this band count against its period maximum.
  const inBand = (t: number) => same(t) && t >= band.from && (band.to === undefined || t <= band.to);
  return Math.max(0, Math.min(left, band.max - planned(state, item.id, inBand)));
}

/** Items the side may plan now. Truck points need the Logistics Game; unit points need an element type the content knows. */
export function productionOptions(content: GameContent, state: GameState, side: Side, turn = state.clock.turn): ProductionOption[] {
  const rules = content.rules.production;
  if (!rules) return [];
  const out: ProductionOption[] = [];
  for (const item of rules.items) {
    if (item.side !== side) continue;
    if (item.truck ? !state.logistics && item.truck !== "medium" && !(state.air && item.truck === "heavy") : !item.type || !content.elementTypes[item.type]) continue;
    if (item.type && !antiAirAllowed(content, state, side, item.type)) continue;
    const max = itemMax(state, item, turn);
    if (max > 0) out.push({ item: item.id, label: item.label, max, tons: item.tons ?? 0 });
  }
  return out;
}

/** One planned item: how many points, and for a side that ships them the Stage they arrive in. */
export interface ProductionOrder {
  readonly item: string;
  readonly points: number;
  readonly stage?: number;
}

/** The share of the trucks from the production table that may come to the second city (20.78). */
const SECOND_CITY_TRUCKS = 0.25;

/** The cities a side may have its points come to: the arrival hexes by the name of their place, the usual one first. */
export function productionCities(content: GameContent, side: Side): { name: string; hexes: HexId[] }[] {
  if (!content.rules.production?.spreadStages?.includes(side)) return [];
  const out: { name: string; hexes: HexId[] }[] = [];
  for (const hex of content.scenario.productionHexes?.[side] ?? []) {
    const name = mapIndex(content).places.get(hex)?.name ?? hex;
    const known = out.find((c) => c.name === name);
    if (known) known.hexes.push(hex);
    else out.push({ name, hexes: [hex] });
  }
  return out;
}

/** May the side say in which Stage its points arrive (20.21, 20.63)? */
export function picksStage(content: GameContent, side: Side): boolean {
  return !content.rules.production?.spreadStages?.includes(side);
}

export function productionError(content: GameContent, state: GameState, side: Side, orders: readonly ProductionOrder[], city?: string): string | null {
  const p = state.pending;
  if (p.kind !== "production" || p.side !== side) return "Not the time to plan replacements";
  const seen = new Set<string>();
  for (const o of orders) {
    if (seen.has(o.item)) return `${o.item} is listed twice`;
    seen.add(o.item);
    if (!Number.isInteger(o.points) || o.points < 0) return "Points must be whole numbers, not negative";
    const opt = p.options.find((x) => x.item === o.item);
    if (!opt) return `${o.item} cannot be planned now`;
    if (o.stage !== undefined && (!picksStage(content, side) || !Number.isInteger(o.stage) || o.stage < 1 || o.stage > content.rules.stagesPerTurn)) return "Pick a Stage of that Game-Turn";
    if (o.points > opt.max) return `At most ${opt.max} points of ${opt.label} now`;
  }
  if (city !== undefined && !productionCities(content, side).some((c) => c.name === city)) return "No points arrive there";
  return null;
}

/** The Stage each of `n` points arrives in, as evenly as the Stages allow (20.74). */
function stageLoad(due: readonly ProductionDue[], side: Side, turn: number, stages: number): number[] {
  const load = Array.from({ length: stages }, () => 0);
  for (const x of due) if (x.side === side && x.turn === turn) load[x.stage - 1]! += x.points;
  return load;
}

function schedule(d: Draft, entry: Omit<ProductionDue, "id" | "stage"> & { readonly stage?: number }) {
  const prod = (d.s.production ??= emptyState() as Mut<ProductionState>);
  const rules = d.content.rules.production!;
  let stage = entry.stage ?? 1;
  if (rules.spreadStages?.includes(entry.side)) {
    const load = stageLoad(prod.due, entry.side, entry.turn, d.content.rules.stagesPerTurn);
    stage = load.indexOf(Math.min(...load)) + 1;
  }
  prod.due.push({ ...entry, id: `pd${d.s.nextId++}`, stage } as Mut<ProductionDue>);
}

export function planProduction(d: Draft, side: Side, orders: readonly ProductionOrder[], arrive: number, city?: string, trucksToo?: boolean) {
  const { content } = d;
  const rules = content.rules.production!;
  const prod = (d.s.production ??= emptyState() as Mut<ProductionState>);
  const turn = arrive - (rules.delay[side] ?? 2);
  let points = 0;
  let tons = 0;
  for (const o of orders) {
    if (o.points <= 0) continue;
    const item = rules.items.find((x) => x.id === o.item)!;
    prod.log.push({ item: item.id, turn, points: o.points });
    // Several points in one go spread over the Stages a point at a time when the side spreads them.
    const lots = rules.spreadStages?.includes(side) ? Array.from({ length: o.points }, () => 1) : [o.points];
    const from = item.from;
    if (from) {
      // They set out at once, by land (20.66).
      const stages = content.rules.stagesPerTurn;
      schedule(d, { side, item: item.id, label: item.label, type: item.type, points: o.points, turn: turn + Math.floor(from.stages / stages), stage: (from.stages % stages) + 1, planned: turn, tons: 0, hex: from.hex, byLand: true });
      points += o.points;
      continue;
    }
    for (const n of lots)
      schedule(d, { side, item: item.id, label: item.label, type: item.type, fits: item.fits, truck: item.truck, points: n, turn: arrive, planned: turn, tons: n * (item.tons ?? 0), ...(o.stage ? { stage: o.stage } : {}) });
    points += o.points;
    tons += o.points * (item.tons ?? 0);
  }
  prod.done[side] = turn;
  const cities = productionCities(content, side);
  const to = cities.find((c) => c.name === city)?.hexes[0];
  // Everything that arrives that Game-Turn, what the dice gave too: the infantry all in one city (20.78).
  if (to) for (const x of prod.due) if (x.side === side && x.turn === arrive && !x.truck && !x.byLand) x.hex = to;
  const second = cities[1]?.hexes[0];
  if (trucksToo && second) {
    const trucks = prod.due.filter((x) => x.side === side && x.turn === arrive && x.truck && x.item === null);
    let room = Math.floor(trucks.reduce((n, x) => n + x.points, 0) * SECOND_CITY_TRUCKS);
    for (const x of trucks) {
      const n = Math.min(room, x.points);
      if (n <= 0) continue;
      room -= n;
      if (n === x.points) x.hex = second;
      else {
        x.points -= n;
        prod.due.push({ ...x, id: `pd${d.s.nextId++}`, points: n, hex: second });
      }
    }
  }
  d.events.push({ type: "ProductionPlanned", side, turn: arrive, points, tons });
}

function column(cols: readonly ProductionRollColumn[], turn: number): ProductionRollColumn | undefined {
  return cols.find((c) => turn >= c.from && turn <= c.to);
}

/** The dice give the side its infantry and trucks for the Game-Turn `delay` ahead (20.73, 20.78A, 20.78B). */
function rollProduction(d: Draft, side: Side, turn = d.s.clock.turn) {
  const rules = d.content.rules.production!;
  const rolled = rules.rolled;
  if (!rolled || rolled.side !== side) return;
  const arrive = turn + (rules.delay[side] ?? 4);
  const dice: DiceThrow[] = [];
  let infantry = 0;
  const inf = rolled.infantry && column(rolled.infantry.columns, turn);
  if (inf && d.content.elementTypes[rolled.infantry!.type]) {
    const thrown = twoDice(d);
    infantry = inf.results[thrown.sum - 2] ?? 0;
    dice.push(added("infantry", thrown, { side, got: infantry }));
    for (let i = 0; i < infantry; i++)
      schedule(d, { side, item: null, label: "Infantry", type: rolled.infantry!.type, fits: rolled.infantry!.fits, points: 1, turn: arrive, planned: turn, tons: 0 });
  }
  let trucks: Record<TruckType, number> | null = null;
  if (rolled.trucks) {
    trucks = { light: 0, medium: 0, heavy: 0 };
    for (const t of TRUCK_TYPES) {
      // In the Land Game medium trucks stand for motorization points, with the Air Game heavy ones too (32.52, 61.73).
      if (!d.s.logistics && t !== "medium" && !(d.s.air && t === "heavy")) continue;
      const col = column(rolled.trucks[t], turn);
      if (!col) continue;
      const roll = die(d);
      trucks[t] = col.results[roll - 1] ?? 0;
      dice.push(one("trucks", roll, { side, got: trucks[t], what: t }));
      if (trucks[t] > 0) schedule(d, { side, item: null, label: `${t} trucks`, truck: t, points: trucks[t], turn: arrive, planned: turn, tons: 0 });
    }
  }
  if (dice.length > 0 || trucks) d.events.push({ type: "ProductionRolled", side, turn: arrive, infantry, trucks, dice });
}

/** The next plan a side makes at the start for a Game-Turn it would have planned before the scenario began, if any (62.47). */
export function openingPlan(d: Draft): { kind: "production"; side: Side; turn: number; options: ProductionOption[] } | null {
  const early = d.content.scenario.openingPlans;
  const delay = early && d.content.rules.production?.delay[early.side];
  if (!early || delay === undefined || d.s.clock.turn !== d.content.scenario.firstTurn) return null;
  const prod = (d.s.production ??= emptyState() as Mut<ProductionState>);
  for (const turn of early.turns) {
    if ((prod.done[early.side] ?? -Infinity) >= turn) continue;
    rollProduction(d, early.side, turn);
    const options = productionOptions(d.content, d.s as GameState, early.side, turn);
    if (options.length === 0) prod.done[early.side] = turn;
    else return { kind: "production", side: early.side, turn: turn + delay, options };
  }
  return null;
}

/**
 * Start of a Game-Turn, after the naval convoys: the next side that still
 * plans this Game-Turn. Dice results come first; with nothing left to choose
 * the side is done without a decision.
 */
export function productionDecision(d: Draft): { kind: "production"; side: Side; turn: number; options: ProductionOption[] } | null {
  const rules = d.content.rules.production;
  if (!rules) return null;
  const prod = (d.s.production ??= emptyState() as Mut<ProductionState>);
  const turn = d.s.clock.turn;
  for (const side of SIDES) {
    if (prod.done[side] === turn) continue;
    if (rules.delay[side] === undefined) continue;
    // Nothing planned now could arrive before the scenario ends, or before the scenario lets any arrive.
    const arrive = turn + rules.delay[side]!;
    if (arrive > d.s.lastTurn || arrive < (d.content.scenario.productionFrom ?? -Infinity)) {
      prod.done[side] = turn;
      continue;
    }
    rollProduction(d, side);
    const options = productionOptions(d.content, d.s as GameState, side);
    if (options.length === 0) {
      prod.done[side] = turn;
      continue;
    }
    return { kind: "production", side, turn: turn + rules.delay[side]!, options };
  }
  return null;
}

/**
 * The Axis tonnage for a Game-Turn has been rolled: planned points take
 * their tons first (20.64). What does not fit goes back to the pool, the
 * last planned first. Returns the tons left for supplies.
 */
export function shipProduction(d: Draft, turn: number, tons: number): number {
  const prod = d.s.production;
  if (!prod) return tons;
  const shipped = prod.due.filter((x) => x.side === "axis" && x.turn === turn && x.tons > 0);
  let need = shipped.reduce((n, x) => n + x.tons, 0);
  const dropped = new Set<string>();
  for (const x of [...shipped].reverse()) {
    if (need <= tons) break;
    dropped.add(x.id);
    need -= x.tons;
    // Back to the pool: the points no longer count as planned.
    const entry = prod.log.find((l) => l.item === x.item && l.turn === x.planned && l.points >= x.points);
    if (entry) entry.points -= x.points;
    d.events.push({ type: "ProductionUnshipped", side: "axis", turn, label: x.label, points: x.points });
  }
  prod.due = prod.due.filter((x) => !dropped.has(x.id));
  prod.log = prod.log.filter((l) => l.points > 0);
  return Math.max(0, tons - need);
}

/** Let a share of the points held where they landed go on to the units, if it is time and the scenario's places still hold (63.47). */
function releaseHeldPoints(d: Draft) {
  const rule = d.content.scenario.heldReplacements;
  const prod = d.s.production;
  const { turn, stage } = d.s.clock;
  if (!rule || !prod?.held?.length || !rule.releases.some((r) => r.turn === turn && r.stage === stage)) return;
  if (!prod.released && !rule.ifHeld.some((h) => d.s.control[h] === rule.side)) return;
  prod.released = true;
  const byType = new Map<string, Mut<ProductionDue>[]>();
  for (const x of prod.held) byType.set(x.type ?? x.truck!, [...(byType.get(x.type ?? x.truck!) ?? []), x]);
  const stages = d.content.rules.stagesPerTurn;
  const when = turn * stages + stage - 1 + (rule.travelStages ?? 0);
  for (const list of byType.values()) {
    let go = Math.ceil(list.reduce((n, x) => n + x.points, 0) * rule.share);
    for (const x of list) {
      const n = Math.min(go, x.points);
      if (n <= 0) break;
      go -= n;
      x.points -= n;
      prod.due.push({ ...x, id: `rel${d.s.nextId++}`, points: n, turn: Math.floor(when / stages), stage: (when % stages) + 1 });
    }
  }
  prod.held = prod.held.filter((x) => x.points > 0);
}

/** Naval Convoy Arrival Phase: planned points due this Stage arrive in the first free arrival hex. */
export function productionArrivals(d: Draft) {
  const prod = d.s.production;
  if (!prod) return;
  const { turn, stage } = d.s.clock;
  const state = d.s as GameState;
  const arrived = new Set<string>();
  releaseHeldPoints(d);
  const rule = d.content.scenario.heldReplacements;
  for (const x of prod.due) {
    if (x.turn !== turn || x.stage !== stage) continue;
    if (rule && x.side === rule.side && !(prod.held ?? []).some((h) => h.id === x.id) && !x.id.startsWith("rel")) {
      (prod.held ??= []).push({ ...x });
      arrived.add(x.id);
      d.events.push({ type: "ReplacementsHeld", side: x.side, label: x.label, toe: x.points });
      continue;
    }
    const free = (h: HexId) => !Object.values(state.units).some((u) => u.side !== x.side && u.hex === h);
    const hex = [...(x.hex && (x.byLand || (d.s.control[x.hex] ?? x.side) === x.side) ? [x.hex] : []), ...(d.content.scenario.productionHexes?.[x.side] ?? [])].find(free);
    // Nowhere to land: they wait for the next Stage.
    if (!hex) {
      x.stage += 1;
      if (x.stage > d.content.rules.stagesPerTurn) {
        x.stage = 1;
        x.turn += 1;
      }
      continue;
    }
    arrived.add(x.id);
    if (x.truck) {
      const logi = d.s.logistics;
      if (!logi) {
        setPool(d, x.side, pool(d.content, state, x.side) + x.points);
        d.events.push({ type: "TrucksArrived", side: x.side, hex, trucks: { light: 0, medium: x.points, heavy: 0 } });
        continue;
      }
      // Without the Air Game a share of every arrival goes to supply the airfields (58.43).
      const toAir = d.s.air ? 0 : Math.ceil((x.points * (d.content.rules.logistics?.abstractAir?.truckArrivalLoss ?? 0)) / 100);
      if (x.points <= toAir) continue;
      const trucks = { light: 0, medium: 0, heavy: 0, [x.truck]: x.points - toAir };
      logi.convoys.push({ id: `cv${d.s.nextId++}`, side: x.side, hex, trucks, cargo: { ...NO_SUPPLIES }, cpSpent: 0 });
      d.events.push({ type: "TrucksArrived", side: x.side, hex, trucks });
      continue;
    }
    const type = x.type!;
    const id = `rp${d.s.nextId++}`;
    const r = { type, fits: x.fits };
    // Assigned on arrival (20.41).
    for (const [i, to] of shareOut(d, x.side, hex, r, x.points).entries())
      d.s.replacements.push({ id: i === 0 ? id : `rp${d.s.nextId++}`, side: x.side, hex, type, ...(x.fits ? { fits: x.fits } : {}), toe: to.toe, unitId: to.unitId, trainingLeft: replacementTraining(d.content, type) });
    d.events.push({ type: "ReplacementsArrived", id, side: x.side, hex, elementType: type, toe: x.points });
  }
  prod.due = prod.due.filter((x) => !arrived.has(x.id));
}
