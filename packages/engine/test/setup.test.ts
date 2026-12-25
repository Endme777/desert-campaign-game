import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameOptions, GameState, UnitSetup } from "../src/index.js";
import { apply, createGame, pieceHex, setupHexes, setupProblems, setupUnits, viewFor } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

/** The border runs so that columns 1 to 5 are west; two free units, a pair of supply units with a dummy, and two points. */
function content(): GameContent {
  const base = testContent(
    [{ ...infantry("a1", "axis", "C0101"), setup: "west" }, infantry("a2", "axis", "C0102"), { ...infantry("c1", "commonwealth", "C0909"), setup: "east" }],
    {
      supply: [
        { side: "axis", hex: "C0103", ammo: 40, fuel: 50 },
        { side: "axis", hex: "C0203", ammo: 10, fuel: 10, count: 2, setup: "supply" },
        { side: "axis", hex: "C0303", ammo: 0, fuel: 0, dummy: true, setup: "supply" },
        { side: "commonwealth", hex: "C1003", ammo: 40, fuel: 50 },
      ],
    },
  );
  return {
    ...base,
    scenario: {
      ...base.scenario,
      setup: {
        border: ["C0506"],
        groups: [
          { id: "west", side: "axis", label: "Anywhere in the west", area: { border: "west" } },
          { id: "supply", side: "axis", label: "In the west, away from the enemy", area: { border: "west", enemyBeyond: 5 } },
          { id: "cars", side: "axis", label: "Armoured cars", points: { type: "armoured-car", count: 2, hex: "C0103" } },
          { id: "east", side: "commonwealth", label: "Anywhere in the east", area: { border: "east" } },
        ],
      },
    },
  };
}

const start = (c: GameContent, options: GameOptions = { setup: ["axis"] }) => createGame(c, 1, options).state;
function run(c: GameContent, s: GameState, ...cmds: Command[]): GameState {
  for (const cmd of cmds) {
    const r = apply(c, s, cmd);
    if (!r.ok) throw new Error(r.error);
    s = r.state;
  }
  return s;
}
const pieces = (s: GameState) => (s.pending.kind === "setup" ? s.pending.pieces : []);
const place = (pieceId: string, to: object): Command => ({ type: "PlaceSetup", side: "axis", pieceId, ...to });
const finish: Command = { type: "FinishSetup", side: "axis" };

describe("setting up", () => {
  it("is skipped unless a side asks for it, and changes nothing if everything is left as suggested", () => {
    const c = content();
    const usual = start(c, {});
    expect(usual.pending.kind).not.toBe("setup");
    expect(run(c, start(c), finish)).toEqual(usual);
  });

  it("offers only what the scenario leaves open, and only hexes in its area", () => {
    const c = content();
    const s = start(c);
    expect(pieces(s).map((p) => p.what)).toEqual(["unit", "supply", "supply", "points", "points"]);
    const hexes = setupHexes(c, s, "a1");
    expect(hexes.has("C0905")).toBe(true);
    expect(hexes.has("C0906")).toBe(false);
    expect(hexes.has("C0101")).toBe(false); // where it is already
    expect(apply(c, s, place("a1", { hex: "C0906" })).ok).toBe(false);
    expect(apply(c, s, place("a2", { hex: "C0105" })).ok).toBe(false);
    expect(run(c, s, place("a1", { hex: "C0905" })).units["a1"]!.hex).toBe("C0905");
  });

  it("keeps supply together, its distance from the enemy and the stacking limit", () => {
    const c = content();
    const s = start(c);
    const real = pieces(s).find((p) => p.what === "supply")!;
    const hexes = setupHexes(c, s, real.id);
    expect(hexes.has("C0905")).toBe(false); // four hexes from c1
    expect(hexes.has("C0103")).toBe(true);
    const full = { ...c, rules: { ...c.rules, supply: { ...c.rules.supply, stackLimit: 2 } } };
    expect(setupHexes(full, s, real.id).has("C0103")).toBe(false);
    const moved = run(c, s, place(real.id, { hex: "C0404" }));
    expect(Object.values(moved.supply).filter((x) => x.hex === "C0404").length).toBe(2);
  });

  it("attaches the points to different units, and gives them back", () => {
    const c = content();
    const s = start(c);
    const [one, two] = pieces(s).filter((p) => p.what === "points");
    const on = run(c, s, place(one!.id, { unitId: "a1" }));
    expect(on.units["a1"]!.elements.at(-1)).toMatchObject({ type: "armoured-car", toe: 1 });
    expect(on.replacements.map((r) => r.id)).toEqual([two!.id]);
    expect(setupUnits(on, two!.id).map((u) => u.id)).toEqual(["a2"]);
    expect(apply(c, on, place(two!.id, { unitId: "a1" })).ok).toBe(false);
    expect(apply(c, on, place(two!.id, { unitId: "c1" })).ok).toBe(false);
    const moved = run(c, on, place(one!.id, { unitId: "a2" }));
    expect(moved.units["a1"]).toEqual(s.units["a1"]);
    expect(run(c, moved, place(one!.id, { unitId: null })).units).toEqual(s.units);
  });

  it("puts everything back on request, then lets the other side set up", () => {
    const c = content();
    const s = start(c, { setup: ["axis", "commonwealth"] });
    const cars = pieces(s).find((p) => p.what === "points")!;
    const back = run(c, s, place("a1", { hex: "C0404" }), place(cars.id, { unitId: "a2" }), { type: "ResetSetup", side: "axis" });
    expect(back.units).toEqual(s.units);
    expect(back.supply).toEqual(s.supply);
    const next = run(c, back, finish);
    expect(next.pending).toMatchObject({ kind: "setup", side: "commonwealth" });
    expect(run(c, next, { type: "FinishSetup", side: "commonwealth" }).pending.kind).not.toBe("setup");
  });

  it("lets units in one hex split up, join and share trucks for nothing, and takes it all back (39.2, 59.42)", () => {
    const base = content();
    const trucks = { light: 0, medium: 6, heavy: 0 };
    const bde: UnitSetup = { ...infantry("bde", "axis", "C0102"), size: "brigade", trucks, elements: [1, 2, 3].map(() => ({ type: "rifles", toe: 4 })) };
    const c = { ...base, scenario: { ...base.scenario, units: [...base.scenario.units, bde] } };
    const s = start(c);
    const member = s.units["bde"]!.members[0]!.id;
    const split = run(c, s, { type: "Detach", side: "axis", unitId: "bde", memberId: member });
    expect(split.units[member]).toMatchObject({ hex: "C0102", cpSpent: 0, cohesion: 0 });
    expect(split.units["bde"]!.cpSpent).toBe(0);
    expect(split.pending.kind).toBe("setup");
    // A detached unit of a formation that stands where the scenario says stays there too.
    expect(pieces(split).some((p) => p.id === member)).toBe(false);
    const again = run(c, split, { type: "Attach", side: "axis", unitId: member, parentId: "bde" });
    expect(again.units[member]).toBeUndefined();
    const given = run(c, again, { type: "TrucksSetup", side: "axis", from: "bde", to: "a2", trucks: { light: 0, medium: 2, heavy: 0 } });
    expect([given.units["bde"]!.trucks.medium, given.units["a2"]!.trucks.medium - s.units["a2"]!.trucks.medium]).toEqual([4, 2]);
    expect(apply(c, given, { type: "TrucksSetup", side: "axis", from: "bde", to: "a1", trucks: { light: 0, medium: 2, heavy: 0 } }).ok).toBe(false);
    const cars = pieces(s).find((p) => p.what === "points")!;
    const back = run(c, given, place(cars.id, { unitId: "a2" }), { type: "ResetSetup", side: "axis" });
    expect(back.units).toEqual(s.units);
    expect(pieces(back)).toEqual(pieces(s));
  });

  it("shares supplies out among dumps within the limits, loads trucks and moves minefields (59.45, 61.36, 63.76)", () => {
    const base = testContent([infantry("a1", "axis", "C0101"), infantry("c1", "commonwealth", "C0909")]);
    const c: GameContent = {
      ...base,
      scenario: {
        ...base.scenario,
        start: { minefields: [{ side: "axis", hex: "C0202", setup: "mines" }, { side: "axis", hex: "C0203", dummy: true, setup: "mines" }] },
        logistics: {
          dumps: [["C0101", 60], ["C0102", 40]].map(([hex, ammo]) => ({ side: "axis" as const, hex: hex as string, ammo: ammo as number, fuel: 100, setup: "dumps" })),
          convoys: [{ side: "axis", hex: "C0101", trucks: { light: 0, medium: 4, heavy: 0 }, setup: "trucks" }],
        },
        setup: {
          groups: [
            { id: "dumps", side: "axis", label: "Dumps", area: { hexes: ["C0101", "C0102"] }, swap: true, share: { max: 0.6 } },
            { id: "trucks", side: "axis", label: "Trucks", area: { sections: ["C"] } },
            { id: "mines", side: "axis", label: "Mines", area: { hexes: ["C0202", "C0203"] }, swap: true, must: ["C0202"] },
          ],
        },
      },
    };
    const s = start(c, { logistics: true, setup: ["axis"] });
    const [one, two] = pieces(s).filter((p) => p.what === "dump");
    const share = (ammo: number): Command => ({ type: "ShareSetup", side: "axis", from: one!.id, to: two!.id, supplies: { ammo, fuel: 0, stores: 0, water: 0 } });
    expect(setupProblems(c, run(c, s, share(20)))).toEqual([]);
    const uneven = run(c, s, share(30));
    expect(setupProblems(c, uneven).map((x) => x.piece.id)).toEqual([two!.id]);
    expect(apply(c, uneven, finish).ok).toBe(false);
    const swapped = run(c, uneven, place(one!.id, { hex: "C0102" }));
    expect(swapped.logistics!.dumps.map((x) => x.hex)).toEqual(["C0102", "C0101"]);
    const convoy = pieces(s).find((p) => p.what === "convoy")!;
    const load = (ammo: number): Command => ({ type: "LoadSetup", side: "axis", pieceId: convoy.id, cargo: { ammo, fuel: 0, stores: 0, water: 0 } });
    expect(apply(c, s, load(500)).ok).toBe(false);
    const loaded = run(c, swapped, load(4));
    expect(loaded.logistics!.convoys[0]!.cargo.ammo).toBe(4);
    const mine = pieces(s).find((p) => p.what === "minefield")!;
    const mines = run(c, loaded, place(mine.id, { hex: "C0203" }));
    expect(mines.minefields.map((m) => m.hex)).toEqual(["C0203", "C0202"]);
    // Which of the places that need one has the dummy is up to the owner.
    expect(setupProblems(c, mines).some((x) => x.piece.what === "minefield")).toBe(false);
    const back = run(c, mines, { type: "ResetSetup", side: "axis" });
    expect(back).toEqual(s);
  });

  it("does not tell the enemy what is free to place", () => {
    const c = content();
    const seen = viewFor(start(c), "commonwealth", c).state;
    expect(pieces(seen)).toEqual([]);
    expect(setupProblems(c, start(c))).toEqual([]);
    expect(pieceHex(start(c), pieces(start(c))[0]!)).toBe("C0101");
  });
});
