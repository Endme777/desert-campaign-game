/**
 * Where the game stands in the sequence of play (5.2, 48.0): the nine stages
 * of a Game-Turn, the phases of the Operations Stage now running, and what
 * comes next. Worked out from the state alone.
 */
import type { Decision, GameState, Side } from "@desert/engine";
import { monthOf, topicOf } from "@desert/engine";
import { SIDE_NAMES } from "./describe";

export type Progress = "done" | "now" | "ahead";

export interface TrackItem {
  readonly id: string;
  readonly label: string;
  /** Guide page for the hover text. */
  readonly term: string;
  /** False when the options of this game leave it out. */
  readonly used: boolean;
  readonly progress: Progress;
}

export interface TurnTrack {
  readonly stages: readonly TrackItem[];
  /** The parts of the stage now running. */
  readonly phases: readonly TrackItem[];
  readonly now: string;
  readonly next: string | null;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKS = ["1st", "2nd", "3rd", "4th"];

/** "3rd week of September 1940": Game-Turn 1 is the third week of that month, and every month has four. */
export function turnDate(turn: number): string {
  const month = 8 + monthOf(turn);
  const week = turn <= 2 ? turn + 1 : (turn - 3) % 4;
  return `${WEEKS[week]} week of ${MONTHS[month % 12]} ${1940 + Math.floor(month / 12)}`;
}

/** Stage (0 to 8) each decision belongs to; null for the Operations Stage of the clock. */
const STAGE_OF: Partial<Record<Decision["kind"], number>> = { setup: -1, startForts: -1, strategicAir: 1, maltaRaid: 1, navalConvoys: 2, production: 2, gameOver: 9 };

const PHASE_OF: Partial<Record<Decision["kind"], string>> = {
  initiative: "order",
  fleet: "fleet",
  airMissions: "air",
  movement: "fight",
  reaction: "fight",
  combat: "fight",
  retreatBeforeAssault: "fight",
  question: "fight",
  reserveRelease: "fight",
  convoys: "trucks",
  patrol: "patrol",
};

const QUESTIONS: Partial<Record<ReturnType<typeof topicOf>, string>> = {
  patrol: "What the enemy finds out",
  announce: "A decision on the march",
  repair: "Repair and towing",
  replacements: "Replacements",
  supply: "Supplies",
  fleet: "The fleet",
  air: "The air war",
  withdrawals: "Units going home",
};

const NOW: Record<Decision["kind"], string> = {
  setup: "Setting up",
  startForts: "Fortifications before play",
  strategicAir: "Strategic air missions",
  maltaRaid: "Raid on Malta",
  navalConvoys: "Naval convoy plan",
  production: "Replacement plan",
  initiative: "Who goes first",
  fleet: "Fleet orders",
  airMissions: "Air support missions",
  movement: "Movement",
  reaction: "Reaction to enemy movement",
  combat: "Combat orders",
  retreatBeforeAssault: "Falling back before the assault",
  question: "A decision in combat",
  reserveRelease: "Release of reserves",
  convoys: "Truck convoys",
  patrol: "Patrols",
  gameOver: "The scenario is over",
};

const progress = (i: number, at: number): Progress => (i < at ? "done" : i === at ? "now" : "ahead");

export function turnTrack(state: GameState): TurnTrack {
  const p = state.pending;
  const c = state.clock;
  const air = !!state.air;
  const logistics = !!state.logistics;
  // A choice in the middle of a phase belongs to the phase it came up in, or to what follows once the Stage has changed.
  const start = p.kind === "question" ? state.resume?.start : undefined;
  const kind = start ? start.pending.kind : p.kind;
  const moved = !!start && (start.clock.turn !== c.turn || start.clock.stage !== c.stage);
  const at = moved ? 3 + c.stage : (STAGE_OF[kind] ?? 3 + c.stage);
  const stage = (i: number, label: string, term: string, used = true): TrackItem => ({ id: `s${i}`, label, term, used, progress: progress(i, at) });
  const stages = [
    stage(0, "Initiative", "initiative"),
    stage(1, "Strategic air", "airMissions", air),
    stage(2, "Convoys", logistics ? "axisConvoyFull" : "axisConvoy"),
    stage(3, "Stores", "stores", logistics),
    stage(4, "Operations 1", "stage"),
    stage(5, "Operations 2", "stage"),
    stage(6, "Operations 3", "stage"),
    stage(7, "Air recovery", "readying", air),
    stage(8, "End of week", "gameTurn"),
  ];

  let phases: TrackItem[] = [];
  const phase = moved ? "arrivals" : p.kind === "question" && topicOf(p.question) === "repair" ? "repair" : PHASE_OF[kind];
  if (phase) {
    // Before the choice of order nobody is first yet.
    const chosen = kind !== "initiative" || moved;
    const who = (half: 0 | 1) => (chosen ? SIDE_NAMES[state.order[half] as Side] : half === 0 ? "First side" : "Second side");
    const own = ["fight", "trucks", "repair", "patrol"].includes(phase);
    const list: Omit<TrackItem, "progress">[] = [
      { id: "order", label: "Order", term: "initiative", used: true },
      { id: "weather", label: "Weather", term: "weather", used: true },
      { id: "organization", label: "Organization", term: "parentFormation", used: true },
      { id: "arrivals", label: "Arrivals", term: "reinforcements", used: true },
      { id: "fleet", label: "Fleet", term: "fleet", used: state.ships.length > 0 },
      { id: "air", label: "Air support", term: "airGame", used: air },
    ];
    for (const half of [0, 1] as const) {
      // The side whose turn it is has its phases spelled out; the other is one entry.
      if (own && c.half === half) {
        list.push(
          { id: `fight${half}`, label: `${who(half)}: move and fight`, term: "movementCombatPhase", used: true },
          { id: `trucks${half}`, label: "Truck convoys", term: "truckConvoy", used: true },
          { id: `repair${half}`, label: "Repair", term: "repair", used: true },
          { id: `patrol${half}`, label: "Patrols", term: "patrol", used: true },
        );
      } else list.push({ id: `side${half}`, label: `${who(half)}'s turn`, term: "playerAB", used: true });
    }
    const here = list.findIndex((x) => x.id === (own ? `${phase}${c.half}` : phase));
    phases = list.map((x, i) => ({ ...x, progress: progress(i, here) }));
  }

  const rounds = p.kind === "movement" || p.kind === "combat" || p.kind === "retreatBeforeAssault" || (p.kind === "question" && phase === "fight");
  const now = (p.kind === "question" ? QUESTIONS[topicOf(p.question)] ?? NOW.question : NOW[p.kind]) + (rounds ? `, round ${c.segment}` : "");
  return { stages, phases, now, next: nextStep(phase === "repair" || moved ? "patrol" : p.kind === "question" && (phase !== "fight" || topicOf(p.question) === "announce") ? kind : p.kind, stages, phases) };
}

function nextStep(kind: Decision["kind"], stages: readonly TrackItem[], phases: readonly TrackItem[]): string | null {
  switch (kind) {
    case "gameOver":
      return null;
    case "setup":
    case "startForts":
      return "the first Game-Turn";
    case "movement":
      return "combat";
    case "reaction":
      return "the enemy moves on";
    case "combat":
    case "retreatBeforeAssault":
    case "question":
      return "more movement, or trucks";
    case "reserveRelease":
      return "more movement";
  }
  const after = (list: readonly TrackItem[]) => list.slice(list.findIndex((x) => x.progress === "now") + 1).find((x) => x.used);
  const item = after(phases) ?? after(stages);
  return item ? item.label.replace(/^[A-Z](?=[a-z])/, (l) => (/^(Axis|Commonwealth)/.test(item.label) ? l : l.toLowerCase())) : null;
}
