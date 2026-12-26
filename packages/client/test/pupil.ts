import { expect } from "vitest";
import { checkInvariants, createAi, decideLegal, DEFAULT_AI_SETTINGS } from "@desert/ai";
import type { Command, GameState } from "@desert/engine";
import { apply, createGame, mapIndex, zocObligations } from "@desert/engine";
import type { Lesson } from "../src/lessons.js";
import type { Scene } from "../src/tutorial.js";
import { advance, wordOf } from "../src/tutorial.js";

/** A player at a tutorial: the game, what is on the screen, and the coach watching. */
export class Pupil {
  state: GameState;
  screen: Partial<Scene> = {};
  at = 0;
  readonly told: string[] = [];
  private readonly them;
  constructor(
    readonly lesson: Lesson,
    seed: number = lesson.seed,
  ) {
    this.them = createAi("commonwealth", DEFAULT_AI_SETTINGS, lesson.content);
    this.state = createGame(lesson.content, seed, lesson.rules).state;
    this.see();
  }
  see(change: Partial<Scene> = {}) {
    this.screen = { ...this.screen, ...change };
    const scene: Scene = { content: this.lesson.content, busy: false, selected: null, selectedHex: null, orders: {}, view: "none", reading: null, ...this.screen, state: this.state };
    this.at = advance(this.lesson.steps, this.at, scene);
    const step = this.lesson.steps[this.at]!;
    if (this.told.at(-1) !== step.id) this.told.push(step.id);
    expect(wordOf(step, scene).text.length).toBeGreaterThan(10);
    for (const h of step.hexes?.(scene) ?? []) expect(mapIndex(this.lesson.content).hexes.has(h)).toBe(true);
    return scene;
  }
  get step() {
    return this.lesson.steps[this.at]!.id;
  }
  /** The "Next" or "Skip" button. */
  next() {
    this.at++;
    this.see();
  }
  give(cmd: Command) {
    const r = apply(this.lesson.content, this.state, cmd);
    if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
    this.state = r.state;
    while (this.state.pending.kind !== "gameOver" && this.state.pending.side === "commonwealth") {
      this.see({ busy: true });
      const d = decideLegal(this.lesson.content, this.state, this.them).result;
      if (!d?.ok) throw new Error("the computer has no answer");
      this.state = d.state;
    }
    expect(checkInvariants(this.lesson.content, this.state)).toEqual([]);
    this.see({ busy: false, orders: {}, selectedHex: null });
  }
  /** After walking in: attacks an enemy who stopped right beside, as the coach says. */
  holdOn() {
    for (let i = 0; i < 4 && this.step === "hold"; i++) {
      const due = zocObligations(this.lesson.content, this.state, "axis");
      this.give({ type: "EndMovement", side: "axis", fight: true });
      const used = new Set<string>();
      const assaults = due.map((o) => ({ target: o.hex, units: o.units.filter((id) => !used.has(id) && used.add(id)), probe: true })).filter((a) => a.units.length > 0);
      this.give({ type: "SubmitCombat", side: "axis", assaults, barrages: [] });
    }
  }
  /** Lets the computer play the player's side to the end, one order at a time. */
  playOn() {
    const me = createAi("axis", DEFAULT_AI_SETTINGS, this.lesson.content);
    for (let i = 0; i < 300 && this.state.pending.kind !== "gameOver"; i++) this.give(decideLegal(this.lesson.content, this.state, me).cmd!);
  }
}
