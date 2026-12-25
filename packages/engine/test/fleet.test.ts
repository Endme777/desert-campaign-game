import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameState } from "../src/index.js";
import { apply, bombardStrength, coastalHexes, createGame } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** Row 10 is sea, so row 09 is the coast. */
function content(): GameContent {
  const c = testContent([infantry("a1", "axis", "C0905"), infantry("c1", "commonwealth", "C0105")], {
    terrainAt: (id) => (id.slice(1, 3) === "10" ? "sea" : "clear"),
  });
  return {
    ...c,
    scenario: {
      ...c.scenario,
      lastTurn: 2,
      fixedInitiative: { 1: "commonwealth" },
      fleetFromTurn: 1,
      ships: [
        { id: "big", name: "Big Gun", kind: "BB", gun: 4, aa: 6, at: "port" },
        { id: "small", name: "Small Gun", kind: "DD", gun: 1, aa: 2, at: "malta" },
      ],
    },
  };
}

describe("the Mediterranean Fleet", () => {
  it("finds the coast", () => {
    expect(coastalHexes(content())).toContain("C0905");
  });

  it("asks the Commonwealth where to send its ships after the order is chosen", () => {
    const c = content();
    const { state } = createGame(c, 1);
    const s = ok(apply(c, state, { type: "ChooseOrder", side: "commonwealth", goFirst: true }));
    expect(s.pending).toEqual(expect.objectContaining({ kind: "fleet", side: "commonwealth", ships: ["big", "small"] }));
    // A ship at Malta can only come home.
    expect(apply(c, s, { type: "AssignFleet", side: "commonwealth", assignments: [{ shipId: "small", hex: "C0905" }] }).ok).toBe(false);
  });

  it("pins last only to the end of the Combat Segment (12.44), though construction stays halted for the Stage (24.23)", () => {
    const c = content();
    let pinned = 0;
    for (let seed = 1; seed <= 40; seed++) {
      let s = ok(apply(c, createGame(c, seed).state, { type: "ChooseOrder", side: "commonwealth", goFirst: true }));
      s = ok(apply(c, s, { type: "AssignFleet", side: "commonwealth", assignments: [{ shipId: "big", hex: "C0904" }, { shipId: "small", hex: "port" }] }));
      s = ok(apply(c, s, { type: "EndMovement", side: "commonwealth" }));
      const r = apply(c, s, { type: "SubmitCombat", side: "commonwealth", assaults: [], barrages: [], ships: [{ shipId: "big", target: "C0905" }] });
      if (!r.ok) throw new Error(r.error);
      const a1 = r.state.units.a1;
      if (!a1) continue;
      expect(a1.pinned).toBe(false);
      if (a1.pinnedThisStage) pinned++;
    }
    expect(pinned).toBeGreaterThan(0);
  });

  it("bombards from the coast, then must go home to port", () => {
    const c = content();
    const { state } = createGame(c, 1);
    let s = ok(apply(c, state, { type: "ChooseOrder", side: "commonwealth", goFirst: true }));
    s = ok(apply(c, s, { type: "AssignFleet", side: "commonwealth", assignments: [{ shipId: "big", hex: "C0904" }, { shipId: "small", hex: "port" }] }));
    const big = s.ships.find((x) => x.id === "big")!;
    expect(big.at).toBe("C0904");
    expect(bombardStrength(c, big, "C0904")).toBe(4);
    expect(bombardStrength(c, big, "C0905")).toBe(2); // the next hex, at half strength
    expect(s.ships.find((x) => x.id === "small")!.at).toBe("port");
    // Commonwealth combat: the ship fires on the Italians next door.
    s = ok(apply(c, s, { type: "EndMovement", side: "commonwealth" }));
    expect(s.pending.kind).toBe("combat");
    const r = apply(c, s, { type: "SubmitCombat", side: "commonwealth", assaults: [], barrages: [], ships: [{ shipId: "big", target: "C0905" }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.events.some((e) => e.type === "Barrage" && e.ship === "big")).toBe(true);
    // A ship fires once a Stage.
    let t = r.state;
    const again = apply(c, t, { type: "SubmitCombat", side: "commonwealth", assaults: [], barrages: [], ships: [{ shipId: "big", target: "C0905" }] });
    expect(again.ok).toBe(false);
    // At the end of the Stage it is back in port and has to stay there a while.
    for (let i = 0; i < 50 && t.clock.stage === 1 && t.pending.kind !== "gameOver"; i++) {
      const p = t.pending;
      let cmd: Command;
      if (p.kind === "movement" || p.kind === "combat") cmd = { type: "EndPhase", side: p.side };
      else if (p.kind === "patrol") cmd = { type: "SubmitPatrols", side: p.side, patrols: [] };
      else if (p.kind === "retreatBeforeAssault") cmd = { type: "RetreatBeforeAssault", side: p.side, units: [] };
      else break;
      t = ok(apply(c, t, cmd));
    }
    const home = t.ships.find((x) => x.id === "big")!;
    expect(home.at).toBe("port");
    expect(home.portStages).toBeGreaterThan(0);
  });
});
