/**
 * Hex grid maths.
 *
 * The printed map uses ids such as "C4022": a map section letter (A to E,
 * west to east), then two digits for the row and two for the column.
 * Columns increase eastward and rows increase northward. Adjacent map
 * sections overlap by one column: column 34 of one section is column 01 of
 * the next, so the same column number on the next section lies 33 columns
 * further east.
 *
 * The hexes are pointy-topped and laid out in horizontal rows. Odd rows sit
 * half a hex west of even rows (checked against the printed map: C2125 and
 * C1925 lie up-left and down-left of C2025).
 *
 * Internally every hex is an axial coordinate (q, r) on one continuous grid
 * with r growing southward. Ids are converted only at the edges (content
 * files and the UI).
 */

export type HexId = string;

export interface Axial {
  readonly q: number;
  readonly r: number;
}

export const SECTIONS = ["A", "B", "C", "D", "E"] as const;
export type SectionId = (typeof SECTIONS)[number];

/** Columns between the same column number on adjacent map sections. */
export const SECTION_COLUMN_STRIDE = 33;

const ID_PATTERN = /^([A-E])(\d{2})(\d{2})$/;

export interface OffsetCoord {
  /** Global column, continuous across map sections, increasing eastward. */
  readonly col: number;
  /** Row number as printed, increasing northward. */
  readonly row: number;
}

export function parseHexId(id: HexId): OffsetCoord {
  const m = ID_PATTERN.exec(id);
  if (!m) throw new Error(`Bad hex id: ${id}`);
  const section = SECTIONS.indexOf(m[1] as SectionId);
  const row = Number(m[2]);
  const col = Number(m[3]);
  return { col: section * SECTION_COLUMN_STRIDE + col, row };
}

/**
 * Global offset coordinate to printed id. Where sections overlap, the id on
 * the eastern section (column 01) is preferred, which keeps every column in
 * 01..33 except on the last section.
 */
export function formatHexId(c: OffsetCoord): HexId {
  for (let s = SECTIONS.length - 1; s >= 0; s--) {
    const local = c.col - s * SECTION_COLUMN_STRIDE;
    if (local >= 1 && local <= 99) {
      if (local > SECTION_COLUMN_STRIDE + 1 && s < SECTIONS.length - 1) continue;
      return `${SECTIONS[s]}${pad2(c.row)}${pad2(local)}`;
    }
  }
  throw new Error(`Column ${c.col} is off the map`);
}

/** The preferred id for any printed id ("C4034" becomes "D4001"). */
export function canonicalHexId(id: HexId): HexId {
  return formatHexId(parseHexId(id));
}

function pad2(n: number): string {
  if (n < 0 || n > 99) throw new Error(`Hex number part out of range: ${n}`);
  return n < 10 ? `0${n}` : String(n);
}

export function offsetToAxial(c: OffsetCoord): Axial {
  const r = -c.row;
  return { q: c.col + (c.row - (c.row & 1)) / 2, r };
}

export function axialToOffset(a: Axial): OffsetCoord {
  const row = -a.r;
  return { col: a.q - (row - (row & 1)) / 2, row };
}

export function hexToAxial(id: HexId): Axial {
  return offsetToAxial(parseHexId(id));
}

export function axialToHex(a: Axial): HexId {
  return formatHexId(axialToOffset(a));
}

/** Neighbour directions, clockwise from east. */
export const DIRECTIONS: readonly Axial[] = [
  { q: 1, r: 0 }, // E
  { q: 0, r: 1 }, // SE
  { q: -1, r: 1 }, // SW
  { q: -1, r: 0 }, // W
  { q: 0, r: -1 }, // NW
  { q: 1, r: -1 }, // NE
];

export function axialNeighbours(a: Axial): Axial[] {
  return DIRECTIONS.map((d) => ({ q: a.q + d.q, r: a.r + d.r }));
}

export function axialDistance(a: Axial, b: Axial): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

const distCache = new Map<HexId, Axial>();
function axialCached(id: HexId): Axial {
  let a = distCache.get(id);
  if (!a) {
    a = hexToAxial(id);
    distCache.set(id, a);
  }
  return a;
}

/** Whether the id names a hex on the map (off-map bases such as Malta do not). */
export function isMapHex(id: HexId): boolean {
  return ID_PATTERN.test(id);
}

/** Distance in hexes; an off-map place is out of reach of every other place. */
export function hexDistance(a: HexId, b: HexId): number {
  if (a === b) return 0;
  if (!isMapHex(a) || !isMapHex(b)) return Infinity;
  return axialDistance(axialCached(a), axialCached(b));
}

const neighbourCache = new Map<HexId, HexId[]>();

/** Neighbouring ids; positions that have no printed id are left out. */
export function neighbourIds(id: HexId): HexId[] {
  const hit = neighbourCache.get(id);
  if (hit) return hit;
  const out: HexId[] = [];
  if (!isMapHex(id)) return out;
  for (const a of axialNeighbours(axialCached(id))) {
    const o = axialToOffset(a);
    if (o.col < 1 || o.row < 0 || o.row > 99) continue;
    if (o.col > (SECTIONS.length - 1) * SECTION_COLUMN_STRIDE + 99) continue;
    out.push(formatHexId(o));
  }
  neighbourCache.set(id, out);
  return out;
}

/** Hexes on the straight line from a to b, both ends included. */
export function hexLine(a: HexId, b: HexId): HexId[] {
  const A = hexToAxial(a);
  const B = hexToAxial(b);
  const n = axialDistance(A, B);
  if (n === 0) return [a];
  const out: HexId[] = [];
  for (let i = 0; i <= n; i++) {
    // Nudge to avoid ties landing exactly on a hex edge.
    const t = i / n;
    const q = A.q + (B.q - A.q) * t + 1e-6;
    const r = A.r + (B.r - A.r) * t + 1e-6;
    out.push(axialToHex(axialRound(q, r)));
  }
  return out;
}

export function axialRound(q: number, r: number): Axial {
  const s = -q - r;
  let rq = Math.round(q);
  let rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q);
  const dr = Math.abs(rr - r);
  const ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  return { q: rq, r: rr };
}

/** Key for the hexside between two adjacent hexes, the same either way round. */
export function edgeKey(a: HexId, b: HexId): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}
