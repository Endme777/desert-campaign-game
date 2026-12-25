/**
 * Refitting regiments with self-propelled guns, from the notes to the Commonwealth's units (4.43).
 *
 * - One horse artillery regiment of an armoured division may give up its field guns for self-propelled ones. They come
 *   free, once in the game, after four Game-Turns in Cairo and not before the summer of 1942. Guns lost in the
 *   meantime are made good by it.
 * - One anti-tank regiment may change its guns for self-propelled ones held as replacement points, both waiting in
 *   Cairo for two Game-Turns, as often as its owner likes. Its old guns become replacement points in turn.
 *
 * A regiment that leaves the place has to begin again.
 */
import type { GameContent, RefitRule, Side } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { Element, GameState, Member, Refit, ReplacementPoints, Unit } from "./state.js";

const rulesOf = (content: GameContent): readonly RefitRule[] => content.rules.organization?.refits ?? [];

/** The counter a regiment is in: its own, or that of the formation it is part of. */
function carrierOf(state: GameState, id: string): Unit | undefined {
  return state.units[id] ?? Object.values(state.units).find((u) => u.members.some((m) => m.id === id));
}

function gunsOf(unit: Unit, id: string, rule: RefitRule): Element[] {
  return unit.elements.filter((e) => (unit.id === id ? !e.group : e.group === id) && !e.addOn && rule.from.includes(e.type) && e.max > 0);
}

/** Does the regiment belong to a formation of this kind, directly or through a brigade or support group? */
function belongsTo(state: GameState, id: string, kind: string): boolean {
  let at: string | null = id;
  for (let n = 0; at && n < 5; n++) {
    const u: Unit | undefined = state.units[at];
    if (n > 0 && u?.orgType === kind) return true;
    const m: Member | undefined = u ? undefined : carrierOf(state, at)?.members.find((x) => x.id === at);
    if (n > 0 && m?.orgType === kind) return true;
    at = (u ?? m)?.assignedTo ?? null;
  }
  return false;
}

/** Replacement points in the unit's hex that can go to the regiment. */
function pointsAt(state: GameState, side: Side, hex: string, rule: RefitRule): ReplacementPoints[] {
  return state.replacements.filter((r) => r.side === side && r.hex === hex && r.type === rule.to && r.trainingLeft <= 0 && !r.unitId && !r.addOn && !r.upgrade && r.toe > 0);
}

const sum = (xs: readonly { readonly toe: number }[]) => xs.reduce((n, x) => n + x.toe, 0);

/** Why this regiment cannot begin to refit, or null. */
export function refitError(content: GameContent, state: GameState, side: Side, ruleId: string, regimentId: string): string | null {
  const rule = rulesOf(content).find((r) => r.id === ruleId);
  if (!rule || rule.side !== side || !rule.units.includes(regimentId)) return "This unit has no such refit";
  const unit = carrierOf(state, regimentId);
  if (!unit || unit.side !== side) return "No such unit of yours";
  if (state.refits?.some((r) => r.regimentId === regimentId)) return "It is being refitted already";
  if (state.clock.turn < rule.fromTurn) return `Not before Game-Turn ${rule.fromTurn}`;
  if (rule.free && (state.refitted?.includes(rule.id) || state.refits?.some((r) => r.ruleId === rule.id))) return "Only one regiment is refitted this way";
  if (sum(gunsOf(unit, regimentId, rule)) <= 0) return "It has no guns to change";
  if (rule.assignedTo && !belongsTo(state, regimentId, rule.assignedTo)) return "It has to belong to an armored division";
  if (!rule.hexes.includes(unit.hex)) return `Units are refitted in ${rule.place}`;
  if (!rule.free && sum(pointsAt(state, side, unit.hex, rule)) <= 0) return `Trained ${content.elementTypes[rule.to]?.name ?? rule.to} points have to wait with it in the hex`;
  return null;
}

/** The refits the regiments in a counter could have at some time, for the UI. */
export function refitsFor(content: GameContent, state: GameState, unit: Unit): { rule: RefitRule; regimentId: string; name: string }[] {
  const ids = [{ id: unit.id, name: unit.name }, ...unit.members];
  return rulesOf(content)
    .filter((r) => r.side === unit.side && state.clock.turn >= r.fromTurn && !(r.free && state.refitted?.includes(r.id)))
    .flatMap((rule) => ids.filter((x) => rule.units.includes(x.id) && gunsOf(unit, x.id, rule).length > 0).map((x) => ({ rule, regimentId: x.id, name: x.name })));
}

/** Operations Stages a refit still takes, counting the one it is in. */
export function refitLeft(content: GameContent, state: GameState, refit: Refit): number {
  const rule = rulesOf(content).find((r) => r.id === refit.ruleId);
  if (!rule) return 0;
  const from = rule.notBefore?.[refit.regimentId] ?? rule.notBefore?.["*"];
  const wait = from ? (from.turn - state.clock.turn) * content.rules.stagesPerTurn + from.stage - state.clock.stage : 0;
  return Math.max(1, rule.stages - refit.done, wait);
}

export function startRefit(d: Draft, side: Side, ruleId: string, regimentId: string): string | null {
  const state = d.s as GameState;
  const err = refitError(d.content, state, side, ruleId, regimentId);
  if (err) return err;
  const rule = rulesOf(d.content).find((r) => r.id === ruleId)!;
  const unit = carrierOf(state, regimentId)!;
  const guns = sum(gunsOf(unit, regimentId, rule));
  const toe = rule.free ? guns : Math.min(guns, sum(pointsAt(state, side, unit.hex, rule)));
  (d.s.refits ??= []).push({ ruleId, regimentId, toe, done: 0 });
  d.events.push({ type: "RefitStarted", side, unitId: unit.id, memberId: unit.id === regimentId ? null : regimentId, elementType: rule.to, toe });
  return null;
}

/** Refits end when the regiment is gone or has left the place. */
export function checkRefits(d: Draft) {
  if (!d.s.refits) return;
  d.s.refits = d.s.refits.filter((r) => {
    const rule = rulesOf(d.content).find((x) => x.id === r.ruleId);
    const unit = carrierOf(d.s as GameState, r.regimentId);
    if (!rule || !unit) return false;
    if (rule.hexes.includes(unit.hex)) return true;
    d.events.push({ type: "RefitEnded", side: unit.side, unitId: unit.id, memberId: unit.id === r.regimentId ? null : r.regimentId, elementType: rule.to, toe: 0 });
    return false;
  });
  if (d.s.refits.length === 0) delete d.s.refits;
}

/** Organization Phase: another Stage has gone by, and what is ready joins its regiment. */
export function advanceRefits(d: Draft) {
  checkRefits(d);
  const { content } = d;
  for (const r of [...(d.s.refits ?? [])]) {
    const rule = rulesOf(content).find((x) => x.id === r.ruleId)!;
    const unit = carrierOf(d.s as GameState, r.regimentId) as Mut<Unit>;
    r.done++;
    const from = rule.notBefore?.[r.regimentId] ?? rule.notBefore?.["*"];
    const { turn, stage } = d.s.clock;
    if (r.done < rule.stages || (from && (turn < from.turn || (turn === from.turn && stage < from.stage)))) continue;
    d.s.refits = d.s.refits!.filter((x) => x !== r);
    const guns = gunsOf(unit as Unit, r.regimentId, rule) as Mut<Element>[];
    let toe = r.toe;
    if (!rule.free) {
      const here = pointsAt(d.s as GameState, unit.side, unit.hex, rule) as Mut<ReplacementPoints>[];
      toe = Math.min(toe, sum(here), sum(guns));
      let left = toe;
      for (const p of here) {
        const n = Math.min(left, p.toe);
        p.toe -= n;
        left -= n;
      }
      d.s.replacements = d.s.replacements.filter((p) => p.toe > 0);
    }
    if (guns.length > 0 && toe > 0) convert(d, unit, guns, rule, toe);
    if (rule.free) (d.s.refitted ??= []).push(rule.id);
    d.events.push({ type: "RefitEnded", side: unit.side, unitId: unit.id, memberId: unit.id === r.regimentId ? null : r.regimentId, elementType: rule.to, toe });
  }
  if (d.s.refits?.length === 0) delete d.s.refits;
}

/** So many of the regiment's guns become the new kind; the old ones are handed in, or go back to the replacement points. */
function convert(d: Draft, unit: Mut<Unit>, guns: Mut<Element>[], rule: RefitRule, toe: number) {
  const group = guns[0]!.group;
  let places = toe;
  let old = toe;
  for (const e of guns) {
    // Free guns also fill the places of those lost meanwhile.
    const seats = Math.min(places, e.max);
    const given = rule.free ? Math.min(e.toe, seats) : Math.min(e.toe, old);
    e.toe -= given;
    e.max -= rule.free ? seats : given;
    places -= rule.free ? seats : given;
    old -= given;
    if (!rule.free && given > 0) d.s.replacements.push({ id: `rp${d.s.nextId++}`, side: unit.side, hex: unit.hex, type: e.type, toe: given, unitId: null, trainingLeft: 0 });
  }
  const plus = unit.elements.find((e) => e.type === rule.to && (e.group ?? undefined) === (group ?? undefined) && !e.addOn);
  if (plus) {
    plus.toe += toe;
    plus.max += toe;
  } else unit.elements.splice(unit.elements.indexOf(guns[0]!), 0, { type: rule.to, toe, max: toe, ...(group ? { group } : {}) });
  unit.elements = unit.elements.filter((e) => !guns.includes(e) || e.max > 0);
}
