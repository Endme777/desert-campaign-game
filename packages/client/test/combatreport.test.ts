import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { demoContent } from "@desert/content";
import type { CombatOrders, GameEvent, GameState } from "@desert/engine";
import { createGame, neighbourIds, viewFor } from "@desert/engine";
import { addBattles, EMPTY } from "../src/chronicle.js";
import { battlesOf, reportsOf } from "../src/combatReport.js";
import { calledOff } from "../src/session.js";
import { CombatReportWindow } from "../src/panels/CombatReport.js";

const { state } = createGame(demoContent, 1);
const mine = Object.values(state.units).find((u) => u.side === "axis")!;
const foe = Object.values(state.units).find((u) => u.side === "commonwealth")!;
const target = neighbourIds(mine.hex).find((h) => h in demoContent.map.hexes)!;
const away = neighbourIds(target).find((h) => h in demoContent.map.hexes && h !== mine.hex)!;
const before: GameState = { ...state, units: { ...state.units, [foe.id]: { ...foe, hex: target } } };
const orders: CombatOrders = { type: "SubmitCombat", side: "axis", assaults: [{ target, units: [mine.id] }], barrages: [] } as CombatOrders;
const assault = (more: object = {}): GameEvent =>
  ({ type: "CloseAssault", attacker: "axis", target, differential: 3, column: 3, probe: false, attackerRoll: 32, defenderRoll: 54, attackerLossPct: 10, defenderLossPct: 20, attackerLosses: [{ unitId: mine.id, toe: 1 }], defenderLosses: [{ unitId: foe.id, toe: 7 }], prisoners: { axis: 0, commonwealth: 0 }, retreat: 1, engaged: false, surrendered: [], ...more }) as GameEvent;
const spent: GameEvent = { type: "AmmoSpent", unitId: mine.id, hex: target, ammo: 4 };
const retreat: GameEvent = { type: "Retreated", unitId: foe.id, from: target, to: away, extraLossPct: 0 };
const make = (events: GameEvent[], human: "axis" | "commonwealth" = "axis", off: string[] = [], after: GameState | null = null) =>
  reportsOf(demoContent, { before: viewFor(before, human, demoContent).state, orders: [orders], events }, after, human, off, 1);

describe("after-combat report", () => {
  it("does not call an assault off that was fought before the combat stopped for a choice", () => {
    expect(calledOff(orders, [assault(), spent], before)).toEqual([]);
    expect(calledOff(orders, [spent], before)).toEqual([target]);
    expect(calledOff(orders, [spent], state)).toEqual([]);
  });

  it("names the winner, the price and the reasons", () => {
    const [r] = make([spent, assault(), retreat]);
    expect(r!.verdict).toContain("Axis victory");
    expect(r!.tone).toBe("good");
    const [own] = r!.rows.axis;
    expect(own!.toe![0] - own!.toe![1]).toBe(1);
    expect(own!.ammo).toBe(4);
    expect(r!.rows.commonwealth[0]!.fate.join()).toContain("retreated to");
    expect(r!.reasons.join()).toContain("Differential +3");
    expect(r!.results[0]!.rolls.map((x) => x.roll)).toEqual([32, 54]);
  });

  it("keeps the full record of the dice, also when morale ended the assault", () => {
    const dice = [{ kind: "morale", side: "commonwealth", dice: [6, 6], tens: true, got: "S" }] as const;
    const [r] = make([assault({ attackerRoll: 0, defenderRoll: 0, surrendered: [foe.id], dice })]);
    expect(r!.results[0]!.dice).toEqual(dice);
  });

  it("does not take fire at the attacker's troops for an attack on them", () => {
    const at: GameState = { ...before, clock: { ...before.clock, activeSide: "axis" } };
    const shot = { type: "Barrage", side: "commonwealth", target: mine.hex, strength: 5, roll: 51, result: "P", losses: [], trucksLost: 0 } as unknown as GameEvent;
    const back: GameEvent = { type: "ZocFallback", unitId: mine.id, from: mine.hex, to: away } as GameEvent;
    const read = (events: GameEvent[]) => reportsOf(demoContent, { before: viewFor(at, "commonwealth", demoContent).state, orders: [], events }, null, "commonwealth", [], 1)[0]!;
    expect(read([shot]).verdict).toMatch(/^Commonwealth guns answered/);
    const own = Object.values(at.units).filter((u) => u.hex === mine.hex && u.side === "axis");
    const r = read([shot, ...own.map((u) => ({ ...back, unitId: u.id }) as GameEvent)]);
    expect(r.verdict).toMatch(/had to fall back/);
    expect(r.reasons.join()).toMatch(/not attacked in earnest/);
  });

  it("reads the other way round for the other side", () => {
    const [r] = make([assault(), retreat], "commonwealth");
    expect(r!.tone).toBe("bad");
    expect(r!.rows.commonwealth[0]!.toe).toBeDefined();
    expect(r!.rows.axis[0]!.toe).toBeUndefined();
  });

  it("keeps what is not known of the enemy out of the report", () => {
    const [r] = make([spent, assault(), retreat]);
    const enemy = r!.rows.commonwealth[0]!;
    expect(Object.keys(enemy).sort()).toEqual(["fate", "name"]);
    expect(r!.enemyLosses).toContain("20% in the assault");
    // Seven points were lost; only the percentage is reported.
    expect(JSON.stringify([r!.rows.commonwealth, r!.enemyLosses, r!.reasons])).not.toMatch(/\b7\b/);
  });

  it("does not count a unit left behind by the retreat as holding the hex", () => {
    const other = Object.values(state.units).find((u) => u.side === "commonwealth" && u.id !== foe.id)!;
    const two = { ...before, units: { ...before.units, [other.id]: { ...other, hex: target } } };
    const [r] = reportsOf(demoContent, { before: viewFor(two, "axis", demoContent).state, orders: [orders], events: [assault(), retreat] }, null, "axis", [], 1);
    expect(r!.verdict).toContain("driven out");
    expect(r!.rows.commonwealth.map((x) => x.fate.join()).join("|")).toContain("left behind");
  });

  it("says when the defenders held, and when an assault never came", () => {
    expect(make([assault({ retreat: 0 })])[0]!).toMatchObject({ tone: "bad" });
    expect(make([], "axis", [target])[0]!.verdict).toContain("did not take place");
  });

  it("compares cohesion with the position after the combat", () => {
    const after = { ...before, units: { ...before.units, [mine.id]: { ...mine, cohesion: mine.cohesion - 5 } } };
    const [r] = make([assault()], "axis", [], after);
    expect(r!.rows.axis[0]!.cohesion).toEqual([mine.cohesion, mine.cohesion - 5]);
    expect(make([assault()])[0]!.rows.axis[0]!.cohesion).toBe("the Stage ended");
  });

  it("puts a unit without ammunition into the battle it was ordered to", () => {
    const short: GameEvent = { type: "AmmoShort", unitId: mine.id, hex: away };
    expect(battlesOf([assault(), short]).find((b) => b.hex === away)!.events).toEqual([short]);
  });

  it("is shown the same after saving", () => {
    const kept = addBattles(EMPTY, make([spent, assault(), retreat]));
    const reports = (JSON.parse(JSON.stringify(kept)) as typeof kept).battles!;
    const show = (list: typeof reports) => renderToString(createElement(CombatReportWindow, { content: demoContent, reports: list, human: "axis", onClose() {} }));
    expect(show(reports)).toBe(show(kept.battles as typeof reports));
    expect(show(reports)).toContain("After-combat report");
  });
});
