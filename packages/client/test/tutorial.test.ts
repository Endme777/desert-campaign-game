import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkInvariants, createAi, decideLegal, DEFAULT_AI_SETTINGS } from "@desert/ai";
import { glossary, guideEntry, TUTORIAL_HEXES as H, tutorialContent as content } from "@desert/content";
import type { Command, GameState } from "@desert/engine";
import { apply, createGame, mapIndex } from "@desert/engine";
import type { Scene } from "../src/tutorial.js";
import { advance, STEPS, wordOf } from "../src/tutorial.js";

const TROOPS = ["tut-tanks", "tut-infantry", "tut-guns"];
const them = createAi("commonwealth", DEFAULT_AI_SETTINGS, content);

/** A player at the tutorial: the game, what is on the screen, and the coach watching. */
class Pupil {
  state: GameState;
  screen: Partial<Scene> = {};
  at = 0;
  readonly told: string[] = [];
  constructor(seed: number) {
    this.state = createGame(content, seed, {}).state;
    this.see();
  }
  see(change: Partial<Scene> = {}) {
    this.screen = { ...this.screen, ...change };
    const scene: Scene = { content, busy: false, selected: null, selectedHex: null, orders: {}, view: "none", reading: null, ...this.screen, state: this.state };
    this.at = advance(this.at, scene);
    const step = STEPS[this.at]!;
    if (this.told.at(-1) !== step.id) this.told.push(step.id);
    expect(wordOf(step, scene).text.length).toBeGreaterThan(10);
    for (const h of step.hexes?.(scene) ?? []) expect(mapIndex(content).hexes.has(h)).toBe(true);
    return scene;
  }
  get step() {
    return STEPS[this.at]!.id;
  }
  /** The "Next" or "Skip" button. */
  next() {
    this.at++;
    this.see();
  }
  give(cmd: Command) {
    const r = apply(content, this.state, cmd);
    if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
    this.state = r.state;
    while (this.state.pending.kind !== "gameOver" && this.state.pending.side === "commonwealth") {
      this.see({ busy: true });
      const d = decideLegal(content, this.state, them).result;
      if (!d?.ok) throw new Error("the computer has no answer");
      this.state = d.state;
    }
    expect(checkInvariants(content, this.state)).toEqual([]);
    this.see({ busy: false, orders: {}, selectedHex: null });
  }
}
const attack: Command = { type: "SubmitCombat", side: "axis", assaults: [{ target: H.village, units: ["tut-tanks", "tut-infantry"] }], barrages: [{ target: H.village, units: ["tut-guns"] }] };

describe("the tutorial", () => {
  it("speaks only of rule words and buttons that exist", () => {
    const src = join(import.meta.dirname, "../src/panels");
    const screen = [...readdirSync(src).map((f) => join(src, f)), join(src, "../App.tsx")].map((f) => readFileSync(f, "utf8")).join("\n");
    const known = readFileSync(join(import.meta.dirname, "../src/tutorial.ts"), "utf8");
    for (const [, id] of known.matchAll(/\]\((\w+)\)/g)) expect(guideEntry(id!) ?? glossary[id!], id).toBeDefined();
    for (const part of STEPS.flatMap((s) => s.parts ?? [])) expect(screen.includes(part.startsWith("view-") ? "data-teach={`view-" : `data-teach="${part}"`), part).toBe(true);
  });

  // 1940 is the seed the game uses; the others show that the lesson does not hang on lucky dice.
  it.each([1940, 1, 2, 3, 4, 5, 6, 7])("leads a player who does as told through every step (dice %i)", { timeout: 30_000 }, (seed) => {
    const p = new Pupil(seed);
    expect(p.step).toBe("welcome");
    p.next();
    p.next();
    expect(p.step).toBe("order");
    p.give({ type: "ChooseOrder", side: "axis", goFirst: true });
    p.see({ selected: "tut-tanks" });
    expect(p.step).toBe("cp");
    p.next();
    for (const unitId of TROOPS) p.give({ type: "MoveUnit", side: "axis", unitId, to: H.gate });
    expect(p.step).toBe("toCombat");
    p.give({ type: "EndMovement", side: "axis", fight: true });
    p.see({ selectedHex: H.village });
    expect(p.step).toBe("plan");
    p.see({ orders: { [H.village]: { assault: ["tut-tanks", "tut-infantry"], barrage: ["tut-guns"], probe: false } } });
    expect(p.step).toBe("resolve");
    p.screen.reading = "battle";
    p.give(attack);
    expect(p.step).toBe("report");
    p.see({ reading: null });
    if (p.step === "again") {
      p.give({ type: "EndMovement", side: "axis", fight: true });
      p.give(attack);
    }
    expect(p.step).toBe("enter");
    p.give({ type: "MoveUnit", side: "axis", unitId: "tut-infantry", to: H.village });
    expect(p.step).toBe("cohesion");
    p.next();
    p.screen.reading = "stage";
    p.give({ type: "EndPhase", side: "axis" });
    expect(p.told).toContain("enemy");
    expect(p.step).toBe("stageReport");
    p.see({ reading: null });
    p.give({ type: "ChooseOrder", side: "axis", goFirst: true });
    expect(p.step).toBe("supplyView");
    const s = p.see({ view: "supply" });
    p.see({ selectedHex: STEPS[p.at]!.hexes!(s)[0]! });
    expect(p.step).toBe("supplyMoves");
    p.see({ view: "none" });
    expect(p.step).toBe("noAttack");
    p.give({ type: "EndPhase", side: "axis" });
    expect(p.step).toBe("patrol");
    const d = p.state.pending;
    if (d.kind !== "patrol") throw new Error("no patrol");
    p.screen.reading = "stage";
    p.give({ type: "SubmitPatrols", side: "axis", patrols: [{ target: d.sources[0]!.targets[0]!, from: [{ hex: d.sources[0]!.hex, points: 1 }] }] });
    expect(p.step).toBe("stageReport2");
    p.see({ reading: null });
    expect(p.step).toBe("alone");
    p.give({ type: "ChooseOrder", side: "axis", goFirst: true });
    p.give({ type: "EndPhase", side: "axis" });
    if (p.state.pending.kind === "patrol") p.give({ type: "SubmitPatrols", side: "axis", patrols: [] });
    expect(p.step).toBe("end");
    expect(p.state.result?.winner).toBe("axis");
  });

  it.each([true, false])("catches up with a player who does nothing it says (first: %s)", { timeout: 30_000 }, (goFirst) => {
    const p = new Pupil(1940);
    for (let i = 0; i < 40 && p.state.pending.kind !== "gameOver"; i++) {
      const k = p.state.pending.kind;
      if (k === "initiative") {
        p.give({ type: "ChooseOrder", side: "axis", goFirst });
        // Going second must not make the coach think that the player's own part is over.
        if (p.state.clock.stage === 1) expect(p.step).toBe("select");
      } else if (k === "movement" || k === "combat") p.give({ type: "EndPhase", side: "axis" });
      else if (k === "patrol") p.give({ type: "SubmitPatrols", side: "axis", patrols: [] });
      else p.give(decideLegal(content, p.state, createAi("axis", DEFAULT_AI_SETTINGS, content)).cmd!);
    }
    expect(p.step).toBe("end");
  });

  it("keeps up with a player who plays well without listening", { timeout: 60_000 }, () => {
    const me = createAi("axis", DEFAULT_AI_SETTINGS, content);
    for (const seed of [1940, 11]) {
      const p = new Pupil(seed);
      for (let i = 0; i < 300 && p.state.pending.kind !== "gameOver"; i++) p.give(decideLegal(content, p.state, me).cmd!);
      expect(p.step).toBe("end");
    }
  });
});
