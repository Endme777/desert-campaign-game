import { describe, expect, it } from "vitest";
import type { Answer, Command, GameContent, GameState, Unit, UnitSetup } from "../src/index.js";
import { apply, createGame, escortFor, landError, loadFraction, planeRaidError, viewFor, waitingShip } from "../src/index.js";
import { ambush, ambusher, thirstyRaiders } from "../src/raiders.js";
import { commandoStageEnd } from "../src/commandos.js";
import { truckCapacity } from "../src/logistics.js";
import { begin } from "../src/draft.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}
const recce = (id: string, hex: string): UnitSetup => ({ id, name: id, side: "commonwealth", size: "battalion", hex, morale: 1, elements: [{ type: "armoured-car", toe: 4 }] });

/** Row 10 is sea; the fleet's home port is C0109. */
function content(units: UnitSetup[] = []): GameContent {
  const c = testContent([infantry("cdo", "commonwealth", "C0109"), infantry("sas", "commonwealth", "C0109"), recce("r1", "C0202"), infantry("a1", "axis", "C0901"), ...units], {
    terrainAt: (id) => (id.slice(3) === "10" ? "sea" : "clear"),
    supply: [{ side: "commonwealth", hex: "C0202", ammo: 40, fuel: 50 }],
  });
  return {
    ...c,
    rules: {
      ...c.rules,
      raiders: { ...c.rules.raiders!, needsWater: true, convoyHits: [1, 2, 3, 4, 5, 6, 7], ambush: { reach: 4, cp: 5, awayCp: 5 } },
      commandos: { sea: { cp: 5, hexes: 5 }, jumpCp: 5, freeStages: 3, units: { cdo: { wait: 3, reembark: true }, sas: { freeGround: true, raid: { cp: 3, percent: [50, 50, 50, 50, 50, 50], restStages: 6 }, escortCpa: 30 } } },
    },
    scenario: { ...c.scenario, lastTurn: 3, fixedInitiative: { 1: "commonwealth" }, fleetFromTurn: 1, fleetPort: "C0109", ships: [{ id: "big", name: "Big Gun", kind: "BB", gun: 4, aa: 6, at: "port" }] },
  } as GameContent;
}
/** The Commonwealth's movement, with its ship off C0609. */
function atSea(c: GameContent): GameState {
  const s = ok(apply(c, createGame(c, 1).state, { type: "ChooseOrder", side: "commonwealth", goFirst: true }));
  return ok(apply(c, s, { type: "AssignFleet", side: "commonwealth", assignments: [{ shipId: "big", hex: "C0609" }] }));
}
const change = (s: GameState, id: string, u: Partial<Unit>): GameState => ({ ...s, units: { ...s.units, [id]: { ...s.units[id]!, ...u } } });
const cmd = (c: GameContent, s: GameState, x: Record<string, unknown>) => apply(c, s, { side: "commonwealth", ...x } as unknown as Command);

describe("landings from warships (27.7, 27.8)", () => {
  it("wait for a Game-Turn in the home port, cost CP by the distance, and put the unit ashore where the ship lies", () => {
    const c = content();
    const s = atSea(c);
    expect(landError(c, s, "commonwealth", "cdo", "big")).toMatch(/Game-Turn/);
    const ready = change(s, "cdo", { inPort: 1 });
    const later = { ...ready, clock: { ...ready.clock, turn: 2 } };
    const t = ok(cmd(c, later, { type: "LandCommandos", unitId: "cdo", shipId: "big" }));
    expect(t.units["cdo"]!.hex).toBe("C0609");
    // Five hexes of sea, and the ground.
    expect(t.units["cdo"]!.cpSpent).toBe(5 + c.terrain["clear"]!.cost.foot!);
    // The ship has carried its unit.
    expect(landError(c, t, "commonwealth", "sas", "big")).toMatch(/already/);
    expect(waitingShip(c, t, t.units["cdo"])?.id).toBe("big");
    const home = ok(cmd(c, t, { type: "EmbarkCommandos", unitId: "cdo" }));
    expect(home.units["cdo"]!.hex).toBe("C0109");
    expect(home.ships[0]!.at).toBe("port");
    // Two Stages of rest after this one.
    expect(home.ships[0]!.portStages).toBe(c.rules.fleet!.portPerSeaStage + 1);
  });

  it("counts the time in the home port from the end of a Stage there", () => {
    const c = content();
    const d = begin(c, atSea(c));
    commandoStageEnd(d);
    expect(d.s.units["cdo"]!.inPort).toBe(4);
    d.s.units["cdo"]!.hex = "C0205";
    commandoStageEnd(d);
    expect(d.s.units["cdo"]!.inPort).toBeUndefined();
  });
});

describe("the Special Air Service", () => {
  it("destroys a share of the planes in the next hex and goes in, once a month", () => {
    const c = content();
    const s0 = atSea(c);
    const planes = [{ type: "x", ready: 6, unready: 4 }];
    const s = { ...change(s0, "sas", { hex: "C0505" }), air: { facilities: [{ hex: "C0506", kind: "strip", level: 1, max: 1 }], squadrons: [{ id: "q", side: "axis", nation: "german", hex: "C0506", planes, pilots: [], returning: [] }], missions: [] } } as unknown as GameState;
    expect(planeRaidError(c, s, "commonwealth", "sas", "C0506")).toBeNull();
    expect(planeRaidError(c, change(s, "a1", { hex: "C0506" }), "commonwealth", "sas", "C0506")).toMatch(/guard/);
    expect(planeRaidError(c, change(s, "sas", { planeRaid: { at: 1, turn: 1 } }), "commonwealth", "sas", "C0506")).not.toBeNull();
  });

  it("travels hidden with a long-range raider at its own pace, and shares its fate", () => {
    const c = content();
    const s0 = change(atSea(c), "sas", { hex: "C0202" });
    const s1 = ok(cmd(c, s0, { type: "FormRaider", unitId: "r1" }));
    const raider = escortFor(c, s1, "commonwealth", "sas")!;
    expect(raider.raider).toBe(true);
    const s2 = ok(cmd(c, s1, { type: "JoinRaider", unitId: "sas" }));
    expect(viewFor(s2, "axis").state.units["sas"]).toBeUndefined();
    const s3 = ok(cmd(c, s2, { type: "MoveUnit", unitId: raider.id, to: "C0505" }));
    expect(s3.units["sas"]).toMatchObject({ hex: "C0505", cpSpent: s3.units[raider.id]!.cpSpent });
    expect(cmd(c, s3, { type: "MoveUnit", unitId: "sas", to: "C0506" }).ok).toBe(false);
    const s4 = ok(cmd(c, s3, { type: "LeaveRaider", unitId: "sas" }));
    expect(s4.units["sas"]).toMatchObject({ raider: false, hex: "C0505" });
    // No water in a Game-Turn: both are lost.
    const d = begin(c, { ...s3, clock: { ...s3.clock, turn: s3.clock.turn + 1 } });
    thirstyRaiders(d);
    expect(d.s.units["sas"]).toBeUndefined();
    expect(d.s.units[raider.id]).toBeUndefined();
  });
});

describe("raiders on the road (27.59)", () => {
  it("stop a convoy that passes near them, once, and get away", () => {
    const c = content();
    const s1 = ok(cmd(c, atSea(c), { type: "FormRaider", unitId: "r1" }));
    const id = Object.values(s1.units).find((u) => u.raider)!.id;
    const convoy = { id: "cv", side: "axis", hex: "C0204", trucks: { light: 0, medium: 3, heavy: 0 }, cargo: { ammo: 0, fuel: 6, stores: 0, water: 0 }, cpSpent: 0 };
    const d = begin(c, { ...s1, logistics: { convoys: [convoy], dumps: [] } } as unknown as GameState);
    const trap = ambusher(d, "axis", "C0204")!;
    expect(trap.raider.id).toBe(id);
    expect(ambush(d, trap, "cv", "C0204")).toBe(true);
    expect(d.s.logistics!.convoys[0]!.trucks.medium).toBe(2);
    expect(d.s.units[id]!.hex).toBe("C0202");
    expect(ambusher(d, "axis", "C0204")).toBeNull();
    d.s.units[id]!.raidedThisStage = false;
    d.s.units[id]!.letsPass = true;
    expect(ambusher(d, "axis", "C0204")).toBeNull();
  });

  it("take the whole load of the truck, also where it carried more than one kind (27.58)", () => {
    const c = content();
    const s1 = ok(cmd(c, atSea(c), { type: "FormRaider", unitId: "r1" }));
    const trucks = { light: 0, medium: 2, heavy: 0 };
    const cap = (k: "ammo" | "fuel" | "stores" | "water") => truckCapacity(c, trucks, k);
    // Both trucks are full, with a third of the room for each of three kinds: no kind alone fills a truck.
    const third = { ammo: Math.floor(cap("ammo") * 33) / 100, fuel: Math.floor(cap("fuel") * 33) / 100, stores: Math.floor(cap("stores") * 33) / 100, water: 0 };
    const d = begin(c, { ...s1, logistics: { convoys: [{ id: "cv", side: "axis", hex: "C0204", trucks, cargo: third, cpSpent: 0 }], dumps: [] } } as unknown as GameState);
    expect(ambush(d, ambusher(d, "axis", "C0204")!, "cv", "C0204")).toBe(true);
    const left = d.s.logistics!.convoys[0]!;
    expect(left.trucks.medium).toBe(1);
    expect(loadFraction(c, left.trucks, left.cargo)).toBeLessThanOrEqual(1);
    expect(loadFraction(c, left.trucks, left.cargo)).toBeGreaterThan(0.9);
  });

  /** A raid on two medium trucks with so much of the room taken by each kind, and so many men. */
  function raided(shares: { ammo: number; fuel: number; stores: number }, men = 0, answers: readonly Answer[] = []) {
    const c = content();
    const s1 = ok(cmd(c, atSea(c), { type: "FormRaider", unitId: "r1" }));
    const trucks = { light: 0, medium: 2, heavy: 0 };
    const of = (k: "ammo" | "fuel" | "stores") => truckCapacity(c, trucks, k) * shares[k];
    const replacements = men > 0 ? [{ id: "rp", side: "axis", type: "infantry", toe: men, hex: "C0204", ride: "cv" }] : [];
    const d = begin(c, { ...s1, replacements, asks: { commonwealth: ["losses"] }, logistics: { convoys: [{ id: "cv", side: "axis", hex: "C0204", trucks, cargo: { ammo: of("ammo"), fuel: of("fuel"), stores: of("stores"), water: 0 }, cpSpent: 0 }], dumps: [] } } as unknown as GameState);
    expect(ambush({ ...d, asking: { answers, next: 0 } }, ambusher(d, "axis", "C0204")!, "cv", "C0204")).toBe(true);
    return { c, d, left: d.s.logistics!.convoys[0]! };
  }

  it("take as much as the truck carried where the convoy was only partly full (27.58)", () => {
    // Half full: the truck left behind is half full as well.
    const { c, left } = raided({ ammo: 0.2, fuel: 0.2, stores: 0.1 }, 0, [{ ask: "pick", pick: 0 }]);
    expect(left.trucks.medium).toBe(1);
    expect(loadFraction(c, left.trucks, left.cargo)).toBeLessThanOrEqual(0.5);
    expect(loadFraction(c, left.trucks, left.cargo)).toBeGreaterThan(0.45);
  });

  it("never name the men while the convoy carries supplies (27.58)", () => {
    // The raider would be asked if there were a choice, and with no answer ready that would throw.
    const { d, left } = raided({ ammo: 0.5, fuel: 0, stores: 0 }, 1);
    expect(left.trucks.medium).toBe(1);
    expect(d.s.replacements.map((r) => r.toe)).toEqual([1]);
    expect(left.cargo.ammo).toBeGreaterThan(0);
  });
});
