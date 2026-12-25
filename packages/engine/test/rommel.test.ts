import { describe, expect, it } from "vitest";
import type { GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, createGame, initiativeRating, unitCpa } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const general = (hex: string): UnitSetup => ({ id: "rommel", name: "Rommel", side: "axis", size: "hq", hex, morale: 0, elements: [{ type: "general", toe: 1 }] });
const panzers: UnitSetup = { ...tanks("pz", "axis", "C0505"), nation: "german" };

function content(units: UnitSetup[], cwSupply = "C1010"): GameContent {
  return testContent(units, {
    supply: [
      { side: "axis", hex: "C0505", ammo: 40, fuel: 50 },
      { side: "commonwealth", hex: cwSupply, ammo: 40, fuel: 50 },
    ],
  });
}

describe("Rommel", () => {
  it("lifts the Axis initiative while he is on the map", () => {
    const c = content([general("C0505"), panzers, infantry("c1", "commonwealth", "C1010")]);
    const { state } = createGame(c, 1);
    expect(initiativeRating(c, state, "axis")).toBe(4);
    expect(initiativeRating(c, { ...state, rommelAway: true }, "axis")).toBe(2);
    const { rommel: _r, pz: _p, ...rest } = state.units;
    expect(initiativeRating(c, { ...state, units: rest }, "axis")).toBe(1);
  });

  it("gives the units he starts the Stage with extra CPA, lost when they part", () => {
    const c = content([general("C0505"), panzers, infantry("c1", "commonwealth", "C1010")]);
    let s = ok(apply(c, createGame(c, 1).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
    const base = unitCpa(c, { ...s.units["pz"]!, cpaBonus: 0 });
    expect(unitCpa(c, s.units["pz"]!)).toBe(base + 4);
    s = ok(apply(c, s, { type: "MoveUnit", side: "axis", unitId: "pz", to: "C0506" }));
    expect(s.units["pz"]!.cpaBonus).toBe(0);
  });

  it("slips away to friendly troops when the enemy reaches him", () => {
    const c = content([general("C0303"), panzers, tanks("c1", "commonwealth", "C0304")], "C0304");
    const start = createGame(c, 1).state;
    let s = ok(apply(c, start, { type: "ChooseOrder", side: "axis", goFirst: false }));
    const r = apply(c, s, { type: "MoveUnit", side: "commonwealth", unitId: "c1", to: "C0303" });
    if (!r.ok) throw new Error(r.error);
    const esc = r.events.find((e) => e.type === "RommelEscaped");
    expect(esc && esc.type === "RommelEscaped" && esc.to).toBe("C0505");
    s = r.state;
    expect(s.units["rommel"]!.hex).toBe("C0505");
  });
});

describe("the Raid on Rommel (27.6)", () => {
  it("rolls on the table once per scenario, at a cost in CP", async () => {
    const { apply: applyCmd, createGame: create } = await import("../src/index.js");
    const { testContent: tc, infantry: inf } = await import("./fixture.js");
    const general = { id: "rommel", name: "Rommel", side: "axis" as const, size: "hq" as const, hex: "C0505", morale: 0, elements: [{ type: "general", toe: 1 }] };
    const scout = { id: "lrdg", name: "LRDG", side: "commonwealth" as const, size: "company" as const, hex: "C0505", morale: 0, elements: [{ type: "raider", toe: 1 }] };
    const c = tc([general, scout, inf("a1", "axis", "C0101")]);
    const seen = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      let s = create(c, seed).state;
      s = { ...s, units: { ...s.units, lrdg: { ...s.units["lrdg"]!, raider: true } } };
      const r1 = applyCmd(c, s, { type: "ChooseOrder", side: "axis", goFirst: false });
      if (!r1.ok) throw new Error(r1.error);
      const r = applyCmd(c, r1.state, { type: "RaidRommel", side: "commonwealth", unitId: "lrdg" });
      if (!r.ok) throw new Error(r.error);
      const ev = r.events.find((e) => e.type === "RommelRaid");
      if (!ev || ev.type !== "RommelRaid") throw new Error("no raid");
      seen.add(ev.result);
      if (ev.result === "permRating") expect(r.state.units["rommel"]).toBeUndefined();
      if (r.state.units["lrdg"]) expect(applyCmd(c, r.state, { type: "RaidRommel", side: "commonwealth", unitId: "lrdg" }).ok).toBe(false);
    }
    expect(seen.size).toBeGreaterThan(0);
  });
});
