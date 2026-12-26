/** What needs the player's attention now, worst first, each with the units or places to jump to. */
import type { GameContent, GameState, HexId, Side, Unit } from "@desert/engine";
import { availableAt, combatToe, comingWithdrawals, headquartersInDanger, hexDistance, isAnyWithdrawal, isCombatUnit, isMapHex, mustUnassign, rebuildTargets, supplyRoom } from "@desert/engine";
import { hexName } from "./describe";
import type { OrdersDraft } from "./panels/DecisionPanel";
import { dutyMet } from "./duty";
import type { Shortage } from "./map/views";
import { shortages } from "./map/views";

export interface Target {
  readonly label: string;
  readonly hex: HexId;
  readonly unitId?: string;
}

export interface Need {
  readonly id: string;
  readonly text: string;
  /** Red: units may be lost over it. */
  readonly urgent: boolean;
  readonly targets: readonly Target[];
}

const SHORT_TEXT: Record<Shortage, string> = { ammo: "No ammunition in reach", fuel: "No fuel in reach", water: "Short of water", stores: "Short of stores" };
const SHAKEN = -10;

/** Supply units, depots included, that find no room in the hex they should come to, by that hex. */
export function waitingSupply(content: GameContent, state: GameState, side: Side): Map<HexId, number> {
  const out = new Map<HexId, number>();
  if (state.logistics) return out;
  for (const x of state.supplyRoad ?? []) {
    if (x.side !== side || x.stages > 1 || supplyRoom(content, state, side, x.hex, x.units === 0)) continue;
    out.set(x.hex, (out.get(x.hex) ?? 0) + x.units + (x.depots ?? 0));
  }
  return out;
}

/** `state` must be the player's own view. */
export function needsOf(content: GameContent, state: GameState, human: Side, orders: OrdersDraft = {}): Need[] {
  const out: Need[] = [];
  const add = (id: string, urgent: boolean, text: string, targets: readonly Target[]) => {
    if (targets.length > 0) out.push({ id, urgent, text, targets });
  };
  const at = (u: Unit): Target => ({ label: u.short, hex: u.hex, unitId: u.id });
  const spot = (hex: HexId): Target => ({ label: hexName(content, hex), hex });
  const units = Object.values(state.units).filter((u) => isMapHex(u.hex) && isCombatUnit(content, u) && !u.raider);
  const mine = units.filter((u) => u.side === human && combatToe(content, u) > 0);
  const enemies = [...new Set(units.filter((u) => u.side !== human).map((u) => u.hex))];
  const near = (hex: HexId, n: number) => enemies.some((e) => hexDistance(e, hex) <= n);

  const p = state.pending;
  if (p.kind === "combat" && p.side === human) add("mustAttack", true, "Must be attacked, or your units next to it fall back", p.obligations.filter((o) => !dutyMet(content, state, o, orders)).map((o) => spot(o.hex)));

  const short = (kind: Shortage) => mine.filter((u) => shortages(content, state, u).includes(kind));
  const dry = short("ammo");
  add("ammoFront", true, "No ammunition in reach, enemy within 3 hexes: surrender if attacked or caught next to the enemy", dry.filter((u) => near(u.hex, 3)).map(at));

  add("headquarters", true, "Headquarters alone next to the enemy: it will be captured", Object.values(state.units).filter((u) => u.side === human && isMapHex(u.hex) && headquartersInDanger(content, state, u)).map(at));

  const guarded = new Set(mine.map((u) => u.hex));
  const supplies = state.logistics
    ? state.logistics.dumps.filter((d) => d.side === human && !d.dummy && d.ammo + d.fuel + d.stores + d.water > 0).map((d) => d.hex)
    : Object.values(state.supply).filter((s) => s.side === human && !s.dummy).map((s) => s.hex);
  add("supplies", true, "Supplies without troops, enemy within 2 hexes", [...new Set(supplies)].filter((h) => isMapHex(h) && !guarded.has(h) && near(h, 2)).map(spot));
  add("places", true, "Your place, enemy next to it", Object.entries(state.control).filter(([h, s]) => s === human && near(h, 1)).map(([h]) => spot(h)));

  for (const w of comingWithdrawals(content, state, human, 9)) {
    const when = `Game-Turn ${w.turn}, Stage ${w.stage}`;
    const missing = w.units.filter((u) => !u.there || !u.strong);
    const target = (u: (typeof w.units)[number]): Target => ({ label: `${u.name}${u.strong ? "" : " (too weak)"}`, hex: u.hex, unitId: u.inId });
    add(`leave${w.turn}/${w.stage}`, missing.length > 0, `Has to go home in ${when}: be in Alexandria or Cairo with at least three quarters of its strength, or it is lost`, missing.map(target));
    add(`leaving${w.turn}/${w.stage}`, false, `Ready to go home in ${when}: leave it where it is`, w.units.filter((u) => u.there && u.strong).map(target));
    if (w.any) add(`any${w.turn}/${w.stage}`, false, `${w.any.count} of your units of this kind go home in ${when}: have them in Alexandria or Cairo`, mine.filter((u) => isAnyWithdrawal(content, w.any!, u)).map(at));
  }

  add("quays", false, "Full, and supplies wait for room there: move supply units away", [...waitingSupply(content, state, human).keys()].map(spot));
  for (const kind of ["water", "stores", "fuel"] as const) add(kind, kind !== "fuel", SHORT_TEXT[kind], short(kind).map(at));
  // Ground crews live on what lies in their own hex; without it no plane there gets ready again (35.14, 38.36).
  if (state.logistics && state.air) {
    const { squadrons, facilities } = state.air;
    const bases = [...new Set(squadrons.filter((q) => q.side === human && isMapHex(q.hex) && q.planes.some((x) => x.unready > 0)).map((q) => q.hex))];
    const lacking = bases.filter((h) => !facilities.some((f) => f.hex === h && f.supplied) && ([["fuel", 1], ["water", 1], ["stores", 2], ["ammo", 1]] as const).some(([k, n]) => availableAt(content, state, human, h, k) < n));
    add("airfields", false, "Airfield short of fuel, water, stores or ammunition: planes there are not made ready again", lacking.map(spot));
  }
  add("shaken", false, "Worn out (cohesion \u221210 or worse): let them rest", mine.filter((u) => u.cohesion <= SHAKEN).map(at));
  add("wrecks", false, "Broken-down vehicles, enemy within 2 hexes", [...new Set(state.brokenDown.filter((b) => b.side === human).map((b) => b.hex))].filter((h) => isMapHex(h) && near(h, 2)).map(spot));
  if (p.kind === "movement" && p.side === human) {
    add("giveUp", false, "Has to give up units, its make-up has changed: double-click it to pick them", mine.filter((u) => mustUnassign(content, state, u)).map(at));
    add("rebuild", false, "Replacement points here can rebuild a lost unit: click, then use Rebuild in the hex's details", [...new Set(state.replacements.filter((r) => r.side === human && isMapHex(r.hex) && rebuildTargets(content, state, human, r.id).length > 0).map((r) => r.hex))].map(spot));
    add("toMove", false, "Can still move", p.movableUnits.flatMap((id) => (state.units[id] && isMapHex(state.units[id]!.hex) ? [at(state.units[id]!)] : [])));
  }
  return out;
}
