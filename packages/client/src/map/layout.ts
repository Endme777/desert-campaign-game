/**
 * Screen geometry for the pointy-topped hexes of the map, in world pixels.
 * Axial r grows southward, so screen y grows with r and north is up.
 */
import type { HexId } from "@desert/engine";
import { axialRound, axialToHex, hexToAxial } from "@desert/engine";

export const HEX_SIZE = 20; // centre to corner
const SQRT3 = Math.sqrt(3);

const centreCache = new Map<HexId, { x: number; y: number }>();

export function hexCenter(id: HexId): { x: number; y: number } {
  let c = centreCache.get(id);
  if (!c) {
    const { q, r } = hexToAxial(id);
    c = { x: HEX_SIZE * SQRT3 * (q + r / 2), y: HEX_SIZE * 1.5 * r };
    centreCache.set(id, c);
  }
  return c;
}

/** The six corners, clockwise from the top-right one. */
export function hexCorners(id: HexId, inset = 0): number[] {
  const { x, y } = hexCenter(id);
  const s = HEX_SIZE - inset;
  const pts: number[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push(x + s * Math.cos(a), y + s * Math.sin(a));
  }
  return pts;
}

/** The two end points of the edge shared by neighbouring hexes. */
export function sharedEdge(a: HexId, b: HexId): [{ x: number; y: number }, { x: number; y: number }] {
  const ca = hexCenter(a);
  const cb = hexCenter(b);
  const mx = (ca.x + cb.x) / 2;
  const my = (ca.y + cb.y) / 2;
  // The edge is perpendicular to the line between centres, one hex side long.
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  const len = Math.hypot(dx, dy) || 1;
  const half = HEX_SIZE / 2;
  const px = (-dy / len) * half;
  const py = (dx / len) * half;
  return [
    { x: mx + px, y: my + py },
    { x: mx - px, y: my - py },
  ];
}

/** The hex under a world point, or null if it has no printed id. */
export function hexAt(x: number, y: number): HexId | null {
  const q = ((SQRT3 / 3) * x - (1 / 3) * y) / HEX_SIZE;
  const r = ((2 / 3) * y) / HEX_SIZE;
  try {
    return axialToHex(axialRound(q, r));
  } catch {
    return null;
  }
}
