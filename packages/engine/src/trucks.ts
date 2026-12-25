/**
 * First line trucks in the Logistics Game (8.96, 8.97, 53.11): in the
 * Reorganization Segment, before anything moves, Truck Points standing in a
 * hex with a unit may be attached to it, and a unit's own trucks may leave
 * it, for another unit in the hex or to drive as a convoy.
 *
 * Trucks do not leave a unit whose cohesion has fallen too low (53.23), and
 * those of a unit in contact or engaged pay for breaking off (8.64). They
 * take what they carry along: attached trucks their part of the convoy's
 * load, detached ones only what the unit has no room for any more.
 */
import type { GameContent, Side, Supplies, Trucks, TruckType } from "./content.js";
import { otherSide } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import { cargoTrucks, fuelCapacity, KINDS, loadFraction, NO_SUPPLIES, putInDump, totalTrucks, TRUCK_TYPES } from "./logistics.js";
import { zocMap } from "./movement.js";
import { inReorganization } from "./organization.js";
import type { Convoy, GameState, Unit } from "./state.js";
import { isCombatUnit } from "./units.js";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The cohesion at which a unit may no longer let its trucks go (53.23). */
export const KEEPS_TRUCKS_AT = -5;

/** CP trucks pay to get away from the unit: none, or what breaking off contact or an engagement costs (8.64). */
export function truckLeaveCost(content: GameContent, state: GameState, unit: Unit): number {
  if (unit.engaged) return content.rules.zoc.leaveEngagedCp;
  const alone = !Object.values(state.units).some((u) => u.id !== unit.id && u.side === unit.side && u.hex === unit.hex && isCombatUnit(content, u));
  return alone && zocMap(content, state, otherSide(unit.side)).has(unit.hex) ? content.rules.zoc.leaveContactCp : 0;
}

/** Why the trucks cannot go from one unit or convoy to the other, or null; `to` null: they form a convoy of their own. */
export function shiftTrucksError(content: GameContent, state: GameState, side: Side, fromId: string, toId: string | null, trucks: Trucks): string | null {
  const logi = state.logistics;
  if (!logi) return "Only in the Logistics Game";
  if (!inReorganization(state, side)) return "Trucks are attached and detached in your Reorganization Segment, before anything moves (8.97)";
  const at = (id: string): Unit | Convoy | undefined => state.units[id] ?? logi.convoys.find((c) => c.id === id);
  const from = at(fromId);
  const to = toId === null ? null : at(toId);
  if (!from || from.side !== side || to === undefined || (to && (to === from || to.side !== side))) return "Choose your own trucks";
  if (to && to.hex !== from.hex) return "The trucks have to be in the same hex";
  const units = [from, to].filter((x): x is Unit => !!x && "elements" in x);
  if (units.length === 0) return "Convoys share out their trucks when they drive";
  if (units.some((u) => u.raider || u.id.startsWith("guard-"))) return "That unit takes no trucks";
  if (TRUCK_TYPES.some((t) => !Number.isInteger(trucks[t]) || trucks[t] < 0 || trucks[t] > from.trucks[t]) || totalTrucks(trucks) <= 0) return "There are not that many trucks";
  if (from === units[0]) {
    if (units[0].cohesion <= KEEPS_TRUCKS_AT) return `${units[0].name} is too disorganized to let its trucks go (53.23)`;
    if (state.logistics?.convoys.some((c) => c.id === toId && c.cpSpent > 0)) return "That convoy is on its way already";
  }
  return null;
}

export function shiftTrucks(d: Draft, side: Side, fromId: string, toId: string | null, trucks: Trucks): string | null {
  const { content } = d;
  const err = shiftTrucksError(content, d.s as GameState, side, fromId, toId, trucks);
  if (err) return err;
  const logi = d.s.logistics!;
  const a = d.s.units[fromId];
  const b = toId === null ? undefined : d.s.units[toId];
  const load = { ...NO_SUPPLIES } as Mut<Supplies>;
  const move = (x: { trucks: Mut<Trucks> }, by: 1 | -1) => {
    for (const t of TRUCK_TYPES as readonly TruckType[]) x.trucks[t] += by * trucks[t];
  };
  let cost = 0;
  const { hex } = a ?? logi.convoys.find((c) => c.id === fromId)!;
  if (a) {
    cost = truckLeaveCost(content, d.s as GameState, a as Unit);
    move(a, -1);
    if (a.log) {
      const used = loadFraction(content, cargoTrucks(content, a as Unit), a.log.cargo);
      if (used > 1 + 1e-9)
        for (const k of KINDS) {
          const keep = Math.floor((a.log.cargo[k] / used) * 100) / 100;
          load[k] = r2(a.log.cargo[k] - keep);
          a.log.cargo[k] = keep;
        }
      // What was in their tanks and finds no room in the unit's goes along too.
      const over = r2(a.log.fuel - fuelCapacity(content, a as Unit));
      if (over > 0) {
        a.log.fuel = r2(a.log.fuel - over);
        load.fuel = r2(load.fuel + over);
      }
    }
  } else {
    const c = logi.convoys.find((x) => x.id === fromId)!;
    const share = totalTrucks(trucks) / totalTrucks(c.trucks);
    for (const k of KINDS) {
      load[k] = r2(c.cargo[k] * share);
      c.cargo[k] = r2(c.cargo[k] - load[k]);
    }
    move(c, -1);
    // Shared by count, the trucks left behind may be smaller ones: what they have no room for goes along too.
    if (totalTrucks(c.trucks) > 0) {
      const used = loadFraction(content, c.trucks, c.cargo);
      if (used > 1 + 1e-9)
        for (const k of KINDS) {
          const keep = Math.floor((c.cargo[k] / used) * 100) / 100;
          load[k] = r2(load[k] + c.cargo[k] - keep);
          c.cargo[k] = keep;
        }
    }
    logi.convoys = logi.convoys.filter((x) => totalTrucks(x.trucks) > 0);
  }
  // What the trucks have no room for stays in the hex.
  const take = (carriers: Trucks, cargo: Mut<Supplies>) => {
    const sum = { ...NO_SUPPLIES } as Mut<Supplies>;
    for (const k of KINDS) sum[k] = cargo[k] + load[k];
    const used = Math.max(1, loadFraction(content, carriers, sum));
    const left = { ...NO_SUPPLIES } as Mut<Supplies>;
    for (const k of KINDS) {
      cargo[k] = used > 1 ? (Number.isFinite(used) ? Math.floor((sum[k] / used) * 100) / 100 : 0) : r2(sum[k]);
      left[k] = r2(sum[k] - cargo[k]);
    }
    if (KINDS.some((k) => left[k] > 0)) putInDump(d, side, hex, left, true);
  };
  if (b) {
    move(b, 1);
    // The trucks bring what they had to spend to get away (8.64).
    b.cpSpent = Math.max(b.cpSpent, cost);
    if (b.log) take(cargoTrucks(content, b as Unit), b.log.cargo);
  } else {
    let c = toId === null ? undefined : logi.convoys.find((x) => x.id === toId);
    if (!c) logi.convoys.push((c = { id: `cv${d.s.nextId++}`, side, hex, trucks: { light: 0, medium: 0, heavy: 0 }, cargo: { ...NO_SUPPLIES }, cpSpent: 0 }));
    move(c, 1);
    c.cpSpent = Math.max(c.cpSpent, cost);
    take(c.trucks, c.cargo);
  }
  d.events.push({ type: "TrucksShifted", side, hex, trucks: { ...trucks }, from: a ? fromId : null, to: b ? toId : null });
  return null;
}
