/**
 * The lands around the board: the real Mediterranean from Tunisia to Syria,
 * without hexes and without any part in the game. It lies under the hex map
 * and is kept quieter than it.
 *
 * Coasts and rivers are cut from Natural Earth (public domain; see
 * tools/geography). Borders and names follow 1940 and are ours, roughly drawn.
 *
 * How the real world is laid under the hexes is worked out when a game opens:
 * towns on the hex map are matched with their real positions by name, and
 * near the edge of the board the real coast is bent to meet the coast of the
 * hexes. No hex moves. A map without known towns (the demo) gets no lands.
 */
import type { GameContent, HexId } from "@desert/engine";
import { axialToHex, hexToAxial, mapIndex, neighbourIds } from "@desert/engine";
import { Container, Graphics, Sprite, Text, Texture } from "pixi.js";
import { edition } from "@desert/content";
import raw from "./geography-data.json";
import { hexAt, hexCenter, hexCorners } from "./layout";

interface P {
  readonly x: number;
  readonly y: number;
}
type LonLat = readonly [number, number];

const DATA = raw as unknown as { box: [number, number, number, number]; land: number[][]; lakes: number[][]; rivers: { name: string; line: number[] }[] };
const [WEST, SOUTH, EAST, NORTH] = DATA.box;

/** Real positions of towns that a hex map may name. */
const TOWNS: Record<string, LonLat> = {
  Tobruk: [23.96, 32.08], Bardia: [25.09, 31.76], Sollum: [25.15, 31.56], "Fort Maddalena": [24.95, 30.85], "Buq Buq": [25.53, 31.55],
  "Sidi Barrani": [25.92, 31.61], Giarabub: [24.52, 29.74], Siwa: [25.52, 29.2], "Mersa Matruh": [27.24, 31.35], Alexandria: [29.9, 31.2],
  Cairo: [31.24, 30.05], Helwan: [31.33, 29.85], Tanta: [31.0, 30.79], Benghazi: [20.07, 32.12], Soluch: [20.25, 31.67], Agedabia: [20.22, 30.76],
  "Mersa Brega": [19.58, 30.41], "el Agheila": [19.2, 30.26], Nofilia: [17.83, 30.78], Zuetina: [20.12, 30.95], Derna: [22.64, 32.77],
  Mechili: [22.28, 32.17], Jalo: [21.55, 29.03], Barce: [20.89, 32.49], Gazala: [23.36, 32.15], Tmimi: [23.06, 32.33], Martuba: [22.76, 32.58],
};

/** World units for a degree at about 8 km a hex: the starting point of the fit, which matters when few towns are known. */
const PER_DEGREE = edition.degree;

const unpack = (steps: readonly number[]): LonLat[] => {
  const out: LonLat[] = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i + 1 < steps.length; i += 2) out.push([(x += steps[i]!) / 1000, (y += steps[i + 1]!) / 1000]);
  return out;
};

export type Projection = (p: LonLat) => P;

/** Solves a small system of equations (Gauss). */
function solve(m: number[][]): number[] {
  const n = m.length;
  for (let i = 0; i < n; i++) {
    const f = m[i]![i]!;
    m[i] = m[i]!.map((v) => v / f);
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const k = m[j]![i]!;
      m[j] = m[j]!.map((v, c) => v - k * m[i]![c]!);
    }
  }
  return m.map((r) => r[n]!);
}

/** Lays the real world under the hex map, or null when the map names too few known towns. */
export function fitWorld(content: GameContent): Projection | null {
  const idx = mapIndex(content);
  // A city may cover several hexes: its middle counts.
  const found = new Map<string, P[]>();
  for (const p of idx.places.values()) if (TOWNS[p.name]) found.set(p.name, [...(found.get(p.name) ?? []), hexCenter(p.hex)]);
  if (found.size < 4) return null;
  const pins = [...found].map(([name, at]) => ({ real: TOWNS[name]!, x: at.reduce((s, p) => s + p.x, 0) / at.length, y: at.reduce((s, p) => s + p.y, 0) / at.length }));
  const lon0 = pins.reduce((s, p) => s + p.real[0], 0) / pins.length;
  const lat0 = pins.reduce((s, p) => s + p.real[1], 0) / pins.length;
  const fit = (axis: "x" | "y") => {
    const start = axis === "x" ? [PER_DEGREE.x, 0] : [0, PER_DEGREE.y];
    // Held gently to the starting scale, so that a few close towns cannot tilt far-off lands.
    const HOLD = 6;
    const m = [[HOLD, 0, 0, HOLD * start[0]!], [0, HOLD, 0, HOLD * start[1]!], [0, 0, 0, 0]];
    for (const p of pins) {
      const v = [p.real[0] - lon0, p.real[1] - lat0, 1];
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) m[i]![j]! += v[i]! * v[j]!;
        m[i]![3]! += v[i]! * p[axis];
      }
    }
    return solve(m);
  };
  const fx = fit("x");
  const fy = fit("y");
  const plain: Projection = ([lon, lat]) => ({
    x: fx[0]! * (lon - lon0) + fx[1]! * (lat - lat0) + fx[2]!,
    y: fy[0]! * (lon - lon0) + fy[1]! * (lat - lat0) + fy[2]!,
  });

  // Where the fit misses by a little, bend: towards the towns, and most of all where the coast leaves the board.
  const pulls = pins.map((p) => {
    const at = plain(p.real);
    return { at, dx: p.x - at.x, dy: p.y - at.y, w: 0.5 };
  });
  const coast = DATA.land.flatMap((l) => unpack(l)).map(plain);
  for (const exit of coastExits(content)) {
    let best: P | null = null;
    let near = 170;
    for (const c of coast) {
      const d = Math.hypot(c.x - exit.x, c.y - exit.y);
      if (d < near) {
        near = d;
        best = c;
      }
    }
    if (best) pulls.push({ at: best, dx: exit.x - best.x, dy: exit.y - best.y, w: 12 });
  }
  return (p) => {
    const at = plain(p);
    let dx = 0;
    let dy = 0;
    let sum = 0.2;
    for (const k of pulls) {
      const d2 = (at.x - k.at.x) ** 2 + (at.y - k.at.y) ** 2;
      const w = k.w * Math.exp(-d2 / (2 * 220 * 220));
      dx += k.dx * w;
      dy += k.dy * w;
      sum += w;
    }
    return { x: at.x + dx / sum, y: at.y + dy / sum };
  };
}

/** The points where the coast of the hex map runs off its edge. */
function coastExits(content: GameContent): P[] {
  const { hexes } = mapIndex(content);
  const out: P[] = [];
  for (const hex of hexes.values()) {
    if (hex.terrain.water) continue;
    const around = neighbourIds(hex.id);
    for (const n of around) {
      if (!hexes.get(n)?.terrain.water) continue;
      // The corner shared with a third hex that is not on the map.
      const open = neighbourIds(n).some((m) => around.includes(m) && !hexes.has(m));
      if (!open) continue;
      const a = hexCenter(hex.id);
      const b = hexCenter(n);
      out.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    }
  }
  return out;
}

/** Missing hexes enclosed by the map: a fault in the map data, which the lands must not paint over. */
export function holes(content: GameContent): HexId[] {
  const { hexes } = mapIndex(content);
  const seen = new Set<string>();
  const out: HexId[] = [];
  for (const id of hexes.keys()) {
    for (const start of neighbourIds(id)) {
      if (hexes.has(start) || seen.has(start)) continue;
      const area: HexId[] = [start];
      seen.add(start);
      // An area that stays small is a hole; one that keeps growing is the outside.
      for (let i = 0; i < area.length && area.length < 400; i++) {
        for (const n of neighbourIds(area[i]!)) {
          if (hexes.has(n) || seen.has(n)) continue;
          seen.add(n);
          area.push(n);
        }
      }
      if (area.length < 400 && area.every((h) => enclosed(h, hexes))) out.push(...area);
    }
  }
  return out;
}

/** The numbering has edges too, so a small area counts only with map hexes on every side of it. */
function enclosed(id: HexId, hexes: ReadonlyMap<HexId, unknown>): boolean {
  const { q, r } = hexToAxial(id);
  return ([[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]] as const).every(([dq, dr]) => {
    for (let i = 1; i < 25; i++) {
      try {
        if (hexes.has(axialToHex({ q: q + dq * i, r: r + dr * i }))) return true;
      } catch {
        return false;
      }
    }
    return false;
  });
}

// ------------------------------------------------------------------ 1940

const BORDERS: readonly (readonly LonLat[])[] = [
  // Libya and Tunisia, Libya and Algeria
  [[11.56, 33.17], [11.5, 32.6], [11.3, 32.25], [10.6, 31.95], [10.3, 31.7], [10.1, 31.4], [10.28, 30.9], [10.0, 30.5], [9.55, 30.23]],
  [[9.55, 30.23], [9.85, 29.0], [9.95, 28.2], [9.75, 27.3], [9.9, 26.5], [9.4, 26.15], [10.03, 25.3], [10.25, 24.6], [11.5, 24.1], [12.0, 23.5], [13.6, 23.0]],
  // Tunisia and Algeria
  [[8.62, 36.94], [8.4, 36.4]],
  [[8.5, 34.7], [8.5, 33.9]],
  [[8.5, 32.6], [9.05, 32.1], [9.1, 31.0], [9.55, 30.23]],
  // Libya and Egypt
  [[25.15, 31.6], [25.0, 30.8], [24.7, 30.1], [25.0, 29.2], [25.0, 23.0]],
  // Libya and Chad
  [[16.0, 23.45], [15.0, 23.0]],
  [[16.0, 23.45], [16.9, 23.0]],
  // Egypt and Palestine, Palestine and Transjordan, Transjordan and its neighbours
  [[34.22, 31.32], [34.55, 30.4], [34.9, 29.5]],
  [[34.97, 29.55], [35.2, 30.3], [35.45, 31.0], [35.55, 31.8], [35.57, 32.6]],
  [[34.97, 29.36], [36.07, 29.19], [36.5, 29.5], [37.0, 29.9]],
  [[35.57, 32.6], [36.0, 32.7], [36.8, 32.32], [37.0, 32.4]],
  // Palestine and Lebanon, Syria and Turkey
  [[35.1, 33.09], [35.55, 33.27], [35.65, 32.7]],
  [[35.92, 35.93], [36.4, 36.2], [36.6, 36.8], [37.0, 36.7]],
  // Albania and Greece, Yugoslavia and Greece, Greece and Bulgaria, Greece and Turkey
  [[20.0, 39.66], [20.4, 39.8], [20.65, 40.1], [21.0, 40.85]],
  [[21.0, 40.85], [21.9, 41.1], [22.95, 41.34]],
  [[21.0, 40.85], [20.5, 41.3], [20.55, 41.85], [20.6, 42.0]],
  [[22.95, 41.34], [24.5, 41.55], [25.3, 41.25], [26.3, 41.72]],
  [[26.03, 40.75], [26.35, 41.2], [26.3, 41.72], [27.0, 42.0]],
];

const NAMES: readonly { readonly text: string; readonly at: LonLat; readonly kind: "land" | "region" | "sea" | "island" | "city" }[] = [
  { text: "LIBYA\n(Italian)", at: [16.6, 27.6], kind: "land" },
  { text: "EGYPT", at: [28.2, 26.6], kind: "land" },
  { text: "TUNISIA\n(French)", at: [9.6, 35.3], kind: "land" },
  { text: "ALGERIA\n(French)", at: [9.3, 25.2], kind: "land" },
  { text: "ITALY", at: [15.6, 40.75], kind: "land" },
  { text: "GREECE", at: [22.0, 39.1], kind: "land" },
  { text: "ALBANIA\n(Italian)", at: [20.0, 40.9], kind: "region" },
  { text: "TURKEY", at: [32.0, 38.6], kind: "land" },
  { text: "PALESTINE\n(British mandate)", at: [34.9, 31.15], kind: "region" },
  { text: "TRANSJORDAN", at: [36.2, 30.5], kind: "region" },
  { text: "SYRIA AND\nLEBANON\n(French mandate)", at: [36.2, 34.4], kind: "land" },
  { text: "SAUDI\nARABIA", at: [36.2, 27.8], kind: "land" },
  { text: "FEZZAN", at: [13.9, 26.6], kind: "region" },
  { text: "SINAI", at: [33.8, 29.6], kind: "region" },
  { text: "Sicily", at: [14.2, 37.6], kind: "island" },
  { text: "Sardinia", at: [9.05, 40.0], kind: "island" },
  { text: "Crete", at: [24.9, 35.23], kind: "island" },
  { text: "Malta (British)", at: [14.4, 35.7], kind: "island" },
  { text: "Cyprus (British)", at: [33.1, 34.98], kind: "island" },
  { text: "Rhodes (Italian)", at: [28.0, 35.8], kind: "island" },
  { text: "Pantelleria", at: [12.0, 36.65], kind: "island" },
  { text: "MEDITERRANEAN SEA", at: [19.2, 34.6], kind: "sea" },
  { text: "Gulf of Sirte", at: [16.6, 32.0], kind: "sea" },
  { text: "Tyrrhenian Sea", at: [12.3, 39.6], kind: "sea" },
  { text: "Ionian Sea", at: [18.4, 37.9], kind: "sea" },
  { text: "Aegean Sea", at: [25.1, 38.7], kind: "sea" },
  { text: "Red Sea", at: [35.0, 26.2], kind: "sea" },
  { text: "Tripoli", at: [13.19, 32.89], kind: "city" },
  { text: "Homs", at: [14.26, 32.65], kind: "city" },
  { text: "Misurata", at: [15.09, 32.38], kind: "city" },
  { text: "Benghazi", at: [20.07, 32.12], kind: "city" },
  { text: "Derna", at: [22.64, 32.77], kind: "city" },
  { text: "Sirte", at: [16.59, 31.21], kind: "city" },
  { text: "Hun", at: [15.94, 29.13], kind: "city" },
  { text: "Murzuk", at: [13.92, 25.91], kind: "city" },
  { text: "Kufra", at: [23.31, 24.18], kind: "city" },
  { text: "Tunis", at: [10.18, 36.8], kind: "city" },
  { text: "Sfax", at: [10.76, 34.74], kind: "city" },
  { text: "Gabes", at: [10.1, 33.88], kind: "city" },
  { text: "Valletta", at: [14.51, 35.9], kind: "city" },
  { text: "Palermo", at: [13.36, 38.12], kind: "city" },
  { text: "Catania", at: [15.09, 37.5], kind: "city" },
  { text: "Messina", at: [15.55, 38.19], kind: "city" },
  { text: "Naples", at: [14.27, 40.84], kind: "city" },
  { text: "Taranto", at: [17.24, 40.47], kind: "city" },
  { text: "Brindisi", at: [17.94, 40.63], kind: "city" },
  { text: "Athens", at: [23.73, 37.98], kind: "city" },
  { text: "Salonika", at: [22.94, 40.64], kind: "city" },
  { text: "Heraklion", at: [25.14, 35.34], kind: "city" },
  { text: "Istanbul", at: [28.98, 41.01], kind: "city" },
  { text: "Smyrna", at: [27.14, 38.42], kind: "city" },
  { text: "Nicosia", at: [33.37, 35.17], kind: "city" },
  { text: "Port Said", at: [32.3, 31.26], kind: "city" },
  { text: "Ismailia", at: [32.27, 30.6], kind: "city" },
  { text: "Suez", at: [32.55, 29.97], kind: "city" },
  { text: "Asyut", at: [31.18, 27.18], kind: "city" },
  { text: "Luxor", at: [32.64, 25.69], kind: "city" },
  { text: "Haifa", at: [34.99, 32.8], kind: "city" },
  { text: "Jerusalem", at: [35.22, 31.78], kind: "city" },
  { text: "Beirut", at: [35.5, 33.89], kind: "city" },
  { text: "Damascus", at: [36.3, 33.51], kind: "city" },
];

/** High ground, as soft shadows: longitude, latitude, half width and half height in degrees. */
const HEIGHTS: readonly (readonly [number, number, number, number])[] = [
  [12.6, 32.05, 1.5, 0.25], [14.9, 38.0, 0.9, 0.2], [15.0, 37.75, 0.2, 0.2], [16.3, 39.2, 0.35, 0.8], [15.2, 40.5, 0.9, 0.5], [14.2, 41.6, 0.9, 0.5],
  [9.2, 36.1, 1.0, 0.6], [9.3, 40.1, 0.4, 0.7], [21.4, 39.6, 0.6, 1.3], [22.3, 37.4, 0.6, 0.6], [24.1, 35.3, 0.5, 0.12], [24.8, 35.22, 0.35, 0.12],
  [20.4, 41.0, 0.5, 1.0], [23.8, 41.5, 1.6, 0.4], [30.5, 37.0, 1.8, 0.6], [33.6, 37.0, 1.9, 0.6], [36.3, 38.0, 0.9, 1.0], [28.8, 38.6, 1.6, 0.9], [32.9, 34.9, 0.4, 0.15],
  [33.95, 28.6, 0.5, 0.6], [33.0, 27.4, 0.5, 1.6], [34.2, 25.0, 0.5, 1.6], [35.9, 33.9, 0.25, 0.7], [35.8, 30.6, 0.25, 0.9], [35.6, 28.2, 0.5, 1.0],
  [17.7, 28.4, 1.6, 1.0], [15.6, 28.9, 0.9, 0.5], [18.5, 25.4, 0.7, 0.6], [11.0, 25.0, 0.8, 0.9], [17.0, 23.2, 1.6, 0.5], [25.3, 23.2, 0.9, 0.4],
];

// ------------------------------------------------------------------ drawing

/** Quieter than the board: less colour, less contrast. */
const SEA = "#2f4d60";
const LAND = "#8f8468";
const COAST = 0xb9ad8c;
const UNIT = 4;

export interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export class Geography {
  readonly root = new Container();
  /** The whole picture, for zooming out until all of it shows. */
  readonly bounds: Bounds;
  private readonly labels: { t: Text; kind: (typeof NAMES)[number]["kind"]; at: P }[] = [];
  private readonly lines = new Graphics();
  private readonly coasts: P[][];
  private readonly borders: P[][];
  private readonly dots: P[] = [];
  private readonly onBoard: (p: P) => boolean;

  static make(content: GameContent): Geography | null {
    const project = fitWorld(content);
    return project && new Geography(content, project);
  }

  private constructor(content: GameContent, project: Projection) {
    this.root.eventMode = "none";
    const a = project([WEST, NORTH]);
    const b = project([EAST, SOUTH]);
    const c = project([WEST, SOUTH]);
    const d = project([EAST, NORTH]);
    const x = Math.max(a.x, c.x);
    const y = Math.max(a.y, d.y);
    this.bounds = { x, y, width: Math.min(b.x, d.x) - x, height: Math.min(b.y, c.y) - y };

    const land = DATA.land.map((l) => unpack(l));
    const rivers = DATA.rivers.map((r) => ({ name: r.name, line: unpack(r.line).map(project) }));
    const picture = new Sprite(Texture.from(this.paint(land.map((l) => l.map(project)), DATA.lakes.map((l) => unpack(l).map(project)), rivers, project)));
    picture.position.set(x, y);
    picture.scale.set(UNIT);
    this.root.addChild(picture);

    // Coasts are drawn sharp on top of the soft picture; the sides of the cut-out are not coast.
    const atSide = (p: LonLat, q: LonLat) => [[0, WEST], [0, EAST], [1, SOUTH], [1, NORTH]].some(([k, v]) => Math.abs(p[k!]! - v!) < 0.002 && Math.abs(q[k!]! - v!) < 0.002);
    this.coasts = land.flatMap((l) => {
      const runs: P[][] = [];
      let run: P[] = [];
      for (let i = 0; i <= l.length; i++) {
        const p = l[i % l.length]!;
        if (i > 0 && atSide(l[i - 1]!, p)) {
          if (run.length > 1) runs.push(run);
          run = [];
        }
        run.push(project(p));
      }
      if (run.length > 1) runs.push(run);
      return runs;
    });
    this.borders = BORDERS.map((l) => l.map(project));
    this.root.addChild(this.lines);

    const patch = new Graphics();
    for (const h of holes(content)) patch.poly(hexCorners(h, -1)).fill(0x1f2a33);
    this.root.addChild(patch);

    // Names that would lie on the board are left to the board.
    const { hexes } = mapIndex(content);
    this.onBoard = (p: P) => {
      const h = hexAt(p.x, p.y);
      return h !== null && hexes.has(h);
    };
    for (const n of NAMES) {
      const at = project(n.at);
      if (this.onBoard(at)) continue;
      const t = new Text({
        text: n.text,
        style: {
          fontFamily: "Georgia, serif",
          fontSize: { land: 15, region: 12, sea: 15, island: 12, city: 11 }[n.kind],
          fontStyle: n.kind === "sea" ? "italic" : "normal",
          letterSpacing: n.kind === "land" || n.kind === "sea" ? 2 : n.kind === "region" ? 1 : 0,
          fill: n.kind === "sea" ? 0x9db8c6 : 0xe6dcc0,
          align: "center",
          stroke: { color: n.kind === "sea" ? 0x2f4d60 : 0x4a4536, width: 3 },
        },
        resolution: 2,
      });
      t.anchor.set(0.5, n.kind === "city" ? 1.25 : 0.5);
      t.position.set(at.x, at.y);
      if (n.kind === "city") this.dots.push(at);
      this.labels.push({ t, kind: n.kind, at });
      this.root.addChild(t);
    }
    // Nothing sticks out of the frame.
    const frame = new Graphics().rect(x, y, this.bounds.width, this.bounds.height).fill(0xffffff);
    this.root.addChild(frame);
    this.root.mask = frame;
    this.setZoom(1);
  }

  private paint(land: readonly P[][], lakes: readonly P[][], rivers: readonly { name: string; line: readonly P[] }[], project: Projection): HTMLCanvasElement {
    const { x, y, width, height } = this.bounds;
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(width / UNIT);
    canvas.height = Math.ceil(height / UNIT);
    const g = canvas.getContext("2d")!;
    g.fillStyle = SEA;
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.scale(1 / UNIT, 1 / UNIT);
    g.translate(-x, -y);
    const shape = (rings: readonly (readonly P[])[]) => {
      const path = new Path2D();
      for (const r of rings) {
        r.forEach((p, i) => (i === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
        path.closePath();
      }
      return path;
    };
    const line = (pts: readonly P[]) => {
      g.beginPath();
      pts.forEach((p, i) => (i === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)));
      g.stroke();
    };
    const ground = shape(land);
    // Shallow water along the coasts.
    g.lineJoin = g.lineCap = "round";
    for (const [w, alpha] of [[150, 0.1], [90, 0.12], [40, 0.16]] as const) {
      g.lineWidth = w;
      g.strokeStyle = `rgba(110, 160, 176, ${alpha})`;
      g.stroke(ground);
    }
    g.fillStyle = LAND;
    g.fill(ground, "evenodd");

    g.save();
    g.clip(ground, "evenodd");
    // The ground varies a little.
    for (let i = 0; i < 900; i++) {
      const px = x + ((i * 0.7548776662) % 1) * width;
      const py = y + ((i * 0.5698402909) % 1) * height;
      const r = 90 + ((i * 0.381966) % 1) * 260;
      const spot = g.createRadialGradient(px, py, 0, px, py, r);
      const tone = i % 2 ? "164, 148, 112" : "118, 110, 88";
      spot.addColorStop(0, `rgba(${tone}, 0.2)`);
      spot.addColorStop(1, `rgba(${tone}, 0)`);
      g.fillStyle = spot;
      g.fillRect(px - r, py - r, r * 2, r * 2);
    }
    // Greener lands north of the sea.
    const south = project([20, 35.6]).y;
    const green = g.createLinearGradient(0, south, 0, south - 500);
    green.addColorStop(0, "rgba(104, 116, 78, 0)");
    green.addColorStop(1, "rgba(104, 116, 78, 0.5)");
    g.fillStyle = green;
    g.fillRect(x, y, width, south - y);
    for (const [lon, lat, w, h] of HEIGHTS) {
      const p = project([lon, lat]);
      const q = project([lon + w, lat - h]);
      g.save();
      g.translate(p.x, p.y);
      g.scale(q.x - p.x, q.y - p.y);
      const s = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      s.addColorStop(0, "rgba(74, 62, 42, 0.36)");
      s.addColorStop(1, "rgba(74, 62, 42, 0)");
      g.fillStyle = s;
      g.fillRect(-1, -1, 2, 2);
      g.restore();
    }
    // The Nile's fields.
    const delta = shape([([[31.24, 30.05], [30.75, 30.45], [30.2, 30.9], [29.95, 31.3], [31.0, 31.6], [31.8, 31.5], [32.05, 31.1], [31.85, 30.7], [31.5, 30.35]] as LonLat[]).map(project)]);
    // A soft edge: the fields thin out into the desert.
    g.fillStyle = "rgba(104, 128, 74, 0.35)";
    g.fill(delta);
    g.strokeStyle = "rgba(104, 128, 74, 0.09)";
    for (let w = 20; w <= 160; w += 20) {
      g.lineWidth = w;
      g.stroke(delta);
    }
    g.strokeStyle = "rgba(104, 128, 74, 0.6)";
    g.lineWidth = 50;
    for (const r of rivers) if (r.name === "Nile") line(r.line);
    g.restore();

    g.strokeStyle = "#44687c";
    for (const r of rivers) {
      g.lineWidth = r.name === "Nile" ? 13 : 8;
      line(r.line);
    }
    g.fillStyle = "#3d6074";
    g.fill(shape(lakes));
    return canvas;
  }

  /** Lines and names keep their size on the screen; what would crowd it drops away. */
  setZoom(scale: number) {
    const g = this.lines;
    const px = 1 / scale;
    g.clear();
    for (const c of this.coasts) {
      g.moveTo(c[0]!.x, c[0]!.y);
      for (let i = 1; i < c.length; i++) g.lineTo(c[i]!.x, c[i]!.y);
    }
    g.stroke({ width: Math.min(6, 1.1 * px), color: COAST, alpha: 0.7, join: "round" });
    // Dashes, about ten pixels long.
    for (const b of this.borders) {
      let on = true;
      let left = 9 * px;
      for (let i = 1; i < b.length; i++) {
        let from = b[i - 1]!;
        const to = b[i]!;
        for (let d = Math.hypot(to.x - from.x, to.y - from.y); d > 0; ) {
          const k = Math.min(1, left / d);
          const next = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
          if (on) g.moveTo(from.x, from.y).lineTo(next.x, next.y);
          if (k === 1 && left > d) {
            left -= d;
            break;
          }
          on = !on;
          left = (on ? 9 : 5) * px;
          from = next;
          d = Math.hypot(to.x - from.x, to.y - from.y);
          if (d < 1e-6) break;
        }
      }
    }
    g.stroke({ width: 1.4 * px, color: 0x5a3b2a, alpha: 0.75 });
    for (const p of this.dots) if (scale > 0.13) g.circle(p.x, p.y, 2.2 * px);
    g.fill(0xe6dcc0);
    const { x, y, width, height } = this.bounds;
    g.rect(x, y, width, height).stroke({ width: 3 * px, color: 0x6b6350 });
    for (const { t, kind, at } of this.labels) {
      t.visible = kind === "land" || kind === "sea" || scale > (kind === "island" ? 0.09 : 0.13);
      t.scale.set(px * (scale < 0.13 ? 0.75 : 1));
      // Kept inside the frame.
      const half = t.width / 2 + 6 * px;
      t.x = Math.min(Math.max(at.x, x + half), x + width - half);
      // The board would cut off a name that reaches under it.
      const mid = t.y - (t.anchor.y - 0.5) * t.height;
      if ([-1, 0, 1].some((k) => this.onBoard({ x: t.x + k * (half - 6 * px), y: mid }))) t.visible = false;
    }
  }
}
