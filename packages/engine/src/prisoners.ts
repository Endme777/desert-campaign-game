/**
 * Prisoners (28). Infantry that surrenders or is captured becomes prisoner
 * points, held in a camp where it was taken. A camp needs one guard point,
 * split off from the captor's infantry there as a guard counter; prisoners
 * march towards their departure point only with a guard point for each
 * prisoner point. Prisoners whose guards are gone escape: escapees make for
 * their own lines, and those that reach a friendly unit come back a month
 * later as replacement points. An enemy unit entering a hex of escapees
 * takes them prisoner again.
 *
 * The captor may split more guards off his infantry, send unused ones back,
 * and order a camp or a part of it to stay or march, or put it on trucks.
 * Without orders camps hold where they are unless their guards are strong
 * enough to march. Prisoners need no food under
 * abstract logistics (32.11).
 */
import type { HexId } from "./hex.js";
import { hexDistance as distance, neighbourIds } from "./hex.js";
import type { GameContent, Side } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import { enemyCombatHexes, friendlyCombatHexes, search, stepCost, zocMap } from "./movement.js";
import type { Convoy, GameState, PrisonerGroup, Unit } from "./state.js";
import { combatToe, elementType, unitCpa } from "./units.js";
import { convoyReach, driveConvoy } from "./convoys.js";
import { mapIndex } from "./map-index.js";
import { shareOut } from "./repair.js";
import { availableAt, loadFraction, mergeLogistics, splitLogistics, TRUCK_TYPES, wellAt } from "./logistics.js";
import { ask } from "./questions.js";
import { pointHexes } from "./recruits.js";
import { replacementTraining } from "./training.js";

type MUnit = Mut<Unit>;

const INFANTRY = new Set(["infantry", "machinegun"]);

/** Infantry TOE in these units: what becomes prisoner points (28.11). */
export function infantryToe(content: GameContent, units: readonly Unit[]): number {
  let n = 0;
  for (const u of units) for (const e of u.elements) if (e.toe > 0 && INFANTRY.has(elementType(content, e).kind)) n += e.toe;
  return n;
}

function guardUnit(d: Draft, captor: Side, hex: HexId): MUnit | null {
  const rules = d.content.rules.pows!;
  // A guard point comes from the captor's infantry in the hex (28.22).
  const source = (Object.values(d.s.units) as MUnit[])
    .filter((u) => u.side === captor && u.hex === hex && u.elements.some((e) => e.toe > rules.campGuards && INFANTRY.has(elementType(d.content, e).kind)))
    .sort((a, b) => combatToe(d.content, b as Unit) - combatToe(d.content, a as Unit))[0];
  if (!source) return null;
  const e = source.elements.filter((x) => INFANTRY.has(elementType(d.content, x).kind)).sort((a, b) => b.toe - a.toe)[0]!;
  e.toe -= rules.campGuards;
  const id = `guard-${d.s.nextId++}`;
  const guard: MUnit = {
    ...(JSON.parse(JSON.stringify(source)) as MUnit),
    id,
    name: `Prisoner guards (${source.short})`,
    short: "Guards",
    size: "company",
    homeHex: hex,
    elements: [{ type: rules.guardType, toe: rules.campGuards, max: rules.campGuards }],
    startToe: rules.campGuards,
    trucks: { light: 0, medium: 0, heavy: 0 },
    garrison: false,
    holdUntilAssaulted: false,
    members: [],
    assignedTo: null,
    formation: "battalion",
    attachLimit: null,
    reserve: 0,
    releasedFrom: 0,
    guardsFrom: { [source.id]: rules.campGuards },
  };
  delete guard.lostToe;
  splitLogistics(d.content, source, guard);
  d.s.units[id] = guard;
  return guard;
}

// ---------------------------------------------------------------- the captor's orders

/** Prisoners move with the truck convoys, so their orders are given in the captor's movement or as the convoys set out (28.13). */
function orderTime(state: GameState, side: Side): string | null {
  const p = state.pending;
  return (p.kind === "movement" || p.kind === "convoys") && p.side === side ? null : "Orders for prisoners are given in your own movement";
}

function campOf(state: GameState, side: Side, id: string): { group: PrisonerGroup; guard: Unit } | string {
  const group = state.prisoners.find((g) => g.id === id && g.captor === side);
  const guard = group?.guardId ? state.units[group.guardId] : undefined;
  return group && guard ? { group, guard } : "You hold no such prisoners";
}

export const guardPoints = (guard: Unit | undefined) => guard?.elements.reduce((n, e) => n + e.toe, 0) ?? 0;

/** Infantry points a unit can spare as guards: it keeps one (28.22). */
export function spareGuards(content: GameContent, u: Unit): number {
  return u.guardsFrom ? 0 : Math.max(0, u.elements.reduce((n, e) => n + (e.addOn || !INFANTRY.has(elementType(content, e).kind) ? 0 : e.toe), 0) - 1);
}

/** More guards for a camp, split off an infantry unit in its hex (28.22). */
export function formGuards(d: Draft, side: Side, prisonersId: string, unitId: string, points: number): string | null {
  const state = d.s as GameState;
  const camp = campOf(state, side, prisonersId);
  const late = orderTime(state, side);
  if (late) return late;
  if (typeof camp === "string") return camp;
  const source = d.s.units[unitId];
  if (!source || source.side !== side || source.hex !== camp.group.hex) return "The guards come from a unit in the camp's hex";
  if (!Number.isInteger(points) || points < 1 || points > spareGuards(d.content, source as Unit)) return `${source.name} cannot spare that many`;
  const guard = d.s.units[camp.guard.id]!;
  for (let left = points; left > 0; left--) {
    const e = source.elements.filter((x) => !x.addOn && INFANTRY.has(elementType(d.content, x).kind)).sort((a, b) => b.toe - a.toe)[0]!;
    e.toe -= 1;
  }
  const own = guard.elements[0]!;
  own.toe += points;
  // They have marched as far as their unit has, like the first guard of a camp.
  guard.cpSpent = Math.max(guard.cpSpent, source.cpSpent);
  own.max = Math.max(own.max, own.toe);
  guard.startToe = own.max;
  guard.guardsFrom = { ...guard.guardsFrom, [unitId]: (guard.guardsFrom?.[unitId] ?? 0) + points };
  return null;
}

/** Points of a guard counter that nobody needs: a camp keeps what it must have (28.17, 28.22). */
export function unusedGuards(content: GameContent, state: GameState, guard: Unit): number {
  const need = state.prisoners.some((g) => g.guardId === guard.id) ? (content.rules.pows?.campGuards ?? 0) : 0;
  return Math.max(0, guardPoints(guard) - need);
}

/** Room in the unit these guards came from, for as many as came from it. */
export function returnRoom(content: GameContent, guard: Unit, unit: Unit | undefined): number {
  if (!unit || unit.hex !== guard.hex) return 0;
  const lost = unit.elements.reduce((n, e) => n + (e.addOn || !INFANTRY.has(elementType(content, e).kind) ? 0 : Math.max(0, e.max - e.toe)), 0);
  return Math.min(lost, guard.guardsFrom?.[unit.id] ?? 0);
}

/** Unused guards go back to the unit they came from (28.22). */
export function returnGuards(d: Draft, side: Side, guardId: string, unitId: string, points: number): string | null {
  const { content } = d;
  const state = d.s as GameState;
  const late = orderTime(state, side);
  if (late) return late;
  const guard = d.s.units[guardId];
  const unit = d.s.units[unitId];
  if (!guard?.guardsFrom || guard.side !== side) return "These are not your prisoner guards";
  const most = Math.min(unusedGuards(content, state, guard as Unit), returnRoom(content, guard as Unit, unit as Unit | undefined));
  if (!unit || !Number.isInteger(points) || points < 1 || points > most) return "That many guards cannot return to that unit here";
  let left = points;
  for (const e of unit.elements) {
    if (e.addOn || !INFANTRY.has(elementType(content, e).kind)) continue;
    const n = Math.min(left, Math.max(0, e.max - e.toe));
    e.toe += n;
    left -= n;
  }
  guard.elements[0]!.toe -= points;
  guard.guardsFrom = { ...guard.guardsFrom, [unitId]: guard.guardsFrom[unitId]! - points };
  if (guardPoints(guard as Unit) <= 0) {
    mergeLogistics(unit, guard as Unit);
    delete d.s.units[guardId];
  }
  return null;
}

/** Room for men in a convoy's trucks beside its load, in infantry points (28.18). */
export function seats(content: GameContent, c: Convoy): number {
  const r = content.rules.logistics!;
  const men = TRUCK_TYPES.reduce((n, t) => n + c.trucks[t] * r.trucks[t].infantry, 0);
  return Math.max(0, Math.floor(men * (1 - loadFraction(content, c.trucks, c.cargo)) + 1e-9));
}

/**
 * A captor's orders for prisoners: march to a hex (over several Stages if it is far), stay (null), or, without `to`, as
 * the game sees fit. With `points` only so many go, and the camp keeps the guards it needs.
 */
export function orderPrisoners(d: Draft, side: Side, prisonersId: string, to: HexId | null | undefined, points?: number, convoyId?: string): string | null {
  const { content } = d;
  const rules = content.rules.pows!;
  const state = d.s as GameState;
  const camp = campOf(state, side, prisonersId);
  const late = orderTime(state, side);
  if (late) return late;
  if (typeof camp === "string") return camp;
  const group = d.s.prisoners.find((g) => g.id === prisonersId)!;
  if (to === undefined) {
    delete group.order;
    return null;
  }
  if (to === null) {
    group.order = { to: null };
    return null;
  }
  if (!mapIndex(content).hexes.has(to)) return `${to} is not on the map`;
  const n = points ?? group.points;
  if (!Number.isInteger(n) || n < 1 || n > group.points) return "There are not that many prisoners";
  const escort = Math.ceil(n * rules.marchGuardsPerPrisoner);
  const stay = n < group.points ? rules.campGuards : 0;
  if (guardPoints(camp.guard) < escort + stay) return `${escort + stay} guard points are needed, and there are ${guardPoints(camp.guard)}`;
  if (convoyId) {
    const c = state.logistics?.convoys.find((x) => x.id === convoyId && x.side === side && x.hex === group.hex);
    if (!c) return "The trucks have to be in the hex";
    if (seats(content, c) < n + escort) return `The trucks have room for ${seats(content, c)} points, and ${n + escort} have to ride`;
  }
  const order = { to, ...(convoyId ? { convoyId } : {}) };
  if (n === group.points) {
    group.order = order;
    return null;
  }
  // The escort becomes a counter of its own.
  const guard = d.s.units[camp.guard.id]!;
  const id = `guard-${d.s.nextId++}`;
  const part = JSON.parse(JSON.stringify(guard)) as MUnit;
  part.id = id;
  part.elements = [{ ...guard.elements[0]!, toe: escort, max: escort }];
  part.startToe = escort;
  part.guardsFrom = {};
  let left = escort;
  for (const [from, k] of Object.entries(guard.guardsFrom ?? {})) {
    const m = Math.min(left, k);
    if (m <= 0) continue;
    part.guardsFrom = { ...part.guardsFrom, [from]: m };
    guard.guardsFrom = { ...guard.guardsFrom, [from]: k - m };
    left -= m;
  }
  guard.elements[0]!.toe -= escort;
  splitLogistics(content, guard, part);
  d.s.units[id] = part;
  group.points -= n;
  d.s.prisoners.push({ id: `pow${d.s.nextId++}`, captor: side, side: group.side, hex: group.hex, points: n, guardId: id, order });
  return null;
}

/** How far prisoners may be taken at once (28.12). */
const FREE_HEXES = 3;

/** The hexes prisoners taken in `hex` can be brought to at once: no enemy there nor his zone of control, and room in the camp (28.12, 28.14). */
function placesFor(d: Draft, captor: Side, hex: HexId): HexId[] {
  const { content } = d;
  const state = d.s as GameState;
  const zoc = zocMap(content, state, otherSide(captor));
  const enemies = new Set(Object.values(state.units).filter((u) => u.side !== captor).map((u) => u.hex));
  // Replacement points hold their hex as well (20.42).
  for (const h of pointHexes(content, state, otherSide(captor))) enemies.add(h);
  const seen = new Set([hex]);
  let edge = [hex];
  for (let i = 0; i < FREE_HEXES; i++) {
    const next: HexId[] = [];
    for (const h of edge)
      for (const n of neighbourIds(h)) {
        if (seen.has(n) || enemies.has(n) || zoc.has(n) || stepCost(content, "foot", h, n, state) === null) continue;
        seen.add(n);
        next.push(n);
      }
    edge = next;
  }
  return [...seen];
}

const heldAt = (d: Draft, captor: Side, hex: HexId) => d.s.prisoners.filter((p) => p.captor === captor && p.hex === hex).reduce((n, p) => n + p.points, 0);
const campAt = (d: Draft, captor: Side, hex: HexId) => d.s.prisoners.find((p) => p.captor === captor && p.hex === hex && p.guardId && d.s.units[p.guardId]?.hex === hex);

/** Prisoners taken by `captor` in `hex`, who may bring them up to three hexes away at once (28.12); a hex holds only so many (28.14). */
export function takePrisoners(d: Draft, captor: Side, hex: HexId, points: number) {
  const rules = d.content.rules.pows;
  if (points <= 0 || !rules) return;
  const near = placesFor(d, captor, hex);
  for (let left = points; left > 0; ) {
    const open = near.filter((h) => heldAt(d, captor, h) < rules.maxPerHex);
    if (open.length === 0) return hold(d, captor, hex, hex, left);
    // By itself: to a camp close by, which has its guards, or where they were taken.
    const best = open.find((h) => campAt(d, captor, h)) ?? open[0]!;
    const to = ask(d, captor, { ask: "place", what: "prisoners", from: hex, points: left, options: open, suggested: { ask: "place", to: best } }).to ?? best;
    const n = Math.min(left, rules.maxPerHex - heldAt(d, captor, to));
    hold(d, captor, hex, to, n);
    left -= n;
  }
}

/** Prisoners go into the camp in `hex`, or a new one there with a guard from the troops where they were taken. */
function hold(d: Draft, captor: Side, from: HexId, hex: HexId, points: number) {
  const camp = d.s.prisoners.find((p) => p.captor === captor && p.hex === hex && p.guardId && d.s.units[p.guardId]?.hex === hex);
  d.events.push({ type: "PrisonersTaken", captor, hex, points });
  if (camp) {
    camp.points += points;
    return;
  }
  const guard = guardUnit(d, captor, from);
  if (guard && hex !== from) guard.hex = guard.homeHex = hex;
  const group: Mut<PrisonerGroup> = { id: `pow${d.s.nextId++}`, captor, side: otherSide(captor), hex, points, guardId: guard?.id ?? null };
  d.s.prisoners.push(group);
  if (!guard) escape(d, group);
}

function escape(d: Draft, g: Mut<PrisonerGroup>) {
  d.events.push({ type: "PrisonersEscaped", side: g.side, hex: g.hex, points: g.points });
  g.captor = null;
  g.guardId = null;
}

/** Prisoners whose guards are gone escape (28.23). */
export function checkEscapes(d: Draft) {
  for (const g of d.s.prisoners) {
    if (g.captor === null) continue;
    const guard = g.guardId ? d.s.units[g.guardId] : undefined;
    if (!guard || guard.hex !== g.hex) escape(d, g);
  }
}

/** An enemy combat unit entering a hex of escapees takes them again (28.25). */
export function recapture(d: Draft, hex: HexId, by: Side) {
  for (const g of [...d.s.prisoners]) {
    if (g.captor !== null || g.hex !== hex || g.side === by) continue;
    d.s.prisoners = d.s.prisoners.filter((x) => x.id !== g.id);
    hold(d, by, hex, hex, g.points);
  }
}

/** Truck Convoy Movement Phase of `side`: its camps march if they can, its escapees head home. */
export function movePrisoners(d: Draft, side: Side) {
  const { content } = d;
  const rules = content.rules.pows;
  if (!rules) return;
  checkEscapes(d);
  const state = d.s as GameState;
  const zoc = zocMap(content, state, otherSide(side));
  const enemies = enemyCombatHexes(content, state, side);
  const friends = friendlyCombatHexes(content, state, side);
  // Any enemy counter bars the way, even one with no combat strength left, and so do replacements that can fight (20.42).
  for (const u of Object.values(state.units)) if (u.side !== side) enemies.add(u.hex);
  for (const h of pointHexes(content, state, otherSide(side))) enemies.add(h);
  const blocked = (h: HexId) => enemies.has(h) || (zoc.has(h) && !friends.has(h));
  const departure = content.scenario.prisonerDeparture?.[side] ?? [];
  for (const g of [...d.s.prisoners]) {
    if (g.captor === side) {
      const guard = d.s.units[g.guardId!]!;
      const guards = guardPoints(guard as Unit);
      const goals = g.order ? (g.order.to ? [g.order.to] : []) : departure;
      if (goals.length === 0 || guards < g.points * rules.marchGuardsPerPrisoner) continue;
      const far = (h: HexId) => Math.min(...goals.map((x) => distance(h, x)));
      // No more than so many to a hex, but at the departure point they leave at once (28.14, 28.16).
      const fits = (h: HexId) => departure.includes(h) || d.s.prisoners.reduce((n, x) => n + (x !== g && x.captor === side && x.hex === h ? x.points : 0), 0) + g.points <= rules.maxPerHex;
      const convoy = g.order?.convoyId ? d.s.logistics?.convoys.find((c) => c.id === g.order!.convoyId && c.side === side && c.hex === g.hex) : undefined;
      if (g.order?.convoyId && (!convoy || seats(content, convoy as Convoy) < g.points + guards)) continue;
      const load = content.rules.logistics?.loadCp ?? 0;
      // With men aboard trucks have the CPA of troop carriers, and getting on and off takes time.
      const drive = convoy ? Math.min(...TRUCK_TYPES.filter((t) => convoy.trucks[t] > 0).map((t) => content.rules.logistics!.trucks[t].cpa.infantry)) - convoy.cpSpent - 2 * load : 0;
      const spent = Math.max(0, unitCpa(content, guard as Unit) - guard.cpSpent);
      const reach = convoy ? convoyReach(content, state, convoy as Convoy, Math.max(0, drive)) : search(content, g.hex, { cls: "foot", budget: Math.min(rules.cpa, spent), blocked, stopsIn: () => false, ground: state });
      let to = g.hex;
      for (const h of reach.cost.keys()) if (fits(h) && far(h) < far(to)) to = h;
      const there = departure.includes(to);
      if (to === g.hex) continue;
      if (convoy) {
        convoy.cpSpent += load;
        driveConvoy(d, convoy, to, false);
        convoy.cpSpent += load;
        to = convoy.hex;
        if (to === g.hex) continue;
      } else guard.cpSpent += reach.cost.get(to)!;
      d.events.push({ type: "PrisonersMoved", captor: side, from: g.hex, to, points: g.points });
      g.hex = to;
      guard.hex = to;
      if (g.order?.to === to) g.order = { to: null };
      if (there && departure.includes(to)) {
        d.events.push({ type: "PrisonersDeparted", captor: side, hex: to, points: g.points });
        d.s.prisoners = d.s.prisoners.filter((x) => x.id !== g.id);
      }
    } else if (g.captor === null && g.side === side) {
      // Escapees: home if a friendly unit is close enough, otherwise walk towards the nearest one.
      // Enemies in between do not matter for that (28.24).
      const reach = search(content, g.hex, { cls: "foot", budget: rules.homeRange, blocked: () => false, stopsIn: () => false, ground: state });
      const own = Object.values(state.units).filter((u) => u.side === side && combatToe(content, u) > 0);
      if (own.some((u) => reach.cost.has(u.hex))) {
        d.events.push({ type: "EscapeesHome", side, hex: g.hex, points: g.points });
        const stagesPerTurn = content.rules.stagesPerTurn;
        const at = (state.clock.turn - 1) * stagesPerTurn + state.clock.stage - 1 + rules.returnStages;
        d.s.returning.push({ side, points: g.points, turn: Math.floor(at / stagesPerTurn) + 1, stage: (at % stagesPerTurn) + 1 });
        d.s.prisoners = d.s.prisoners.filter((x) => x.id !== g.id);
        continue;
      }
      const walk = search(content, g.hex, { cls: "foot", budget: rules.cpa, blocked, stopsIn: () => false, ground: state });
      let to = g.hex;
      const near = (h: HexId) => Math.min(Infinity, ...own.map((u) => distance(h, u.hex)));
      for (const h of walk.cost.keys()) if (near(h) < near(to)) to = h;
      // In a major city of their own they stop.
      if (!(mapIndex(content).hexes.get(g.hex)?.place?.majorCity && state.control[g.hex] === side)) g.hex = to;
      // Every Stage without water costs a tenth of them (28.24).
      const well = d.s.logistics ? wellAt(content, g.hex) : "unlimited";
      if (well === null || (well !== "unlimited" && d.s.logistics!.depleted.includes(g.hex))) {
        if (availableAt(content, state, side, g.hex, "water") <= 0) {
          const lost = Math.ceil(g.points / 10);
          g.points -= lost;
          d.events.push({ type: "EscapeesDied", side, hex: g.hex, points: lost });
          if (g.points <= 0) d.s.prisoners = d.s.prisoners.filter((x) => x.id !== g.id);
        }
      }
    }
  }
}

/** Escapees who got home come back as replacement points (28.24), in the first training hex without enemy units. */
export function returningPrisoners(d: Draft) {
  const rules = d.content.rules.pows;
  if (!rules) return;
  const { turn, stage } = d.s.clock;
  const due = d.s.returning.filter((r) => r.turn === turn && r.stage === stage);
  d.s.returning = d.s.returning.filter((r) => !(r.turn === turn && r.stage === stage));
  for (const r of due) {
    const area = d.content.scenario.trainingHexes?.[r.side] ?? d.content.scenario.supplySources[r.side].slice(0, 1);
    if (area.length === 0) continue;
    const hex = area.find((h) => !Object.values(d.s.units).some((u) => u.side !== r.side && u.hex === h));
    // Nowhere to go: they wait for the next Stage, like other replacements.
    if (!hex) {
      const next = stage < d.content.rules.stagesPerTurn ? { turn, stage: stage + 1 } : { turn: turn + 1, stage: 1 };
      d.s.returning.push({ ...r, ...next });
      continue;
    }
    const type = rules.returnType[r.side];
    const id = `rp${d.s.nextId++}`;
    for (const [i, to] of shareOut(d, r.side, hex, { type }, r.points).entries())
      d.s.replacements.push({ id: i === 0 ? id : `rp${d.s.nextId++}`, side: r.side, hex, type, toe: to.toe, unitId: to.unitId, trainingLeft: replacementTraining(d.content, type) });
    d.events.push({ type: "ReplacementsArrived", id, side: r.side, hex, elementType: type, toe: r.points });
  }
}
