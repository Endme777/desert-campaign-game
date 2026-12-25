/**
 * Things that move on the map: units, trucks and planes on their way, gun
 * flashes and smoke. They only replay what the game has already decided, and
 * only what the player's side may see.
 */
import { Container, Graphics } from "pixi.js";
import type { GameContent, GameEvent, GameState, HexId, Side } from "@desert/engine";
import { isMapHex, mapIndex, neighbourIds } from "@desert/engine";
import { isPrivateToEnemy } from "../describe";
import type { Visuals } from "../visuals";
import { drawTraveller, planeShape, truckShape } from "./counters";
import type { Point } from "./front";
import { hexCenter, HEX_SIZE } from "./layout";
import { SIDE_COLOURS } from "./palette";

export type Noise = "gun" | "bomb" | "rifles" | "engine" | "plane";

interface Anim {
  /** Milliseconds; negative while it waits its turn. */
  age: number;
  readonly life: number;
  readonly step: (share: number) => void;
  readonly start?: () => void;
  readonly end: () => void;
}

/** More events than this in one go (play without watching) are not shown one by one. */
const TOO_MANY = 80;

export interface EffectInput {
  readonly content: GameContent;
  /** The player's own view after the events. */
  readonly state: GameState;
  readonly human: Side;
  readonly visuals: Visuals;
  readonly scale: number;
}

/** The point a share of the way along a line. */
export function along(pts: readonly Point[], share: number): Point {
  const t = Math.min(1, Math.max(0, share)) * (pts.length - 1);
  const i = Math.min(pts.length - 2, Math.floor(t));
  if (i < 0) return pts[0]!;
  const a = pts[i]!;
  const b = pts[i + 1]!;
  return { x: a.x + (b.x - a.x) * (t - i), y: a.y + (b.y - a.y) * (t - i) };
}

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);

export class Effects {
  readonly root = new Container();
  /** Units on their way: their counters are not drawn standing. */
  readonly travelling = new Map<string, number>();
  private readonly ground = new Container();
  private readonly air = new Container();
  private anims: Anim[] = [];
  private trip = 0;

  constructor(
    private readonly onTravel: () => void,
    private readonly onNoise: (n: Noise) => void,
  ) {
    this.root.addChild(this.ground, this.air);
    this.root.eventMode = "none";
  }

  tick(ms: number) {
    if (this.anims.length === 0) return;
    const live = this.anims;
    this.anims = [];
    for (const a of live) {
      const waiting = a.age < 0;
      a.age += ms;
      if (a.age < 0) {
        this.anims.push(a);
        continue;
      }
      if (waiting) a.start?.();
      a.step(Math.min(1, a.age / a.life));
      if (a.age >= a.life) a.end();
      else this.anims.push(a);
    }
  }

  clear() {
    for (const a of this.anims) a.end();
    this.anims = [];
  }

  /** Show what just happened. */
  play(events: readonly GameEvent[], p: EffectInput) {
    if (events.length > TOO_MANY) return;
    let wait = 0;
    for (const e of events) {
      if (isPrivateToEnemy(e, p.state, p.human)) continue;
      const { motion, fire } = p.visuals;
      switch (e.type) {
        case "UnitMoved":
          if (motion) this.travel(p, e.unitId, e.path);
          break;
        case "Retreated":
        case "RetreatedBeforeAssault":
        case "ZocFallback":
          if (motion) this.travel(p, e.unitId, [e.from, e.to], wait);
          break;
        case "ConvoyMoved":
          if (motion) this.trucks(p, e.side, e.path);
          break;
        case "SupplyMoved":
          if (motion) this.trucks(p, e.side, [e.from, e.to]);
          break;
        case "AirMissionFlown":
          if (motion) this.fly(p, e.side, e.target, e.planes, wait, e.from);
          wait += 120;
          break;
        case "AirStrike":
          if (fire) this.bombard(e.hex, 5, wait + (motion ? 650 : 0), "bomb");
          wait += 160;
          break;
        case "SiteShelled":
          if (fire) this.bombard(e.hex, 5, wait, "gun");
          wait += 200;
          break;
        case "Barrage":
          if (fire) this.bombard(e.target, 7, wait, "gun");
          wait += 260;
          break;
        case "AntiArmor":
        case "CloseAssault":
          if (fire) this.firefight(e.target, wait);
          wait += 300;
          break;
      }
    }
  }

  private add(a: Omit<Anim, "age">, wait = 0) {
    this.anims.push({ ...a, age: wait > 0 ? -wait : 0 });
    if (wait <= 0) a.start?.();
  }

  private travel(p: EffectInput, unitId: string, path: readonly HexId[], wait = 0) {
    const u = p.state.units[unitId];
    if (!u || path.length < 2) return;
    const pts = path.map(hexCenter);
    const node = drawTraveller({ ...p, reportAge: p.visuals.reportAge }, u);
    node.position.set(pts[0]!.x, pts[0]!.y);
    this.ground.addChild(node);
    // A newer trip of the same unit takes over from an older one.
    const trip = ++this.trip;
    this.travelling.set(unitId, trip);
    this.onTravel();
    this.add(
      {
        life: Math.min(900, 260 + 45 * path.length),
        start: () => this.onNoise("engine"),
        step: (t) => node.position.copyFrom(along(pts, ease(t))),
        end: () => {
          node.destroy({ children: true });
          if (this.travelling.get(unitId) !== trip) return;
          this.travelling.delete(unitId);
          this.onTravel();
        },
      },
      wait,
    );
  }

  private trucks(p: EffectInput, side: Side, path: readonly HexId[]) {
    if (path.length < 2 || !path.every(isMapHex)) return;
    const pts = path.map(hexCenter);
    const size = Math.min(2.4, Math.max(1, 1 / p.scale));
    const convoy = [0, 1, 2].map(() => {
      const g = new Graphics();
      truckShape(g, SIDE_COLOURS[side].fill, SIDE_COLOURS[side].ink);
      g.scale.set(size);
      this.ground.addChild(g);
      return g;
    });
    this.add({
      life: Math.min(1600, 500 + 60 * path.length),
      start: () => this.onNoise("engine"),
      step: (t) =>
        convoy.forEach((g, i) => {
          const at = t * 1.16 - i * 0.08;
          const a = along(pts, at);
          const b = along(pts, at + 0.02);
          g.visible = at >= 0 && at <= 1;
          g.position.copyFrom(a);
          if (Math.abs(b.x - a.x) > 0.01) g.scale.x = b.x < a.x ? -size : size;
        }),
      end: () => convoy.forEach((g) => g.destroy()),
    });
  }

  private fly(p: EffectInput, side: Side, target: HexId, planes: number, wait: number, from?: HexId) {
    if (!isMapHex(target)) return;
    const to = hexCenter(target);
    // Which base they flew from is not told, so they come from the nearest one; without one, from the side's rear.
    let home: Point | null = from && isMapHex(from) ? hexCenter(from) : null;
    if (!home) {
      let best = Infinity;
      for (const s of p.state.air?.squadrons ?? []) {
        if (s.side !== side || !isMapHex(s.hex) || !mapIndex(p.content).hexes.has(s.hex)) continue;
        const c = hexCenter(s.hex);
        const d = Math.hypot(c.x - to.x, c.y - to.y);
        if (d < best) [best, home] = [d, c];
      }
    }
    const h = home ?? { x: to.x + (side === "axis" ? -700 : 700), y: to.y - 250 };
    const dx = to.x - h.x;
    const dy = to.y - h.y;
    const d = Math.hypot(dx, dy) || 1;
    // Out over the target and home in a wide turn.
    const bend = { x: -dy / d, y: dx / d };
    const over = 90;
    const pt = (t: number): Point => {
      if (t < 0.5) return { x: h.x + dx * (t / 0.5) , y: h.y + dy * (t / 0.5) };
      const k = (t - 0.5) / 0.5;
      const s = 1 - k;
      const c1 = { x: to.x + (dx / d) * over * 1.6, y: to.y + (dy / d) * over * 1.6 };
      const c2 = { x: to.x + bend.x * over * 1.8, y: to.y + bend.y * over * 1.8 };
      return {
        x: s ** 3 * to.x + 3 * s * s * k * c1.x + 3 * s * k * k * c2.x + k ** 3 * h.x,
        y: s ** 3 * to.y + 3 * s * s * k * c1.y + 3 * s * k * k * c2.y + k ** 3 * h.y,
      };
    };
    const size = Math.min(3, Math.max(1.1, 1.3 / p.scale));
    const n = Math.min(5, Math.max(1, Math.ceil(planes / 8)));
    const flight = Array.from({ length: n }, () => {
      const g = new Container();
      const shadow = new Graphics();
      planeShape(shadow, 1, 0x000000);
      shadow.alpha = 0.22;
      const body = new Graphics();
      planeShape(body, 1.12, 0xffffff);
      planeShape(body, 1, side === "axis" ? 0x4a5a2a : 0x8a4f1c);
      g.addChild(shadow, body);
      g.scale.set(size);
      g.visible = false;
      this.air.addChild(g);
      return { g, shadow };
    });
    this.add(
      {
        life: Math.min(3200, 1400 + d * 1.2),
        start: () => this.onNoise("plane"),
        step: (t) => {
          const at = pt(t);
          const next = pt(Math.min(1, t + 0.01));
          const angle = t < 0.99 ? Math.atan2(next.y - at.y, next.x - at.x) : null;
          flight.forEach(({ g, shadow }, i) => {
            const row = Math.ceil(i / 2);
            const wing = (i % 2 === 0 ? 1 : -1) * row * 9 * size;
            const a = angle ?? g.rotation;
            g.visible = true;
            g.position.set(at.x - Math.cos(a) * row * 8 * size - Math.sin(a) * wing, at.y - Math.sin(a) * row * 8 * size + Math.cos(a) * wing);
            g.rotation = a;
            // The shadow always falls to the south-east.
            shadow.position.set(Math.cos(-a + 0.9) * 9, Math.sin(-a + 0.9) * 9);
            g.alpha = Math.min(1, t * 10, (1 - t) * 10);
          });
        },
        end: () => flight.forEach(({ g }) => g.destroy({ children: true })),
      },
      wait,
    );
  }

  private burst(x: number, y: number, r: number, wait: number, noise?: Noise) {
    const flash = new Graphics().circle(0, 0, r).fill({ color: 0xffb340, alpha: 0.9 }).circle(0, 0, r * 0.55).fill(0xfff6cf);
    flash.position.set(x, y);
    flash.visible = false;
    this.air.addChild(flash);
    this.add(
      {
        life: 190,
        ...(noise ? { start: () => this.onNoise(noise) } : {}),
        step: (t) => {
          flash.visible = true;
          flash.scale.set(0.5 + t * 0.9);
          flash.alpha = 1 - t;
        },
        end: () => flash.destroy(),
      },
      wait,
    );
    const smoke = new Graphics().circle(0, 0, r).circle(r * 0.7, -r * 0.3, r * 0.7).circle(-r * 0.6, -r * 0.4, r * 0.75).fill(0x4d463c);
    smoke.position.set(x, y);
    smoke.visible = false;
    this.ground.addChild(smoke);
    this.add(
      {
        life: 2200,
        step: (t) => {
          smoke.visible = true;
          smoke.scale.set(0.5 + t * 1.3);
          smoke.alpha = 0.55 * (1 - t);
          smoke.position.set(x + t * 7, y - t * 13);
        },
        end: () => smoke.destroy(),
      },
      wait + 70,
    );
  }

  private bombard(hex: HexId, n: number, wait: number, noise: Noise) {
    if (!isMapHex(hex)) return;
    const c = hexCenter(hex);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * HEX_SIZE * 0.75;
      this.burst(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r, 3 + Math.random() * 2.5, wait + i * 110 + Math.random() * 60, i < 3 ? noise : undefined);
    }
  }

  /** Small flashes along the edges of the hex under attack. */
  private firefight(hex: HexId, wait: number) {
    if (!isMapHex(hex)) return;
    const c = hexCenter(hex);
    const around = neighbourIds(hex).map(hexCenter);
    for (let i = 0; i < 14; i++) {
      const o = around[i % around.length]!;
      const k = 0.36 + Math.random() * 0.2;
      this.burst(c.x + (o.x - c.x) * k + (Math.random() - 0.5) * 12, c.y + (o.y - c.y) * k + (Math.random() - 0.5) * 12, 1.4 + Math.random() * 1.4, wait + i * 60, i % 5 === 0 ? "rifles" : undefined);
    }
  }
}
