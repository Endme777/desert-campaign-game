/**
 * The record of dice thrown: every event that a die decided carries the
 * throws behind it, so that a client can show what was rolled, what was added
 * and what came of it. The record only reports; the rules never read it.
 *
 * A record is the full truth. What a player may see of the enemy's throws is
 * the client's business, as it is for the events themselves (view.ts hides
 * the throws kept in the state).
 */
import type { Side } from "./content.js";

export type ThrowKind =
  | "initiative" | "germany" | "rommelRaid" | "weather" | "stormSections" | "supplyArrivals" | "blowSupply" | "bizerta"
  | "barrage" | "antiArmor" | "morale" | "assaultAttacker" | "assaultDefender" | "prisoners" | "wreckGuns" | "wreckTrucks"
  | "breakdown" | "mines" | "poison" | "sweeten" | "demolition" | "wellDraw" | "wellDry"
  | "patrolSurvival" | "patrolRecon" | "patrolObjective"
  | "infantry" | "trucks" | "spot" | "raidGuards" | "raidDump" | "raidTarget" | "planeRaid"
  | "repair" | "repairDestroyed" | "repairTrucks"
  | "tonnage" | "laneBombing" | "convoySearch" | "convoyBombing"
  | "nightSearch" | "airFire" | "pilot" | "flakShot" | "flakTurned" | "airStrike" | "siteFire" | "planesHit" | "strafedPlane"
  | "airRecon" | "refit" | "refitPlane" | "scramble" | "escape" | "pilots" | "maltaRaid" | "maltaRebuild"
  | "harborColumn" | "harborMines" | "sweepMines" | "crashLanding" | "tanksHit" | "harborAttack" | "shoreFire" | "chariots" | "chariotDamage";

/** What was added to a throw. */
export type ModKind =
  | "rating" | "recce" | "effort" | "strongUnit" | "weakUnit" | "city" | "smallDump" | "bigDump" | "justTaken" | "noEnemyNear"
  | "temporary" | "squad" | "nightFighter" | "night" | "planes" | "nation" | "otherGroundUnit" | "menAboard" | "fewHands" | "campaign";

export interface ThrowMod {
  readonly why: ModKind;
  readonly by: number;
}

export interface DiceThrow {
  readonly kind: ThrowKind;
  /** The side whose throw it was. */
  readonly side?: Side;
  /** The dice as they are read: of two, the higher first. */
  readonly dice: readonly number[];
  /** Two dice read as tens and ones instead of added up. */
  readonly tens?: true;
  /** Amounts added to the dice; those of zero are left out. */
  readonly mods?: readonly ThrowMod[];
  /** Only these results succeed. */
  readonly wins?: readonly number[];
  /** A total no higher than this succeeds. */
  readonly atMost?: number;
  /** A total no lower than this succeeds. */
  readonly atLeast?: number;
  /** What came of it: an amount, a success or not, or a word from the table. */
  readonly got: number | string | boolean;
  /** What the throw was for, where one event has several of a kind (a type of truck, a truck repair). */
  readonly what?: string;
}

type Rest = Omit<DiceThrow, "kind" | "dice" | "tens">;

const tidy = (r: Rest): Rest => {
  const { mods, ...rest } = r;
  const real = mods?.filter((m) => m.by !== 0) ?? [];
  return real.length > 0 ? { ...rest, mods: real } : rest;
};

/** One die. */
export const one = (kind: ThrowKind, die: number, rest: Rest): DiceThrow => ({ kind, dice: [die], ...tidy(rest) });

/** Two dice added up. */
export const added = (kind: ThrowKind, t: { readonly high: number; readonly low: number }, rest: Rest): DiceThrow => ({ kind, dice: [t.high, t.low], ...tidy(rest) });

/** Two dice read as a number of two digits, the higher die first. */
export const tens = (kind: ThrowKind, t: { readonly high: number; readonly low: number }, rest: Rest): DiceThrow => ({ kind, dice: [t.high, t.low], tens: true, ...tidy(rest) });

/** The number a throw is read as, with everything added. */
export function throwTotal(t: DiceThrow): number {
  const base = t.tens ? t.dice[0]! * 10 + (t.dice[1] ?? 0) : t.dice.reduce((n, x) => n + x, 0);
  return base + (t.mods ?? []).reduce((n, m) => n + m.by, 0);
}

/** The throws behind something that still stands; absent in games saved before they were kept. */
export interface StandingRolls {
  readonly initiative?: readonly DiceThrow[];
  readonly weather?: readonly DiceThrow[];
  /** Is Rommel called to Germany? */
  readonly germany?: readonly DiceThrow[];
  /** Tonnage of the naval convoys, by the Game-Turn they sail in. */
  readonly tonnage?: Readonly<Record<number, readonly DiceThrow[]>>;
}
