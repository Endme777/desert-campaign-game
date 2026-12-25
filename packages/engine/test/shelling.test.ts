import { describe, expect, it } from "vitest";
import type { GameContent, GameState, HexId, SiteKind, UnitSetup } from "../src/index.js";
import { airMissionError, apply, constructionError, createGame, fortLevel, railAt, siteTargets, stepCost } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

type Result = ReturnType<typeof apply>;
function ok(r: Result): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}
const guns = (id: string, side: "axis" | "commonwealth", hex: string, toe = 6): UnitSetup => ({ id, name: id, side, size: "battalion", hex, morale: 0, elements: [{ type: "field-gun", toe }] });
const full = { ammo: 1000, fuel: 1000, stores: 1000, water: 1000 };

/** A road and a railroad side by side, a fort, a dump and an airfield of the Axis, all next to C0505; every shot hits. */
function content(units: UnitSetup[], hits = 1): GameContent {
  const c = testContent([infantry("far", "axis", "C1010"), ...units]);
  const always = (n: number) => ({ columns: [1], rows: [[{ upTo: 66, result: n }]] });
  const line = (row: string) => Array.from({ length: 7 }, (_, i) => [`C${row}0${i + 1}`, `C${row}0${i + 2}`] as [HexId, HexId]);
  const air = c.rules.air!;
  return {
    ...c,
    map: { ...c.map, roads: line("04"), railroads: line("06"), places: [{ name: "Fort", hex: "C0504", kind: "town", fortification: 2 }] },
    rules: {
      ...c.rules,
      weather: undefined,
      air: { ...air, bombing: { ...air.bombing, dump: always(hits * 10), facility: always(hits), fortification: always(hits), road: always(hits), railroad: always(hits), barrageColumns: [1] } },
    },
    scenario: {
      ...c.scenario,
      lastTurn: 3,
      logistics: { dumps: [{ side: "commonwealth", hex: "C0505", ...full }, { side: "axis", hex: "C0506", ...full }], convoys: [], ports: [] },
      air: { facilities: [{ hex: "C0506", kind: "airfield", side: "axis" }], squadrons: [] },
    },
  } as GameContent;
}
function start(c: GameContent): GameState {
  const s = createGame(c, 1, { logistics: true, air: true }).state;
  return ok(apply(c, { ...s, pending: { kind: "movement", side: "commonwealth", movableUnits: ["g"] }, clock: { ...s.clock, activeSide: "commonwealth" } } as GameState, { type: "EndMovement", side: "commonwealth", fight: true }));
}
const fire = (c: GameContent, s: GameState, target: HexId, site: SiteKind, units = ["g"]) => apply(c, s, { type: "SubmitCombat", side: "commonwealth", assaults: [], barrages: [{ target, units, site }] });

describe("shelling places (12.5)", () => {
  it("offers what is next to the guns, and nothing where friends stand", () => {
    const c = content([guns("g", "commonwealth", "C0505"), infantry("i", "commonwealth", "C0404")]);
    const s = start(c);
    expect(s.pending).toMatchObject({ kind: "combat", targets: [] });
    const all = Object.fromEntries(siteTargets(c, s, "commonwealth").map((t) => [t.hex, t.kinds]));
    expect(all["C0504"]).toContain("fortification");
    expect(all["C0506"]).toEqual(["dump", "facility"]);
    expect(all["C0404"]).toBeUndefined();
    expect(fire(c, s, "C0506", "road").ok).toBe(false);
  });

  it("turns a road into a track until engineers mend it, and cuts a railroad", () => {
    const sap: UnitSetup = { id: "e", name: "e", side: "commonwealth", size: "company", hex: "C0505", morale: 0, elements: [{ type: "sappers", toe: 2 }] };
    const c = content([guns("g", "commonwealth", "C0505"), guns("h", "commonwealth", "C0505"), sap]);
    let s = start(c);
    const at = (row: string) => siteTargets(c, s, "commonwealth").find((t) => t.hex.startsWith(`C${row}`))!.hex;
    const road = at("04");
    const rail = at("06");
    const next = `C04${String(Number(road.slice(3)) - 1).padStart(2, "0")}`;
    expect(stepCost(c, "vehicle", next, road, s)).toBe(0.5);
    expect(railAt(c, s.works, rail)).toBe(true);
    const r = apply(c, s, { type: "SubmitCombat", side: "commonwealth", assaults: [], barrages: [{ target: road, units: ["g"], site: "road" }, { target: rail, units: ["h"], site: "railroad" }] });
    s = ok(r);
    expect(s.works!.roadsCut).toEqual([road]);
    expect(railAt(c, s.works, rail)).toBe(false);
    expect(stepCost(c, "vehicle", next, road, s)).toBe(1);
    expect(siteTargets(c, s, "commonwealth").find((t) => t.hex === road)).toBeUndefined();
    const on = { ...s, units: { ...s.units, e: { ...s.units["e"]!, hex: road } }, logistics: { ...s.logistics!, dumps: [...s.logistics!.dumps, { id: "x", side: "commonwealth" as const, hex: road, ...full }] } };
    expect(constructionError(c, { ...on, pending: { kind: "movement", side: "commonwealth", movableUnits: ["e"] }, clock: { ...on.clock, segment: 1 } } as GameState, "commonwealth", "road", ["e"])).toBeNull();
  });

  it("wears down a dump, an airfield and a fortification, the last by one level a Stage", () => {
    const c = content([guns("g", "commonwealth", "C0505"), guns("h", "commonwealth", "C0505"), guns("k", "commonwealth", "C0505")]);
    const s = start(c);
    const level = s.air!.facilities[0]!.level;
    const t = ok(apply(c, s, { type: "SubmitCombat", side: "commonwealth", assaults: [], barrages: [{ target: "C0506", units: ["g"], site: "dump" }, { target: "C0506", units: ["h"], site: "facility" }, { target: "C0504", units: ["k"], site: "fortification" }] }));
    expect(t.logistics!.dumps.find((x) => x.side === "axis")!.fuel).toBe(900);
    expect(t.air!.facilities[0]!.level).toBe(level - 1);
    expect(fortLevel(c, t, "C0504")).toBe(1);
    expect(t.stageCombat.razed).toEqual(["C0504"]);
    expect(t.units["g"]!.cpSpent).toBeGreaterThan(0);
    const again = ok(fire(c, { ...t, pending: s.pending }, "C0504", "fortification"));
    expect(fortLevel(c, again, "C0504")).toBe(1);
  });
});

describe("what is bombed at night (41.4)", () => {
  it("is a city, a port, a railroad or a road on the coast, not troops", () => {
    const c0 = content([guns("g", "commonwealth", "C0505")]);
    const c = { ...c0, scenario: { ...c0.scenario, air: { ...c0.scenario.air!, facilities: [{ hex: "C1010", kind: "airfield", side: "axis" }], squadrons: [{ id: "b", side: "axis", nation: "italian", hex: "C1010", planes: [{ type: "demo-bomber", count: 6, ready: 6 }] }] } } } as GameContent;
    let p = ok(apply(c, createGame(c, 1, { logistics: true, air: true }).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
    if (p.pending.kind === "airMissions" && p.pending.side === "commonwealth") p = ok(apply(c, p, { type: "AssignAirMissions", side: "commonwealth", missions: [] }));
    expect(p.pending).toMatchObject({ kind: "airMissions", side: "axis" });
    const m = (targetKind: "units" | "railroad" | "road", target: HexId, night: boolean) => airMissionError(c, p, "axis", [{ squadronId: "b", type: "demo-bomber", planes: 6, kind: "bomb", target, targetKind, night }]);
    expect(m("units", "C0505", true)).toMatch(/night/);
    expect(m("units", "C0505", false)).toBeNull();
    expect(m("railroad", "C0605", true)).toBeNull();
    expect(m("road", "C0505", false)).toMatch(/no road/);
  });
});
