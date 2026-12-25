/** Weather over the map: drifting dust, driving rain, the glare of a hot day. Drawn only where the weather really is. */
import { Container, Graphics, Sprite, Texture, TilingSprite } from "pixi.js";
import type { GameContent, HexId, Weather } from "@desert/engine";
import { mapIndex, weatherAt } from "@desert/engine";
import { hexCenter, hexCorners, HEX_SIZE } from "./layout";

const TILE = 256;

/** A seamless cloudy tile: blobs drawn again across each border. */
function dustTile(): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = TILE;
  const ctx = canvas.getContext("2d")!;
  for (let i = 0; i < 46; i++) {
    const x = Math.random() * TILE;
    const y = Math.random() * TILE;
    const w = 30 + Math.random() * 60;
    for (const ox of [-TILE, 0, TILE])
      for (const oy of [-TILE, 0, TILE]) {
        ctx.save();
        ctx.translate(x + ox, y + oy);
        ctx.scale(1, 0.32);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, w);
        g.addColorStop(0, "rgba(255,255,255,0.42)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(-w, -w, w * 2, w * 2);
        ctx.restore();
      }
  }
  return Texture.from(canvas);
}

function rainTile(): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = TILE;
  const ctx = canvas.getContext("2d")!;
  ctx.strokeStyle = "rgba(240,248,255,0.95)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 80; i++) {
    const x = Math.random() * TILE;
    const y = Math.random() * TILE;
    const l = 12 + Math.random() * 16;
    for (const ox of [-TILE, 0, TILE])
      for (const oy of [-TILE, 0, TILE]) {
        ctx.beginPath();
        ctx.moveTo(x + ox, y + oy);
        ctx.lineTo(x + ox - l * 0.3, y + oy + l);
        ctx.stroke();
      }
  }
  return Texture.from(canvas);
}

export class Sky {
  readonly root = new Container();
  private key = "";
  private moving: { sprite: TilingSprite; vx: number; vy: number; dx: number; dy: number }[] = [];
  private storm: { box: Container; veil: Graphics; x: number; y: number; w: number; h: number } | null = null;

  constructor() {
    this.root.eventMode = "none";
  }

  set(content: GameContent, weather: Weather | undefined, on: boolean) {
    const key = on && weather ? `${weather.kind}:${weather.sections.join("")}` : "";
    if (key === this.key) return;
    this.key = key;
    this.moving = [];
    this.storm = null;
    for (const c of this.root.removeChildren()) c.destroy({ children: true, texture: true, textureSource: true });
    if (!key || weather!.kind === "normal") return;
    const kind = weather!.kind;
    const under: HexId[] = [...mapIndex(content).hexes.keys()].filter((h) => weatherAt(content, weather, h) === kind);
    if (under.length === 0) return;
    if (kind === "hot") {
      const g = new Graphics();
      for (const h of under) g.poly(hexCorners(h, -0.5));
      this.root.addChild(g.fill({ color: 0xff9a2e, alpha: 0.13 }));
      return;
    }
    const xs = under.map((h) => hexCenter(h).x);
    const ys = under.map((h) => hexCenter(h).y);
    const pad = HEX_SIZE * 2;
    const x = xs.reduce((a, b) => Math.min(a, b)) - pad;
    const y = ys.reduce((a, b) => Math.min(a, b)) - pad;
    const w = xs.reduce((a, b) => Math.max(a, b)) + pad - x;
    const h = ys.reduce((a, b) => Math.max(a, b)) + pad - y;
    // A soft-edged stencil of the stormy hexes.
    const unit = 8;
    const stencil = document.createElement("canvas");
    stencil.width = Math.ceil(w / unit);
    stencil.height = Math.ceil(h / unit);
    const ctx = stencil.getContext("2d")!;
    ctx.filter = "blur(1.6px)";
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    for (const id of under) {
      const pts = hexCorners(id, -1);
      for (let i = 0; i < 6; i++) ctx[i === 0 ? "moveTo" : "lineTo"]((pts[i * 2]! - x) / unit, (pts[i * 2 + 1]! - y) / unit);
      ctx.closePath();
    }
    ctx.fill();
    const mask = new Sprite(Texture.from(stencil));
    mask.position.set(x, y);
    mask.scale.set(unit);
    // The mask makes the graphics card hold a picture as large as what lies under it, so only
    // the part of the storm on screen is ever laid out (see tick).
    const box = new Container();
    box.visible = false;
    const sheet = (texture: Texture, tint: number, alpha: number, tile: number, vx: number, vy: number) => {
      const s = new TilingSprite({ texture, width: 1, height: 1 });
      s.tint = tint;
      s.alpha = alpha;
      s.tileScale.set(tile);
      box.addChild(s);
      this.moving.push({ sprite: s, vx, vy, dx: 0, dy: 0 });
    };
    const veil = new Graphics();
    const shade = (color: number, alpha: number) => box.addChild(veil.rect(0, 0, 1, 1).fill({ color, alpha }));
    if (kind === "sandstorm") {
      shade(0xc98f45, 0.16);
      const dust = dustTile();
      sheet(dust, 0xf3d29a, 0.55, 2.4, 55, 10);
      sheet(dust, 0x9a6224, 0.45, 1.3, 110, 24);
    } else {
      shade(0x22384a, 0.22);
      const rain = rainTile();
      sheet(rain, 0xffffff, 0.5, 1, -75, 250);
      sheet(rain, 0xcfe4f5, 0.42, 1.6, -110, 360);
    }
    box.addChild(mask);
    box.mask = mask;
    this.root.addChild(box);
    this.storm = { box, veil, x, y, w, h };
  }

  /** `view` is the part of the world on screen. */
  tick(ms: number, view: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }) {
    const storm = this.storm;
    if (!storm) return;
    const x = Math.max(storm.x, view.x);
    const y = Math.max(storm.y, view.y);
    const w = Math.min(storm.x + storm.w, view.x + view.width) - x;
    const h = Math.min(storm.y + storm.h, view.y + view.height) - y;
    storm.box.visible = w > 0 && h > 0;
    if (storm.box.visible) {
      storm.veil.position.set(x, y);
      storm.veil.scale.set(w, h);
    }
    for (const m of this.moving) {
      m.dx += (m.vx * ms) / 1000;
      m.dy += (m.vy * ms) / 1000;
      if (!storm.box.visible) continue;
      m.sprite.position.set(x, y);
      m.sprite.width = w;
      m.sprite.height = h;
      // The pattern stays with the map, not with the corner of the screen.
      m.sprite.tilePosition.set(m.dx + storm.x - x, m.dy + storm.y - y);
    }
  }
}
