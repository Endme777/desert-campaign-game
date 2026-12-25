/**
 * Seeded pseudo-random numbers. The generator state lives inside GameState,
 * so the initial state, the seed and the command log reproduce a game
 * exactly. The engine never calls Math.random or reads the clock.
 *
 * Algorithm: mulberry32 (32-bit state, small and fast; good enough for dice).
 */

export interface RngState {
  readonly s: number;
}

export function seedRng(seed: number): RngState {
  return { s: seed >>> 0 };
}

/** Returns the next value in [0, 2^32) and the advanced state. */
export function nextUint32(rng: RngState): [number, RngState] {
  const s = (rng.s + 0x6d2b79f5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [(t ^ (t >>> 14)) >>> 0, { s }];
}

/** One die with the given number of sides, 1..sides. */
export function rollDie(rng: RngState, sides = 6): [number, RngState] {
  const [v, next] = nextUint32(rng);
  return [(v % sides) + 1, next];
}

/** Two dice: both values (larger first), the two-digit reading and the sum. */
export function rollTwoDice(rng: RngState): [{ high: number; low: number; twoDigit: number; sum: number }, RngState] {
  const [a, r1] = rollDie(rng);
  const [b, r2] = rollDie(r1);
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  return [{ high, low, twoDigit: high * 10 + low, sum: a + b }, r2];
}
