/** The map and counters as they looked before the visual options: used when those are switched off. */
import { Container, Graphics, Text } from "pixi.js";
import type { GameContent, GameState, HexId, IntelReport, Side, SupplyUnit, Unit, Works } from "@desert/engine";
import { combatToe, reportOf, canonicalHexId, hiddenRaider, isMapHex, isMotorized, mapIndex, neighbourIds } from "@desert/engine";
import { hexCenter, hexCorners, HEX_SIZE, sharedEdge } from "./layout";
import { brokenRail, wellMarks } from "./ground";
import { waysAt } from "./ways";
import { DEFAULT_HEXSIDE, DEFAULT_TERRAIN, HEXSIDE_STYLE, LINK_COLOURS, SIDE_COLOURS, TERRAIN_COLOURS } from "./palette";

export function drawClassicMap(content: GameContent): Container {
  const c = new Container();
  c.eventMode = "none";
  const idx = mapIndex(content);
  const g = new Graphics();
  for (const hex of idx.hexes.values()) {
    g.poly(hexCorners(hex.id)).fill({ color: TERRAIN_COLOURS[hex.terrain.id] ?? DEFAULT_TERRAIN });
  }
  for (const hex of idx.hexes.values()) {
    if (hex.terrain.water) continue;
    g.poly(hexCorners(hex.id)).stroke({ width: 0.6, color: 0x000000, alpha: 0.15 });
  }
  c.addChild(g);

  // Hexside features along the shared edge.
  const sides = new Graphics();
  const byStyle = new Map<string, [HexId, HexId][]>();
  for (const [a, b, type] of content.map.hexsides) {
    const list = byStyle.get(type) ?? [];
    list.push([canonicalHexId(a), canonicalHexId(b)]);
    byStyle.set(type, list);
  }
  for (const [type, list] of byStyle) {
    const style = HEXSIDE_STYLE[type] ?? DEFAULT_HEXSIDE;
    for (const [a, b] of list) {
      const [p, q] = sharedEdge(a, b);
      sides.moveTo(p.x, p.y).lineTo(q.x, q.y);
    }
    sides.stroke({ width: style.width, color: style.color, alpha: 0.9, cap: "round" });
  }
  c.addChild(sides);

  return c;
}

/** Roads, tracks and railroad as they are now, and the wells on top of them. */
export function drawClassicLinks(links: Graphics, content: GameContent, works: Works | undefined) {
  links.clear();
  const segs = (list: readonly (readonly [HexId, HexId])[]) => {
    for (const [a, b] of list) {
      const p = hexCenter(canonicalHexId(a));
      const q = hexCenter(canonicalHexId(b));
      links.moveTo(p.x, p.y).lineTo(q.x, q.y);
    }
  };
  segs(content.map.tracks);
  links.stroke({ width: 1.6, color: LINK_COLOURS.track, alpha: 0.9, cap: "round" });
  segs(content.map.roads);
  links.stroke({ width: 3, color: LINK_COLOURS.road, alpha: 0.95, cap: "round" });
  segs(content.map.railroads);
  links.stroke({ width: 1.5, color: LINK_COLOURS.rail, alpha: 0.9 });
  // Built since: each hex shows its own half of the way.
  for (const [hexes, kind, width] of [[works?.roads, "road", 3], [works?.rails, "rail", 1.5]] as const) {
    const near = new Set((hexes ?? []).flatMap((h) => [h, ...neighbourIds(h)]));
    if (near.size === 0) continue;
    for (const id of near) {
      const c = hexCenter(id);
      for (const n of waysAt(content, works, id)[kind]) {
        const o = hexCenter(n);
        links.moveTo(c.x, c.y).lineTo((c.x + o.x) / 2, (c.y + o.y) / 2);
      }
    }
    links.stroke({ width, color: LINK_COLOURS[kind], alpha: 0.95, cap: "round" });
  }
  // The line under it stays: the cross alone marks destroyed track here.
  for (const id of works?.railsCut ?? []) if (waysAt(content, works, id).cut) brokenRail(links, id, []);
  for (const id of mapIndex(content).hexes.keys()) wellMarks(links, content, id);
}

/** The order of a pile of counters, the topmost last: the selected unit, else the strongest of the player's own. The enemy's order tells nothing. */
export const stackOrder = (content: GameContent, selected: ReadonlySet<string>, human: Side) => (a: Unit, b: Unit): number =>
  Number(selected.has(a.id)) - Number(selected.has(b.id)) || (a.side === human && b.side === human ? combatToe(content, a) - combatToe(content, b) : 0);

export function drawClassicUnits(layer: Container, content: GameContent, state: GameState, human: Side, selected: ReadonlySet<string>) {
  for (const child of layer.removeChildren()) child.destroy({ children: true });
  const byHex = new Map<HexId, Unit[]>();
  for (const u of Object.values(state.units)) {
    if (hiddenRaider(u, human)) continue;
    const list = byHex.get(u.hex) ?? [];
    list.push(u);
    byHex.set(u.hex, list);
  }
  for (const [hex, units] of byHex) {
    const { x, y } = hexCenter(hex);
    // The selected unit on top of its stack, at most three counters drawn.
    units.sort(stackOrder(content, selected, human));
    const shown = units.slice(-3);
    shown.forEach((u, i) => {
      const counter = drawCounter(content, u, selected.has(u.id), u.side === human, reportOf(state, human, u));
      counter.position.set(x + i * 3, y - i * 3);
      layer.addChild(counter);
    });
    if (units.length > 1) {
      const badge = new Text({ text: String(units.length), style: { fontFamily: "Arial", fontSize: 9, fill: 0xffffff, fontWeight: "bold" }, resolution: 4 });
      const top = shown.length - 1;
      const bg = new Graphics().circle(x + top * 3 + COUNTER / 2, y - top * 3 - COUNTER / 2, 6).fill(0x222222);
      badge.anchor.set(0.5);
      badge.position.set(x + top * 3 + COUNTER / 2, y - top * 3 - COUNTER / 2);
      layer.addChild(bg, badge);
    }
  }
  // Supply units: small crates at the lower right of the hex.
  const crates = new Map<HexId, SupplyUnit[]>();
  for (const s of Object.values(state.supply)) {
    const list = crates.get(s.hex) ?? [];
    list.push(s);
    crates.set(s.hex, list);
  }
  for (const [hex, list] of crates) {
    const { x, y } = hexCenter(hex);
    const side = list[0]!.side;
    const { fill, ink } = SIDE_COLOURS[side];
    const g = new Graphics().rect(x + 4, y + 5, 11, 8).fill(fill).stroke({ width: 1, color: ink });
    const t = new Text({ text: `S${list.length > 1 ? list.length : ""}`, style: { fontFamily: "Arial", fontSize: 6, fill: ink, fontWeight: "bold" }, resolution: 4 });
    t.anchor.set(0.5);
    t.position.set(x + 9.5, y + 9);
    layer.addChild(g, t);
  }
  // Logistics Game: supply dumps (D) where supply units would be, truck convoys (T) at the upper right.
  const badge = (hex: HexId, side: Side, label: string, dy: number) => {
    const { x, y } = hexCenter(hex);
    const { fill, ink } = SIDE_COLOURS[side];
    const g = new Graphics().rect(x + 4, y + dy, 11, 8).fill(fill).stroke({ width: 1, color: ink });
    const t = new Text({ text: label, style: { fontFamily: "Arial", fontSize: 6, fill: ink, fontWeight: "bold" }, resolution: 4 });
    t.anchor.set(0.5);
    t.position.set(x + 9.5, y + dy + 4);
    layer.addChild(g, t);
  };
  const dumpHexes = new Map<HexId, Side>();
  for (const x of state.logistics?.dumps ?? []) if (!dumpHexes.has(x.hex)) dumpHexes.set(x.hex, x.side);
  for (const [hex, side] of dumpHexes) badge(hex, side, "D", 5);
  const convoyHexes = new Map<HexId, { side: Side; n: number }>();
  for (const c of state.logistics?.convoys ?? []) convoyHexes.set(c.hex, { side: c.side, n: (convoyHexes.get(c.hex)?.n ?? 0) + 1 });
  for (const [hex, c] of convoyHexes) badge(hex, c.side, `T${c.n > 1 ? c.n : ""}`, -13);
  // Air Game: squadron bases (an aeroplane mark, "A") at the upper left.
  const bases = new Map<HexId, Side>();
  for (const s of state.air?.squadrons ?? []) if (!bases.has(s.hex) && isMapHex(s.hex)) bases.set(s.hex, s.side);
  for (const [hex, side] of bases) {
    const { x, y } = hexCenter(hex);
    const { fill, ink } = SIDE_COLOURS[side];
    const g = new Graphics().rect(x - 15, y - 13, 9, 8).fill(fill).stroke({ width: 1, color: ink });
    const t = new Text({ text: "A", style: { fontFamily: "Arial", fontSize: 6, fill: ink, fontWeight: "bold" }, resolution: 4 });
    t.anchor.set(0.5);
    t.position.set(x - 10.5, y - 9);
    layer.addChild(g, t);
  }
  // Wrecks (an X) and replacement points (R) at the lower left, in the colours of whoever holds them.
  const markers = new Map<HexId, { side: Side; label: string }>();
  for (const w of state.brokenDown) if (!markers.has(w.hex)) markers.set(w.hex, { side: w.side, label: "X" });
  for (const r of state.replacements) if (!markers.has(r.hex)) markers.set(r.hex, { side: r.side, label: "R" });
  for (const m of state.minefields) if (!markers.has(m.hex)) markers.set(m.hex, { side: m.side, label: "M" });
  for (const p of state.prisoners) if (!markers.has(p.hex)) markers.set(p.hex, { side: p.captor ?? p.side, label: "P" });
  for (const s of state.ships) if (s.at !== "port" && s.at !== "malta" && !markers.has(s.at)) markers.set(s.at, { side: "commonwealth", label: "S" });
  for (const [hex, m] of markers) {
    const { x, y } = hexCenter(hex);
    const { fill, ink } = SIDE_COLOURS[m.side];
    const g = new Graphics().rect(x - 15, y + 5, 9, 8).fill(fill).stroke({ width: 1, color: ink });
    const t = new Text({ text: m.label, style: { fontFamily: "Arial", fontSize: 6, fill: ink, fontWeight: "bold" }, resolution: 4 });
    t.anchor.set(0.5);
    t.position.set(x - 10.5, y + 9);
    layer.addChild(g, t);
  }
}

export const COUNTER = HEX_SIZE * 1.1;

/** The kind of sub-unit with the most TOE decides the symbol. */
export function mainKind(content: GameContent, unit: Unit): string {
  const toe = new Map<string, number>();
  for (const e of unit.elements) {
    const k = content.elementTypes[e.type]?.kind ?? "infantry";
    toe.set(k, (toe.get(k) ?? 0) + e.toe);
  }
  let best = "hq";
  let n = -1;
  for (const [k, v] of toe) if (k !== "hq" && v > n) [best, n] = [k, v];
  return n <= 0 ? "hq" : best;
}

/** Enemy counters show their designation; their type only once a patrol has reported it (3.6, 16.51). */
function drawCounter(content: GameContent, unit: Unit, selected: boolean, mine: boolean, known?: IntelReport): Container {
  const c = new Container();
  const { fill, ink } = SIDE_COLOURS[unit.side];
  const h = COUNTER / 2;
  const g = new Graphics();
  g.roundRect(-h, -h, COUNTER, COUNTER, 2).fill(fill).stroke({ width: selected ? 2.5 : 1, color: selected ? 0xfff27a : ink });
  // Unit symbol, in the conventional military style (our own drawing).
  const sw = COUNTER * 0.62;
  const sh = COUNTER * 0.36;
  const sx = -sw / 2;
  const sy = -h + 2.5;
  g.rect(sx, sy, sw, sh).stroke({ width: 1, color: ink });
  const kind = mine ? mainKind(content, unit) : (known?.kind ?? "unknown");
  if (kind === "unknown") {
    const q = new Text({ text: "?", style: { fontFamily: "Arial", fontSize: 6, fill: ink, fontWeight: "bold" }, resolution: 6 });
    q.anchor.set(0.5);
    q.position.set(0, sy + sh / 2);
    c.addChild(q);
  } else if (kind === "infantry" || kind === "machinegun" || kind === "engineer") {
    g.moveTo(sx, sy).lineTo(sx + sw, sy + sh).moveTo(sx + sw, sy).lineTo(sx, sy + sh).stroke({ width: 1, color: ink });
  } else if (kind === "tank") {
    g.roundRect(sx + 2.5, sy + 2, sw - 5, sh - 4, (sh - 4) / 2).stroke({ width: 1, color: ink });
  } else if (kind === "recce") {
    g.moveTo(sx, sy + sh).lineTo(sx + sw, sy).stroke({ width: 1, color: ink });
  } else if (kind === "gun" || kind === "antiaircraft") {
    g.circle(0, sy + sh / 2, 1.8).fill(ink);
  } else if (kind === "antitank") {
    g.moveTo(sx, sy + sh).lineTo(0, sy).lineTo(sx + sw, sy + sh).stroke({ width: 1, color: ink });
  } else {
    g.moveTo(sx + 2, sy + sh - 2).lineTo(sx + 2, sy + 2).lineTo(sx + sw - 2, sy + 2).stroke({ width: 1, color: ink });
  }
  if (mine ? isMotorized(content, unit) : known?.motorized) g.circle(sx + 3, sy + sh + 2, 1.1).circle(sx + sw - 3, sy + sh + 2, 1.1).fill(ink);
  if (mine && (unit.pinned || unit.outOfAmmo || unit.frozen)) g.circle(h - 3, -h + 3, 2).fill(0xc0281c);
  c.addChild(g);
  const label = new Text({
    text: unit.short.slice(0, 10),
    style: { fontFamily: "Arial, sans-serif", fontSize: 5.5, fill: ink, fontWeight: "bold" },
    resolution: 6,
  });
  label.anchor.set(0.5, 1);
  label.position.set(0, h - 1);
  c.addChild(label);
  return c;
}
