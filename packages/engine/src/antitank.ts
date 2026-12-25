/**
 * Anti-tank add-ons (19.8, 19.9).
 *
 * - The Axis may give a brigade-level infantry HQ (or a battle group) a battery of anti-tank guns of its own, from
 *   anti-tank replacement points, once every anti-tank unit on the map is well up to strength (19.81-19.87). The HQ
 *   then moves at the guns' CPA and still takes no stacking points.
 * - From a set Game-Turn the Commonwealth may give some infantry battalions a point or two of anti-tank guns (19.91-19.98),
 *   unless an anti-tank regiment of the battalion's formation is below strength. The guns move at the infantry's CPA and
 *   do not count when the battalion is judged a shell.
 *
 * The guns are an "add-on" entry of the unit: full strength is the most it may hold, so replacement points assigned to
 * it fill it the ordinary way (20.49) and train at the ordinary rate for their kind (19.84, 19.95). Points find their way
 * to an add-on only when the player sends them there; nearest-unit assignment never picks one.
 */
import type { AntiTankAddOnRules, GameContent, Nation, Side } from "./content.js";
import type { Draft, Mut } from "./draft.js";
import type { Element, GameState, ReplacementPoints, Unit } from "./state.js";

/** Who makes a type of gun: its own nation, else the side whose ids it carries. */
function typeNation(content: GameContent, type: string): Nation | null {
  const n = content.elementTypes[type]?.nation;
  if (n) return n;
  if (type.startsWith("gm.")) return "german";
  if (type.startsWith("it.")) return "italian";
  if (type.startsWith("cw.")) return "commonwealth";
  return null;
}

function rules(content: GameContent): AntiTankAddOnRules | undefined {
  return content.rules.organization?.antiTank;
}

function kindOf(content: GameContent, type: string) {
  return content.elementTypes[type]?.kind;
}

/** Entries of the unit (or of one of its members) that an add-on would join. */
function entries(unit: Unit, memberId: string | undefined): readonly Element[] {
  return memberId ? unit.elements.filter((e) => e.group === memberId) : unit.elements.filter((e) => !e.group);
}

/** Points already on their way to this add-on. */
function pending(state: GameState, unitId: string, group: string | undefined): number {
  return state.replacements.filter((r) => r.unitId === unitId && (r.group ?? undefined) === group && r.addOn).reduce((n, r) => n + r.toe, 0);
}

/** An Axis brigade-level infantry HQ or battle group that may take anti-tank guns (19.81). */
function axisHq(content: GameContent, unit: Unit): boolean {
  const r = rules(content)?.axisHq;
  if (!r || unit.side !== "axis") return false;
  if (unit.formation === "battleGroup") return true;
  if (!unit.orgType || !r.orgTypes.includes(unit.orgType)) return false;
  // The guns go to the headquarters itself, whether or not battalions are attached to it.
  return unit.elements.some((e) => !e.group && kindOf(content, e.type) === "hq");
}

/** A Commonwealth infantry battalion of the kind that may take anti-tank guns (19.92), and how many points (19.94). */
function battalionRoom(content: GameContent, els: readonly Element[]): number {
  const r = rules(content)?.battalions;
  if (!r) return 0;
  const own = els.filter((e) => !e.addOn && kindOf(content, e.type) !== "hq");
  if (own.length !== 1) return 0;
  const t = content.elementTypes[own[0]!.type];
  if (!t || t.kind !== "infantry" || t.cpa !== r.cpa) return 0;
  if (!r.assault.some(([o, d]) => o === t.assaultOffense && d === t.assaultDefense)) return 0;
  return t.historicallyMotorized ? r.motorizedToe : r.footToe;
}

/** Units assigned to a formation (members inside its counter and counters outside it). */
function underStrengthAntiTank(content: GameContent, state: GameState, parent: Unit): boolean {
  const at = (els: readonly Element[]) => {
    const own = els.filter((e) => !e.addOn && kindOf(content, e.type) !== "hq");
    return own.length > 0 && own.every((e) => kindOf(content, e.type) === "antitank");
  };
  const short = (els: readonly Element[]) => els.some((e) => !e.addOn && e.toe < e.max);
  for (const m of parent.members) {
    if (m.assignedTo !== parent.id) continue;
    const els = parent.elements.filter((e) => e.group === m.id);
    if (at(els) && short(els)) return true;
  }
  for (const u of Object.values(state.units)) if (u.assignedTo === parent.id && at(u.elements) && short(u.elements)) return true;
  return false;
}

/** Whether every Axis anti-tank unit is up to the share of its strength 19.82 asks for. */
function antiTankUnitsReady(content: GameContent, state: GameState, side: Side, share: number): boolean {
  for (const u of [...Object.values(state.units), ...(state.offMap ?? []).map((o) => o.unit)]) {
    if (u.side !== side) continue;
    const groups = new Map<string, Element[]>();
    for (const e of u.elements) {
      if (e.addOn) continue;
      const k = e.group ?? "";
      groups.set(k, [...(groups.get(k) ?? []), e]);
    }
    for (const els of groups.values()) {
      const own = els.filter((e) => kindOf(content, e.type) !== "hq");
      if (own.length === 0 || !own.every((e) => kindOf(content, e.type) === "antitank")) continue;
      const toe = own.reduce((n, e) => n + e.toe, 0);
      const max = own.reduce((n, e) => n + e.max, 0);
      if (toe < max * share) return false;
    }
  }
  return true;
}

/**
 * Why these replacement points may not be added to this unit (or one of its battalions) as anti-tank guns, or null.
 * Also says how many of the points it can take.
 */
export function antiTankAddOnError(
  content: GameContent,
  state: GameState,
  side: Side,
  replacementsId: string,
  unitId: string,
  memberId?: string,
): { error: string } | { room: number } {
  const r = rules(content);
  if (!r) return { error: "Anti-tank guns cannot be added to units in this scenario" };
  const pts = state.replacements.find((x) => x.id === replacementsId);
  if (!pts || pts.side !== side) return { error: "No such replacement points of yours" };
  if (kindOf(content, pts.type) !== "antitank") return { error: "Only anti-tank gun points can be added this way" };
  // Captured guns may not be used (19.86).
  const nation = typeNation(content, pts.type);
  if (nation !== null && (side === "axis") !== (nation !== "commonwealth")) return { error: "Captured guns may not be added to a unit" };
  const unit = state.units[unitId];
  if (!unit || unit.side !== side) return { error: `No unit ${unitId} of yours` };
  if (memberId && !unit.members.some((m) => m.id === memberId)) return { error: `${memberId} is not part of ${unit.name}` };
  const els = entries(unit, memberId);
  const added = els.filter((e) => e.addOn);
  const toeNow = added.reduce((n, e) => n + e.toe, 0) + pending(state, unit.id, memberId);
  // One type of gun only; once it is gone the unit may start again with another (19.86).
  if (toeNow > 0 && added.some((e) => e.toe > 0 && e.type !== pts.type)) return { error: `${unit.name} already has guns of another type` };
  if (toeNow > 0 && state.replacements.some((x) => x.unitId === unit.id && x.addOn && (x.group ?? undefined) === memberId && x.type !== pts.type)) {
    return { error: `${unit.name} already has guns of another type on their way` };
  }
  let max: number;
  if (side === "axis") {
    const a = r.axisHq;
    if (!a || memberId || !axisHq(content, unit)) return { error: `${unit.name} is not a brigade-level infantry headquarters` };
    if (a.light?.units.includes(unit.id) && !a.light.types.includes(pts.type)) return { error: `${unit.name} takes only light guns that can be dropped with it (20.3)` };
    if (!antiTankUnitsReady(content, state, side, a.onMapShare)) return { error: "Not every anti-tank unit is up to strength enough yet" };
    // The first batch is a battery of at least a few points (19.83).
    if (toeNow === 0 && pts.toe < a.firstToe) return { error: `The first guns must be at least ${a.firstToe} points` };
    max = a.maxToe;
  } else {
    const b = r.battalions;
    if (!b) return { error: "The Commonwealth cannot add anti-tank guns to its battalions in this scenario" };
    if (state.clock.turn < b.fromTurn) return { error: `Not before Game-Turn ${b.fromTurn}` };
    const size = memberId ? unit.members.find((m) => m.id === memberId)?.size : unit.size;
    max = size === "battalion" ? battalionRoom(content, els) : 0;
    if (max <= 0) return { error: `${memberId ? (unit.members.find((m) => m.id === memberId)?.name ?? memberId) : unit.name} is not an infantry battalion that may take anti-tank guns` };
    // Not while an anti-tank regiment of the battalion's formations is below strength (19.96).
    const parents: Unit[] = [];
    // The formation the battalion belongs to and the ones above it, not one it is only attached to.
    const own = memberId ? unit.members.find((m) => m.id === memberId)!.assignedTo : unit.assignedTo;
    for (let p = own ? state.units[own] : undefined, n = 0; p && n < 3; n++) {
      parents.push(p);
      p = p.assignedTo ? state.units[p.assignedTo] : undefined;
    }
    if (parents.some((p) => underStrengthAntiTank(content, state, p))) return { error: "An anti-tank regiment of its formation is below strength" };
  }
  const room = max - toeNow;
  if (room <= 0) return { error: `${unit.name} has no room for more guns` };
  return { room };
}

/** Send replacement points to a unit as anti-tank guns of its own (19.83, 19.95). */
export function addAntiTank(d: Draft, side: Side, replacementsId: string, unitId: string, memberId?: string): string | null {
  const state = d.s as GameState;
  const check = antiTankAddOnError(d.content, state, side, replacementsId, unitId, memberId);
  if ("error" in check) return check.error;
  const unit = d.s.units[unitId]!;
  const els = unit.elements.filter((e) => (memberId ? e.group === memberId : !e.group));
  const max = side === "axis" ? d.content.rules.organization!.antiTank!.axisHq!.maxToe : battalionRoom(d.content, els);
  // A gun type that is gone completely may be replaced by another (19.86).
  unit.elements = unit.elements.filter((e) => !(e.addOn && (memberId ? e.group === memberId : !e.group) && e.toe <= 0));
  const pts = d.s.replacements.find((x) => x.id === replacementsId)!;
  if (!unit.elements.some((e) => e.addOn && e.type === pts.type && (memberId ? e.group === memberId : !e.group))) {
    unit.elements.push({ type: pts.type, toe: 0, max, addOn: true, ...(memberId ? { group: memberId } : {}) });
  }
  // Points beyond the room stay behind as a batch of their own.
  if (pts.toe > check.room) {
    const rest = { ...pts, id: `rp${d.s.nextId++}`, toe: pts.toe - check.room, unitId: null };
    delete (rest as { addOn?: boolean }).addOn;
    delete (rest as { group?: string }).group;
    d.s.replacements.push(rest as Mut<ReplacementPoints>);
    pts.toe = check.room;
  }
  pts.unitId = unit.id;
  pts.addOn = true;
  if (memberId) pts.group = memberId;
  else delete pts.group;
  d.events.push({ type: "AntiTankAdded", side, unitId: unit.id, memberId: memberId ?? null, elementType: pts.type, toe: pts.toe });
  return null;
}

/** Units (and battalions inside them) that may take these points as anti-tank guns now, for the UI and the computer. */
export function antiTankTargets(content: GameContent, state: GameState, side: Side, replacementsId: string): { unitId: string; memberId?: string; room: number }[] {
  if (!rules(content)) return [];
  const out: { unitId: string; memberId?: string; room: number }[] = [];
  for (const u of Object.values(state.units)) {
    if (u.side !== side) continue;
    const tries: (string | undefined)[] = [undefined, ...(side === "commonwealth" ? u.members.map((m) => m.id) : [])];
    for (const m of tries) {
      const r = antiTankAddOnError(content, state, side, replacementsId, u.id, m);
      if ("room" in r) out.push({ unitId: u.id, ...(m ? { memberId: m } : {}), room: r.room });
    }
  }
  return out;
}
