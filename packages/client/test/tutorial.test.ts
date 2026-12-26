import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAi, decideLegal, DEFAULT_AI_SETTINGS } from "@desert/ai";
import { glossary, guideEntry, TUTORIAL_HEXES as H } from "@desert/content";
import type { Command } from "@desert/engine";
import { LESSONS } from "../src/lessons.js";
import { STEPS } from "../src/tutorial.js";
import { Pupil } from "./pupil.js";

const TROOPS = ["tut-tanks", "tut-infantry", "tut-guns"];
const FIRST = LESSONS[0]!;
const content = FIRST.content;
const attack: Command = { type: "SubmitCombat", side: "axis", assaults: [{ target: H.village, units: ["tut-tanks", "tut-infantry"] }], barrages: [{ target: H.village, units: ["tut-guns"] }] };

describe("the tutorial", () => {
  it("speaks only of rule words and buttons that exist", () => {
    const src = join(import.meta.dirname, "../src/panels");
    const screen = [...readdirSync(src).map((f) => join(src, f)), join(src, "../App.tsx")].map((f) => readFileSync(f, "utf8")).join("\n");
    const known = ["tutorial", "tutorialSupply", "tutorialAir"].map((f) => readFileSync(join(import.meta.dirname, `../src/${f}.ts`), "utf8")).join("\n");
    for (const [, id] of known.matchAll(/\]\((\w+)\)/g)) expect(guideEntry(id!) ?? glossary[id!], id).toBeDefined();
    for (const part of LESSONS.flatMap((l) => l.steps).flatMap((s) => s.parts ?? [])) expect(screen.includes(part.startsWith("view-") ? "data-teach={`view-" : `data-teach="${part}"`), part).toBe(true);
  });

  // 1940 is the seed the game uses; the others show that the lesson does not hang on lucky dice.
  it.each([1940, 1, 2, 3, 4, 5, 6, 7])("leads a player who does as told through every step (dice %i)", { timeout: 30_000 }, (seed) => {
    const p = new Pupil(FIRST, seed);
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
    p.holdOn();
    expect(p.step).toBe("cohesion");
    if (seed === FIRST.seed) expect(p.told).toContain("enter");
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
    const p = new Pupil(FIRST, 1940);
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
    for (const seed of [1940, 11]) {
      const p = new Pupil(FIRST, seed);
      p.playOn();
      expect(p.step).toBe("end");
    }
  });
});
