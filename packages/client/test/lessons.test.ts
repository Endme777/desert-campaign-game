import { describe, expect, it } from "vitest";
import { TUTORIAL_HEXES as H } from "@desert/content";
import type { Command } from "@desert/engine";
import type { Lesson } from "../src/lessons.js";
import { LESSONS } from "../src/lessons.js";
import { Pupil } from "./pupil.js";

const TROOPS = ["tut-tanks", "tut-infantry", "tut-guns"];
const side = "axis" as const;
const lesson = (id: Lesson["id"]) => LESSONS.find((l) => l.id === id)!;
const attack = (target: string): Command => ({ type: "SubmitCombat", side, assaults: [{ target, units: ["tut-tanks", "tut-infantry"] }], barrages: [{ target, units: ["tut-guns"] }] });
const go: Command = { type: "ChooseOrder", side, goFirst: true };
const fight: Command = { type: "EndMovement", side, fight: true };
const finish: Command = { type: "EndPhase", side };

/** Patrols are offered where no assault was made; none are sent. */
function noPatrol(p: Pupil) {
  if (p.state.pending.kind === "patrol") p.give({ type: "SubmitPatrols", side, patrols: [] });
}
/** The last order of a Stage: its report opens with the next one, and is read. */
function endStage(p: Pupil, last: Command, step: string) {
  p.screen.reading = "stage";
  p.give(last);
  noPatrol(p);
  expect(p.step).toBe(step);
  p.see({ reading: null });
}

describe("the tutorials on supply and the air", () => {
  it("are there beside the first one", () => {
    expect(LESSONS.map((l) => l.id)).toEqual(["first", "supply", "air"]);
    for (const l of LESSONS) expect(new Set(l.steps.map((s) => s.id)).size).toBe(l.steps.length);
  });

  it.each([1940, 1, 2, 3, 4, 5, 6, 7])("supply: leads a player who does as told through every step (dice %i)", { timeout: 30_000 }, (seed) => {
    const p = new Pupil(lesson("supply"), seed);
    p.next();
    p.next();
    expect(p.step).toBe("ships");
    const ships = p.state.pending;
    if (ships.kind !== "navalConvoys") throw new Error("no ships");
    p.give({ type: "PlanNavalConvoys", side, lanes: [{ lane: ships.lanes[0]!, cargo: { ammo: 20, fuel: 1000, stores: 100, water: 0 } }] });
    expect(p.step).toBe("order");
    p.give(go);
    expect(p.step).toBe("port");
    p.see({ selectedHex: H.port });
    p.next();
    p.see({ selectedHex: H.village });
    expect(p.step).toBe("frontDump");
    p.next();
    expect(p.step).toBe("toCombat");
    p.give(fight);
    expect(p.step).toBe("attack");
    p.screen.reading = "battle";
    p.give(attack(H.block));
    expect(p.step).toBe("report");
    p.see({ reading: null });
    expect(p.step).toBe("empty");
    expect(p.state.units["tut-guns"]!.log!.ammo).toBe(0);
    p.see({ view: "supply" });
    expect(p.step).toBe("finish");
    p.give(finish);
    expect(p.step).toBe("convoy");
    const cv = p.state.pending;
    if (cv.kind !== "convoys") throw new Error("no convoys");
    endStage(p, { type: "MoveConvoys", side, orders: [{ convoyId: cv.convoys[0]!, load: { ammo: 80, fuel: 0, stores: 0, water: 0 }, to: H.village, unload: "all" }] }, "stageReport");
    expect(p.step).toBe("order2");
    p.give(go);
    expect(p.step).toBe("refilled");
    // What the coach promises: the convoy has filled the guns again.
    expect(p.state.units["tut-guns"]!.log!.ammo).toBe(24);
    p.next();
    for (const unitId of TROOPS) p.give({ type: "MoveUnit", side, unitId, to: H.farGate });
    expect(p.step).toBe("attack2");
    p.give(fight);
    p.give(attack(H.far));
    expect(p.step).toBe("finish2");
    p.give(finish);
    expect(p.step).toBe("quartermaster");
    endStage(p, { type: "MoveConvoys", side, orders: [] }, "stageReport2");
    p.next();
    expect(p.step).toBe("alone");
    p.playOn();
    expect(p.step).toBe("end");
  });

  it.each([1940, 1, 2, 3, 4, 5, 6, 7])("air: leads a player who does as told through every step (dice %i)", { timeout: 30_000 }, (seed) => {
    const p = new Pupil(lesson("air"), seed);
    p.next();
    p.give(go);
    expect(p.step).toBe("field");
    p.see({ selectedHex: H.field });
    p.next();
    p.see({ view: "air" });
    expect(p.step).toBe("rangeSeen");
    p.see({ view: "none" });
    expect(p.step).toBe("recon");
    p.give({ type: "AssignAirMissions", side, missions: [{ squadronId: "1-Scouts", type: "Ro37bis", planes: 6, kind: "recon", target: H.village }] });
    expect(p.step).toBe("reconResult");
    p.next();
    p.next();
    expect(p.step).toBe("wait");
    endStage(p, finish, "stageReport");
    p.give(go);
    expect(p.step).toBe("raid");
    p.next();
    p.give({ type: "AssignAirMissions", side, missions: [{ squadronId: "3-Bombers", type: "SM79", planes: 9, kind: "bomb", target: H.village, targetKind: "units" }, { squadronId: "2-Fighters", type: "CR42", planes: 9, kind: "cap", target: H.village }] });
    expect(p.step).toBe("raidResult");
    p.next();
    for (const unitId of TROOPS) p.give({ type: "MoveUnit", side, unitId, to: H.gate });
    expect(p.step).toBe("assault");
    for (let i = 0; i < 3 && p.step === "assault"; i++) {
      p.give(fight);
      p.give(attack(H.village));
    }
    if (p.step === "enter") p.give({ type: "MoveUnit", side, unitId: "tut-infantry", to: H.village });
    p.holdOn();
    expect(p.step).toBe("finish");
    endStage(p, finish, "stageReport2");
    p.give(go);
    expect(p.step).toBe("staff");
    p.give({ type: "AssignAirMissions", side, missions: [] });
    expect(p.step).toBe("alone");
    p.playOn();
    expect(p.step).toBe("end");
    if (seed === p.lesson.seed) {
      expect(p.state.result?.winner).toBe("axis");
      // With these dice the enemy stops right beside the village, which would throw a careless winner out again.
      expect(p.told).toContain("hold");
    }
  });

  it("supply: goes on to the attack, or to the convoy, with a player in a hurry", () => {
    const start = () => {
      const p = new Pupil(lesson("supply"));
      p.give({ type: "PlanNavalConvoys", side, lanes: [] });
      p.give(go);
      expect(p.step).toBe("port");
      return p;
    };
    const eager = start();
    eager.give(fight);
    expect(eager.step).toBe("attack");
    const shy = start();
    shy.give(finish);
    expect(shy.step).toBe("convoy");
  });

  it.each(["supply", "air"] as const)("%s: catches up with a player who does not listen", { timeout: 60_000 }, (id) => {
    const idle = new Pupil(lesson(id));
    const nothing: Partial<Record<string, () => Command>> = {
      initiative: () => ({ ...go, goFirst: false }) as Command,
      movement: () => finish,
      combat: () => finish,
      patrol: () => ({ type: "SubmitPatrols", side, patrols: [] }),
      convoys: () => ({ type: "MoveConvoys", side, orders: [] }),
      airMissions: () => ({ type: "AssignAirMissions", side, missions: [] }),
      navalConvoys: () => ({ type: "PlanNavalConvoys", side, lanes: [] }),
    };
    for (let i = 0; i < 60 && nothing[idle.state.pending.kind]; i++) idle.give(nothing[idle.state.pending.kind]!());
    idle.playOn();
    expect(idle.step).toBe("end");
    for (const seed of [1940, 11]) {
      const p = new Pupil(lesson(id), seed);
      p.playOn();
      expect(p.step).toBe("end");
    }
  });
});
