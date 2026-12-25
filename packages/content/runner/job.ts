/*
 * One test game for the detached test runner (tools/runner). It is bundled, with the content of this computer, into a
 * single file when the game is queued, so later edits to the code do not change a game already in the queue.
 *
 * Not type-checked with the package (it needs Node's own types, which the project does not install); the bundling checks it builds.
 * Usage: node job.mjs <job folder>. The folder holds job.json; the game writes progress.json as it goes,
 * checkpoint.json once a Game-Turn (so an interrupted game resumes from there), and result.json at the end.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkInvariants, createAi, decideLegal, DEFAULT_AI_SETTINGS } from "@desert/ai";
import { createGame, victoryPointTotals } from "@desert/engine";
import type { GameContent, GameState } from "@desert/engine";
import { availableContent } from "../src/index.js";

interface GameJob {
  readonly kind: "game";
  readonly scenario: string;
  readonly seed: number;
  readonly logistics?: boolean;
  readonly air?: boolean;
  readonly optional?: boolean;
  /** Stop after this Game-Turn instead of the scenario's last. */
  readonly lastTurn?: number;
  readonly maxCommands?: number;
  /** Start from the state in this checkpoint file (another game's) instead of the scenario's start. */
  readonly from?: string;
}

interface Checkpoint {
  readonly state: GameState;
  readonly commands: number;
  readonly seconds: number;
  readonly problems: string[];
  readonly resumes: number;
}

const dir = process.argv[2];
if (!dir) throw new Error("usage: node job.mjs <job folder>");
const job = JSON.parse(readFileSync(join(dir, "job.json"), "utf8")) as GameJob;

function writeAtomic(name: string, data: unknown): void {
  const tmp = join(dir, `${name}.tmp`);
  writeFileSync(tmp, JSON.stringify(data));
  // On Windows the rename fails while another program (the status display, a virus scanner) has the file open:
  // try again for a moment, and for progress, which is rewritten every Game-Turn anyway, give up quietly.
  for (let tries = 0; ; tries++) {
    try {
      renameSync(tmp, join(dir, name));
      return;
    } catch (e) {
      if (tries >= 20) {
        if (name === "progress.json") return;
        throw e;
      }
      const until = Date.now() + 100;
      while (Date.now() < until) {
        // wait
      }
    }
  }
}

const found = availableContent.find((c) => c.id === job.scenario);
if (!found) {
  writeAtomic("result.json", { ok: false, problems: [`No scenario "${job.scenario}" here; have ${availableContent.map((c) => c.id).join(", ")}`] });
  process.exit(0);
}
const content: GameContent = job.lastTurn ? { ...found, scenario: { ...found.scenario, lastTurn: job.lastTurn } } : found;
const options = { logistics: !!job.logistics, air: !!job.air, ...(job.optional ? { optional: true } : {}) };

// The computer players keep only a little memory between decisions (plans for the current segment); after a resume
// they start afresh, so a resumed game may differ from an uninterrupted one from that point on.
const ais = {
  axis: createAi("axis", DEFAULT_AI_SETTINGS, content),
  commonwealth: createAi("commonwealth", DEFAULT_AI_SETTINGS, content),
};

let state: GameState;
let commands = 0;
let earlier = 0;
let problems: string[] = [];
let resumes = 0;
const cpFile = join(dir, "checkpoint.json");
if (existsSync(cpFile)) {
  const cp = JSON.parse(readFileSync(cpFile, "utf8")) as Checkpoint;
  ({ state, commands, problems } = cp);
  earlier = cp.seconds;
  resumes = cp.resumes + 1;
} else if (job.from) {
  const cp = JSON.parse(readFileSync(job.from, "utf8")) as Checkpoint;
  state = job.lastTurn ? { ...cp.state, lastTurn: job.lastTurn } : cp.state;
  problems = checkInvariants(content, state);
} else {
  state = createGame(content, job.seed, options).state;
  problems = checkInvariants(content, state);
}
/** Seconds and commands each Game-Turn took, to see where a game slows down. */
const turnTimes: { turn: number; seconds: number; commands: number }[] = [];

const started = Date.now();
const seconds = () => Math.round(earlier + (Date.now() - started) / 1000);
const maxCommands = job.maxCommands ?? 500_000;
const score = () => {
  const vp = content.scenario.victoryPoints;
  return vp ? victoryPointTotals(content, state, vp) : undefined;
};
const progress = () =>
  writeAtomic("progress.json", { turn: state.clock.turn, stage: state.clock.stage, lastTurn: state.lastTurn, commands, seconds: seconds(), score: score(), problems: problems.length, resumes, turnTimes });

let lastTurn = state.clock.turn;
let lastProgress = Date.now();
progress();
while (state.pending.kind !== "gameOver" && commands < maxCommands) {
  const side = state.pending.side;
  const { cmd, result } = decideLegal(content, state, ais[side]);
  if (!cmd || !result) {
    problems.push(`The computer for ${side} gave no command for ${state.pending.kind} (Game-Turn ${state.clock.turn})`);
    break;
  }
  if (!result.ok) {
    problems.push(`Illegal ${cmd.type} from ${side} at Game-Turn ${state.clock.turn}: ${result.error}`);
    writeAtomic("crash.json", { state, command: cmd, error: result.error });
    break;
  }
  state = result.state;
  commands++;
  for (const p of checkInvariants(content, state)) if (!problems.includes(p)) problems.push(p);
  if (state.clock.turn !== lastTurn) {
    turnTimes.push({ turn: lastTurn, seconds: seconds(), commands });
    lastTurn = state.clock.turn;
    writeAtomic("checkpoint.json", { state, commands, seconds: seconds(), problems, resumes } satisfies Checkpoint);
  }
  if (Date.now() - lastProgress > 5000) {
    lastProgress = Date.now();
    progress();
  }
}
if (state.pending.kind !== "gameOver" && commands >= maxCommands) problems.push(`Did not finish within ${maxCommands} commands`);
progress();
writeAtomic("result.json", {
  ok: problems.length === 0 && state.pending.kind === "gameOver",
  result: state.result ?? null,
  turn: state.clock.turn,
  score: score(),
  commands,
  seconds: seconds(),
  resumes,
  turnTimes,
  problems,
});
writeAtomic("final-state.json", state);
