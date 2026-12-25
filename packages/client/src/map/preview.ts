/** What a move or an attack is likely to bring, shown before it is ordered. `state` must be the player's own view (viewFor). */
import type { AssaultForecast, BreakdownForecast, GameContent, GameState, HexId, Side, Unit } from "@desert/engine";
import { reportOf, assaultForecast, assaultPoints, bareHeadquarters, breakdownForecast, defendersAt, fortLevel, mapIndex, otherSide, previewDifferential, unitCpa, validateOrders } from "@desert/engine";

export interface MovePreview {
  readonly unit: Unit;
  readonly hex: HexId;
  readonly cost: number;
  readonly cpAfter: number;
  readonly cpa: number;
  readonly cohesionLoss: number;
  readonly breakdown: BreakdownForecast | null;
}

export function previewMove(content: GameContent, state: GameState, unit: Unit, path: readonly HexId[], cost: number): MovePreview {
  const cpa = unitCpa(content, unit);
  const over = (cp: number) => Math.max(0, cp - cpa);
  return {
    unit,
    hex: path[path.length - 1]!,
    cost,
    cpAfter: unit.cpSpent + cost,
    cpa,
    cohesionLoss: over(unit.cpSpent + cost) - over(unit.cpSpent),
    breakdown: breakdownForecast(content, state, unit, path, cost),
  };
}

export interface AttackPreview {
  readonly hex: HexId;
  readonly attackers: readonly Unit[];
  readonly probe: boolean;
  /** Close assault points of the attackers. */
  readonly attack: number;
  readonly defenders: number;
  /** Defenders no patrol has reported on: with any, the odds stay unknown. */
  readonly unreported: number;
  /** Game-Turns since the oldest of the reports. */
  readonly reportAge: number;
  readonly terrain: string;
  readonly fort: number;
  readonly differential: number | null;
  readonly forecast: AssaultForecast | null;
}

/**
 * An assault on `hex` by the units ordered to it, or, with none ordered yet,
 * by every unit next to it that could assault and is not `busy` elsewhere.
 */
export function previewAttack(
  content: GameContent,
  state: GameState,
  side: Side,
  hex: HexId,
  order: { readonly assault: readonly string[]; readonly probe: boolean; readonly antiArmor?: readonly string[] } | undefined,
  busy: ReadonlySet<string>,
): AttackPreview | null {
  const defenders = defendersAt(content, state, hex, otherSide(side));
  if (defenders.length === 0) return null;
  const ordered = (order?.assault ?? []).map((id) => state.units[id]).filter((u): u is Unit => !!u);
  const can = (u: Unit) => !validateOrders(content, state, { side, assaults: [{ target: hex, units: [u.id] }], barrages: [] });
  const attackers = ordered.length > 0 ? ordered : Object.values(state.units).filter((u) => u.side === side && !busy.has(u.id) && can(u));
  const probe = ordered.length > 0 && order!.probe;
  // A headquarters without troops is plain to see; nobody has to report on it.
  const reports = defenders.filter((u) => !bareHeadquarters(content, u)).map((u) => reportOf(state, side, u)).map((r) => (r?.partial ? undefined : r));
  const unreported = reports.filter((r) => !r).length;
  const differential = attackers.length > 0 && unreported === 0 ? previewDifferential(content, state, attackers, hex, probe, ordered.length > 0 ? order!.antiArmor : undefined) : null;
  return {
    hex,
    attackers,
    probe,
    attack: assaultPoints(content, state, attackers, hex, false, ordered.length > 0 ? order!.antiArmor : undefined),
    defenders: defenders.length,
    unreported,
    reportAge: Math.max(0, ...reports.map((r) => (r ? state.clock.turn - r.turn : 0))),
    terrain: mapIndex(content).hexes.get(hex)?.terrain.name ?? "",
    fort: fortLevel(content, state, hex),
    differential,
    forecast: differential === null ? null : assaultForecast(content, differential),
  };
}
