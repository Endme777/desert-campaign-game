/**
 * Malta's own air facilities (44.1): four airfields, a flying boat basin and
 * an alighting area, each with a capacity of its own that raids wear down and
 * the island's crews build up again (44.13). The base stays one place on the
 * way to and from the island; which facility a squadron or an AA Point is at
 * matters when the raiders come.
 *
 * Squadrons and AA Points change facilities freely between missions (44.15,
 * 44.18). What the owner does not place goes where there is room, or is
 * shared out by capacity, so the computer need not see to it.
 */
import type { GameContent, Side } from "./content.js";
import { one } from "./dice.js";
import type { Draft, Mut } from "./draft.js";
import { die } from "./draft.js";
import { boatSquadron, type Field, onWater } from "./fields.js";
import type { GameState, Squadron } from "./state.js";
import { elementType } from "./units.js";
import { ask } from "./questions.js";

export type IslandField = NonNullable<Field["fields"]>[number];

/** The facility each squadron at the base uses: where it was put, or the one of its kind with the most room. */
export function placesAt(content: GameContent, base: Field, squadrons: readonly Squadron[]): Map<string, string> {
  const out = new Map<string, string>();
  const fields = base.fields ?? [];
  const here = squadrons.filter((s) => s.hex === base.hex).sort((a, b) => a.id.localeCompare(b.id));
  const used = (id: string) => [...out.values()].filter((x) => x === id).length;
  const fits = (s: Squadron, f: IslandField) => onWater(f) === boatSquadron(content, s);
  for (const s of here) {
    const f = fields.find((x) => x.id === s.field);
    if (f && fits(s, f)) out.set(s.id, f.id);
  }
  for (const s of here) {
    if (out.has(s.id)) continue;
    const best = fields.filter((f) => fits(s, f)).sort((a, b) => b.level - used(b.id) - (a.level - used(a.id)))[0];
    if (best) out.set(s.id, best.id);
  }
  return out;
}

/** AA Points at each facility: as the owner spread them, or by capacity. */
export function aaPlaces(state: GameState, base: Field): Record<string, number> {
  const total = state.air?.maltaAa ?? 0;
  const fields = base.fields ?? [];
  const own = state.air?.maltaAaAt;
  const placed = own ? Object.values(own).reduce((n, x) => n + x, 0) : 0;
  const out: Record<string, number> = Object.fromEntries(fields.map((f) => [f.id, own?.[f.id] ?? 0]));
  // More or fewer points than were placed: the rest go, one by one, where they are fewest for the capacity.
  for (let left = total - placed; left !== 0; left -= Math.sign(left)) {
    const dry = fields.filter((f) => !onWater(f));
    const by = (f: IslandField) => (out[f.id]! + (left > 0 ? 1 : 0)) / Math.max(1, f.level);
    const f = left > 0 ? [...dry].sort((a, b) => by(a) - by(b))[0] : fields.filter((x) => out[x.id]! > 0).sort((a, b) => by(b) - by(a))[0];
    if (!f) break;
    out[f.id] = out[f.id]! + Math.sign(left);
  }
  return out;
}

export interface MaltaLayout {
  /** Squadrons by facility; null: wherever there is room. */
  readonly squadrons?: Readonly<Record<string, string | null>>;
  readonly aa?: Readonly<Record<string, number>>;
  /** Before play: how the capacity the island starts with is shared out (60.46, 61.34). */
  readonly levels?: Readonly<Record<string, number>>;
}

const sum = (x: Readonly<Record<string, number>>) => Object.values(x).reduce((n, v) => n + v, 0);

/** May the capacity still be shared out: in the first Stage, unless a raid came first? */
export function maltaLevelsOpen(content: GameContent, state: GameState): boolean {
  const s = content.scenario;
  const m = s.air?.malta;
  const base = state.air?.facilities.find((f) => f.hex === m?.malta);
  return !!base?.fields && state.clock.turn === s.firstTurn && state.clock.stage === (s.firstStage ?? 1) && !state.air!.maltaRaided;
}

/** Why Malta's squadrons, guns or capacity cannot be spread like this, or null. */
export function maltaLayoutError(content: GameContent, state: GameState, side: Side, to: MaltaLayout): string | null {
  const base = state.air?.facilities.find((f) => f.hex === content.scenario.air?.malta?.malta);
  if (side !== "commonwealth" || !base?.fields) return "Malta is not yours to arrange";
  const p = state.pending;
  if (!("side" in p) || p.side !== side || !["setup", "strategicAir", "airMissions", "movement"].includes(p.kind)) return "Not now";
  const ids = new Set(base.fields.map((f) => f.id));
  for (const [id, f] of Object.entries(to.squadrons ?? {})) {
    const sq = state.air!.squadrons.find((s) => s.id === id && s.side === side && s.hex === base.hex);
    if (!sq) return "Only squadrons on Malta";
    const field = base.fields.find((x) => x.id === f);
    if (f !== null && !field) return "No such air facility on Malta";
    if (field && onWater(field) !== boatSquadron(content, sq)) return "Flying boats use the basin and the alighting area, other planes the airfields (34.4)";
  }
  for (const x of [to.aa, to.levels]) if (x && Object.entries(x).some(([id, n]) => !ids.has(id) || !Number.isInteger(n) || n < 0)) return "Whole points, at Malta's air facilities";
  if (to.aa && sum(to.aa) !== (state.air!.maltaAa ?? 0)) return `All ${state.air!.maltaAa ?? 0} AA Points have to be somewhere`;
  if (to.levels) {
    if (!maltaLevelsOpen(content, state)) return "The capacity is shared out before the first Stage is played";
    if (base.fields.some((f) => (to.levels![f.id] ?? 0) > f.max)) return "That is more than the facility can hold";
    if (sum(to.levels) !== base.level) return `The capacity is ${base.level} in all`;
  }
  return null;
}

export function layOutMalta(d: Draft, side: Side, to: MaltaLayout): string | null {
  const err = maltaLayoutError(d.content, d.s as GameState, side, to);
  if (err) return err;
  const air = d.s.air!;
  for (const [id, f] of Object.entries(to.squadrons ?? {})) {
    const sq = air.squadrons.find((s) => s.id === id)!;
    if (f === null) delete sq.field;
    else sq.field = f;
  }
  if (to.aa) air.maltaAaAt = { ...to.aa };
  if (to.levels) for (const f of air.facilities.find((x) => x.hex === d.content.scenario.air!.malta!.malta)!.fields!) f.level = to.levels[f.id] ?? 0;
  return null;
}

/** Levels lost or won at one of the island's facilities; the base has what they have together. */
export function changeField(base: Mut<Field>, id: string, by: number): number {
  const f = base.fields?.find((x) => x.id === id);
  if (!f) return 0;
  const before = f.level;
  f.level = Math.max(0, Math.min(f.max, f.level + by));
  base.level = base.fields!.reduce((n, x) => n + x.level, 0);
  return f.level - before;
}

/**
 * Once a month the Commonwealth may divert an AA replacement point to Malta
 * while the island is below its most (44.18): a heavy one, which is worth
 * more there, a light one, or none.
 */
export function maltaAaDiversion(d: Draft) {
  const m = d.content.scenario.air?.malta;
  const air = d.s.air;
  if (!m || !air || air.maltaAa === undefined) return;
  const month = Math.floor((d.s.clock.turn - 3) / 4);
  if (air.maltaAaMonth === month || air.maltaAa >= (m.aaMax ?? Infinity)) return;
  const pool = d.s.replacements.filter((r) => r.side === "commonwealth" && r.toe > 0 && !!elementType(d.content, { type: r.type, toe: 1, max: 1 }).aa);
  const isHeavy = (type: string) => !!elementType(d.content, { type, toe: 1, max: 1 }).heavyAa;
  const heavy = pool.find((r) => isHeavy(r.type));
  const light = pool.find((r) => !isHeavy(r.type));
  if (!heavy && !light) return;
  // 2: a heavy point, 1: a light one, 0: none this month.
  const options = [...(heavy ? [{ n: 2 }] : []), ...(light ? [{ n: 1 }] : []), { n: 0 }];
  const { pick } = ask(d, "commonwealth", { ask: "pick", about: "maltaFlak", hex: m.malta, options, suggested: { ask: "pick", pick: 0 } });
  air.maltaAaMonth = month;
  const n = options[pick]!.n;
  if (n === 0) return;
  const from = n === 2 ? heavy! : light!;
  const gain = n === 2 ? (m.aaPerHeavy ?? 4) : (m.aaPerLight ?? 1);
  from.toe -= 1;
  d.s.replacements = d.s.replacements.filter((r) => r.toe > 0);
  air.maltaAa = Math.min(m.aaMax ?? Infinity, air.maltaAa + gain);
  d.events.push({ type: "MaltaAaDiverted", elementType: from.type, points: gain, total: air.maltaAa });
}

/** The Commonwealth builds up Malta's air facilities, a die for each once a Game-Turn, up to what is printed (44.13, 44.5). */
export function maltaRebuild(d: Draft) {
  const m = d.content.scenario.air?.malta;
  const base = m && d.s.air?.facilities.find((x) => x.hex === m.malta);
  if (!m || !base || d.s.clock.turn < (m.buildFrom ?? 0)) return;
  for (const f of base.fields ?? [undefined]) {
    const at = f ?? base;
    if (at.level >= at.max) continue;
    const roll = die(d);
    const n = Math.min(m.construction[roll - 1] ?? 0, at.max - at.level);
    if (f) changeField(base, f.id, n);
    else base.level += n;
    d.events.push({ type: "MaltaRebuilt", roll, levels: n, ...(f ? { field: f.name } : {}), dice: [one("maltaRebuild", roll, { side: "commonwealth", got: n })] });
  }
}
