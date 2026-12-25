/** A small picture of the whole map with the front and the troops, for the war diary and the replay. */
import { useEffect, useRef } from "react";
import type { GameContent, Side } from "@desert/engine";
import { mapIndex } from "@desert/engine";
import type { Chronicle, Position } from "../chronicle";
import { frontBetween } from "../map/front";
import { groundCanvas } from "../map/ground";
import { hexCenter } from "../map/layout";

const COLOUR: Record<Side, string> = { axis: "#4f6b2f", commonwealth: "#b4552d" };

/** Stands the units between two positions: `t` runs from 0 (at `from`) to 1 (at `to`). */
export function SmallMap({ content, sides, from, to, t, width, paper }: { content: GameContent; sides: Chronicle["sides"]; from: Position; to: Position; t: number; width: number; paper?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const ground = groundCanvas(content);
  const k = width / (ground.canvas.width * ground.unit);
  const height = Math.round(ground.canvas.height * ground.unit * k);
  useEffect(() => {
    const canvas = ref.current!;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const g = canvas.getContext("2d")!;
    g.scale(ratio, ratio);
    g.imageSmoothingQuality = "high";
    g.drawImage(ground.canvas, 0, 0, width, height);
    if (paper) {
      // Like print: the colours washed out into the paper.
      g.globalCompositeOperation = "saturation";
      g.fillStyle = "#808080";
      g.fillRect(0, 0, width, height);
      g.globalCompositeOperation = "source-atop";
      g.fillStyle = "rgba(240, 228, 200, 0.45)";
      g.fillRect(0, 0, width, height);
      g.globalCompositeOperation = "source-over";
    }
    const at = (p: { x: number; y: number }) => ({ x: (p.x - ground.x) * k, y: (p.y - ground.y) * k });
    const line = (pos: Position, dash: number[], colour: string, w: number) => {
      g.setLineDash(dash);
      g.strokeStyle = colour;
      g.lineWidth = w;
      for (const l of frontBetween(content, [...pos.units].map(([id, hex]) => ({ hex, side: sides[id]! })))) {
        g.beginPath();
        l.forEach((p, i) => {
          const q = at(p);
          if (i === 0) g.moveTo(q.x, q.y);
          else g.lineTo(q.x, q.y);
        });
        g.stroke();
      }
      g.setLineDash([]);
    };
    if (paper) line(from, [4, 3], "rgba(120, 30, 20, 0.6)", 1.2);
    line(t < 0.5 ? from : to, [], "#a3210f", 2);

    const r = Math.max(2, width / 260);
    const ids = new Set([...from.units.keys(), ...to.units.keys()]);
    for (const id of ids) {
      const a = from.units.get(id);
      const b = to.units.get(id);
      const p = at(hexCenter((a ?? b)!));
      const q = at(hexCenter((b ?? a)!));
      const x = p.x + (q.x - p.x) * t;
      const y = p.y + (q.y - p.y) * t;
      // Newcomers fade in, the lost fade out.
      g.globalAlpha = a && b ? 1 : a ? 1 - t : t;
      g.fillStyle = COLOUR[sides[id]!];
      g.strokeStyle = "#1b1b1b";
      g.lineWidth = 0.6;
      g.beginPath();
      g.rect(x - r, y - r * 0.75, r * 2, r * 1.5);
      g.fill();
      g.stroke();
    }
    g.globalAlpha = 1;
    // Objectives as flags in the colour of their holder; the big towns by name.
    g.font = `italic ${Math.max(9, width / 80)}px Georgia, serif`;
    g.textAlign = "center";
    g.lineWidth = 2.5;
    const named = new Set<string>();
    for (const place of mapIndex(content).places.values()) {
      const p = at(hexCenter(place.hex));
      const side = (t < 0.5 ? from : to).control.get(place.hex);
      if (side) {
        g.fillStyle = COLOUR[side];
        g.fillRect(p.x, p.y - r * 4, r * 2.6, r * 1.7);
        g.fillStyle = "#1b1b1b";
        g.fillRect(p.x - 0.5, p.y - r * 4, 1, r * 4);
      }
      if (place.majorCity && !named.has(place.name)) {
        named.add(place.name);
        const half = g.measureText(place.name).width / 2;
        const x = Math.min(width - half - 3, Math.max(half + 3, p.x));
        g.strokeStyle = "rgba(244, 234, 210, 0.9)";
        g.fillStyle = "#1b1b1b";
        g.strokeText(place.name, x, p.y - r * 4.6);
        g.fillText(place.name, x, p.y - r * 4.6);
      }
    }
  });
  return <canvas ref={ref} style={{ width, height }} />;
}
