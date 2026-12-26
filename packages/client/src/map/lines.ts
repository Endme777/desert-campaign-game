/** Colour views, the edge of supply and the front line, drawn over the ground. */
import { Container, Graphics, Text } from "pixi.js";
import type { HexId } from "@desert/engine";
import { neighbourIds } from "@desert/engine";
import type { Point } from "./front";
import { joinEdges } from "./front";
import { hexCenter, hexCorners, HEX_SIZE, sharedEdge } from "./layout";
import type { Layer, Mark, ViewData } from "./views";
import { colours } from "./palette";

/** The outline of an area, as lines; only where it borders a hex that `against` accepts. */
export function outline(hexes: ReadonlySet<HexId>, against: (h: HexId) => boolean = () => true): Point[][] {
  const edges: [Point, Point][] = [];
  for (const h of hexes) for (const n of neighbourIds(h)) if (!hexes.has(n) && against(n)) edges.push(sharedEdge(h, n));
  return joinEdges(edges);
}

export function trace(g: Graphics, line: readonly Point[]) {
  g.moveTo(line[0]!.x, line[0]!.y);
  for (const p of line.slice(1)) g.lineTo(p.x, p.y);
}

function dashes(g: Graphics, line: readonly Point[], on: number, off: number) {
  let left = on;
  let pen = true;
  for (let i = 1; i < line.length; i++) {
    let a = line[i - 1]!;
    const b = line[i]!;
    for (;;) {
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      const step = Math.min(d, left);
      const k = d > 0 ? step / d : 1;
      const p = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      if (pen) g.moveTo(a.x, a.y).lineTo(p.x, p.y);
      left -= step;
      a = p;
      if (left <= 1e-6) {
        pen = !pen;
        left = pen ? on : off;
      }
      if (step >= d) break;
    }
  }
}

/** Colours go under the counters, marks and figures over them. */
export function drawView(layer: Container, over: Container, view: ViewData | null, zoom: number) {
  for (const c of [...layer.removeChildren(), ...over.removeChildren()]) c.destroy({ children: true });
  if (!view) return;
  const thick = Math.min(5, Math.max(1.6, 1.6 / zoom));
  const g = new Graphics();
  const taken = new Set<HexId>();
  // The last layer is the narrowest and wins, so colours never mix into a third one.
  for (const l of [...view.layers].reverse()) {
    let any = false;
    for (const h of l.hexes) {
      if (taken.has(h)) continue;
      taken.add(h);
      any = true;
      g.poly(hexCorners(h));
    }
    if (any) g.fill({ color: colours().tones[l.tone], alpha: 0.45 });
  }
  for (const l of view.layers) {
    if (!l.edge) continue;
    for (const line of outline(l.hexes)) trace(g, line);
    g.stroke({ width: thick, color: colours().tones[l.tone], alpha: 0.95, join: "round" });
  }
  layer.addChild(g);
  const top = new Graphics();
  over.addChild(top);
  for (const m of view.marks) mark(over, top, m, zoom);
}

function mark(layer: Container, g: Graphics, m: Mark, zoom: number) {
  const { x, y } = hexCenter(m.hex);
  const color = colours().tones[m.tone];
  const s = Math.min(2.2, Math.max(1, 0.8 / zoom));
  const write = (dy: number, size: number) => {
    if (!m.text) return;
    const t = new Text({ text: m.text, style: { fontFamily: "Arial, sans-serif", fontSize: size, fill: color, fontWeight: "bold", stroke: { color: 0xffffff, width: size * 0.32 } }, resolution: 4 });
    t.anchor.set(0.5);
    t.scale.set(s);
    t.position.set(x, y + dy);
    layer.addChild(t);
  };
  switch (m.shape) {
    case "ring":
      g.circle(x, y, HEX_SIZE * 0.86).stroke({ width: Math.max(2.4, 2 / zoom), color });
      break;
    case "base":
      g.circle(x, y, 7 * s).fill({ color, alpha: 0.85 }).stroke({ width: 1.2, color: 0xffffff });
      g.moveTo(x - 4 * s, y).lineTo(x + 4 * s, y).moveTo(x, y - 4 * s).lineTo(x, y + 4 * s).stroke({ width: 1.4 * s, color: 0xffffff });
      break;
    case "drop":
    case "dropCrossed": {
      const h = 8 * s;
      g.moveTo(x, y - h).quadraticCurveTo(x + h, y + h * 0.7, x, y + h * 0.7).quadraticCurveTo(x - h, y + h * 0.7, x, y - h);
      g.fill({ color: m.shape === "drop" ? color : 0x8a8a8a }).stroke({ width: 1, color: 0xffffff });
      if (m.shape === "dropCrossed") g.moveTo(x - h * 0.7, y - h * 0.7).lineTo(x + h * 0.7, y + h * 0.7).stroke({ width: 2, color: 0xc0281c });
      write(1, 7);
      break;
    }
    case "text":
      write(0, 9);
      break;
  }
}

/** `land`: hexes where supply could reach at all; along the coast and the map edge no line is drawn. */
export function drawLines(g: Graphics, land: (h: HexId) => boolean, supply: readonly Layer[], front: readonly (readonly Point[])[], before: readonly (readonly Point[])[], zoom: number) {
  g.clear();
  const px = 1 / zoom;
  for (const l of supply) {
    if (!l.edge) continue;
    // A salt marsh or a lone enemy inside the area would leave rings that say nothing.
    const ring = (x: readonly Point[]) => Math.hypot(x[0]!.x - x[x.length - 1]!.x, x[0]!.y - x[x.length - 1]!.y) < 1;
    const lines = outline(l.hexes, land).filter((x) => x.length > 20 || !ring(x));
    for (const line of lines) trace(g, line);
    g.stroke({ width: Math.max(2.4, 2.6 * px), color: 0xffffff, alpha: 0.4, join: "round" });
    for (const line of lines) trace(g, line);
    g.stroke({ width: Math.max(1.3, 1.3 * px), color: colours().supplyEdge, join: "round" });
  }
  // Where the front ran when the Game-Turn began.
  for (const line of before) if (line.length > 1) dashes(g, line, 9 * Math.max(1, px), 7 * Math.max(1, px));
  if (before.length > 0) g.stroke({ width: Math.max(2, 1.6 * px), color: 0x6b1712, alpha: 0.6 });
  for (const line of front) if (line.length > 1) trace(g, line);
  if (front.length > 0) g.stroke({ width: Math.max(5, 4.6 * px), color: 0xfff3dc, alpha: 0.75, cap: "round", join: "round" });
  for (const line of front) if (line.length > 1) trace(g, line);
  if (front.length > 0) g.stroke({ width: Math.max(2.8, 2.6 * px), color: colours().front, alpha: 0.95, cap: "round", join: "round" });
}
