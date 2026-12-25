import { describe, expect, it } from "vitest";
import type { GameState, UnitSetup } from "@desert/engine";
import { apply, createGame, viewFor } from "@desert/engine";
import { infantry, tanks, testContent } from "../../engine/test/fixture.js";
import { filterForces, forcesOf } from "../src/forces.js";
import { groupReach } from "../src/group.js";
import { battleGroupMates, counterFor, unitOrders } from "../src/orders.js";

const brigade: UnitSetup = {
  id: "bde",
  name: "Test Brigade",
  short: "Bde",
  side: "axis",
  size: "brigade",
  hex: "C0505",
  morale: 0,
  elements: [
    { type: "hq", toe: 1 },
    { type: "rifles", toe: 6 },
    { type: "rifles", toe: 6 },
    { type: "field-gun", toe: 4 },
  ],
};

function setup(extra: UnitSetup[] = []) {
  const content = testContent([brigade, ...extra, infantry("c1", "commonwealth", "C1010")], {
    supply: [
      { side: "axis", hex: "C0505", ammo: 40, fuel: 50 },
      { side: "commonwealth", hex: "C1009", ammo: 40, fuel: 50 },
    ],
  });
  const r = apply(content, createGame(content, 4).state, { type: "ChooseOrder", side: "axis", goFirst: true });
  if (!r.ok) throw new Error(r.error);
  return { content, state: r.state };
}

function after(content: ReturnType<typeof setup>["content"], state: GameState, cmd: Parameters<typeof apply>[2]): GameState {
  const r = apply(content, state, cmd);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

describe("your forces", () => {
  it("lists every unit of the player once, and none of the enemy's", () => {
    const { content, state } = setup([infantry("a1", "axis", "C0404"), tanks("t1", "axis", "C0303")]);
    const ids = forcesOf(content, viewFor(state, "axis", content).state, "axis").flatMap((g) => g.rows.map((r) => r.id));
    expect([...ids].sort()).toEqual(["a1", "bde", "t1"]);
  });

  it("puts a detached battalion below its formation", () => {
    const { content, state } = setup([infantry("a1", "axis", "C0404")]);
    const s = after(content, state, { type: "Detach", side: "axis", unitId: "bde", memberId: "bde.1" });
    const group = forcesOf(content, s, "axis").find((g) => g.id === "bde")!;
    expect(group.rows.map((r) => [r.id, r.depth])).toEqual([["bde", 0], ["bde.1", 1]]);
  });

  it("finds a unit by the battalions inside it, by its kind and by its place", () => {
    const { content, state } = setup([tanks("t1", "axis", "C0303")]);
    const all = forcesOf(content, state, "axis");
    const found = (q: string) => filterForces(all, "all", q).flatMap((g) => g.rows.map((r) => r.id));
    expect(found("brigade: ")).toEqual(["bde"]);
    expect(found("tank")).toContain("t1");
    expect(found("c0303")).toEqual(["t1"]);
    expect(found("nothing like it")).toEqual([]);
  });

  it("filters by what is wrong with a unit", () => {
    const { content, state } = setup([infantry("a1", "axis", "C0404")]);
    const worn: GameState = { ...state, units: { ...state.units, a1: { ...state.units["a1"]!, cohesion: -12 } } };
    const ids = (s: GameState) => filterForces(forcesOf(content, s, "axis"), "worn", "").flatMap((g) => g.rows.map((r) => r.id));
    expect(ids(state)).toEqual([]);
    expect(ids(worn)).toEqual(["a1"]);
  });
});

describe("moving several units together", () => {
  it("offers only hexes that all can reach and stack in", () => {
    const { content, state } = setup([infantry("a1", "axis", "C0404"), tanks("t1", "axis", "C0404")]);
    const together = groupReach(content, state, ["a1", "t1"]);
    const [one, two] = [groupReach(content, state, ["a1"]), groupReach(content, state, ["t1"])];
    expect(together.cost.size).toBeGreaterThan(1);
    for (const h of together.cost.keys()) expect(one.cost.has(h) && two.cost.has(h)).toBe(true);
    let s = state;
    const to = [...together.cost.keys()].find((h) => h !== "C0404")!;
    for (const unitId of ["a1", "t1"]) s = after(content, s, { type: "MoveUnit", side: "axis", unitId, to });
    expect([s.units["a1"]!.hex, s.units["t1"]!.hex]).toEqual([to, to]);
  });
});

describe("orders for a unit", () => {
  /** An order is open exactly when the engine takes it. */
  const check = (content: ReturnType<typeof setup>["content"], state: GameState) => {
    let open = 0;
    for (const u of Object.values(state.units)) {
      if (u.side !== "axis") continue;
      for (const o of unitOrders(content, viewFor(state, "axis", content).state, "axis", u.id)) {
        expect([o.id, apply(content, state, o.command).ok]).toEqual([o.id, o.blocked === null]);
        if (!o.blocked) open++;
      }
    }
    return open;
  };
  const engineers: UnitSetup = { id: "eng", name: "Engineers", side: "axis", size: "battalion", hex: "C0505", morale: 0, elements: [{ type: "sappers", toe: 2 }] };

  it("matches what the engine allows before anything has moved, and after", () => {
    const { content, state } = setup([infantry("a1", "axis", "C0505"), infantry("a2", "axis", "C0404"), engineers]);
    expect(check(content, state)).toBeGreaterThan(5);
    const moved = after(content, state, { type: "MoveUnit", side: "axis", unitId: "a2", to: "C0403" });
    expect(check(content, moved)).toBeGreaterThan(0);
    const reserve = unitOrders(content, moved, "axis", "a1").find((o) => o.id === "reserve")!;
    expect(reserve.blocked).toMatch(/before any of your units has moved/);
  });

  it("gives no orders for enemy units, and none in the enemy's movement", () => {
    const { content, state } = setup([infantry("a1", "axis", "C0505")]);
    expect(unitOrders(content, state, "axis", "c1")).toEqual([]);
    const theirs: GameState = { ...state, pending: { kind: "movement", side: "commonwealth", movableUnits: [] } };
    expect(unitOrders(content, theirs, "axis", "bde").every((o) => o.blocked !== null)).toBe(true);
  });

  it("finds a unit again in the counter that took it in", () => {
    const { content, state } = setup([infantry("a1", "axis", "C0505")]);
    const s = after(content, state, { type: "Attach", side: "axis", unitId: "a1", parentId: "bde" });
    expect(s.units["a1"]).toBeUndefined();
    expect(counterFor(s, "a1")?.id).toBe("bde");
  });

  it("names the units that can form a battle group", () => {
    const { content, state } = setup([infantry("a1", "axis", "C0404"), infantry("a2", "axis", "C0404")]);
    expect(battleGroupMates(content, state, "axis", "a1").map((u) => u.id)).toEqual(["a2"]);
    expect(battleGroupMates(content, state, "axis", "bde")).toEqual([]);
  });
});
