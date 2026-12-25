/**
 * Counters that can be read at a glance.
 *
 * Close up every unit has its counter: symbol, size, a strength bar, its name
 * and marks for what is wrong with it. Further out a stack becomes one marker,
 * and further still neighbouring stacks merge. Only what changed is redrawn.
 */
import { Container, Graphics, Text } from "pixi.js";
import type { GameContent, GameState, HexId, Side, Unit, UnitSize } from "@desert/engine";
import { reportOf, combatToe, hiddenRaider, isMapHex, isMotorized, largestSize, leadUnit } from "@desert/engine";
import { COUNTER, mainKind } from "./classic";
import { hexCenter } from "./layout";
import { SIDE_COLOURS } from "./palette";
import type { Shortage } from "./views";
import { shortages } from "./views";

export type Detail = "near" | "mid" | "far";

export function detailAt(scale: number): Detail {
  return scale >= 0.9 ? "near" : scale >= 0.42 ? "mid" : "far";
}

export interface CounterInput {
  readonly content: GameContent;
  /** The player's own view (viewFor). */
  readonly state: GameState;
  readonly human: Side;
  readonly selected: ReadonlySet<string>;
  readonly reportAge: boolean;
  /** Units shown travelling at the moment, so not standing anywhere. */
  readonly travelling: ReadonlySet<string>;
  readonly scale: number;
}

/** What one counter shows. */
export interface Face {
  readonly side: Side;
  readonly kind: string;
  readonly size: UnitSize;
  readonly motorized: boolean;
  readonly name: string;
  /** Share of full strength left, or null when not known. */
  readonly strength: number | null;
  /** Game-Turns since the last patrol report; null: never reported; 0 for own units. */
  readonly age: number | null;
  readonly short: readonly Shortage[];
  readonly pinned: boolean;
  readonly shaken: boolean;
  readonly moved: boolean;
}

/** Cohesion at which a unit is marked as shaken. */
const SHAKEN = -10;

export function faceOf(p: Pick<CounterInput, "content" | "state" | "human" | "reportAge">, u: Unit): Face {
  const { content, state, human } = p;
  const mine = u.side === human;
  const known = mine ? undefined : reportOf(state, human, u);
  const full = Math.max(1, u.startToe);
  return {
    side: u.side,
    kind: mine ? mainKind(content, u) : (known?.kind ?? "unknown"),
    size: u.size,
    motorized: mine ? isMotorized(content, u) : (known?.motorized ?? false),
    name: u.short.slice(0, 10),
    strength: mine || known ? Math.min(1, combatToe(content, u) / full) : null,
    age: mine || !p.reportAge ? 0 : known ? Math.max(0, state.clock.turn - known.turn) : null,
    short: mine ? shortages(content, state, u) : [],
    pinned: mine && u.pinned,
    shaken: mine && u.cohesion <= SHAKEN,
    moved: mine && u.movedThisSegment,
  };
}

const SIZE_MARK: Record<UnitSize, string> = { division: "XX", superBrigade: "X+", brigade: "X", battalion: "II", company: "I", hq: "HQ" };

function mix(a: number, b: number, t: number): number {
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t) << s;
  return ch(16) | ch(8) | ch(0);
}

function text(s: string, size: number, fill: number, resolution = 6): Text {
  const t = new Text({ text: s, style: { fontFamily: "Arial, sans-serif", fontSize: size, fill, fontWeight: "bold" }, resolution });
  t.anchor.set(0.5);
  return t;
}

/** The branch symbol in the conventional military style, drawn by us, in a box centred on x, y. */
function symbol(g: Graphics, kind: string, x: number, y: number, w: number, h: number, ink: number, paper: number, line = 1) {
  const l = x - w / 2;
  const t = y - h / 2;
  g.rect(l, t, w, h).fill(paper).stroke({ width: line, color: ink });
  const s = { width: line, color: ink } as const;
  if (kind === "infantry" || kind === "machinegun" || kind === "engineer") g.moveTo(l, t).lineTo(l + w, t + h).moveTo(l + w, t).lineTo(l, t + h).stroke(s);
  else if (kind === "tank") g.roundRect(l + w * 0.17, t + h * 0.24, w * 0.66, h * 0.52, h * 0.26).stroke(s);
  else if (kind === "recce") g.moveTo(l, t + h).lineTo(l + w, t).stroke(s);
  else if (kind === "gun" || kind === "antiaircraft") g.circle(x, y, h * 0.24).fill(ink);
  else if (kind === "antitank") g.moveTo(l, t + h).lineTo(x, t).lineTo(l + w, t + h).stroke(s);
  else if (kind !== "unknown") g.moveTo(l + w * 0.2, t + h * 0.8).lineTo(l + w * 0.2, t + h * 0.25).lineTo(l + w * 0.75, t + h * 0.25).stroke(s);
}

/** Small round marks for what a unit is short of. */
function shortageMark(g: Graphics, kind: Shortage, x: number, y: number) {
  g.circle(x, y, 3.3).fill(0xc0281c).stroke({ width: 0.7, color: 0xffffff });
  const white = 0xffffff;
  if (kind === "ammo") g.poly([x - 1, y + 2, x - 1, y - 0.6, x, y - 2.3, x + 1, y - 0.6, x + 1, y + 2]).fill(white);
  else if (kind === "fuel") g.rect(x - 1.5, y - 1.1, 3, 3.1).rect(x - 0.4, y - 2.1, 1.6, 0.9).fill(white);
  else if (kind === "water") g.moveTo(x, y - 2.3).quadraticCurveTo(x + 2.4, y + 1.9, x, y + 1.9).quadraticCurveTo(x - 2.4, y + 1.9, x, y - 2.3).fill(white);
  else g.rect(x - 1.9, y - 0.4, 3.8, 1.9).fill(white).arc(x, y - 0.3, 1.6, Math.PI, 0).fill(white);
}

const barColour = (share: number) => (share >= 0.66 ? 0x4caf50 : share >= 0.33 ? 0xf0b429 : 0xd8402a);

export function drawFace(f: Face, selected: boolean): Container {
  const c = new Container();
  const { fill, ink } = SIDE_COLOURS[f.side];
  const h = COUNTER / 2;
  const g = new Graphics();
  g.roundRect(-h + 0.8, -h + 1.2, COUNTER, COUNTER, 2.5).fill({ color: 0x000000, alpha: 0.28 });
  g.roundRect(-h, -h, COUNTER, COUNTER, 2.5)
    .fill(f.moved ? mix(fill, 0x2a2a2a, 0.32) : fill)
    .stroke({ width: selected ? 2.5 : 1, color: selected ? 0xfff27a : ink });
  // An old report greys the symbol: what is in the box may no longer be true.
  const old = f.age === null ? 1 : Math.min(1, f.age / 4);
  const paper = mix(0xf6ecd4, 0x8d8d86, old);
  const line = mix(ink, 0x5c5c58, old * 0.7);
  symbol(g, f.kind, 0, -3.2, 14, 7.6, line, paper);
  if (f.motorized) g.circle(-4.5, 1.6, 1).circle(4.5, 1.6, 1).fill(line);
  // Strength bar.
  g.rect(-9, 2.8, 18, 2.4).fill({ color: 0x000000, alpha: 0.45 });
  if (f.strength !== null) g.rect(-9, 2.8, 18 * f.strength, 2.4).fill(mix(barColour(f.strength), 0x8d8d86, old * 0.75));
  // Shaken: a crack through the counter.
  if (f.shaken) g.moveTo(-h, 1.5).lineTo(-6.5, -1).lineTo(-4, 2.4).lineTo(-0.5, -1.6).lineTo(3, 2.2).lineTo(6.5, -1.2).lineTo(h, 1).stroke({ width: 1.1, color: 0xc0281c });
  if (f.pinned) {
    g.circle(-h + 1, -h + 1, 3.3).fill(0x22262b).stroke({ width: 0.7, color: 0xffffff });
    g.rect(-h - 0.6, -h - 0.7, 1.1, 3.4).rect(-h + 1.5, -h - 0.7, 1.1, 3.4).fill(0xffffff);
  }
  f.short.slice(0, 3).forEach((s, i) => shortageMark(g, s, h - 0.5, -h + 7.5 + i * 6.2));
  c.addChild(g);
  const add = (t: Text, x: number, y: number) => {
    t.position.set(x, y);
    c.addChild(t);
  };
  add(text(SIZE_MARK[f.size], 3.6, ink, 8), 0, -9);
  if (f.kind === "unknown") add(text("?", 7, 0x2b2b2b), 0, -3.2);
  else if (f.age) add(text(`${f.age}`, 4.6, 0x3a3a38, 8), 9, -8.6);
  const name = text(f.name, 5, ink);
  name.scale.x = Math.min(1, (COUNTER - 1.5) / name.width);
  add(name, 0, 8);
  return c;
}

/** One marker for a whole stack, or for several. */
function drawMarker(side: Side, kind: string, size: UnitSize, count: number, alert: boolean, name: string | null, selected: boolean): Container {
  const c = new Container();
  const { fill, ink } = SIDE_COLOURS[side];
  const g = new Graphics();
  g.roundRect(-10.4, -6.8, 22, 15, 2).fill({ color: 0x000000, alpha: 0.28 });
  g.roundRect(-11, -7.5, 22, 15, 2).fill(fill).stroke({ width: selected ? 2.4 : 1.2, color: selected ? 0xfff27a : ink });
  symbol(g, kind, 0, 1, 15, 9, ink, 0xf6ecd4, 1.1);
  if (alert) g.circle(-10.5, -7, 3).fill(0xc0281c).stroke({ width: 0.8, color: 0xffffff });
  c.addChild(g);
  const mark = text(SIZE_MARK[size], 4.4, ink, 5);
  mark.position.set(0, -5.6);
  c.addChild(mark);
  if (kind === "unknown") {
    const q = text("?", 8, 0x2b2b2b, 5);
    q.position.set(0, 1);
    c.addChild(q);
  }
  if (count > 1) {
    const b = new Graphics().circle(11, -7.5, 4.6).fill(0x222222);
    const n = text(String(count), 6, 0xffffff, 5);
    n.position.set(11, -7.5);
    c.addChild(b, n);
  }
  if (name) {
    const t = new Text({ text: name, style: { fontFamily: "Arial, sans-serif", fontSize: 6.5, fill: 0x1b1b1b, fontWeight: "bold", stroke: { color: 0xf4ead2, width: 2 } }, resolution: 5 });
    t.anchor.set(0.5, 0);
    t.position.set(0, 8);
    c.addChild(t);
  }
  return c;
}

/** Where a counter or marker was drawn, in map coordinates, and the hexes it stands for. */
interface Spot {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly hexes: readonly HexId[];
}

export class CounterLayer {
  readonly root = new Container();
  private spots: Spot[] = [];
  private readonly nodes = new Map<string, { sig: string; node: Container }>();
  private detail: Detail | null = null;

  clear() {
    for (const { node } of this.nodes.values()) node.destroy({ children: true });
    this.nodes.clear();
    this.root.removeChildren();
    this.detail = null;
  }

  update(p: CounterInput) {
    const detail = detailAt(p.scale);
    if (detail !== this.detail) this.clear();
    this.detail = detail;
    this.spots = [];
    const wanted = new Set<string>();
    const put = (key: string, sig: string, make: () => Container, x: number, y: number, scale = 1) => {
      wanted.add(key);
      let have = this.nodes.get(key);
      if (!have || have.sig !== sig) {
        have?.node.destroy({ children: true });
        have = { sig, node: make() };
        this.nodes.set(key, have);
        this.root.addChild(have.node);
      }
      have.node.position.set(x, y);
      have.node.scale.set(scale);
    };

    const stacks = new Map<HexId, Unit[]>();
    for (const u of Object.values(p.state.units)) {
      if (hiddenRaider(u, p.human) || p.travelling.has(u.id)) continue;
      const list = stacks.get(u.hex);
      if (list) list.push(u);
      else stacks.set(u.hex, [u]);
    }
    if (detail === "near") this.near(p, stacks, put);
    else this.merged(p, stacks, detail, put);
    if (detail !== "far") this.things(p, put);

    for (const [key, { node }] of this.nodes) {
      if (wanted.has(key)) continue;
      node.destroy({ children: true });
      this.nodes.delete(key);
    }
  }

  /** The hexes of the counter or marker drawn at this point, the topmost one first; null where there is none. */
  pick(x: number, y: number): readonly HexId[] | null {
    if (!this.root.visible) return null;
    for (let i = this.spots.length - 1; i >= 0; i--) {
      const s = this.spots[i]!;
      if (x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h) return s.hexes;
    }
    return null;
  }

  private near(p: CounterInput, stacks: ReadonlyMap<HexId, Unit[]>, put: Put) {
    for (const [hex, units] of stacks) {
      const { x, y } = hexCenter(hex);
      // The selected unit on top of its stack, at most three counters drawn.
      units.sort((a, b) => Number(p.selected.has(a.id)) - Number(p.selected.has(b.id)));
      const lift = (Math.min(3, units.length) - 1) * 3;
      const badge = units.length > 1 ? 5 : 0;
      this.spots.push({ x: x - COUNTER / 2, y: y - COUNTER / 2 - lift - badge, w: COUNTER + lift + badge, h: COUNTER + lift + badge, hexes: [hex] });
      const shown = units.slice(-3).map((u) => ({ face: faceOf(p, u), selected: p.selected.has(u.id) }));
      put(
        `s:${hex}`,
        JSON.stringify([units.length, shown]),
        () => {
          const c = new Container();
          shown.forEach((s, i) => {
            const n = drawFace(s.face, s.selected);
            n.position.set(i * 3, -i * 3);
            c.addChild(n);
          });
          if (units.length > 1) {
            const top = (shown.length - 1) * 3;
            const n = text(String(units.length), 8, 0xffffff, 5);
            n.position.set(top + COUNTER / 2, -top - COUNTER / 2);
            c.addChild(new Graphics().circle(top + COUNTER / 2, -top - COUNTER / 2, 5).fill(0x222222), n);
          }
          return c;
        },
        x,
        y,
      );
    }
  }

  private merged(p: CounterInput, stacks: ReadonlyMap<HexId, Unit[]>, detail: Detail, put: Put) {
    const groups = new Map<string, { x: number; y: number; n: number; units: Unit[]; hexes: HexId[] }>();
    const cell = detail === "far" ? 46 / p.scale : 0;
    for (const [hex, units] of stacks) {
      const c = hexCenter(hex);
      const side = units[0]!.side;
      const key = cell > 0 ? `m:${side}:${Math.floor(c.x / cell)}:${Math.floor(c.y / cell)}` : `m:${hex}`;
      const g = groups.get(key) ?? { x: 0, y: 0, n: 0, units: [], hexes: [] };
      groups.set(key, { x: g.x + c.x, y: g.y + c.y, n: g.n + 1, units: [...g.units, ...units], hexes: [...g.hexes, hex] });
    }
    const size = detail === "far" ? 1.15 / p.scale : Math.min(1.8, 0.95 / p.scale);
    for (const [key, g] of groups) {
      // The box of the marker with the number at its corner and the name below.
      this.spots.push({ x: g.x / g.n - 12 * size, y: g.y / g.n - (g.units.length > 1 ? 12 : 8) * size, w: 27 * size, h: (g.units.length > 1 ? 20 : 16) * size + (detail === "far" ? 0 : 6 * size), hexes: g.hexes });
      const lead = leadUnit(p.content, g.units) ?? g.units[0]!;
      const face = faceOf(p, lead);
      const alert = g.units.some((u) => u.side === p.human && shortages(p.content, p.state, u).length > 0);
      const selected = g.units.some((u) => p.selected.has(u.id));
      const name = detail === "far" ? null : face.name;
      const top = largestSize(g.units);
      put(key, JSON.stringify([face.side, face.kind, top, g.units.length, alert, name, selected]), () => drawMarker(face.side, face.kind, top, g.units.length, alert, name, selected), g.x / g.n, g.y / g.n, size);
    }
  }

  /** Supply, trucks, air bases and the smaller markers, each with its own little picture round the edge of the hex. */
  private things(p: CounterInput, put: Put) {
    const { state } = p;
    const tag = (hex: HexId, side: Side, what: Thing, n: number, dx: number, dy: number) => {
      const { x, y } = hexCenter(hex);
      put(`${what}:${hex}`, `${side}${n}`, () => drawThing(what, side, n), x + dx, y + dy);
    };
    const count = (list: Iterable<{ readonly hex: HexId; readonly side: Side }>) => {
      const out = new Map<HexId, { side: Side; n: number }>();
      for (const s of list) if (isMapHex(s.hex)) out.set(s.hex, { side: s.side, n: (out.get(s.hex)?.n ?? 0) + 1 });
      return out;
    };
    for (const [hex, s] of count(Object.values(state.supply))) tag(hex, s.side, "supply", s.n, 11, 11);
    for (const [hex, s] of count(state.logistics?.dumps ?? [])) tag(hex, s.side, "supply", s.n, 11, 11);
    for (const [hex, s] of count(state.logistics?.convoys ?? [])) tag(hex, s.side, "truck", s.n, 12, -11);
    for (const [hex, s] of count(state.air?.squadrons ?? [])) tag(hex, s.side, "plane", s.n, -12, -11);
    for (const [hex, s] of count(state.minefields)) tag(hex, s.side, "mine", 1, -11, 11);
    for (const [hex, s] of count(state.brokenDown)) tag(hex, s.side, "wreck", s.n, -4, 14);
    for (const [hex, s] of count(state.replacements)) tag(hex, s.side, "men", s.n, 3.5, 14);
    for (const [hex, s] of count(state.prisoners.map((x) => ({ hex: x.hex, side: x.captor ?? x.side })))) tag(hex, s.side, "prisoners", 1, -12, 3);
    for (const s of state.ships) if (s.at !== "port" && s.at !== "malta") tag(s.at, "commonwealth", "ship", 1, 0, -6);
  }
}

type Put = (key: string, sig: string, make: () => Container, x: number, y: number, scale?: number) => void;
type Thing = "supply" | "truck" | "plane" | "mine" | "wreck" | "men" | "prisoners" | "ship";

/** A plane seen from above, nose to the east. */
export function planeShape(g: Graphics, s: number, color: number) {
  g.poly([5 * s, 0, 3 * s, -0.8 * s, 1.4 * s, -0.9 * s, -0.6 * s, -5 * s, -2 * s, -5 * s, -1 * s, -0.8 * s, -3.6 * s, -0.6 * s, -4.6 * s, -2.2 * s, -5.4 * s, -2.2 * s, -4.9 * s, 0, -5.4 * s, 2.2 * s, -4.6 * s, 2.2 * s, -3.6 * s, 0.6 * s, -1 * s, 0.8 * s, -2 * s, 5 * s, -0.6 * s, 5 * s, 1.4 * s, 0.9 * s, 3 * s, 0.8 * s]).fill(color);
}

export function truckShape(g: Graphics, color: number, ink: number) {
  g.rect(-4.5, -2.6, 5.6, 4).rect(1.7, -1.2, 2.8, 2.6).fill(color).stroke({ width: 0.7, color: ink });
  g.circle(-2.8, 2, 1.1).circle(2.9, 2, 1.1).fill(ink);
}

export function drawThing(what: Thing, side: Side, n: number): Container {
  const c = new Container();
  const { fill, ink } = SIDE_COLOURS[side];
  const g = new Graphics();
  const s = { width: 0.7, color: ink } as const;
  switch (what) {
    case "supply":
      g.rect(-5, -0.5, 4.8, 4).rect(0.2, -0.5, 4.8, 4).rect(-2.4, -4.5, 4.8, 4).fill(fill).stroke(s);
      break;
    case "truck":
      truckShape(g, fill, ink);
      break;
    case "plane":
      g.circle(0, 0, 5.6).fill(fill).stroke(s);
      planeShape(g, 0.82, ink);
      g.rotation = -Math.PI / 4;
      break;
    case "mine":
      for (let i = 0; i < 6; i++) g.moveTo(0, 0).lineTo(Math.cos((i * Math.PI) / 3) * 3.6, Math.sin((i * Math.PI) / 3) * 3.6);
      g.stroke({ width: 0.9, color: 0x222222 });
      g.circle(0, 0, 2.2).fill(0x222222).circle(0, 0, 1).fill(fill);
      break;
    case "wreck":
      g.moveTo(-2.6, -2.6).lineTo(2.6, 2.6).moveTo(2.6, -2.6).lineTo(-2.6, 2.6).stroke({ width: 1.8, color: 0x222222 });
      g.moveTo(-2.6, -2.6).lineTo(2.6, 2.6).moveTo(2.6, -2.6).lineTo(-2.6, 2.6).stroke({ width: 0.8, color: fill });
      break;
    case "men":
    case "prisoners":
      for (const x of [-1.8, 1.8]) g.circle(x, -2.2, 1.2).roundRect(x - 1.5, -0.9, 3, 3.6, 1).fill(fill).stroke(s);
      if (what === "prisoners") for (const x of [-3, 0, 3]) g.moveTo(x, -3.6).lineTo(x, 3).stroke({ width: 0.6, color: 0x222222 });
      break;
    case "ship":
      g.poly([-8, 1, 8, 1, 6, 4, -6.5, 4]).rect(-3, -1.6, 5, 2.6).rect(-0.6, -5, 1.2, 3.4).fill(0x59636b).stroke({ width: 0.7, color: 0x1f262b });
      break;
  }
  c.addChild(g);
  if (n > 1) {
    const t = new Text({ text: String(n), style: { fontFamily: "Arial", fontSize: 5, fill: 0x111111, fontWeight: "bold", stroke: { color: 0xffffff, width: 1.4 } }, resolution: 6 });
    t.anchor.set(0.5);
    t.position.set(5.2, 3.6);
    c.addChild(t);
  }
  return c;
}

/** The counter of a unit on its way, readable at any zoom. */
export function drawTraveller(p: Pick<CounterInput, "content" | "state" | "human" | "reportAge" | "scale">, u: Unit): Container {
  const f = faceOf(p, u);
  if (detailAt(p.scale) === "near") return drawFace(f, false);
  const c = drawMarker(f.side, f.kind, f.size, 1, false, null, false);
  c.scale.set(detailAt(p.scale) === "mid" ? Math.min(1.8, 0.95 / p.scale) : 1.15 / p.scale);
  return c;
}
