/**
 * The drawn desert: our own picture, made by the program from the terrain of
 * each hex when a game opens. No map art is loaded or copied.
 *
 * Two parts:
 * - paintGround: a soft-coloured picture with relief and coast, at half
 *   resolution (it is stretched, so it may be soft);
 * - drawDetails: sharp lines on top (escarpments, wadis, roads, dunes, palms,
 *   houses), grouped in tiles so that only those on screen are drawn.
 */
import type { GameContent, HexId, Works } from "@desert/engine";
import { edgeKey, hexToAxial, mapIndex, neighbourIds, wellAt } from "@desert/engine";
import { Container, Graphics } from "pixi.js";
import { HEX_SIZE, hexCenter, hexCorners, sharedEdge } from "./layout";
import type { Ways } from "./ways";
import { changedWays, waysAt } from "./ways";

// ------------------------------------------------------------------ noise

function hash(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca77) ^ Math.imul(seed, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Smooth noise, 0 to 1. */
function noise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// ------------------------------------------------------------------ ground picture

/** Colour, how bumpy the relief is, and how high the ground lies. Each terrain keeps a hue of its own. */
const GROUND: Record<string, { rgb: readonly [number, number, number]; bump: number; lift: number }> = {
  clear: { rgb: [226, 203, 152], bump: 0.35, lift: 0 },
  gravel: { rgb: [200, 182, 146], bump: 0.6, lift: 0 },
  desert: { rgb: [240, 208, 128], bump: 0.5, lift: 0 },
  rough: { rgb: [193, 156, 104], bump: 1.5, lift: 0.25 },
  mountain: { rgb: [157, 122, 84], bump: 2.8, lift: 1.4 },
  saltmarsh: { rgb: [186, 194, 178], bump: 0.1, lift: -0.4 },
  heavyVegetation: { rgb: [142, 160, 92], bump: 0.5, lift: 0 },
  delta: { rgb: [168, 183, 108], bump: 0.15, lift: -0.2 },
};
const PLAIN = { rgb: [222, 200, 154] as const, bump: 0.4, lift: 0 };
const DROP: Record<string, number> = { slope: 0.8, escarpment: 2 };

/** Rough height of every hex, so that slopes and escarpments fall the right way. */
export function hexHeights(content: GameContent): Map<HexId, number> {
  const idx = mapIndex(content);
  const ids = [...idx.hexes.keys()];
  const at = new Map(ids.map((id, i) => [id, i]));
  const height = new Float32Array(ids.length);
  const links = ids.map((id) =>
    neighbourIds(id).flatMap((n) => {
      const j = at.get(n);
      if (j === undefined) return [];
      const side = idx.sides.get(edgeKey(id, n));
      const drop = side?.low ? (DROP[side.type] ?? 0) : 0;
      return [{ j, diff: side?.low === id ? -drop : drop }];
    }),
  );
  const fixed = ids.map((id) => idx.hexes.get(id)!.terrain.water === true);
  for (let round = 0; round < 60; round++) {
    for (let i = 0; i < ids.length; i++) {
      if (fixed[i] || links[i]!.length === 0) continue;
      let sum = 0;
      for (const l of links[i]!) sum += height[l.j]! + l.diff;
      height[i] = sum / links[i]!.length;
    }
  }
  return new Map(ids.map((id, i) => [id, height[i]! + (GROUND[idx.hexes.get(id)!.terrain.id]?.lift ?? 0)]));
}

export interface GroundPicture {
  readonly data: Uint8ClampedArray<ArrayBuffer>;
  readonly width: number;
  readonly height: number;
  /** World position of the top left corner, and world units per pixel. */
  readonly x: number;
  readonly y: number;
  readonly unit: number;
}

export function paintGround(content: GameContent, unit = 2): GroundPicture {
  const idx = mapIndex(content);
  const heights = hexHeights(content);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, minQ = Infinity, minR = Infinity, maxQ = -Infinity, maxR = -Infinity;
  for (const id of idx.hexes.keys()) {
    const p = hexCenter(id);
    const a = hexToAxial(id);
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    minQ = Math.min(minQ, a.q); maxQ = Math.max(maxQ, a.q);
    minR = Math.min(minR, a.r); maxR = Math.max(maxR, a.r);
  }
  const margin = HEX_SIZE * 1.5;
  minX -= margin; minY -= margin; maxX += margin; maxY += margin;
  minQ -= 3; minR -= 3; maxQ += 3; maxR += 3;
  const w = Math.ceil((maxX - minX) / unit);
  const h = Math.ceil((maxY - minY) / unit);
  // Hexes in a plain grid: per hex red, green, blue, bump, height, sea, present.
  const cols = maxQ - minQ + 1;
  const F = 7;
  const grid = new Float32Array(cols * (maxR - minR + 1) * F);
  for (const hex of idx.hexes.values()) {
    const a = hexToAxial(hex.id);
    const g = hex.terrain.water ? PLAIN : (GROUND[hex.terrain.id] ?? PLAIN);
    grid.set([g.rgb[0], g.rgb[1], g.rgb[2], g.bump, heights.get(hex.id)!, hex.terrain.water ? 1 : 0, 1], ((a.r - minR) * cols + a.q - minQ) * F);
  }
  const relief = new Float32Array(w * h);
  const sea = new Float32Array(w * h);
  const data = new Uint8ClampedArray(w * h * 4);
  const SQRT3 = Math.sqrt(3);
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const x = minX + px * unit;
      const y = minY + py * unit;
      // Bend the lookup a little, so borders wander instead of following the hexes.
      const wx = x + (noise(x / 13, y / 13, 1) - 0.5) * 13;
      const wy = y + (noise(x / 13, y / 13, 2) - 0.5) * 13;
      const q = ((SQRT3 / 3) * wx - wy / 3) / HEX_SIZE - minQ;
      const r = ((2 / 3) * wy) / HEX_SIZE - minR;
      const qi = Math.floor(q);
      const ri = Math.floor(r);
      if (qi < 0 || ri < 0 || qi + 1 >= cols || ri + 1 > maxR - minR) continue;
      const fq = q - qi;
      const fr = r - ri;
      // The three hex centres around the point, and how near each is.
      const far = fq + fr >= 1;
      const base = (ri * cols + qi) * F;
      const i0 = far ? base + (cols + 1) * F : base;
      const i1 = base + F;
      const i2 = base + cols * F;
      let w0 = far ? fq + fr - 1 : 1 - fq - fr;
      let w1 = far ? 1 - fr : fq;
      let w2 = far ? 1 - fq : fr;
      const height = grid[i0 + 4]! * w0 + grid[i1 + 4]! * w1 + grid[i2 + 4]! * w2;
      const wet = grid[i0 + 5]! * w0 + grid[i1 + 5]! * w1 + grid[i2 + 5]! * w2;
      const there = grid[i0 + 6]! * w0 + grid[i1 + 6]! * w1 + grid[i2 + 6]! * w2;
      if (there < 0.5) continue;
      w0 = w0 * w0 * w0 * grid[i0 + 6]!; w1 = w1 * w1 * w1 * grid[i1 + 6]!; w2 = w2 * w2 * w2 * grid[i2 + 6]!;
      // On land, sea hexes do not colour the ground.
      const land0 = w0 * (1 - grid[i0 + 5]!), land1 = w1 * (1 - grid[i1 + 5]!), land2 = w2 * (1 - grid[i2 + 5]!);
      const sum = land0 + land1 + land2 || 1;
      const mix = (k: number) => (grid[i0 + k]! * land0 + grid[i1 + k]! * land1 + grid[i2 + k]! * land2) / sum;
      const i = py * w + px;
      sea[i] = wet / there;
      const bump = mix(3);
      relief[i] = height * 9 + bump * (noise(x / 17, y / 17, 3) * 5 + noise(x / 7, y / 7, 4) * 2.6 + noise(x / 3.5, y / 3.5, 5) * 0.9);
      const tint = 0.95 + noise(x / 60, y / 60, 6) * 0.1;
      data[i * 4] = mix(0) * tint;
      data[i * 4 + 1] = mix(1) * tint;
      data[i * 4 + 2] = mix(2) * tint;
      data[i * 4 + 3] = 255;
    }
  }
  // Light from the north-west.
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const i = py * w + px;
      if (data[i * 4 + 3] === 0) continue;
      const s = sea[i]!;
      if (s > 0.5) {
        const deep = Math.min(1, (s - 0.5) * 2);
        const ripple = (noise(px / 9, py / 3, 7) - 0.5) * 8;
        data[i * 4] = 128 - 72 * deep + ripple;
        data[i * 4 + 1] = 178 - 68 * deep + ripple;
        data[i * 4 + 2] = 184 - 40 * deep + ripple;
        if (s < 0.54) for (let k = 0; k < 3; k++) data[i * 4 + k] = 236; // surf
        continue;
      }
      const west = px > 0 && data[(i - 1) * 4 + 3] ? relief[i - 1]! : relief[i]!;
      const north = py > 0 && data[(i - w) * 4 + 3] ? relief[i - w]! : relief[i]!;
      const light = Math.max(-0.34, Math.min(0.24, (relief[i]! * 2 - west - north) * 0.13));
      const wetSand = s > 0.4 ? 1 - (s - 0.4) * 1.2 : 1;
      for (let k = 0; k < 3; k++) data[i * 4 + k] = data[i * 4 + k]! * (1 + light) * wetSand;
    }
  }
  return { data, width: w, height: h, x: minX, y: minY, unit };
}

const pictures = new WeakMap<GameContent, HTMLCanvasElement & { origin?: GroundPicture }>();

/** The ground as a canvas, painted once per map. */
export function groundCanvas(content: GameContent): { canvas: HTMLCanvasElement; x: number; y: number; unit: number } {
  let canvas = pictures.get(content);
  if (!canvas) {
    const pic = paintGround(content);
    canvas = document.createElement("canvas");
    canvas.width = pic.width;
    canvas.height = pic.height;
    canvas.getContext("2d")!.putImageData(new ImageData(pic.data, pic.width, pic.height), 0, 0);
    canvas.origin = pic;
    pictures.set(content, canvas);
  }
  const { x, y, unit } = canvas.origin!;
  return { canvas, x, y, unit };
}

// ------------------------------------------------------------------ details

interface P {
  readonly x: number;
  readonly y: number;
}

const TILE = 520;

/** One tile of drawings; `fine` parts are hidden when zoomed out. */
export interface DetailTile {
  readonly root: Container;
  readonly fine: Container;
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

export interface Details {
  readonly root: Container;
  readonly tiles: readonly DetailTile[];
  /** Draws roads and railroad as they are now; only the tiles where something changed. */
  setWorks(works: Works | undefined): void;
}

export function drawDetails(content: GameContent, works?: Works): Details {
  const idx = mapIndex(content);
  const root = new Container();
  const tiles = new Map<string, DetailTile & { grid: Graphics; marks: Graphics; edges: Graphics; ways: Graphics; towns: Graphics; ids: HexId[] }>();
  const tile = (p: P) => {
    const tx = Math.floor(p.x / TILE);
    const ty = Math.floor(p.y / TILE);
    let t = tiles.get(`${tx},${ty}`);
    if (!t) {
      const c = new Container();
      const fine = new Container();
      const grid = new Graphics();
      const marks = new Graphics();
      const edges = new Graphics();
      const ways = new Graphics();
      const towns = new Graphics();
      fine.addChild(grid, marks);
      c.addChild(fine, edges, ways, towns);
      root.addChild(c);
      t = { root: c, fine, grid, marks, edges, ways, towns, ids: [], x: tx * TILE, y: ty * TILE, size: TILE };
      tiles.set(`${tx},${ty}`, t);
    }
    return t;
  };

  for (const hex of idx.hexes.values()) {
    const t = tile(hexCenter(hex.id));
    t.ids.push(hex.id);
    t.grid.poly(hexCorners(hex.id)).stroke({ width: 0.5, color: hex.terrain.water ? 0xffffff : 0x3a2a14, alpha: hex.terrain.water ? 0.12 : 0.2 });
    if (!hex.place) terrainMarks(t.marks, hex.id, hex.terrain.id);
  }
  for (const [key, side] of idx.sides) {
    const [a, b] = key.split("|") as [HexId, HexId];
    if (idx.hexes.has(a) && idx.hexes.has(b)) edgeFeature(tile(hexCenter(a)).edges, side.type, a, b, side.low);
  }
  let drawn = works;
  const drawWays = (t: { ways: Graphics; ids: readonly HexId[] }) => {
    t.ways.clear();
    for (const id of t.ids) ways(t.ways, id, waysAt(content, drawn, id));
  };
  for (const t of tiles.values()) drawWays(t);
  for (const place of idx.places.values()) settlement(tile(hexCenter(place.hex)).towns, place);
  for (const id of idx.hexes.keys()) wellMarks(tile(hexCenter(id)).towns, content, id);
  const setWorks = (now: Works | undefined) => {
    const changed = changedWays(drawn, now);
    drawn = now;
    if (changed.size > 0) for (const t of tiles.values()) if (t.ids.some((id) => changed.has(id))) drawWays(t);
  };
  return { root, tiles: [...tiles.values()], setWorks };
}

/** A well: a blue dot low in the hex, clear of the houses. An oasis has its pool already. */
export function wellMarks(g: Graphics, content: GameContent, id: HexId) {
  const well = wellAt(content, id);
  const place = mapIndex(content).places.get(id);
  if (!well || place?.majorCity || place?.kind === "oasis") return;
  if (well === "unlimited") return settlement(g, { hex: id, kind: "oasis" });
  const c = hexCenter(id);
  g.circle(c.x + HEX_SIZE * 0.42, c.y + HEX_SIZE * 0.42, 2.3).fill(0x3f8fc4).stroke({ width: 0.9, color: 0xf4ead2 }).circle(c.x + HEX_SIZE * 0.42, c.y + HEX_SIZE * 0.42, 2.9).stroke({ width: 0.6, color: 0x1f4a66 });
}

/** Points scattered in a hex, always the same for the same hex. */
function scatter(id: HexId, n: number, spread = 0.72): (P & { k: number })[] {
  const c = hexCenter(id);
  return Array.from({ length: n }, (_, i) => {
    const a = hash(c.x, c.y, i * 3 + 11) * Math.PI * 2;
    const r = Math.sqrt(hash(c.x, c.y, i * 3 + 12)) * HEX_SIZE * spread;
    return { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r, k: hash(c.x, c.y, i * 3 + 13) };
  });
}

function terrainMarks(g: Graphics, id: HexId, terrain: string) {
  switch (terrain) {
    case "desert":
      // Crescent dunes, their open side away from the north-west wind.
      for (const p of scatter(id, 4)) {
        const s = 3 + p.k * 2.5;
        g.moveTo(p.x - s, p.y + s * 0.5).quadraticCurveTo(p.x, p.y - s, p.x + s, p.y + s * 0.5);
      }
      g.stroke({ width: 0.8, color: 0x9a6f22, alpha: 0.65, cap: "round" });
      break;
    case "gravel":
      for (const p of scatter(id, 11, 0.8)) g.circle(p.x, p.y, 0.5 + p.k * 0.5);
      g.fill({ color: 0x6e5c3e, alpha: 0.6 });
      break;
    case "rough":
      for (const p of scatter(id, 5)) {
        const s = 1.6 + p.k * 1.8;
        g.moveTo(p.x - s, p.y + s * 0.6).lineTo(p.x - s * 0.2, p.y - s * 0.7).lineTo(p.x + s, p.y + s * 0.6);
      }
      g.stroke({ width: 0.8, color: 0x5f4423, alpha: 0.7, join: "round" });
      break;
    case "mountain":
      for (const p of scatter(id, 3, 0.55)) {
        const s = 4.5 + p.k * 3;
        g.poly([p.x, p.y - s, p.x + s, p.y + s * 0.6, p.x + s * 0.1, p.y + s * 0.6]).fill({ color: 0x4a3118, alpha: 0.55 });
        g.moveTo(p.x - s, p.y + s * 0.6).lineTo(p.x, p.y - s).lineTo(p.x + s, p.y + s * 0.6).stroke({ width: 0.8, color: 0x3a2611, alpha: 0.75 });
      }
      break;
    case "saltmarsh":
      for (const p of scatter(id, 7, 0.78)) g.moveTo(p.x - 2.6, p.y).lineTo(p.x + 2.6, p.y);
      g.stroke({ width: 0.8, color: 0x55748a, alpha: 0.75 });
      break;
    case "heavyVegetation":
    case "delta": {
      for (const p of scatter(id, terrain === "delta" ? 4 : 8)) g.moveTo(p.x - 1.4, p.y - 2).lineTo(p.x, p.y).lineTo(p.x + 1.4, p.y - 2).moveTo(p.x, p.y).lineTo(p.x, p.y - 2.6);
      g.stroke({ width: 0.7, color: 0x47602a, alpha: 0.75 });
      break;
    }
  }
}

/** A line along the edge from p to q with a slight, fixed wobble. */
function wobble(p: P, q: P): [P, P] {
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const bend = (k: number) => (hash(p.x + q.x, p.y + q.y, k) - 0.5) * 0.36;
  const b1 = bend(21);
  const b2 = bend(22);
  return [
    { x: p.x + dx * 0.33 - dy * b1, y: p.y + dy * 0.33 + dx * b1 },
    { x: p.x + dx * 0.67 - dy * b2, y: p.y + dy * 0.67 + dx * b2 },
  ];
}

function edgeFeature(g: Graphics, type: string, a: HexId, b: HexId, low?: HexId) {
  const [p, q] = sharedEdge(a, b);
  const [c1, c2] = wobble(p, q);
  const line = () => g.moveTo(p.x, p.y).bezierCurveTo(c1.x, c1.y, c2.x, c2.y, q.x, q.y);
  // Ticks run down towards the low side; a ridge falls both ways.
  const ticks = (towards: HexId, n: number, length: number, width: number, color: number) => {
    const c = hexCenter(towards);
    const mx = (p.x + q.x) / 2;
    const my = (p.y + q.y) / 2;
    const d = Math.hypot(c.x - mx, c.y - my) || 1;
    const nx = (c.x - mx) / d;
    const ny = (c.y - my) / d;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const s = 1 - t;
      const x = s * s * s * p.x + 3 * s * s * t * c1.x + 3 * s * t * t * c2.x + t * t * t * q.x;
      const y = s * s * s * p.y + 3 * s * s * t * c1.y + 3 * s * t * t * c2.y + t * t * t * q.y;
      const l = length * (0.75 + hash(x, y, 23) * 0.5);
      g.poly([x - ny * width, y + nx * width, x + ny * width, y - nx * width, x + nx * l, y + ny * l]);
    }
    g.fill({ color, alpha: 0.85 });
  };
  switch (type) {
    case "escarpment":
      if (low) ticks(low, 8, 6.5, 0.95, 0x4a2f14);
      line().stroke({ width: 2.4, color: 0x4a2f14, cap: "round" });
      break;
    case "slope":
      if (low) ticks(low, 6, 4, 0.5, 0x7a5a32);
      line().stroke({ width: 0.8, color: 0x7a5a32, alpha: 0.7, cap: "round" });
      break;
    case "ridge":
      ticks(a, 5, 3.2, 0.6, 0x6b4a26);
      ticks(b, 5, 3.2, 0.6, 0x6b4a26);
      line().stroke({ width: 1.3, color: 0x6b4a26, cap: "round" });
      break;
    case "wadi":
      line().stroke({ width: 2.6, color: 0xf3e3b8, alpha: 0.8, cap: "round" });
      line().stroke({ width: 1, color: 0x7f8f96, cap: "round" });
      break;
    case "minorRiver":
    case "majorRiver":
      line().stroke({ width: type === "majorRiver" ? 5 : 2.8, color: 0x2b5677, cap: "round" });
      line().stroke({ width: type === "majorRiver" ? 3.4 : 1.6, color: 0x5b9cc0, cap: "round" });
      break;
    default:
      line().stroke({ width: 2.2, color: 0x5a3c1c, cap: "round" });
  }
}

/** Roads, tracks and railroads through one hex: they bend through the middle instead of turning a corner. */
function ways(g: Graphics, id: HexId, now: Ways) {
  const c = hexCenter(id);
  const edge = (n: HexId): P => {
    const o = hexCenter(n);
    return { x: (c.x + o.x) / 2, y: (c.y + o.y) / 2 };
  };
  const exits = { track: now.track.map(edge), road: now.road.map(edge), rail: now.rail.map(edge) };
  const trace = (ends: readonly P[]) => {
    if (ends.length === 2) g.moveTo(ends[0]!.x, ends[0]!.y).quadraticCurveTo(c.x, c.y, ends[1]!.x, ends[1]!.y);
    else for (const e of ends) g.moveTo(c.x, c.y).lineTo(e.x, e.y);
  };
  if (exits.track.length > 0) {
    // Where a track meets a road it must reach it.
    trace(exits.road.length > 0 && exits.track.length === 2 ? [...exits.track, c] : exits.track);
    g.stroke({ width: 1.5, color: 0x7d5c38, alpha: 0.95, cap: "round" });
  }
  if (exits.road.length > 0) {
    trace(exits.road);
    g.stroke({ width: 3.6, color: 0x4e3218, cap: "round" });
    trace(exits.road);
    g.stroke({ width: 1.9, color: 0xe9c98c, cap: "round" });
  }
  if (now.cut) brokenRail(g, id, exits.rail);
  else if (exits.rail.length > 0) {
    trace(exits.rail);
    g.stroke({ width: 1.2, color: 0x222222, cap: "round" });
    for (const e of exits.rail) {
      const dx = (e.x - c.x) / 17;
      const dy = (e.y - c.y) / 17;
      for (let i = 1; i <= 3; i++) {
        const x = c.x + (e.x - c.x) * (i / 3.4);
        const y = c.y + (e.y - c.y) * (i / 3.4);
        g.moveTo(x - dy * 2, y + dx * 2).lineTo(x + dy * 2, y - dx * 2);
      }
    }
    g.stroke({ width: 0.8, color: 0x222222 });
  }
}

/** Destroyed track: short pieces with gaps, bent out of line, under a red cross that shows from far off. */
export function brokenRail(g: Graphics, id: HexId, ends: readonly P[]) {
  const c = hexCenter(id);
  for (const e of ends) {
    for (const [i, from] of [0.35, 0.72].entries()) {
      const at = (k: number, off: number) => ({ x: c.x + (e.x - c.x) * k - (e.y - c.y) * off, y: c.y + (e.y - c.y) * k + (e.x - c.x) * off });
      const p = at(from, 0);
      const q = at(from + 0.26, i === 0 ? 0.12 : -0.05);
      g.moveTo(p.x, p.y).lineTo(q.x, q.y);
    }
  }
  g.stroke({ width: 1.2, color: 0x222222, cap: "round" });
  const cross = () => g.moveTo(c.x - 4, c.y - 4).lineTo(c.x + 4, c.y + 4).moveTo(c.x + 4, c.y - 4).lineTo(c.x - 4, c.y + 4);
  cross().stroke({ width: 4, color: 0xf4ead2, cap: "round" });
  cross().stroke({ width: 2.2, color: 0xb3261e, cap: "round" });
}

function settlement(g: Graphics, place: { readonly hex: HexId; readonly kind: string; readonly majorCity?: boolean }) {
  const c = hexCenter(place.hex);
  const house = (x: number, y: number, s: number) => {
    g.rect(x - s, y - s * 0.75, s * 2, s * 1.5).fill(0xf7efdc).stroke({ width: 0.6, color: 0x4b3a24 });
    g.rect(x - s, y + s * 0.15, s * 2, s * 0.6).fill({ color: 0x8a6d47, alpha: 0.5 });
  };
  const palm = (x: number, y: number) => {
    g.moveTo(x, y + 4).lineTo(x + 0.5, y).stroke({ width: 0.8, color: 0x6b4a26 });
    for (const [dx, dy] of [[-3, -0.5], [-2, -2.4], [0.8, -3], [3, -2], [3.4, 0]] as const) g.moveTo(x + 0.5, y).quadraticCurveTo(x + 0.5 + dx * 0.6, y + dy - 0.8, x + dx, y + dy + 0.8);
    g.stroke({ width: 1, color: 0x3f6b2a, cap: "round" });
  };
  if (place.kind === "oasis") {
    g.ellipse(c.x, c.y + 5, 6, 2.6).fill(0x5b9cc0).stroke({ width: 0.6, color: 0x2b5677 });
    for (const p of scatter(place.hex, 5, 0.6)) palm(p.x, p.y);
    return;
  }
  if (place.kind === "fort") {
    g.rect(c.x - 5, c.y - 4, 10, 8).fill(0xe8d6ae).stroke({ width: 1.2, color: 0x4b3a24 });
    for (const [dx, dy] of [[-5, -4], [5, -4], [-5, 4], [5, 4]] as const) g.circle(c.x + dx, c.y + dy, 1.6).fill(0x4b3a24);
    return;
  }
  if (place.kind === "pass") {
    g.moveTo(c.x - 4, c.y - 4).quadraticCurveTo(c.x - 1, c.y, c.x - 4, c.y + 4).moveTo(c.x + 4, c.y - 4).quadraticCurveTo(c.x + 1, c.y, c.x + 4, c.y + 4).stroke({ width: 1.4, color: 0x4b3a24 });
    return;
  }
  const n = place.majorCity ? 11 : place.kind === "village" ? 3 : 6;
  for (const p of scatter(place.hex, n, place.majorCity ? 0.72 : 0.5)) house(p.x, p.y, place.majorCity ? 2.2 + p.k : 1.8 + p.k * 0.6);
}
