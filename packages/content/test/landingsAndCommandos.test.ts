import { describe, expect, it } from "vitest";
import type { GameContent, GameState, Unit } from "@desert/engine";
import { apply, createGame, diversionClosed, divertible, escortFor, formRaiderError, planeRaidError } from "@desert/engine";
import { availableContent } from "../src/index.js";

const byId = (id: string) => availableContent.find((c) => c.id === id)!;
const copy = (s: GameState) => JSON.parse(JSON.stringify(s)) as { -readonly [K in keyof GameState]: GameState[K] } & { units: Record<string, Unit> };
const orders = (s: ReturnType<typeof copy>, side: "axis" | "commonwealth") => {
  (s as { pending: unknown }).pending = { kind: "movement", side, segment: 1, half: 0 };
  return s;
};

describe("the second port (20.15)", () => {
  it.each(["race-to-tobruk-1941", "crusader-1941", "full-war-1940", "full-war-1941"])("%s has battalions that may land at Benghazi", (id) => {
    const c = byId(id);
    const { state } = createGame(c, 1);
    const all = divertible(c, state, "axis");
    expect(all.length).toBeGreaterThan(0);
    for (const r of all) expect([r.unit.id, r.lands!.turn * 3 + r.lands!.stage < r.turn * 3 + r.stage]).toEqual([r.unit.id, true]);
    const s = orders(copy(state), "axis");
    const r = apply(c, s as GameState, { type: "Divert", side: "axis", unitId: all[0]!.unit.id, on: true });
    expect(r.ok ? r.state.divert : r.error).toEqual([all[0]!.unit.id]);
  });

  it.each([{}, { logistics: true }])("opens while the Axis holds Benghazi and no enemy stands at Mersa Matruh or west of it (%o)", (mode) => {
    const c = byId("full-war-1941");
    const where = (name: string) => c.map.places.find((p) => p.name === name)!.hex;
    const enemyAt = (hex: string, blocked = 0) => {
      const s = copy(createGame(c, 1, mode).state);
      for (const u of Object.values(s.units)) if (u.side === "commonwealth") s.units[u.id] = { ...u, hex };
      s.control = { ...s.control, [where("Benghazi")]: "axis" };
      if (s.logistics) s.logistics = { ...s.logistics, ports: { ...s.logistics.ports, [where("Benghazi")]: { ...s.logistics.ports![where("Benghazi")]!, blocked } } };
      return diversionClosed(c, s as GameState);
    };
    expect(enemyAt(where("Alexandria"))).toBeNull();
    expect(enemyAt(where("El Daba"))).toBeNull();
    expect(enemyAt(where("Mersa Matruh"))).toMatch(/too far west/);
    expect(enemyAt(where("Tobruk"))).toMatch(/too far west/);
    if ("logistics" in mode) expect(enemyAt(where("Alexandria"), 1)).toMatch(/below the level/);
    expect(c.scenario.logistics!.ports!.find((p) => p.name === "Benghazi")!.troopShare).toBe(0.25);
  });
});

describe("the Special Air Service (27.8)", () => {
  const scenarios: [string, (c: GameContent) => Unit][] = ["crusader-1941", "el-alamein-1942", "long-retreat-1942"].map((id) => [id, (c) => createGame(c, 1).state.units["bri-sas"]!]);
  it.each(scenarios)("travels with the desert raiders in %s", (id, sas) => {
    const c = byId(id);
    const { state } = createGame(c, 1);
    const armoured = Object.values(state.units).find((u) => formRaiderError(c, state, "commonwealth", u.id) === null)!;
    const formed = apply(c, orders(copy(state), "commonwealth") as GameState, { type: "FormRaider", side: "commonwealth", unitId: armoured.id });
    if (!formed.ok) throw new Error(formed.error);
    const s = orders(copy(formed.state), "commonwealth");
    const raider = Object.values(s.units).find((u) => u.raider)!;
    s.units[raider.id] = { ...raider, hex: sas(c).hex };
    expect(escortFor(c, s as GameState, "commonwealth", "bri-sas")?.id).toBe(raider.id);
    const joined = apply(c, s as GameState, { type: "JoinRaider", side: "commonwealth", unitId: "bri-sas" });
    expect(joined.ok ? joined.state.units["bri-sas"]!.escort : joined.error).toBe(raider.id);
  });

  it("joins the whole war in November 1941, as a unit that raids airfields", () => {
    for (const id of ["full-war-1940", "full-war-1941"]) {
      const c = byId(id);
      const r = c.scenario.reinforcements!.find((x) => x.unit.id === "bri-sas")!;
      expect(r.turn).toBe(55);
      expect(c.rules.commandos!.units["bri-sas"]).toMatchObject({ escortCpa: 30, raid: { cp: 3 } });
      expect(r.unit.airborne).toBe(true);
    }
    const c = byId("crusader-1941");
    expect(planeRaidError(c, createGame(c, 1, { logistics: true, air: true }).state, "commonwealth", "bri-sas", "A5517")).not.toMatch(/Only the Special Air Service/);
  });
});
