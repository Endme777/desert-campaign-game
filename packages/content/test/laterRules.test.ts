import { describe, expect, it } from "vitest";
import { clearsMines, createGame, tankSquad, upgradeTargets } from "@desert/engine";
import type { GameContent, GameState, Unit } from "@desert/engine";
import { availableContent } from "../src/index.js";

const all = availableContent;
const named = (id: string): GameContent => all.find((c) => c.scenario.id === id)!;
/** Everybody who is there at the start or comes later. */
const army = (c: GameContent) => [...c.scenario.units, ...(c.scenario.reinforcements ?? []).map((r) => r.unit)];
const LATE = ["crusader-1941", "el-alamein-1942", "long-retreat-1942", "full-war-1940", "full-war-1941"];

describe("rules of the later war", () => {
  it("brings squadrons that repair tanks at the front to both sides", () => {
    for (const id of LATE) {
      const nations = army(named(id)).map((u) => tankSquad(named(id), u as unknown as Unit));
      expect(nations, id).toContain("commonwealth");
      expect(nations.filter((n) => n === "german"), id).toHaveLength(1);
    }
  });

  it("brings two battalions of mine-clearing tanks in October 1942", () => {
    const c = named("el-alamein-1942");
    const { state } = createGame(c, 1);
    for (const id of ["bri-42-rtr", "bri-44-rtr"]) expect(clearsMines(c, state.units[id]!)).toBe(true);
    for (const id of ["full-war-1940", "full-war-1941"]) expect(named(id).scenario.reinforcements!.filter((r) => ["bri-42-rtr", "bri-44-rtr"].includes(r.unit.id)).map((r) => r.turn)).toEqual([99, 99]);
  });

  it("lets Stuarts strengthen the armoured cars, but not the cavalry of the infantry divisions", () => {
    const c = named("crusader-1941");
    const start = createGame(c, 1, { logistics: true }).state;
    const state = { ...start, replacements: [{ id: "rp", side: "commonwealth", type: "stuart", toe: 3, hex: "E3701", trainingLeft: 0, unitId: null }] } as unknown as GameState;
    const units = upgradeTargets(c, state, "commonwealth", "rp").map((t) => t.unitId);
    expect(units).toContain("bri-kdg");
    expect(units).not.toContain("nz-cavalry");
  });

  it("opens Crete and perhaps Bizerta from June 1941 on", () => {
    for (const id of ["race-to-tobruk-1941", ...LATE]) {
      const { air, logistics } = named(id).scenario;
      expect(air!.facilities.find((f) => f.hex === "CRETE")?.fromTurn, id).toBe(35);
      expect(logistics!.lanes!.filter((l) => l.byDice).map((l) => l.fromTurn), id).toEqual([35]);
      expect(logistics!.rear!.stations.some((s) => s.id === "bizerta" && s.opensLate), id).toBe(true);
      const bombers = air!.squadrons.filter((q) => q.nation === "german" && q.planes.some((p) => ["He111", "Ju88D"].includes(p.type)));
      const planes = (hexes?: string[]) => bombers.filter((q) => !hexes || hexes.includes(q.hex)).reduce((n, q) => n + q.planes.reduce((m, p) => m + p.count, 0), 0);
      expect(planes(["ITALY", "CRETE"]), id).toBeGreaterThanOrEqual(planes() * 0.75);
      if (named(id).scenario.firstTurn >= 35) expect(planes(["CRETE"]), id).toBeGreaterThanOrEqual(planes() * 0.5);
    }
  });
});
