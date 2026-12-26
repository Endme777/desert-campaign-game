import { describe, expect, it } from "vitest";
import type { Answer, Command, GameContent, GameEvent, GameState } from "@desert/engine";
import { apply, createGame, TOPICS, viewFor } from "@desert/engine";
import { availableContent } from "@desert/content";
import { createAi, decideLegal, DEFAULT_AI_SETTINGS } from "@desert/ai";
import { ordersOf } from "../src/combatOrders";
import { reportsOf } from "../src/combatReport";
import { isPrivateToEnemy } from "../src/describe";
import { dutyMet } from "../src/duty";
import { fightEvents } from "../src/session";

const content = availableContent.find((c) => c.scenario.id === "italian-advance-1940") as GameContent;
const enemy = createAi("commonwealth", DEFAULT_AI_SETTINGS, content);

/** The Axis closes in on Sollum, deciding everything itself; the computer answers for the other side. */
function play() {
  let state: GameState = createGame(content, 1).state;
  const events: GameEvent[] = [];
  let before: GameState | null = null;
  const give = (cmd: Command) => {
    const r = apply(content, state.resume ? state : { ...state, asks: { axis: TOPICS } }, cmd);
    if (!r.ok) throw new Error(`${cmd.type}: ${r.error}`);
    const { given } = ordersOf(state, cmd);
    if (given) {
      before ??= viewFor(state, "axis", content).state;
      // As the page does: what the player may not know is left out first.
      const now = state;
      events.push(...fightEvents(r.events.filter((e) => !isPrivateToEnemy(e, now, "axis")), true));
    }
    state = r.state;
  };
  const until = (...kinds: string[]) => {
    while (!(state.pending.kind !== "gameOver" && state.pending.side === "axis" && kinds.includes(state.pending.kind))) {
      const p = state.pending;
      if (p.kind === "gameOver") throw new Error("over");
      if (p.side === "commonwealth") give(decideLegal(content, state, enemy).cmd!);
      else if (p.kind === "initiative") give({ type: "ChooseOrder", side: "axis", goFirst: true });
      else if (p.kind === "question") {
        const q = p.question;
        const answer: Answer = q.ask === "announce" ? { ask: "announce", assault: true } : (q as unknown as { suggested: Answer }).suggested;
        give({ type: "Answer", side: "axis", answer });
      } else throw new Error(p.kind);
    }
  };
  const unit = (name: string) => Object.values(state.units).find((u) => u.side === "axis" && u.name.startsWith(name))!.id;
  until("movement");
  const troops = [unit("1st Blackshirt"), unit("I Medium"), unit("XXI Light"), unit("LXIII Light")];
  const guns = unit("XXIII Corps");
  for (const [id, to] of [[troops[0]!, "C4711"], [troops[1]!, "C4610"], [troops[2]!, "C4610"], [troops[3]!, "C4610"], [guns, "C4610"]] as const) {
    give({ type: "MoveUnit", side: "axis", unitId: id, to });
    until("movement");
  }
  give({ type: "EndMovement", side: "axis" });
  until("combat");
  return { troops, guns, state: () => state, give, until, record: () => ({ before: before!, orders: [], events }) };
}

describe("a battle with choices of the player's in the middle", () => {
  it("is reported with who surrendered and the ammunition used between two of them", () => {
    const g = play();
    const combat = g.state().pending;
    if (combat.kind !== "combat") throw new Error(combat.kind);
    const orders = { side: "axis", assaults: [{ target: "C4611", units: g.troops }], barrages: [{ target: "C4611", units: [g.guns] }] } as const;
    g.give({ type: "SubmitCombat", ...orders });
    g.until("movement");
    const [report] = reportsOf(content, { ...g.record(), orders: [orders] }, viewFor(g.state(), "axis", content).state, "axis", [], 1);
    const text = JSON.stringify(report);
    expect(text).toContain("surrendered");
    expect(text).not.toContain("Commonwealth troops hold");
    // The return fire pinned one or two battalions of the division, not all of it.
    expect(text).toMatch(/of its battalions pinned/);
  });

  it("no longer warns of a duty to attack that the orders see to", () => {
    const g = play();
    const p = g.state().pending;
    if (p.kind !== "combat") throw new Error(p.kind);
    const duty = p.obligations.find((o) => o.hex === "C4611")!;
    const with_ = (o: { assault?: readonly string[]; probe?: boolean; barrage?: readonly string[] }) => dutyMet(content, g.state(), duty, { C4611: { assault: [], probe: false, barrage: [], ...o } });
    expect(with_({})).toBe(false);
    expect(with_({ assault: g.troops })).toBe(true);
    expect(with_({ assault: g.troops, probe: true })).toBe(false);
    expect(with_({ barrage: [g.guns] })).toBe(true);
  });
});
