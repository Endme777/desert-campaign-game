import { describe, expect, it } from "vitest";
import { availableContent, demoContent } from "@desert/content";
import type { GameEvent } from "@desert/engine";
import { createGame } from "@desert/engine";
import { addFrame, addPage, EMPTY, positions, writePage } from "../src/chronicle.js";
import { needsOf } from "../src/needs.js";

const { state } = createGame(demoContent, 1);

describe("chronicle", () => {
  it("rebuilds every position from the changes", () => {
    const [id, unit] = Object.entries(state.units).find(([, u]) => u.side === "axis")!;
    const other = Object.values(state.units).find((u) => u.hex !== unit.hex)!.hex;
    const { [id]: _, ...rest } = state.units;
    let c = addFrame(EMPTY, demoContent, state, "axis");
    c = addFrame(c, demoContent, { ...state, units: { ...state.units, [id]: { ...unit, hex: other } } }, "axis");
    c = addFrame(c, demoContent, { ...state, units: rest }, "axis");
    const all = positions(c);
    expect(all[0]!.units.get(id)).toBe(unit.hex);
    expect(all[1]!.units.get(id)).toBe(other);
    expect(all[2]!.units.has(id)).toBe(false);
    expect(Object.keys(c.frames[1]!.moved)).toEqual([id]);
  });

  it("leads with a place taken, before smaller news", () => {
    const place = Object.values(demoContent.map.places)[0]!;
    const events: GameEvent[] = [
      { type: "UnitEliminated", unitId: "x", name: "Test Battalion", side: "axis", reason: "destroyed" },
      { type: "ControlChanged", hex: place.hex, side: "axis" },
    ];
    const page = writePage(demoContent, state, "axis", 3, events);
    expect(page.headline).toContain(place.name);
    expect(page.lost).toEqual({ axis: 1, commonwealth: 0 });
    expect(page.stories.join()).toContain("Test Battalion");
    expect(writePage(demoContent, state, "commonwealth", 3, events).lead).toContain("enemy has taken");
    expect(writePage(demoContent, state, "axis", 3, []).lead).toContain("No fighting");
  });
});

describe("dice in the war diary", () => {
  const dice = [{ kind: "weather", side: "axis", dice: [6, 2], tens: true, got: "sandstorm" }] as const;
  const storm = { type: "WeatherDetermined", weather: { kind: "sandstorm", season: "fall", sections: ["C"] }, roll: 62, dice } as unknown as GameEvent;

  it("go with the story they decided, on the latest pages", () => {
    const page = writePage(demoContent, state, "axis", 3, [storm]);
    expect(page.dice![page.lead]).toEqual(dice);
    let c = EMPTY;
    for (let turn = 1; turn <= 10; turn++) c = addPage(c, { ...page, turn });
    expect(c.pages.map((p) => p.dice !== undefined)).toEqual([false, false, ...Array(8).fill(true)]);
    expect(c.pages[0]!.lead).toBe(page.lead);
  });
});

describe("what needs me", () => {
  it("only names the player's own units", () => {
    for (const side of ["axis", "commonwealth"] as const) {
      for (const n of needsOf(demoContent, state, side)) for (const t of n.targets) if (t.unitId) expect(state.units[t.unitId]!.side).toBe(side);
    }
  });
  it("names an airfield whose ground crews lack supplies, until they have them", () => {
    const race = availableContent.find((c) => c.scenario.id === "race-to-tobruk-1941")!;
    const s = JSON.parse(JSON.stringify(createGame(race, 1, { logistics: true, air: true }).state));
    const base = "A2501";
    const lacking = () => needsOf(race, s, "axis").find((n) => n.id === "airfields")?.targets.map((t) => t.hex) ?? [];
    for (const q of s.air.squadrons) if (q.hex === base) for (const p of q.planes) [p.ready, p.unready] = [0, p.ready + p.unready];
    expect(lacking()).toContain(base);
    s.logistics.dumps.push({ id: "test", side: "axis", hex: base, ammo: 50, fuel: 50, stores: 50, water: 50 });
    expect(lacking()).not.toContain(base);
  });
});
