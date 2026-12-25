/**
 * The Air Game over the simple supply units of the Land Game (47).
 *
 * - Squadrons draw on supply units and depots within a truck's reach, and
 *   on the great bases of their side without limit. They need no water or
 *   stores: a squadron is refueled and rearmed whole, for a few points.
 * - Depots are large stocks only the air force may use. They ride on more
 *   motorization points, and are supply units like any other once little
 *   fuel is left in them.
 * - Supply units fly with transport planes, many of them together.
 */
import type { GameContent, Side } from "./content.js";
import type { Draft } from "./draft.js";
import type { HexId } from "./hex.js";
import { isMapHex } from "./hex.js";
import type { AirMission, GameState, PortState, Squadron, SupplyUnit } from "./state.js";
import { setPool, pool, truckCost } from "./depots.js";
import { afterUse, rank, traceArea } from "./supply.js";

/** Is the Air Game played with the simple supply rules? */
export const simpleAir = (state: { readonly air?: unknown; readonly logistics?: unknown }): boolean => !!state.air && !state.logistics;

/** Levels the ports have lost, in whichever part of the game keeps them. */
export const portStates = (state: GameState): Readonly<Record<string, PortState>> | undefined => state.logistics?.ports ?? state.air?.ports;

/** The state of one port, to be changed. */
export function portToChange(d: Draft, port: string) {
  const ports = d.s.logistics ? (d.s.logistics.ports ??= {}) : (d.s.air!.ports ??= {});
  return (ports[port] ??= { blocked: 0, used: 0 });
}

/** What the ground units at a base may draw on: "unlimited", or supply units within reach, depots first (47.11-47.14). */
export function baseSupplies(content: GameContent, state: GameState, side: Side, hex: HexId): "unlimited" | SupplyUnit[] {
  if (!isMapHex(hex) || state.air!.facilities.some((f) => f.hex === hex && f.supplied)) return "unlimited";
  const { cost } = traceArea(content, state, side, hex, content.rules.supply.airGame!.range, "vehicle");
  if (content.scenario.logistics?.unlimited?.[side]?.some((h) => cost.has(h))) return "unlimited";
  return Object.values(state.supply)
    .filter((s) => s.side === side && !s.dummy && cost.has(s.hex))
    .sort((a, b) => rank(a) - rank(b) || Number(!a.depot) - Number(!b.depot) || cost.get(a.hex)! - cost.get(b.hex)! || a.id.localeCompare(b.id));
}

export function baseHas(content: GameContent, state: GameState, side: Side, hex: HexId, kind: "ammo" | "fuel", amount: number): boolean {
  if (amount <= 0) return true;
  const from = baseSupplies(content, state, side, hex);
  return from === "unlimited" || from.reduce((n, s) => n + s[kind], 0) >= amount - 1e-9;
}

export function baseTake(d: Draft, side: Side, hex: HexId, kind: "ammo" | "fuel", amount: number) {
  const from = baseSupplies(d.content, d.s as GameState, side, hex);
  if (from === "unlimited") return;
  let left = amount;
  for (const s of from) {
    if (left <= 0) return;
    const m = d.s.supply[s.id]!;
    const n = Math.min(left, m[kind]);
    m[kind] -= n;
    left -= n;
    afterUse(d, m);
  }
}

/** Points to refuel and rearm a squadron whole (47.22, 47.23). */
export function refitCost(content: GameContent, sq: Squadron, fighters: boolean): { readonly fuel: number; readonly ammo: number } {
  const r = content.rules.supply.airGame!;
  return fighters ? { fuel: r.refuel.fighters, ammo: 0 } : { fuel: r.refuel.others[sq.side], ammo: r.rearm };
}

/** Planes needed to fly a supply unit (47.35), or null when it cannot fly. */
export function planesToCarry(content: GameContent, s: SupplyUnit): number | null {
  const r = content.rules.supply.airGame!.airlift;
  if (s.depot) return null;
  if (s.dummy) return r.dummy;
  const own = r[s.side];
  return s.ammo <= own.light.ammo && s.fuel <= own.light.fuel ? own.light.planes : own.full;
}

/** Why the transports cannot carry this supply unit, or null; `missions` are all that are being assigned. */
export function flySupplyError(content: GameContent, state: GameState, side: Side, m: Omit<AirMission, "side">, missions: readonly Omit<AirMission, "side">[], room: boolean): string | null {
  const s = state.supply[m.supplyId!];
  const base = (id: string) => state.air!.squadrons.find((q) => q.id === id)?.hex;
  if (!simpleAir(state)) return "Only with the simple supply rules (47.35)";
  if (!s || s.side !== side || s.hex !== base(m.squadronId)) return "The supply unit must be at the transports' base (42.32)";
  if (m.kind !== "transport") return "Supply units are not dropped (47.35)";
  const need = planesToCarry(content, s);
  if (need === null) return "A depot is too heavy to fly (47.35)";
  const together = missions.filter((x) => x.supplyId === s.id);
  if (together.some((x) => x.target !== m.target)) return "It flies to one place";
  if (!room) return "No room for more supply units there";
  const planes = together.reduce((n, x) => n + x.planes, 0);
  return planes < need ? `It takes ${need} transport planes to fly it, from one base (47.35)` : null;
}

/** Motorization points that brought supply units to a hex and still stand there (47.51). */
export function pointsAt(state: GameState, side: Side, hex: HexId): number {
  return Object.values(state.supply).reduce((n, s) => n + (s.side === side && s.hex === hex ? (s.parked ?? 0) : 0), 0);
}

/** Bombs and guns destroy up to `n` of them. Returns how many. */
export function losePoints(d: Draft, side: Side, hex: HexId, n: number): number {
  let left = Math.min(n, pool(d.content, d.s as GameState, side));
  const start = left;
  for (const s of Object.values(d.s.supply)) {
    if (s.side !== side || s.hex !== hex || !s.parked || left <= 0) continue;
    const gone = Math.min(left, s.parked);
    s.parked -= gone;
    left -= gone;
    if (s.parked <= 0) delete s.parked;
  }
  setPool(d, side, pool(d.content, d.s as GameState, side) - (start - left));
  return start - left;
}

/** The start of a Stage: the trucks of supply units moved in the last one stay beside them until they are wanted. */
export function parkTrucks(d: Draft) {
  for (const s of Object.values(d.s.supply)) {
    delete s.parked;
    if (s.moved) s.parked = truckCost(d.content, s);
  }
}

/** Bombs on the supply units of a hex: a percentage of what each holds, and dummies are found out. */
export function hitSupplyUnits(d: Draft, side: Side, hex: HexId, percent: number) {
  for (const s of Object.values(d.s.supply)) {
    if (s.side !== side || s.hex !== hex) continue;
    if (s.dummy) {
      delete d.s.supply[s.id];
      continue;
    }
    for (const k of ["ammo", "fuel"] as const) s[k] = Math.max(0, Math.round(s[k] * (100 - percent)) / 100);
    afterUse(d, s);
  }
}
