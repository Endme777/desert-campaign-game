/** The front line: every land hex goes to the side whose troops are nearer, and the line runs between the two. */
import type { GameContent, GameState, HexId, Side } from "@desert/engine";
import { isCombatUnit, mapIndex, neighbourIds } from "@desert/engine";
import { sharedEdge } from "./layout";

/** How far from its troops a side holds ground. */
const DEPTH = 6;

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Smoothed lines, in map coordinates. `state` must be the player's own view. */
export function frontLines(content: GameContent, state: GameState): Point[][] {
  return frontBetween(content, Object.values(state.units).filter((u) => !u.raider && isCombatUnit(content, u)));
}

/** The same from positions alone. */
export function frontBetween(content: GameContent, troops: Iterable<{ readonly hex: HexId; readonly side: Side }>): Point[][] {
  const hexes = mapIndex(content).hexes;
  const holder = new Map<HexId, Side>();
  let wave: HexId[] = [];
  for (const u of troops) {
    if (!hexes.has(u.hex) || holder.has(u.hex)) continue;
    holder.set(u.hex, u.side);
    wave.push(u.hex);
  }
  const manned = new Set(holder.keys());
  for (let step = 0; step < DEPTH; step++) {
    const claims = new Map<HexId, Side | null>();
    for (const h of wave) {
      const side = holder.get(h)!;
      for (const n of neighbourIds(h)) {
        if (holder.has(n)) continue;
        const info = hexes.get(n);
        if (!info || info.terrain.water) continue;
        const old = claims.get(n);
        // Equally near to both: it goes to the Axis by convention, so the line stays one line.
        claims.set(n, old === undefined || old === side ? side : "axis");
      }
    }
    wave = [];
    for (const [h, side] of claims) {
      holder.set(h, side!);
      wave.push(h);
    }
  }
  // Empty ground almost surrounded by the other side belongs to it: no long thin fingers behind a lone garrison.
  for (let round = 0; round < DEPTH; round++) {
    const flips: [HexId, Side][] = [];
    for (const [h, side] of holder) {
      if (manned.has(h)) continue;
      const near = neighbourIds(h).map((n) => holder.get(n)).filter((x) => x !== undefined);
      const other = near.filter((x) => x !== side).length;
      if (other >= 3 && near.length - other <= 2) flips.push([h, side === "axis" ? "commonwealth" : "axis"]);
    }
    if (flips.length === 0) break;
    for (const [h, side] of flips) holder.set(h, side);
  }
  const edges: [Point, Point][] = [];
  for (const [h, side] of holder) {
    if (side !== "axis") continue;
    for (const n of neighbourIds(h)) if (holder.get(n) === "commonwealth") edges.push(sharedEdge(h, n));
  }
  return joinEdges(edges).map((l) => smooth(smooth(l)));
}

/** Join loose edges end to end into lines. */
export function joinEdges(edges: readonly (readonly [Point, Point])[]): Point[][] {
  const key = (p: Point) => `${Math.round(p.x)},${Math.round(p.y)}`;
  const at = new Map<string, number[]>();
  edges.forEach((e, i) => {
    for (const p of e) at.set(key(p), [...(at.get(key(p)) ?? []), i]);
  });
  const used = new Set<number>();
  const walk = (from: Point): Point[] => {
    const out: Point[] = [];
    let cur = from;
    for (;;) {
      const i = at.get(key(cur))?.find((x) => !used.has(x));
      if (i === undefined) return out;
      used.add(i);
      const [a, b] = edges[i]!;
      cur = key(a) === key(cur) ? b : a;
      out.push(cur);
    }
  };
  const lines: Point[][] = [];
  edges.forEach(([a, b], i) => {
    if (used.has(i)) return;
    used.add(i);
    lines.push([...walk(a).reverse(), a, b, ...walk(b)]);
  });
  return lines;
}

/** Cut the corners once (Chaikin). */
function smooth(pts: readonly Point[]): Point[] {
  if (pts.length < 3) return [...pts];
  const out: Point[] = [pts[0]!];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
  }
  out.push(pts[pts.length - 1]!);
  return out;
}
