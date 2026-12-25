/**
 * Choices that come up in the middle of a command, once dice have fallen:
 * who takes the losses, how far to fall back, who fires at tanks.
 *
 * A side that wants to make them itself lists the topics in `state.asks`.
 * The command then stops at the first such choice: the state shows how far it
 * got and waits for an Answer, and the command runs again from its start with
 * the answers given so far. The dice come out the same, as the state of the
 * die is part of what it starts from. Nobody asked: the engine's own choice
 * stands.
 */
import type { Draft } from "./draft.js";
import type { Answer, Question, Topic } from "./state.js";
import type { Side } from "./content.js";

export const TOPICS: readonly Topic[] = ["losses", "retreat", "assignment", "barrage", "captures", "patrol", "announce", "repair", "replacements", "supply", "fleet", "air", "withdrawals"];

const TOPIC_OF: Readonly<Record<Question["ask"], Topic>> = { losses: "losses", fallBack: "retreat", assignment: "assignment", barrage: "barrage", handOver: "captures", place: "captures", describe: "patrol", pick: "supply", choose: "air", maltaRaid: "air", lanes: "supply", announce: "announce", repair: "repair", mend: "repair", assign: "replacements", shipDamage: "fleet", scramble: "air", intercept: "air", airBattle: "air", groundUnit: "air", newPlanes: "air", escape: "air", matchUp: "air", withdraw: "withdrawals" };

export function topicOf(q: Question): Topic {
  if (q.ask === "pick" && q.about === "harborAttack") return "fleet";
  if (q.ask === "pick" && (q.about === "maltaFlak" || q.about === "maltaDefence")) return "air";
  if (q.ask === "pick" && (q.about === "raiderSlips" || q.about === "convoyReacts")) return "retreat";
  if (q.ask === "pick" && q.about === "searchRaider") return "patrol";
  if (q.ask === "pick" && (q.about === "raidedTruck" || q.about === "raidedCargo" || q.about === "raidedPlanes")) return "losses";
  return q.ask === "losses" && q.cause === "patrol" ? "patrol" : TOPIC_OF[q.ask];
}

/** Thrown to stop a command at a choice; caught where commands are applied. */
export class Asked extends Error {
  constructor(
    readonly side: Side,
    readonly question: Question,
  ) {
    super("waiting for a choice");
  }
}

/** The side's choice, or the suggestion if it leaves such things to the engine. */
export function ask<Q extends Question>(d: Draft, side: Side, question: Q): Q["suggested"] {
  const { asking } = d;
  if (!asking || !d.s.asks?.[side]?.includes(topicOf(question))) return question.suggested;
  // "Decide the rest yourself" holds for the topic to the end of the command.
  if (asking.answers.slice(0, asking.next).some((a) => a.rest && a.ask === question.ask)) return question.suggested;
  const answer = asking.answers[asking.next];
  if (!answer) throw new Asked(side, question);
  asking.next++;
  return answer as Q["suggested"];
}

const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

/** Points these losses absorb. */
export function absorbed(q: Extract<Question, { ask: "losses" }>, take: readonly number[]): number {
  return q.items.reduce((n, x, i) => n + (take[i] ?? 0) * x.worth, 0);
}

/** Why an answer does not do, or null. */
export function answerError(q: Question, a: Answer): string | null {
  if (a.ask !== q.ask) return "That does not answer the question";
  if (a.ask === "losses" && q.ask === "losses") {
    if (a.take.length !== q.items.length || !a.take.every((n, i) => whole(n) && n <= q.items[i]!.toe)) return "Losses cannot be more than there is";
    if (absorbed(q, a.take) < q.points - 1e-6) return "These losses are not enough";
    if (q.items.reduce((n, x, i) => n + (x.quarter ? a.take[i]! * x.worth : 0), 0) > q.points / 4 + 1e-6) return "Anti-aircraft units and the like take a quarter of the losses at most";
    return null;
  }
  if (a.ask === "repair" && q.ask === "repair") {
    if (a.orders.length !== q.rows.length) return "Every wreck needs its orders";
    for (const [i, o] of a.orders.entries()) {
      const r = q.rows[i]!;
      if (!whole(o.repair) || !whole(o.tow) || o.repair + o.tow > r.toe) return "There are not that many wrecks";
      if (o.repair > 0 && !r.repair) return "These cannot be repaired where they are";
      if (o.tow > 0 && (!o.to || !r.options.includes(o.to))) return "They cannot be towed there";
    }
    return null;
  }
  if (a.ask === "scramble" && q.ask === "scramble") return a.pick === null || q.options[a.pick] ? null : "That is not possible";
  if (a.ask === "intercept" && q.ask === "intercept") return (a.pick === null ? !q.must : !!q.options[a.pick]) ? null : "Fighters on offensive patrol have to attack";
  if (a.ask === "airBattle" && q.ask === "airBattle") {
    if (a.abort.length !== q.rows.length || a.drop.length !== q.rows.length || !a.abort.every((n, i) => whole(n) && n <= q.rows[i]!.planes)) return "No more can turn back than there are";
    if (q.rows.some((r, i) => a.abort[i]! > 0 && !r.mayAbort)) return "These planes cannot get away";
    if (q.rows.some((r, i) => a.drop[i] && !r.canDrop)) return "They have nothing to drop";
    if (q.must && !a.fight) return "Fighters on offensive patrol have to fight";
    const left = q.rows.reduce((n, r, i) => n + (r.kind === "cap" || r.kind === "capOffensive" ? r.planes - a.abort[i]! : 0), 0);
    if (left < q.screen && q.rows.some((r, i) => r.behindScreen && a.abort[i]! > 0)) return `${q.screen} fighters have to stay while the others turn back`;
    return null;
  }
  if (a.ask === "escape" && q.ask === "escape") return typeof a.fly === "boolean" ? null : "They fly or they stay";
  if (a.ask === "matchUp" && q.ask === "matchUp") {
    if (a.foe.length !== q.attackers.length || !a.foe.every((n) => whole(n) && n < q.defenders.length)) return "Every fighter needs an opponent";
    return q.defenders.every((_, i) => a.foe.includes(i)) ? null : "Every enemy fighter has to be attacked before any is attacked twice";
  }
  if (a.ask === "groundUnit" && q.ask === "groundUnit") return a.to === null || q.options.includes(a.to) ? null : "It cannot get there";
  if (a.ask === "newPlanes" && q.ask === "newPlanes") {
    if (a.to.length !== q.rows.length || !a.to.every((h, i) => h === null || q.rows[i]!.bases.includes(h))) return "They cannot fly there";
    for (const [base, most] of Object.entries(q.limit)) if (q.rows.reduce((n, r, i) => n + (a.to[i] === base ? r.planes : 0), 0) > most) return `No more than ${most} may go there`;
    return null;
  }
  if (a.ask === "withdraw" && q.ask === "withdraw") {
    if (new Set(a.ids).size !== a.ids.length || a.ids.length !== q.count || !a.ids.every((id) => q.options.some((o) => o.id === id))) return `Pick ${q.count}`;
    return null;
  }
  if (a.ask === "pick" && q.ask === "pick") return q.options[a.pick] ? null : "That is not possible";
  if (a.ask === "maltaRaid" && q.ask === "maltaRaid") {
    const sent = q.rows.map(() => 0);
    for (const g of a.groups) {
      const r = q.rows[g.row];
      if (!r || !whole(g.planes) || g.planes === 0 || !r.can.includes(g.role) || !q.fields.some((f) => f.id === g.field)) return "Those planes cannot do that";
      sent[g.row]! += g.planes;
      if (sent[g.row]! > r.max) return `No more than ${r.max} of them can go`;
    }
    for (const [type, most] of Object.entries(q.limits)) {
      const africa = q.rows.reduce((n, r, i) => n + (r.type === type && r.from !== "base" && r.from !== "outside" ? sent[i]! : 0), 0);
      if (africa > most) return `No more than ${most} of that type may come from Africa (44.27)`;
    }
    return null;
  }
  if (a.ask === "choose" && q.ask === "choose") {
    if (new Set(a.picks).size !== a.picks.length || !a.picks.every((i) => q.items[i])) return "That is not possible";
    if (q.most === undefined) return null;
    return a.picks.reduce((n, i) => n + q.items[i]!.worth, 0) > q.most + 1e-9 ? "The bombs do not pin so many" : null;
  }
  if (a.ask === "shipDamage" && q.ask === "shipDamage") {
    if (a.take.length !== q.ships.length || !a.take.every((n, i) => whole(n) && n <= q.ships[i]!.gun)) return "A ship takes no more than it has left";
    return a.take.reduce((n, x) => n + x, 0) === q.points ? null : `${q.points} damage points have to be spread`;
  }
  if (a.ask === "lanes" && q.ask === "lanes") {
    if (!q.lanes.includes(a.people)) return "That lane is not open";
    if (new Set(a.load.map((x) => x.lane)).size !== a.load.length) return "Each lane once";
    for (const x of a.load) {
      if (!q.lanes.includes(x.lane)) return `Lane ${x.lane} is not open`;
      if (!whole(x.units) || !whole(x.points)) return "Whole numbers only";
      if (!whole(x.depots ?? 0)) return "Whole numbers only";
      if ((x.depots ?? 0) > (q.max.depots ?? 0)) return `No more than ${q.max.depots ?? 0} depots in one lane`;
      if (x.units > q.max.units || x.points > q.max.points) return `No more than ${q.max.units} supply units and ${q.max.points} motorization points in one lane`;
    }
    if (a.load.reduce((n, x) => n + x.units, 0) > q.units || a.load.reduce((n, x) => n + x.points, 0) > q.points || a.load.reduce((n, x) => n + (x.depots ?? 0), 0) > (q.depots ?? 0)) return "There is not that much to send";
    return null;
  }
  if (a.ask === "mend" && q.ask === "mend") return q.options[a.pick] ? null : "That is not possible";
  if (a.ask === "assign" && q.ask === "assign") return a.shares.length === q.options.length && a.shares.every(whole) && a.shares.reduce((n, x) => n + x, 0) === q.toe ? null : `All ${q.toe} have to go to a unit`;
  if (a.ask === "announce" && q.ask === "announce") return typeof a.assault === "boolean" ? null : "Announce it or not";
  if (a.ask === "handOver" && q.ask === "handOver") {
    if (a.take.length !== q.items.length || !a.take.every((n, i) => whole(n) && n <= q.items[i]!.toe)) return "No more can be captured than was lost";
    return q.items.reduce((n, x, i) => n + a.take[i]! * x.worth, 0) < q.points - 1e-6 ? "More than that was captured" : null;
  }
  if (a.ask === "place" && q.ask === "place") {
    if (a.to === null) return q.what === "wreck" ? null : "Prisoners are taken somewhere";
    return q.options.includes(a.to) ? null : "They cannot be taken there";
  }
  if (a.ask === "describe" && q.ask === "describe") {
    if (new Set(a.told.map((t) => t.id)).size !== a.told.length || a.told.length !== Math.min(q.count, q.items.length)) return `The patrol learns about ${Math.min(q.count, q.items.length)}`;
    for (const t of a.told) {
      const x = q.items.find((i) => i.id === t.id);
      if (!x || !whole(t.toe) || t.toe < x.least || t.toe > x.most) return "The strength has to be within two points of the truth";
    }
    return null;
  }
  if (a.ask === "fallBack" && q.ask === "fallBack") return q.options.some((o) => o.to === a.to) ? null : "It cannot fall back there";
  if (a.ask === "assignment" && q.ask === "assignment") {
    for (const list of [a.antiArmor, a.assault]) if (list.length !== q.rows.length || !list.every(whole)) return "Every battalion needs its numbers";
    for (const [i, r] of q.rows.entries()) {
      if (a.antiArmor[i]! + a.assault[i]! > r.toe) return "A TOE point does one thing at a time";
      if ((a.antiArmor[i]! > 0 && !r.antiArmor) || (a.assault[i]! > 0 && !r.assault)) return "It cannot do that here";
    }
    return null;
  }
  if (a.ask === "barrage" && q.ask === "barrage") {
    const seen = new Set<string>();
    for (const b of a.barrages) {
      for (const id of b.units) {
        const g = q.guns.find((x) => x.unitId === id);
        if (!g || seen.has(`${id}/${b.atShips ?? false}`)) return "Every unit's guns fire once";
        if (b.atShips ? !g.ships : b.site ? !g.sites?.some((t) => t.hex === b.target && t.kinds.includes(b.site!)) : !g.targets.includes(b.target)) return "Out of range";
        seen.add(`${id}/${b.atShips ?? false}`);
      }
    }
    for (const o of a.ships ?? []) if (!q.warships?.some((w) => w.shipId === o.shipId && w.targets.includes(o.target))) return "That ship cannot fire there";
    if (new Set((a.ships ?? []).map((o) => o.shipId)).size !== (a.ships ?? []).length) return "Every ship fires once";
    return null;
  }
  return "That does not answer the question";
}
