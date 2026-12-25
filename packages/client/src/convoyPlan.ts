/**
 * The sums behind the Naval Convoy window: what each open port can take, what the army has and needs, and how a
 * number of tons turns into points of ammunition, fuel and stores. Works from the player's own view of the game.
 */
import type { GameContent, GameState, HexId, LaneSetup, Side, Supplies } from "@desert/engine";
import { ammoFor, fuelFor, fuelRate, hexDistance, isCombatUnit, portWeek, storesNeed, tonsOf, unitCpa } from "@desert/engine";

export const CARGO = ["ammo", "fuel", "stores"] as const;
export type CargoKind = (typeof CARGO)[number];
/** Shares of the tons, by kind. */
export type Mix = Readonly<Record<CargoKind, number>>;
/** Cargo by lane. */
export type ConvoyPlan = Readonly<Record<number, Supplies>>;

export const NO_CARGO: Supplies = { ammo: 0, fuel: 0, stores: 0, water: 0 };

/** Mixes the player can pick besides the suggested one. */
export const MIXES: readonly { readonly id: string; readonly label: string; readonly mix: Mix }[] = [
  { id: "ammo", label: "More ammunition", mix: { ammo: 0.45, fuel: 0.2, stores: 0.35 } },
  { id: "fuel", label: "More fuel", mix: { ammo: 0.15, fuel: 0.5, stores: 0.35 } },
  { id: "stores", label: "More stores", mix: { ammo: 0.1, fuel: 0.2, stores: 0.7 } },
];

/** Whole points of each kind for a number of tons; never more than the tons. */
export function load(content: GameContent, tons: number, mix: Mix): Supplies {
  const t = content.rules.logistics!.tons;
  const points = (k: CargoKind) => Math.max(0, Math.floor((tons * mix[k]) / t[k] + 1e-9));
  return { ammo: points("ammo"), fuel: points("fuel"), stores: points("stores"), water: 0 };
}

/** The shares a cargo is made of now, or `fallback` for an empty ship. */
export function mixOf(content: GameContent, cargo: Supplies, fallback: Mix): Mix {
  const total = tonsOf(content, cargo);
  if (total <= 0) return fallback;
  const t = content.rules.logistics!.tons;
  return { ammo: (cargo.ammo * t.ammo) / total, fuel: (cargo.fuel * t.fuel) / total, stores: (cargo.stores * t.stores) / total };
}

export const planTons = (content: GameContent, plan: ConvoyPlan) => Object.values(plan).reduce((n, c) => n + tonsOf(content, c), 0);

/** The same tons to the same ports, with another mix of supplies. */
export function remix(content: GameContent, tons: Readonly<Record<number, number>>, mix: Mix): ConvoyPlan {
  return Object.fromEntries(Object.entries(tons).map(([lane, n]) => [lane, load(content, n, mix)]));
}

export interface PortFacts {
  readonly lane: LaneSetup;
  /** Name of a base off the map, whose own trucks and ships carry supplies on; null for a port on the map. */
  readonly rear: string | null;
  readonly held: boolean;
  /** Tons it unloads in a Stage and in a Game-Turn, those queued before these ships, and the room left for them. */
  readonly stage: number;
  readonly week: number;
  readonly waiting: number;
  readonly room: number;
  /** Hexes to the nearest enemy fighting unit the player knows of; null off the map or when none is known. */
  readonly front: number | null;
}

/** The open lanes' ports for a Game-Turn, those nearest the enemy first, bases off the map last. */
export function portFacts(content: GameContent, view: GameState, side: Side, lanes: readonly number[], turn: number): PortFacts[] {
  const setup = content.scenario.logistics;
  const foes = Object.values(view.units).filter((u) => u.side !== side && isCombatUnit(content, u)).map((u) => u.hex);
  const out = (setup?.lanes ?? []).filter((l) => lanes.includes(l.id)).map((lane): PortFacts => {
    const station = setup?.rear?.stations.find((s) => s.id === lane.port);
    return {
      lane,
      rear: station?.name ?? null,
      ...portWeek(content, view, side, lane.port, turn),
      front: station || foes.length === 0 ? null : Math.min(...foes.map((h: HexId) => hexDistance(lane.port, h))),
    };
  });
  return out.sort((a, b) => Number(!!a.rear) - Number(!!b.rear) || (a.front ?? 0) - (b.front ?? 0) || a.lane.id - b.lane.id);
}

export interface ArmyNeeds {
  /** In the side's dumps on the map. */
  readonly stock: Supplies;
  /** Stores for every unit for one Game-Turn; ammunition for every unit to assault once; fuel for every unit to spend its allowance once. */
  readonly need: Supplies;
}

/** The scale of the army's appetite, to judge a cargo by. */
export function armyNeeds(content: GameContent, view: GameState, side: Side): ArmyNeeds {
  type Sum = { -readonly [K in keyof Supplies]: number };
  const stock: Sum = { ...NO_CARGO };
  const need: Sum = { ...NO_CARGO };
  for (const d of view.logistics?.dumps ?? []) if (d.side === side && !d.dummy) for (const k of CARGO) stock[k] += d[k];
  for (const u of Object.values(view.units)) {
    if (u.side !== side) continue;
    need.stores += storesNeed(content, u);
    need.ammo += ammoFor(content, u, "assault");
    need.fuel += fuelFor(content, fuelRate(content, u), 0, unitCpa(content, u));
  }
  return { stock, need };
}
