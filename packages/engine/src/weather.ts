/**
 * Weather (29). Each Operations Stage the side with the initiative rolls two
 * dice on its season's row. Hot weather covers the whole map; a sandstorm or
 * rainstorm covers only the map sections given by a second, single die, and
 * the rest of the map has normal weather.
 *
 * Effects handled elsewhere through weatherAt():
 * - movement (stepCost): sandstorms double costs; rainstorms turn roads into
 *   tracks, flood wadis and rivers, and close the delta to vehicles off road;
 * - breakdown: hot weather, and moving mostly through sandstorm, shift the
 *   column one to the right; in rain, road hexes give track points.
 * Hot weather also costs a share of the fuel held in supply.
 */
import type { HexId } from "./hex.js";
import type { GameContent, Season, WeatherKind } from "./content.js";
import { afterUse } from "./supply.js";
import type { Draft } from "./draft.js";
import type { DiceThrow } from "./dice.js";
import { one, tens } from "./dice.js";
import { die, keepRolls, twoDice } from "./draft.js";
import { mapIndex } from "./map-index.js";
import type { GameState, Weather } from "./state.js";

export function seasonOf(content: GameContent, turn: number): Season {
  const w = content.rules.weather;
  return w?.seasons.find((s) => turn >= s.from && turn <= s.to)?.season ?? "spring";
}

/** The weather in one hex: storms reach only their map sections and some terrain. */
export function weatherAt(content: GameContent, weather: Weather | undefined, hex: HexId): WeatherKind {
  if (!weather || weather.kind === "normal") return "normal";
  if (weather.kind === "hot") return "hot";
  if (!weather.sections.includes(hex[0]!)) return "normal";
  if (weather.kind === "sandstorm") {
    // Never over the delta, and it stops at the coast (29.41, 29.46).
    const terrain = mapIndex(content).hexes.get(hex)?.terrain;
    if (terrain?.delta || terrain?.water) return "normal";
  }
  return weather.kind;
}

/** Roll this Stage's weather, and apply what happens at once (hot weather fuel loss). */
export function determineWeather(d: Draft) {
  const rules = d.content.rules.weather;
  if (!rules) return;
  const season = seasonOf(d.content, d.s.clock.turn);
  const thrown = twoDice(d);
  const roll = thrown.twoDigit;
  const kind = rules.table[season].find((b) => roll <= b.upTo)?.result ?? "normal";
  const side = d.s.initiative;
  const dice: DiceThrow[] = [tens("weather", thrown, { side, got: kind })];
  let sections: string[] = [];
  let locationRoll: number | undefined;
  if (kind === "sandstorm" || kind === "rainstorm") {
    locationRoll = die(d);
    sections = [...(rules.stormSections[locationRoll - 1] ?? [])];
    dice.push(one("stormSections", locationRoll, { side, got: sections.join(", ") }));
  }
  d.s.weather = { kind, season, sections };
  keepRolls(d, { weather: dice });
  d.events.push({ type: "WeatherDetermined", dice, weather: { kind, season, sections }, roll, ...(locationRoll !== undefined ? { locationRoll } : {}) });
  if (kind === "hot") hotWeatherFuelLoss(d, rules.hotFuelLossPercent);
}

/** Fuel held in supply evaporates in hot weather (29.34). */
function hotWeatherFuelLoss(d: Draft, percent: number) {
  const lost = { axis: 0, commonwealth: 0 };
  for (const s of Object.values(d.s.supply)) {
    if (s.dummy || s.fuel <= 0) continue;
    // Kept to hundredths so repeated losses do not pile up rounding noise.
    const loss = Math.round(s.fuel * percent) / 100;
    s.fuel = Math.round((s.fuel - loss) * 100) / 100;
    if (s.depot) afterUse(d, s);
    lost[s.side] += loss;
  }
  for (const side of ["axis", "commonwealth"] as const) {
    if (lost[side] > 0) d.events.push({ type: "FuelEvaporated", side, fuel: Math.round(lost[side] * 100) / 100 });
  }
}

/** Is the column shift for sandstorm due: at least half of what the unit has spent on moving went into sandstorm hexes (21.37)? */
export function sandstormShift(state: Pick<GameState, "weather">, unit: { groundCp?: number; sandstormCp: number }): number {
  const moved = unit.groundCp ?? 0;
  if (state.weather?.kind !== "sandstorm" || moved <= 0) return 0;
  return unit.sandstormCp * 2 >= moved ? 1 : 0;
}
