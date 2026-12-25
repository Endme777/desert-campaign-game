/**
 * A working copy of the state for one command. Rules code changes the draft
 * in place, rolls dice from it and appends events; apply() freezes it into
 * the next GameState. The input state is never touched.
 */
import type { GameContent } from "./content.js";
import type { GameEvent } from "./commands.js";
import type { Answer, GameState } from "./state.js";
import type { StandingRolls } from "./dice.js";
import { rollDie, rollTwoDice } from "./rng.js";

export type Mut<T> = T extends readonly (infer E)[]
  ? Mut<E>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mut<T[K]> }
    : T;

export interface Draft {
  readonly content: GameContent;
  readonly s: Mut<GameState>;
  readonly events: GameEvent[];
  /** The choices made so far in the middle of this command; absent when nobody can be asked. */
  readonly asking?: { readonly answers: readonly Answer[]; next: number };
}

export function begin(content: GameContent, state: GameState, events: GameEvent[] = []): Draft {
  return { content, s: JSON.parse(JSON.stringify(state)) as Mut<GameState>, events };
}

export function die(d: Draft): number {
  const [v, rng] = rollDie(d.s.rng);
  d.s.rng = rng;
  return v;
}

/** One of `n` things with even chances, where the rules leave it to chance; no die is thrown on the table for it. */
export function pick(d: Draft, n: number): number {
  const [v, rng] = rollDie(d.s.rng, n);
  d.s.rng = rng;
  return v - 1;
}

export function twoDice(d: Draft): { high: number; low: number; twoDigit: number; sum: number } {
  const [v, rng] = rollTwoDice(d.s.rng);
  d.s.rng = rng;
  return v;
}

/** Remember the dice behind something that stands for a while, for the screens that show it. */
export function keepRolls(d: Draft, rolls: StandingRolls) {
  d.s.rolls = { ...d.s.rolls, ...rolls } as Mut<StandingRolls>;
}

export function view(d: Draft): GameState {
  return d.s as GameState;
}
