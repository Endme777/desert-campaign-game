/**
 * Training (17.3), replacement points on the schedule (20.2, 20.43) and
 * mandatory withdrawals (20.8).
 *
 * - A unit with an untrained morale that spends a whole Operations Stage in
 *   a training area without spending CP, with a trained instruction
 *   battalion of the right kind beside it, counts one Stage of training;
 *   every few Stages its morale rises a point, up to its trained rating.
 *   Spending CP interrupts it.
 * - Scheduled replacement points arrive in their hexes, are assigned to the
 *   nearest unit with room, and train in a training area before they move.
 * - Units due for withdrawal leave from their withdrawal hexes; a unit that
 *   is not there in time, or is too weak, is eliminated instead. Transport
 *   the schedule names goes with them (4.43a).
 */
import type { HexId } from "./hex.js";
import { hexDistance } from "./hex.js";
import type { GameContent, Side, Supplies, Withdrawal } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { GameState, Member, Unit } from "./state.js";
import { combatToe, elementType, totalToe } from "./units.js";
import { inHomePort } from "./commandos.js";
import { refillCost, returnTrucks, shareOut } from "./repair.js";
import { freePoints, pool, setPool } from "./depots.js";
import { cargoTrucks, KINDS, loadFraction, NO_SUPPLIES, putInDump, totalTrucks, TRUCK_TYPES } from "./logistics.js";
import { ask } from "./questions.js";
import { callOut, memberUnit } from "./organization.js";

type MUnit = Mut<Unit>;

function mainKind(content: GameContent, u: Unit): string {
  const toe = new Map<string, number>();
  for (const e of u.elements) {
    const k = elementType(content, e).kind;
    toe.set(k, (toe.get(k) ?? 0) + e.toe);
  }
  let best = "hq";
  let n = -1;
  for (const [k, v] of toe) if (k !== "hq" && v > n) [best, n] = [k, v];
  return best;
}

const INFANTRY = new Set(["infantry", "machinegun", "engineer"]);

function hasTanks(content: GameContent, u: Unit): boolean {
  return u.elements.some((e) => e.toe > 0 && elementType(content, e).kind === "tank");
}

/** End of an Operations Stage: count training for units and replacement points. Returns the units that trained or taught; they get no rest from it (6.24). */
export function trainingStep(d: Draft): ReadonlySet<string> {
  const busy = new Set<string>();
  const { content } = d;
  const rules = content.rules.training;
  if (!rules) return busy;
  const state = d.s as GameState;
  for (const u of Object.values(d.s.units) as MUnit[]) {
    if (u.morale >= u.trainedMorale) continue;
    if (u.cpSpent > 0) {
      u.trainingStages = 0; // interrupted (17.33)
      continue;
    }
    const area = content.scenario.trainingHexes?.[u.side] ?? [];
    if (!area.includes(u.hex)) continue;
    const tanks = hasTanks(content, u as Unit);
    // A trained battalion of the right kind, at enough strength, must be with it (17.35).
    const instructor = Object.values(state.units).find(
      (o) =>
        o.id !== u.id &&
        o.side === u.side &&
        o.hex === u.hex &&
        o.morale >= o.trainedMorale &&
        combatToe(content, o) > 0 &&
        totalToe(o) >= o.startToe * rules.instructorMinShare &&
        (tanks ? mainKind(content, o) === "tank" : INFANTRY.has(mainKind(content, o))),
    );
    if (!instructor) continue;
    busy.add(u.id).add(instructor.id);
    u.trainingStages += 1;
    if (u.trainingStages >= rules.stagesPerMoralePoint) {
      u.trainingStages = 0;
      u.morale = Math.min(u.trainedMorale, u.morale + 1);
      d.events.push({ type: "Trained", unitId: u.id, morale: u.morale });
      if (u.trainsInto && u.morale >= u.trainedMorale) {
        const { type, max } = u.trainsInto;
        u.elements = u.elements.map((e) => ({ ...e, type, max }));
        u.startToe = u.elements.reduce((n, e) => n + (e.addOn ? 0 : e.max), 0);
        delete u.trainsInto;
      }
    }
  }
  for (const r of d.s.replacements) {
    if (r.trainingLeft <= 0) continue;
    const area = content.scenario.trainingHexes?.[r.side] ?? [];
    if (area.includes(r.hex)) r.trainingLeft -= 1;
  }
  // Men for the commandos train with them in the home port (27.76, 27.89).
  for (const r of d.s.replacements) {
    const u = r.unitId && r.trainingLeft <= 0 ? d.s.units[r.unitId] : undefined;
    if (u && u.hex === r.hex && !u.raider && inHomePort(content, r.hex) && u.elements.some((e) => refillCost(content, u as Unit, r, e.type)?.drill)) r.drill = (r.drill ?? 0) + 1;
  }
  return busy;
}

/** Training needed by replacement points of this type before they may move (20.43). */
export function replacementTraining(content: GameContent, type: string): number {
  const kind = content.elementTypes[type]?.kind;
  return kind ? (content.rules.training?.replacementStages[kind] ?? 0) : 0;
}

/** Naval Convoy Arrival Phase: scheduled replacement points appear. */
export function replacementArrivals(d: Draft) {
  const { turn, stage } = d.s.clock;
  const state = d.s as GameState;
  for (const a of d.content.scenario.replacementArrivals ?? []) {
    if (a.turn !== turn || a.stage !== stage) continue;
    const free = (h: HexId) => !Object.values(state.units).some((u) => u.side !== a.side && u.hex === h);
    const hex = a.hexes.find(free);
    if (!hex) continue;
    const id = `rp${d.s.nextId++}`;
    // Assigned on arrival (20.41).
    for (const [i, to] of shareOut(d, a.side, hex, a, a.toe).entries())
      d.s.replacements.push({ id: i === 0 ? id : `rp${d.s.nextId++}`, side: a.side, hex, type: a.type, toe: to.toe, unitId: to.unitId, trainingLeft: replacementTraining(d.content, a.type) });
    d.events.push({ type: "ReplacementsArrived", id, side: a.side, hex, elementType: a.type, toe: a.toe });
  }
}

/** Of the same size and with the same main weapon: one may take the other's place on the way home (20.85). */
function alike(content: GameContent, a: Unit, b: Unit): boolean {
  return a.size === b.size && a.formation === b.formation && mainKind(content, a) === mainKind(content, b);
}

type AnyOf = NonNullable<Withdrawal["any"]>;

/** Whether the unit is of the kind a withdrawal by type asks for (20.81). */
export function isAnyWithdrawal(content: GameContent, any: AnyOf, u: Unit): boolean {
  return (!any.formation || u.formation === any.formation) && (!any.size || u.size === any.size) && (!any.kind || mainKind(content, u) === any.kind);
}

/** Units that have to leave the theatre within so many Stages, or may be picked for it, and what keeps them from leaving as they are (20.8). */
export interface ComingWithdrawal {
  readonly turn: number;
  readonly stage: number;
  /** Those the schedule names that are in play: the counter they stand in, whether it is in a hex to leave from and strong enough. */
  readonly units: readonly { readonly id: string; readonly name: string; readonly inId: string; readonly hex: HexId; readonly there: boolean; readonly strong: boolean }[];
  readonly any?: AnyOf;
}

export function comingWithdrawals(content: GameContent, state: GameState, side: Side, stages: number): ComingWithdrawal[] {
  const n = (t: number, s: number) => t * 3 + s;
  const now = n(state.clock.turn, state.clock.stage);
  const hexes = content.scenario.withdrawalHexes?.[side] ?? [];
  const share = content.rules.training?.withdrawalMinShare ?? 0;
  const out: ComingWithdrawal[] = [];
  for (const w of content.scenario.withdrawals ?? []) {
    const at = n(w.turn, w.stage);
    if (w.side !== side || at <= now || at > now + stages) continue;
    const units = (w.units ?? []).flatMap((id) => {
      const u = state.units[id];
      if (u) return [{ id, name: u.name, inId: id, hex: u.hex, there: hexes.includes(u.hex), strong: !u.cadre && totalToe(u) >= u.startToe * share }];
      const p = Object.values(state.units).find((x) => x.members.some((m) => m.id === id));
      if (!p || p.side !== side) return [];
      const m = memberUnit(p, p.members.find((x) => x.id === id)!);
      return [{ id, name: m.name, inId: p.id, hex: p.hex, there: hexes.includes(p.hex), strong: totalToe(m) >= m.startToe * share }];
    });
    if (units.length > 0 || w.any) out.push({ turn: w.turn, stage: w.stage, units, ...(w.any ? { any: w.any } : {}) });
  }
  return out.sort((a, b) => n(a.turn, a.stage) - n(b.turn, b.stage));
}

/** Withdrawals due this Stage (20.8). */
export function withdrawals(d: Draft) {
  const { content } = d;
  const rules = content.rules.training;
  const { turn, stage } = d.s.clock;
  for (const w of content.scenario.withdrawals ?? []) {
    if (w.turn !== turn || w.stage !== stage) continue;
    const hexes = content.scenario.withdrawalHexes?.[w.side] ?? [];
    const share = rules?.withdrawalMinShare ?? 0;
    // A headquarters that lost its troops is no longer the formation that was to go home.
    const strong = (u: Unit) => !u.cadre && totalToe(u) >= u.startToe * share;
    const ready = (u: Unit) => hexes.includes(u.hex) && strong(u);
    const chosen: MUnit[] = [];
    let anyStrength = false;
    const own = () => (Object.values(d.s.units) as MUnit[]).filter((u) => u.side === w.side && !u.raider);
    const leaver = (u: Unit, able: boolean) => ({ id: u.id, name: u.name, hex: u.hex, toe: totalToe(u), max: u.startToe, able });
    for (const id of w.units ?? []) {
      const u = callOut(d, id);
      if (!u || u.side !== w.side) continue;
      // One of the same kind that can leave may go in its place (20.85).
      const others = ready(u as Unit) ? [] : own().filter((o) => !w.units!.includes(o.id) && !chosen.includes(o) && ready(o as Unit) && alike(content, u as Unit, o as Unit));
      const pick =
        others.length > 0
          ? ask(d, w.side, { ask: "withdraw", what: "units", count: 1, instead: u.name, options: [leaver(u as Unit, false), ...others.map((o) => leaver(o as Unit, true))], suggested: { ask: "withdraw", ids: [u.id] } }).ids[0]!
          : u.id;
      chosen.push(d.s.units[pick]!);
    }
    if (w.any) {
      const { count, prefer = [] } = w.any;
      // Those attached to a unit that leaves are on their own again and may be among them.
      for (const u of [...chosen])
        for (const m of [...u.members]) if (isAnyWithdrawal(content, w.any, memberUnit(u as Unit, m as Member) as Unit)) callOut(d, m.id);
      // The units that can leave cleanly first, then the strongest (20.82).
      const pool = own()
        .filter((u) => !chosen.includes(u) && isAnyWithdrawal(content, w.any!, u as Unit))
        .sort(
          (a, b) =>
            Number(ready(b as Unit)) - Number(ready(a as Unit)) ||
            Number(prefer.includes(b.id)) - Number(prefer.includes(a.id)) ||
            totalToe(b as Unit) - totalToe(a as Unit) ||
            a.id.localeCompare(b.id),
        );
      // With none of its kind at that strength, the strongest will do (20.82).
      anyStrength = !pool.some((u) => strong(u as Unit));
      const best = pool.slice(0, count).map((u) => u.id);
      const fit = anyStrength ? pool.slice(0, count) : pool.filter((u) => strong(u as Unit));
      const options = fit.length < count ? pool : fit;
      const able = (u: Unit) => hexes.includes(u.hex) && !u.cadre && (anyStrength || strong(u));
      const ids =
        options.length > count
          ? ask(d, w.side, { ask: "withdraw", what: "units", count, options: options.map((u) => leaver(u as Unit, able(u as Unit))), suggested: { ask: "withdraw", ids: best } }).ids
          : best;
      chosen.push(...ids.map((id) => d.s.units[id]!));
    }
    const leaving: MUnit[] = [];
    for (const u of chosen) {
      const eliminated = !(ready(u as Unit) || (anyStrength && !u.cadre && hexes.includes(u.hex)));
      d.events.push({ type: "Withdrawn", unitId: u.id, name: u.name, side: u.side, eliminated });
      if (eliminated) d.s.totals[u.side].unitsLost += 1;
      delete d.s.units[u.id];
      if (!eliminated) leaving.push(u);
    }
    if (w.transport && leaving.length > 0) takeAlong(d, w, w.transport, leaving, hexes);
  }
}

const load = (c: { readonly cargo: { readonly ammo: number; readonly fuel: number; readonly stores: number; readonly water: number } }) => c.cargo.ammo + c.cargo.fuel + c.cargo.stores + c.cargo.water;

/** Truck value of the kinds of trucks (4.43a). */
const VALUE = { light: 0.5, medium: 1, heavy: 2 } as const;

/**
 * Withdrawn units take the transport the schedule asks for: their own trucks, then those of convoys and other units
 * where they leave from. What they have beyond that stays behind. In the Land Game it is motorization points.
 */
function takeAlong(d: Draft, w: { readonly turn: number; readonly stage: number; readonly side: Side }, ask: { readonly value: number; readonly points: number }, leaving: readonly MUnit[], hexes: readonly HexId[]) {
  const gone = { light: 0, medium: 0, heavy: 0 };
  let short = 0;
  if (!d.s.logistics) {
    const own = leaving.reduce((n, u) => n + u.trucks.medium + u.trucks.heavy, 0);
    const more = Math.min(ask.points - own, freePoints(d.content, d.s as GameState, w.side));
    // Points they do not need go back to the others.
    setPool(d, w.side, pool(d.content, d.s as GameState, w.side) - more);
    gone.medium = own + more;
    short = ask.points - gone.medium;
  } else {
    const value = () => TRUCK_TYPES.reduce((n, t) => n + gone[t] * VALUE[t], 0);
    for (const u of leaving) for (const t of TRUCK_TYPES) gone[t] += u.trucks[t];
    for (const t of ["heavy", "medium", "light"] as const) {
      const spare = Math.min(gone[t], Math.floor(Math.max(0, value() - ask.value) / VALUE[t]));
      gone[t] -= spare;
      returnTrucks(d, w.side, leaving[0]!.hex, t, spare);
    }
    const near = hexes.length > 0 ? hexes : leaving.map((u) => u.hex);
    const others = [
      ...d.s.logistics.convoys.filter((c) => c.side === w.side && near.includes(c.hex)).sort((a, b) => load(a) - load(b)),
      ...Object.values(d.s.units).filter((u) => u.side === w.side && near.includes(u.hex)),
    ];
    for (const from of others) {
      let took = 0;
      for (const t of ["medium", "light", "heavy"] as const) {
        const n = Math.min(from.trucks[t], Math.ceil(Math.max(0, ask.value - value()) / VALUE[t]));
        from.trucks[t] -= n;
        gone[t] += n;
        took += n;
      }
      // What the trucks left behind have no room for is unloaded in the hex.
      const cargo = "cargo" in from ? from.cargo : from.log?.cargo;
      if (took === 0 || !cargo) continue;
      const carriers = "cargo" in from ? from.trucks : cargoTrucks(d.content, from as Unit);
      const used = totalTrucks(carriers) > 0 ? loadFraction(d.content, carriers, cargo) : Infinity;
      if (used <= 1 + 1e-9) continue;
      const left = { ...NO_SUPPLIES } as Mut<Supplies>;
      for (const k of KINDS) {
        const keep = Number.isFinite(used) ? Math.floor((cargo[k] / used) * 100) / 100 : 0;
        left[k] = Math.round((cargo[k] - keep) * 100) / 100;
        cargo[k] = keep;
      }
      putInDump(d, w.side, from.hex, left, true);
    }
    d.s.logistics.convoys = d.s.logistics.convoys.filter((c) => c.trucks.light + c.trucks.medium + c.trucks.heavy > 0);
    short = Math.max(0, ask.value - value());
  }
  d.s.takenAlong = { ...d.s.takenAlong, [`${w.turn}/${w.stage}`]: gone };
  d.events.push({ type: "TransportLeft", side: w.side, trucks: gone, short });
}

export type { Side };
