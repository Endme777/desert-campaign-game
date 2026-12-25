/**
 * Computer against computer: plays a whole scenario with an AI on each
 * side and checks the state after every command. Used by the tests to
 * shake out rule bugs; also handy for balancing.
 */
import type { Command, GameContent, GameEvent, GameOptions, GameState, Supplies } from "@desert/engine";
import { apply, convoyCpa, createGame, defends, fuelCapacity, isCombatUnit, loadFraction, mapIndex, viewFor, fitsStack, unitsAt } from "@desert/engine";
import type { Ai, AiSettings } from "./index.js";
import { createAi, DEFAULT_AI_SETTINGS } from "./index.js";

export interface SelfPlayResult {
  readonly state: GameState;
  readonly commands: number;
  readonly events: GameEvent[];
  readonly problems: string[];
}

/** Things that must always hold. Returns a description of each that does not. */
export function checkInvariants(content: GameContent, state: GameState): string[] {
  const out: string[] = [];
  const idx = mapIndex(content);
  for (const u of Object.values(state.units)) {
    const hex = idx.hexes.get(u.hex);
    if (!hex) out.push(`${u.id} is off the map at ${u.hex}`);
    else if (hex.terrain.water) out.push(`${u.id} is at sea in ${u.hex}`);
    for (const e of u.elements) if (e.toe < 0) out.push(`${u.id} has negative TOE in ${e.type}`);
    if (u.cohesion > content.rules.cohesion.max) out.push(`${u.id} cohesion ${u.cohesion} above the maximum`);
    if (!Number.isFinite(u.cpSpent) || u.cpSpent < 0) out.push(`${u.id} has bad CP ${u.cpSpent}`);
  }
  for (const s of Object.values(state.supply)) {
    if (s.ammo < 0 || s.fuel < 0) out.push(`${s.id} has negative stock`);
    if (!idx.hexes.get(s.hex)) out.push(`${s.id} is off the map`);
  }
  // Logistics Game: no negative stock anywhere, convoys on the map and within their CPA, tanks within capacity.
  const negative = (s: Supplies) => ![s.ammo, s.fuel, s.stores, s.water].every(Number.isFinite) || s.ammo < -1e-6 || s.fuel < -1e-6 || s.stores < -1e-6 || s.water < -1e-6;
  for (const x of state.logistics?.dumps ?? []) {
    if (negative(x)) out.push(`dump ${x.id} has negative stock`);
    if (!idx.hexes.get(x.hex)) out.push(`dump ${x.id} is off the map`);
  }
  for (const c of state.logistics?.convoys ?? []) {
    if (negative(c.cargo)) out.push(`convoy ${c.id} has negative cargo`);
    if (!idx.hexes.get(c.hex) || idx.hexes.get(c.hex)!.terrain.water) out.push(`convoy ${c.id} is off the map at ${c.hex}`);
    if (c.cpSpent > convoyCpa(content, c) + 1e-6) out.push(`convoy ${c.id} went past its CPA`);
    const load = loadFraction(content, c.trucks, c.cargo);
    if (load > 1 + 1e-3) out.push(`convoy ${c.id} is overloaded (${load.toFixed(4)} ${JSON.stringify(c.trucks)} ${JSON.stringify(c.cargo)})`);
  }
  for (const u of Object.values(state.units)) {
    if (!u.log) continue;
    if (negative(u.log.cargo) || u.log.fuel < -1e-6 || u.log.ammo < -1e-6) out.push(`${u.id} has negative supplies`);
    if (u.log.fuel > fuelCapacity(content, u) + 1e-6) out.push(`${u.id} has more fuel than its tanks hold`);
  }
  // Two sides never share a hex with combat units.
  // (Desert raiders may share a hex with the enemy.)
  for (const u of Object.values(state.units)) {
    if (u.raider) continue;
    const enemies = unitsAt(state, u.hex).filter((o) => o.side !== u.side && !o.raider);
    if (enemies.length > 0) out.push(`${u.id} shares ${u.hex} with the enemy`);
    else if (isCombatUnit(content, u) && state.replacements.some((r) => r.hex === u.hex && r.side !== u.side && defends(content, state, r))) out.push(`${u.id} shares ${u.hex} with enemy replacements`);
  }
  void fitsStack;
  return out;
}

export function selfPlay(
  content: GameContent,
  seed: number,
  settings: { axis?: AiSettings; commonwealth?: AiSettings } = {},
  maxCommands = 20_000,
  options: GameOptions = {},
): SelfPlayResult {
  const ais = {
    axis: createAi("axis", settings.axis ?? DEFAULT_AI_SETTINGS, content),
    commonwealth: createAi("commonwealth", settings.commonwealth ?? DEFAULT_AI_SETTINGS, content),
  };
  const created = createGame(content, seed, options);
  let state = created.state;
  const events: GameEvent[] = [...created.events];
  const problems = checkInvariants(content, state);
  let commands = 0;
  for (; commands < maxCommands && state.pending.kind !== "gameOver"; commands++) {
    const side = state.pending.side;
    const d = decideLegal(content, state, ais[side]);
    if (!d.cmd) {
      problems.push(`AI for ${side} gave no command for ${state.pending.kind}`);
      break;
    }
    const r = d.result!;
    if (!r.ok) {
      problems.push(`Illegal ${d.cmd.type} from ${side}: ${r.error}`);
      break;
    }
    state = r.state;
    events.push(...r.events);
    for (const p of checkInvariants(content, state)) if (!problems.includes(p)) problems.push(p);
  }
  if (state.pending.kind !== "gameOver") problems.push(`Game did not finish within ${maxCommands} commands`);
  return { state, commands, events, problems };
}

/**
 * Asks the AI for the pending decision and applies it. A command the game refuses (the AI sees only its side's view, so
 * a move can run into what the enemy hides) is reported back to the AI, which is asked again, a few times at most.
 * An AI that still has nothing better then ends its movement, so that the game never stands still.
 */
export function decideLegal(content: GameContent, state: GameState, ai: Ai, tries = 10): { cmd: Command | null; result: ReturnType<typeof apply> | null } {
  if (state.pending.kind === "gameOver") return { cmd: null, result: null };
  const side = state.pending.side;
  for (let i = 0; ; i++) {
    const cmd = ai.decide(viewFor(state, side, content));
    if (!cmd) return { cmd: null, result: null };
    const result = apply(content, state, cmd);
    if (result.ok) return { cmd, result };
    if (i + 1 >= tries || !ai.rejected) {
      const end: Command = { type: "EndMovement", side };
      const ended = state.pending.kind === "movement" ? apply(content, state, end) : null;
      return ended?.ok ? { cmd: end, result: ended } : { cmd, result };
    }
    ai.rejected(cmd, result.error);
  }
}
