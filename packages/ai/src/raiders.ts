/**
 * The computer's desert raiders (27): formed from a recce unit well back from the enemy, sent against the enemy's
 * unguarded supply, planes, airfields, pipelines and truck convoys, and against Rommel when one stands in his hex.
 * A raider that has not drawn its supplies this Game-Turn goes back to friendly supply first.
 */
import type { Command, GameContent, GameState, HexId, RaidTarget, Side, Unit } from "@desert/engine";
import { formRaiderError, hexDistance, isCombatUnit, legalDestinations, otherSide, pathTo, raiderThirsty, raiderWater, raidTargets, rommelRaidError, rommelUnit, zocMap } from "@desert/engine";

/** A raider is formed only from a unit at least this far from the enemy, which can spare the point. */
const FORM_DISTANCE = 4;
/** Each hex of an enemy zone of control on the way risks a spotting roll that destroys the raider (27.43): it is worth this many hexes of a longer way round. */
const SPOT_RISK_HEXES = 3;
/** The order the computer prefers its raid targets in. */
const PRIORITY: readonly RaidTarget[] = ["planes", "dump", "convoy", "airfield", "pipeline"];

function raiders(state: GameState, side: Side): Unit[] {
  return Object.values(state.units)
    .filter((u) => u.side === side && u.raider && !u.escort)
    .sort((a, b) => a.id.localeCompare(b.id));
}

function enemyCombatHexes(content: GameContent, state: GameState, side: Side): HexId[] {
  return [...new Set(Object.values(state.units).filter((u) => u.side !== side && !u.raider && isCombatUnit(content, u)).map((u) => u.hex))];
}

/** Organization Phase: a new raider when the side has room for one (27.11-27.13). */
export function planFormRaider(content: GameContent, state: GameState, side: Side): Command | null {
  if (!content.rules.raiders || state.clock.segment > 1) return null;
  if (Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)) return null;
  const foes = enemyCombatHexes(content, state, side);
  const far = (h: HexId) => foes.every((f) => hexDistance(f, h) >= FORM_DISTANCE);
  const recce = (u: Unit) => u.elements.reduce((n, e) => n + (content.elementTypes[e.type]?.kind === "recce" ? e.toe : 0), 0);
  const from = Object.values(state.units)
    .filter((u) => u.side === side && !u.raider && recce(u) >= 2 && far(u.hex) && formRaiderError(content, state, side, u.id) === null)
    .sort((a, b) => recce(b) - recce(a) || a.id.localeCompare(b.id))[0];
  return from ? { type: "FormRaider", side, unitId: from.id } : null;
}

/** A raid the computer's raiders can make now: Rommel first, then the best target next to them. */
export function planRaid(content: GameContent, state: GameState, side: Side): Command | null {
  for (const u of raiders(state, side)) {
    if (content.rules.rommel?.raid && rommelRaidError(content, state, side, u.id) === null) return { type: "RaidRommel", side, unitId: u.id };
    const t = raidTargets(content, state, side, u.id).sort((a, b) => PRIORITY.indexOf(a.what) - PRIORITY.indexOf(b.what) || a.target.localeCompare(b.target))[0];
    if (t) return { type: "Raid", side, unitId: u.id, target: t.target, what: t.what };
  }
  return null;
}

/** Hexes holding something of the enemy's a raider could go for. */
function targetHexes(content: GameContent, state: GameState, side: Side): HexId[] {
  const enemy = otherSide(side);
  const out = new Set<HexId>();
  const r = content.rules.raiders;
  if (!r) return [];
  if (state.logistics) {
    for (const d of state.logistics.dumps) if (d.side === enemy) out.add(d.hex);
    if (r.convoyHits) for (const c of state.logistics.convoys) if (c.side === enemy) out.add(c.hex);
    if (r.pipelineHits) for (const p of state.logistics.pipelines ?? []) if (p.side === enemy) out.add(p.hex);
  } else for (const s of Object.values(state.supply)) if (s.side === enemy) out.add(s.hex);
  if (r.planeHits || r.airfieldHits) for (const s of state.air?.squadrons ?? []) if (s.side === enemy && /^[A-E]\d{4}$/.test(s.hex)) out.add(s.hex);
  return [...out];
}

/** Hexes where the side's raiders can draw their supplies. */
function ownSupplyHexes(state: GameState, side: Side): HexId[] {
  if (state.logistics) return [...new Set(state.logistics.dumps.filter((d) => d.side === side && !d.dummy).map((d) => d.hex))];
  return [...new Set(Object.values(state.supply).filter((s) => s.side === side && !s.dummy).map((s) => s.hex))];
}

/** Hexes in its reach where a raider finds water. */
function waterNear(content: GameContent, state: GameState, side: Side, unitId: string): HexId[] {
  return [...legalDestinations(content, state, unitId).cost.keys()].filter((h) => raiderWater(content, state, side, h));
}

/**
 * Where each raider goes this segment: next to the nearest target it can reach, or as close to it as it gets; back
 * to friendly supply when it has not drawn this Game-Turn.
 */
export function raiderMoves(content: GameContent, state: GameState, side: Side): { unitId: string; to: HexId }[] {
  if (!content.rules.raiders) return [];
  const moves: { unitId: string; to: HexId }[] = [];
  const targets = targetHexes(content, state, side);
  const supply = ownSupplyHexes(state, side);
  const rommel = content.rules.rommel?.raid && side === "commonwealth" ? rommelUnit(content, state) : undefined;
  for (const u of raiders(state, side)) {
    if (u.movedThisSegment) continue;
    const hungry = u.raiderSupplyTurn < state.clock.turn;
    // In the last Stage of the Game-Turn, or once supplied, water comes first: without it the raider is lost (27.35).
    const thirsty = raiderThirsty(content, state, u) && (!hungry || state.clock.stage >= content.rules.stagesPerTurn);
    const aims = thirsty ? waterNear(content, state, side, u.id) : hungry && supply.length ? supply : [...(rommel ? [rommel.hex] : []), ...targets];
    if (!aims.length) continue;
    const found = legalDestinations(content, state, u.id);
    const reach = found.cost;
    const zoc = zocMap(content, state, otherSide(side));
    const risk = (h: HexId) => (pathTo(found, h) ?? []).slice(1).filter((x) => zoc.has(x)).length;
    const gap = (h: HexId) => Math.min(...aims.map((a) => hexDistance(a, h)));
    // Next to a target is near enough to raid; standing in a supply hex is needed to draw.
    const enough = hungry || thirsty ? 0 : 1;
    let best = u.hex;
    let bestGap = gap(u.hex);
    if (bestGap <= enough) continue;
    // Water comes before any risk: without it the raider is lost for sure.
    const weight = thirsty ? 0 : SPOT_RISK_HEXES;
    let bestScore = bestGap;
    for (const [h, cost] of reach) {
      const g = Math.max(enough, gap(h));
      const score = g + weight * (weight > 0 ? risk(h) : 0);
      if (score < bestScore || (score === bestScore && cost < (reach.get(best) ?? Infinity))) {
        best = h;
        bestGap = g;
        bestScore = score;
      }
    }
    if (best !== u.hex) moves.push({ unitId: u.id, to: best });
  }
  return moves;
}
