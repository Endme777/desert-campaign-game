import { describe, expect, it } from "vitest";
import type { GameContent, GameState } from "../src/index.js";
import { apply, checkEscapes, createGame, formGuards, movePrisoners, moveReplacements, neighbourIds, orderPrisoners, returnGuards, recapture, returningPrisoners, takePrisoners } from "../src/index.js";
import { begin } from "../src/draft.js";
import { infantry, testContent } from "./fixture.js";

function setup(): { content: GameContent; state: GameState } {
  const content = testContent([infantry("a1", "axis", "C0505", 8), infantry("c1", "commonwealth", "C0909")]);
  return { content, state: createGame(content, 1).state };
}

describe("prisoners", () => {
  it("are held in a camp guarded by a point split off from the captor's infantry", () => {
    const { content, state } = setup();
    const d = begin(content, state);
    takePrisoners(d, "axis", "C0505", 5);
    expect(d.s.prisoners).toEqual([expect.objectContaining({ captor: "axis", side: "commonwealth", hex: "C0505", points: 5 })]);
    const guardId = d.s.prisoners[0]!.guardId!;
    expect(d.s.units[guardId]!.elements).toEqual([{ type: "guard", toe: 1, max: 1 }]);
    expect(d.s.units["a1"]!.elements[0]!.toe).toBe(7);
    // More prisoners in the same hex join the camp.
    takePrisoners(d, "axis", "C0505", 2);
    expect(d.s.prisoners).toHaveLength(1);
    expect(d.s.prisoners[0]!.points).toBe(7);
  });

  it("escape when nobody can guard them, or when the guards leave", () => {
    const { content, state } = setup();
    const d = begin(content, state);
    takePrisoners(d, "axis", "C0707", 3); // no Axis infantry there
    expect(d.s.prisoners[0]!.captor).toBeNull();
    takePrisoners(d, "axis", "C0505", 2);
    const camp = d.s.prisoners.find((p) => p.captor === "axis")!;
    d.s.units[camp.guardId!]!.hex = "C0506";
    checkEscapes(d);
    expect(d.s.prisoners.every((p) => p.captor === null)).toBe(true);
  });

  it("are taken again when an enemy unit enters a hex of escapees", () => {
    const { content, state } = setup();
    const d = begin(content, state);
    takePrisoners(d, "axis", "C0707", 3);
    d.s.units["a1"]!.hex = "C0707";
    recapture(d, "C0707", "axis");
    expect(d.s.prisoners).toEqual([expect.objectContaining({ captor: "axis", points: 3, hex: "C0707" })]);
  });

  it("send escapees near their own lines home, to return later as replacements", () => {
    const { content, state } = setup();
    const d = begin(content, state);
    takePrisoners(d, "axis", "C0909", 2); // escape at once, next to the Commonwealth unit
    movePrisoners(d, "commonwealth");
    expect(d.s.prisoners).toEqual([]);
    expect(d.s.returning).toEqual([expect.objectContaining({ side: "commonwealth", points: 2 })]);
  });

  it("are not led into a hex with enemy replacements when the nearer camps are full", () => {
    const { content, state } = setup();
    const type = state.units["c1"]!.elements[0]!.type;
    const hexes = neighbourIds("C0505");
    const one = (hex: string, i: number) => ({ id: `rp${i}`, side: "commonwealth" as const, hex, type, toe: 4, unitId: null, trainingLeft: 0 });
    const d = begin(content, { ...state, replacements: hexes.map(one) });
    takePrisoners(d, "axis", "C0505", content.rules.pows!.maxPerHex + 3);
    expect(d.s.prisoners.filter((p) => hexes.includes(p.hex))).toEqual([]);
  });

  it("keep out of a hex with enemy replacements that can fight, and the other way round", () => {
    const { content, state } = setup();
    const start = apply(content, state, { type: "ChooseOrder", side: "axis", goFirst: true });
    if (!start.ok) throw new Error(start.error);
    const type = state.units["c1"]!.elements[0]!.type;
    const men = { id: "rp1", side: "commonwealth" as const, hex: "C0305", type, toe: 4, unitId: null, trainingLeft: 0 };
    const camp = (rp: typeof men & { order?: string }) => {
      const d = begin(content, { ...start.state, replacements: [rp] });
      takePrisoners(d, "axis", "C0505", 1);
      return d;
    };
    const march = camp(men);
    expect(orderPrisoners(march, "axis", march.s.prisoners[0]!.id, "C0305")).toBeNull();
    movePrisoners(march, "axis");
    expect(march.s.prisoners[0]!.hex).not.toBe("C0305");
    // The guards stand alone: the replacements' way to that hex ends beside it.
    const walk = camp({ ...men, order: "C0505" });
    delete walk.s.units["a1"];
    moveReplacements(walk, "commonwealth");
    expect(walk.s.replacements[0]!.hex).not.toBe("C0505");
  });

  it("march where they are ordered, in part if there are not guards for all, and guards return to their unit", () => {
    const { content, state } = setup();
    const start = apply(content, state, { type: "ChooseOrder", side: "axis", goFirst: true });
    if (!start.ok) throw new Error(start.error);
    const d = begin(content, start.state);
    takePrisoners(d, "axis", "C0505", 5);
    const id = d.s.prisoners[0]!.id;
    // One guard point is not enough to march with five prisoners, nor to leave a camp behind.
    expect(orderPrisoners(d, "axis", id, "C0305")).toMatch(/guard/);
    expect(orderPrisoners(d, "axis", id, "C0305", 1)).toMatch(/guard/);
    expect(formGuards(d, "axis", id, "a1", 7)).not.toBeNull();
    expect(formGuards(d, "axis", id, "a1", 2)).toBeNull();
    expect(d.s.units["a1"]!.elements[0]!.toe).toBe(5);
    expect(orderPrisoners(d, "axis", id, "C0305", 2)).toBeNull();
    expect(d.s.prisoners.map((p) => p.points)).toEqual([3, 2]);
    movePrisoners(d, "axis");
    expect(d.s.prisoners.map((p) => p.hex)).toEqual(["C0505", "C0305"]);
    const gone = d.s.units[d.s.prisoners[1]!.guardId!]!;
    expect(gone).toMatchObject({ hex: "C0305", elements: [{ type: "guard", toe: 2 }] });
    expect(d.s.prisoners[1]!.order).toEqual({ to: null });
    // The camp needs its last guard; the ones without prisoners go home once they are back.
    const camp = d.s.prisoners[0]!.guardId!;
    expect(returnGuards(d, "axis", camp, "a1", 1)).not.toBeNull();
    d.s.prisoners = d.s.prisoners.slice(0, 1);
    gone.hex = "C0505";
    expect(returnGuards(d, "axis", gone.id, "a1", 2)).toBeNull();
    expect(d.s.units[gone.id]).toBeUndefined();
    expect(d.s.units["a1"]!.elements[0]!.toe).toBe(7);
  });

  it("wait for guards that have marched with their unit already this Stage", () => {
    const { content, state } = setup();
    const start = apply(content, state, { type: "ChooseOrder", side: "axis", goFirst: true });
    if (!start.ok) throw new Error(start.error);
    const d = begin(content, start.state);
    takePrisoners(d, "axis", "C0505", 1);
    const camp = d.s.prisoners[0]!;
    d.s.units["a1"]!.cpSpent = 9;
    expect(formGuards(d, "axis", camp.id, "a1", 2)).toBeNull();
    expect(d.s.units[camp.guardId!]!.cpSpent).toBe(9);
  });

  it("come home where no enemy stands, and wait a Stage when there is no such place (28.24)", () => {
    const { content: base, state } = setup();
    const content: GameContent = { ...base, scenario: { ...base.scenario, trainingHexes: { axis: ["C0101", "C0202"] } } };
    const d = begin(content, state);
    const { turn, stage } = d.s.clock;
    const due = { side: "axis" as const, turn, stage, points: 2 };
    d.s.units["c1"]!.hex = "C0101";
    d.s.returning = [{ ...due }];
    returningPrisoners(d);
    expect(d.s.replacements.filter((r) => r.side === "axis").map((r) => r.hex)).toEqual(["C0202"]);
    d.s.units["c2"] = { ...d.s.units["c1"]!, id: "c2", hex: "C0202" };
    d.s.returning = [{ ...due }];
    returningPrisoners(d);
    expect(d.s.replacements.filter((r) => r.side === "axis")).toHaveLength(1);
    expect(d.s.returning).toEqual([expect.objectContaining({ turn, stage: stage + 1, points: 2 })]);
  });
});
