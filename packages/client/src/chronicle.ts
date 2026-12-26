/**
 * The game's own record of what happened, as the player saw it: where the
 * units stood at the start of every Stage (for the replay) and a page of news
 * for every finished Game-Turn (for the war diary).
 *
 * Everything comes from the player's view of the game, so neither can show
 * what the player could not know. Positions are kept as changes from the
 * Stage before, so that a whole campaign fits into a saved game.
 */
import type { DiceThrow, GameContent, GameEvent, GameState, HexId, Side } from "@desert/engine";
import { isCombatUnit, isMapHex, mapIndex, viewFor } from "@desert/engine";
import type { CombatReport } from "./combatReport";
import { isPrivateToEnemy, SIDE_NAMES } from "./describe";
import { andList } from "./plurals";

export interface Frame {
  readonly turn: number;
  readonly stage: number;
  /** Units that stand somewhere else than in the frame before. */
  readonly moved: Readonly<Record<string, HexId>>;
  readonly gone: readonly string[];
  /** Objective hexes that changed hands. */
  readonly control: Readonly<Record<HexId, Side>>;
}

export interface Page {
  readonly turn: number;
  readonly headline: string;
  readonly lead: string;
  readonly stories: readonly string[];
  /** Units destroyed this Game-Turn, by the side that lost them. */
  readonly lost: Readonly<Record<Side, number>>;
  /** The dice behind the lead or a story, by its text; only the latest pages keep them. */
  readonly dice?: Readonly<Record<string, readonly DiceThrow[]>>;
}

export interface Chronicle {
  readonly sides: Readonly<Record<string, Side>>;
  readonly frames: readonly Frame[];
  readonly pages: readonly Page[];
  /** After-combat reports, the latest ones; absent in games saved before there were any. */
  readonly battles?: readonly CombatReport[];
}

export interface Position {
  readonly turn: number;
  readonly stage: number;
  readonly units: ReadonlyMap<string, HexId>;
  readonly control: ReadonlyMap<HexId, Side>;
}

export const EMPTY: Chronicle = { sides: {}, frames: [], pages: [] };

/** Every frame written out in full. */
export function positions(c: Chronicle): Position[] {
  const units = new Map<string, HexId>();
  const control = new Map<HexId, Side>();
  return c.frames.map((f) => {
    for (const id of f.gone) units.delete(id);
    for (const [id, hex] of Object.entries(f.moved)) units.set(id, hex);
    for (const [hex, side] of Object.entries(f.control)) control.set(hex, side);
    return { turn: f.turn, stage: f.stage, units: new Map(units), control: new Map(control) };
  });
}

export function addFrame(c: Chronicle, content: GameContent, state: GameState, human: Side): Chronicle {
  const view = viewFor(state, human, content).state;
  const last = positions(c).at(-1);
  const sides: Record<string, Side> = { ...c.sides };
  const moved: Record<string, HexId> = {};
  const here = new Set<string>();
  for (const u of Object.values(view.units)) {
    if (u.raider || !isMapHex(u.hex) || !isCombatUnit(content, u)) continue;
    here.add(u.id);
    sides[u.id] = u.side;
    if (last?.units.get(u.id) !== u.hex) moved[u.id] = u.hex;
  }
  const control: Record<HexId, Side> = {};
  for (const [hex, side] of Object.entries(view.control)) if (last?.control.get(hex) !== side) control[hex] = side;
  const frame: Frame = { turn: state.clock.turn, stage: state.clock.stage, moved, gone: last ? [...last.units.keys()].filter((id) => !here.has(id)) : [], control };
  return { ...c, sides, frames: [...c.frames, frame] };
}

/** As many reports as are kept: enough for many Game-Turns, small enough for the browser's store. */
const MAX_BATTLES = 150;

export const addBattles = (c: Chronicle, reports: readonly CombatReport[]): Chronicle => ({ ...c, battles: [...(c.battles ?? []), ...reports].slice(-MAX_BATTLES) });

/** Pages that keep their dice: older ones give them up, so that a whole campaign fits into a saved game. */
const DICE_PAGES = 8;

export const addPage = (c: Chronicle, page: Page): Chronicle => ({
  ...c,
  pages: [...c.pages, page].map((p, i, all) => {
    if (!p.dice || i >= all.length - DICE_PAGES) return p;
    const { dice: _dice, ...rest } = p;
    return rest;
  }),
});

/** The place's name alone, or null for a hex without one. */
const placeName = (content: GameContent, hex: HexId) => mapIndex(content).places.get(hex)?.name ?? null;

const pick = (options: readonly string[], n: number) => options[n % options.length]!;

/** A page of news about one Game-Turn, from the events the player saw. */
export function writePage(content: GameContent, state: GameState, human: Side, turn: number, all: readonly GameEvent[]): Page {
  const events = all.filter((e) => !isPrivateToEnemy(e, state, human));
  const lost = { axis: 0, commonwealth: 0 };
  /** What the paper leads with: the weightiest news first. */
  const news: { weight: number; headline: string; text: string; dice?: readonly DiceThrow[] }[] = [];
  /** "at Halfaya Pass", or "near C0505" out in the desert. */
  const at = (hex: HexId) => (placeName(content, hex) ? `at ${placeName(content, hex)}` : `near ${hex}`);

  // A place may change hands more than once: only who has it at the end counts.
  const taken = new Map<HexId, Side>();
  for (const e of events) if (e.type === "ControlChanged") taken.set(e.hex, e.side);
  for (const side of [human, human === "axis" ? "commonwealth" : "axis"] as const) {
    const places = [...new Set([...taken].flatMap(([hex, s]) => (s === side && placeName(content, hex) ? [placeName(content, hex)!] : [])))];
    if (places.length === 0) continue;
    const place = places[0]!;
    const all = places.length === 1 ? place : `${places.slice(0, -1).join(", ")} and ${places.at(-1)}`;
    news.push(
      side === human
        ? { weight: 100, headline: pick([`${place} is ours`, `Our troops enter ${place}`, `${place} taken`], turn), text: `${all} ${places.length === 1 ? "is" : "are"} in our hands.` }
        : { weight: 95, headline: pick([`${place} lost`, `Enemy in ${place}`, `We give up ${place}`], turn), text: `The enemy has taken ${all}.` },
    );
  }

  const fights = new Map<HexId, { ours: boolean; count: number; retreat: boolean; surrendered: number; dice: readonly DiceThrow[] }>();
  for (const e of events) {
    if (e.type !== "CloseAssault") continue;
    const f = fights.get(e.target) ?? { ours: e.attacker === human, count: 0, retreat: false, surrendered: 0, dice: [] };
    fights.set(e.target, { ours: f.ours, count: f.count + 1, retreat: f.retreat || e.retreat > 0, surrendered: f.surrendered + e.surrendered.length, dice: [...f.dice, ...(e.dice ?? [])] });
  }
  for (const [hex, f] of fights) {
    const where = at(hex);
    const end = f.surrendered ? f.surrendered === 1 ? "One unit laid down its arms." : `${f.surrendered} units laid down their arms.` : f.retreat ? "The defenders fell back." : "The defenders held their ground.";
    const won = f.retreat || f.surrendered > 0;
    news.push({
      weight: 50 + f.count * 5 + f.surrendered * 15 + (placeName(content, hex) ? 10 : 0),
      headline: f.ours
        ? won ? pick([`Enemy thrown back ${where}`, `Attack ${where} succeeds`], turn) : pick([`Hard fighting ${where}`, `Enemy holds out ${where}`], turn)
        : won ? pick([`Our line gives way ${where}`, `Setback ${where}`], turn) : pick([`Attack ${where} beaten off`, `We stand fast ${where}`], turn),
      text: `${f.ours ? "We attacked" : "The enemy attacked"} ${where}${f.count > 1 ? `, ${f.count} times` : ""}. ${end}`,
      dice: f.dice,
    });
  }

  const names: Record<Side, string[]> = { axis: [], commonwealth: [] };
  for (const e of events) {
    if (e.type !== "UnitEliminated") continue;
    lost[e.side]++;
    names[e.side].push(e.name);
  }
  const list = (l: readonly string[]) => (l.length > 4 ? `${l.slice(0, 4).join(", ")} and ${l.length - 4} more` : l.join(", "));
  for (const side of ["axis", "commonwealth"] as const) {
    if (names[side].length === 0) continue;
    const mine = side === human;
    const one = names[side].length === 1;
    news.push({ weight: 30 + names[side].length * 6, headline: mine ? (one ? `${names[side][0]} lost` : "Heavy losses") : one ? `${names[side][0]} destroyed` : "Enemy units destroyed", text: `${SIDE_NAMES[side]} units out of the war: ${list(names[side])}.` });
  }

  const planes = { axis: 0, commonwealth: 0 };
  for (const e of events) if (e.type === "AirCombat") for (const s of ["axis", "commonwealth"] as const) planes[s] += e.lost[s];
  if (planes.axis + planes.commonwealth > 0) news.push({ weight: 25 + planes.axis + planes.commonwealth, headline: "Dogfights over the desert", text: `Planes lost in the air: Axis ${planes.axis}, Commonwealth ${planes.commonwealth}.`, dice: events.flatMap((e) => (e.type === "AirCombat" ? (e.dice ?? []) : [])) });

  const arrived = events.flatMap((e) => (e.type === "UnitArrived" && e.side === human ? [e.name] : []));
  if (arrived.length) news.push({ weight: 20, headline: arrived.length === 1 ? `${arrived[0]} arrives` : "Fresh troops arrive", text: `New at the front: ${list(arrived)}.` });
  // The worst weather of the week.
  const storm = events.find((e) => e.type === "WeatherDetermined" && (e.weather.kind === "sandstorm" || e.weather.kind === "rainstorm"));
  if (storm?.type === "WeatherDetermined") {
    const sand = storm.weather.kind === "sandstorm";
    news.push({ weight: 12, headline: sand ? "Sandstorm stops the war" : "Rain turns the desert to mud", text: `${sand ? "Sand" : "Rain"} swept over map section${storm.weather.sections.length === 1 ? "" : "s"} ${andList(storm.weather.sections)}.`, dice: storm.dice });
  }

  news.sort((a, b) => b.weight - a.weight);
  const first = news[0] ?? { headline: pick(["All quiet in the desert", "Nothing to report", "A quiet week"], turn), text: "No fighting, and no ground changed hands." };
  const dice = Object.fromEntries(news.slice(0, 7).flatMap((n) => (n.dice?.length ? [[n.text, n.dice] as const] : [])));
  return { turn, headline: first.headline, lead: first.text, stories: [...new Set(news.slice(1, 7).map((n) => n.text))], lost, ...(Object.keys(dice).length > 0 ? { dice } : {}) };
}
