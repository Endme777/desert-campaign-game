/**
 * Which air facility a squadron uses: a hex may hold one for flying boats
 * and one for other planes (24.79), and while a strip or alighting area is
 * made into an airfield or basin nobody uses it.
 */
import { aircraft } from "./air.js";
import type { GameContent } from "./content.js";
import type { HexId } from "./hex.js";
import type { AirState, GameState, Squadron } from "./state.js";

export type Field = AirState["facilities"][number];

export const onWater = (f: { readonly kind: string }): boolean => f.kind === "basin" || f.kind === "alighting";

/** Does the squadron fly flying boats? */
export function boatSquadron(content: GameContent, sq: Pick<Squadron, "planes">): boolean {
  return sq.planes.some((p) => p.ready + p.unready > 0 && aircraft(content, p.type).flyingBoat);
}

/** The facility at its hex that the squadron uses: the one for its planes, where there are two. */
export function facilityOf<F extends { readonly hex: HexId; readonly kind: string }>(content: GameContent, fields: readonly F[], sq: Pick<Squadron, "hex" | "planes">): F | undefined {
  const here = fields.filter((f) => f.hex === sq.hex);
  if (here.length < 2) return here[0];
  const boats = boatSquadron(content, sq);
  return here.find((f) => onWater(f) === boats) ?? here[0];
}

/** The facility bombs and shells meant for the hex hit: the field first, then the one for flying boats. */
export function fieldHit<F extends { readonly hex: HexId; readonly kind: string; readonly level: number }>(fields: readonly F[], hex: HexId, shells = false): F | undefined {
  // Alighting areas have nothing guns could hit (36.4).
  const here = fields.filter((f) => f.hex === hex && !(shells && f.kind === "alighting")).sort((a, b) => Number(onWater(a)) - Number(onWater(b)));
  return here.find((f) => f.level > 0) ?? here[0];
}

/** Is the strip or alighting area being made into something bigger, and closed until then (24.79)? */
export function beingUpgraded(state: GameState, f: { readonly hex: HexId; readonly kind: string }): boolean {
  const into = f.kind === "strip" ? "airfield" : f.kind === "alighting" ? "basin" : null;
  return into !== null && state.projects.some((p) => p.hex === f.hex && p.kind === into);
}
