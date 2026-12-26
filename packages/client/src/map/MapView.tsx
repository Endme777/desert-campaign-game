/**
 * The hex map, drawn with PixiJS. It only renders what it is given and
 * reports clicks and hovers; it never changes game state.
 *
 * Layers, from the bottom: lands around the board, ground, colour view, highlights, lines (supply
 * edge, front), counters, movement and gun fire, weather, place names.
 */
import type { ReactNode, RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { Application, Container, Graphics, Sprite, Text, Texture } from "pixi.js";
import type { GameContent, GameState, HexId, Reach, Side } from "@desert/engine";
import { hexDistance, isCombatUnit, isMapHex, mapIndex } from "@desert/engine";
import type { LogEntry } from "../session";
import { playNoise } from "../sound";
import type { Visuals } from "../visuals";
import { drawClassicLinks, drawClassicMap, drawClassicUnits } from "./classic";
import { CounterLayer, detailAt } from "./counters";
import { Effects } from "./effects";
import type { Point } from "./front";
import type { Bounds } from "./geography";
import { Geography } from "./geography";
import type { Details, DetailTile } from "./ground";
import { drawDetails, groundCanvas } from "./ground";
import { hexAt, hexCenter, hexCorners, HEX_SIZE } from "./layout";
import { drawLines, drawView, outline, trace } from "./lines";
import { Sky } from "./sky";
import type { Layer, ViewData } from "./views";

/** Moving about the map from outside it: the buttons beside it and the keyboard. */
export interface MapControl {
  /** About the middle of the map. */
  zoom(by: number): void;
  /** Slides the map until it is told otherwise; 0, 0 stops it. */
  drive(x: number, y: number): void;
  /** To the player's troops nearest the enemy. */
  front(): void;
}

export interface MapViewProps {
  content: GameContent;
  /** The player's own view of the game (viewFor), never the whole truth. */
  state: GameState;
  human: Side;
  visuals: Visuals;
  selectedUnits: ReadonlySet<string>;
  selectedHex: HexId | null;
  reach: Reach | null;
  /** Setting up: `reach` holds the hexes a piece may be put in, often whole countries, so they get a colour of their own. */
  placing: boolean;
  hoverPath: readonly HexId[] | null;
  /** Enemy hexes that can be attacked now, and those that must be. */
  targets: readonly HexId[];
  obligations: readonly HexId[];
  /** Hexes with an assault or barrage ordered. */
  ordered: readonly HexId[];
  lastMove: readonly HexId[] | null;
  /** Hexes the tutorial speaks about. */
  pointed?: readonly HexId[];
  /** The colour view switched on, if any, and the lines over the normal map. */
  view: ViewData | null;
  supplyEdge: readonly Layer[];
  front: readonly (readonly Point[])[];
  frontBefore: readonly (readonly Point[])[];
  /** Counters step back so that the figures of a view can be read. */
  dimUnits: boolean;
  log: readonly LogEntry[];
  /** Shown beside the hex under the pointer. */
  tip: ReactNode;
  tipHex: HexId | null;
  /** Change it to bring a hex into view. */
  focus: { readonly hex: HexId; readonly n: number } | null;
  control: RefObject<MapControl | null>;
  /** Nothing drifts across the map. */
  still: boolean;
  /** Which colours the sides and views have: when it changes, everything in them is drawn again. */
  safeColours: boolean;
  children?: ReactNode;
  /** `add`: Ctrl, Shift or Cmd was held, to pick several units. `touch`: a finger, which could not point at the hex first. */
  onHexClick(hex: HexId, add: boolean, touch: boolean): void;
  /** The second click of a double click on a hex; the first has gone to onHexClick. */
  onHexOpen(hex: HexId): void;
  onHexHover(hex: HexId | null): void;
}

interface Layers {
  app: Application;
  world: Container;
  around: Container;
  classic: Container;
  classicLinks: Graphics;
  desert: Container;
  view: Container;
  marks: Container;
  overlay: Graphics;
  hover: Graphics;
  lines: Graphics;
  classicUnits: Container;
  counters: CounterLayer;
  effects: Effects;
  sky: Sky;
  names: Names;
}

const CLICK_SLOP = 5; // pixels the pointer may drift and still count as a click
const MIN_SCALE = 0.1;
const MAX_SCALE = 6;
/** Pixels a second the map slides while a key is held. */
const DRIVE_SPEED = 900;

/** Zoom in steps of about a fifth: what depends on it is redrawn only when the step changes. */
const zoomStep = (scale: number) => Math.pow(2, Math.round(Math.log2(scale) * 4) / 4);

export function MapView(props: MapViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [layers, setLayers] = useState<Layers | null>(null);
  const [zoom, setZoom] = useState(1);
  const [travels, setTravels] = useState(0);
  const geographyRef = useRef<Geography | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const { content, state, human, visuals } = props;

  // Create the Pixi application once.
  useEffect(() => {
    const host = hostRef.current!;
    const app = new Application();
    let cancelled = false;
    let removeWheel = () => {};
    const ready = app.init({ resizeTo: host, background: "#1f2a33", antialias: true, autoDensity: true, resolution: window.devicePixelRatio || 1 }).then(() => {
      if (cancelled) return;
      host.appendChild(app.canvas);
      const world = new Container();
      app.stage.addChild(world);
      const layer = () => {
        const c = new Container();
        c.eventMode = "none";
        world.addChild(c);
        return c;
      };
      const around = layer();
      const classic = layer();
      const classicLinks = new Graphics();
      const desert = layer();
      const view = layer();
      const overlay = new Graphics();
      const lines = new Graphics();
      const hover = new Graphics();
      world.addChild(overlay, lines, hover);
      const classicUnits = layer();
      const counters = new CounterLayer();
      const effects = new Effects(() => setTravels((n) => n + 1), playNoise);
      const sky = new Sky();
      const names = new Names(propsRef.current.content);
      const marks = new Container();
      marks.eventMode = "none";
      world.addChild(counters.root, marks, effects.root, sky.root, names.root);
      centreOn(world, app, propsRef.current.content, propsRef.current.state, propsRef.current.human);
      const onMap = mapIndex(propsRef.current.content).hexes;
      const pan = attachPanZoom(app, world, onMap, () => (propsRef.current.visuals.geography ? (geographyRef.current?.bounds ?? null) : null), {
        resolve: (hex, x, y) => {
          const hit = counters.pick(x, y);
          if (!hit) return hex ? [hex] : [];
          // Zoomed far out the markers no longer stand on their hexes: what is clicked is what is seen.
          if (detailAt(zoomStep(world.scale.x)) === "far") return hit;
          const { reach, targets, state: now } = propsRef.current;
          if (hex && (reach?.cost.has(hex) || targets.includes(hex) || Object.values(now.units).some((u) => u.hex === hex))) return [hex];
          return hit;
        },
        click: (hex, add, touch) => propsRef.current.onHexClick(hex, add, touch),
        open: (hex) => propsRef.current.onHexOpen(hex),
        hover: (hex) => propsRef.current.onHexHover(hex),
      });
      removeWheel = pan.remove;
      const drive = { x: 0, y: 0 };
      propsRef.current.control.current = {
        zoom: (by) => pan.zoomAt(app.screen.width / 2, app.screen.height / 2, by),
        drive: (x, y) => Object.assign(drive, { x, y }),
        front: () => centreOn(world, app, propsRef.current.content, propsRef.current.state, propsRef.current.human),
      };
      let stood = "";
      let step = zoomStep(world.scale.x);
      setZoom(step);
      let tiles: Details | null = null;
      app.ticker.add((t) => {
        effects.tick(t.deltaMS);
        if (drive.x !== 0 || drive.y !== 0) {
          const far = (DRIVE_SPEED * Math.min(100, t.deltaMS)) / 1000 / Math.hypot(drive.x, drive.y);
          world.position.set(world.x - drive.x * far, world.y - drive.y * far);
        }
        const s = world.scale.x;
        sky.tick(propsRef.current.still ? 0 : t.deltaMS, { x: -world.x / s, y: -world.y / s, width: app.screen.width / s, height: app.screen.height / s });
        const stands = `${world.x} ${world.y} ${s}`;
        if (stands !== stood) pan.point();
        stood = stands;
        const now = zoomStep(world.scale.x);
        if (now !== step) setZoom((step = now));
        tiles = (desert as Container & { details?: Details }).details ?? null;
        if (tiles && desert.visible) cull(tiles.tiles, world, app);
        placeTip(tipRef.current, propsRef.current.tipHex, world, app);
      });
      setLayers({ app, world, around, classic, classicLinks, desert, view, marks, overlay, hover, lines, classicUnits, counters, effects, sky, names });
    });
    return () => {
      cancelled = true;
      removeWheel();
      propsRef.current.control.current = null;
      setLayers(null);
      void ready.then(() => app.destroy(true, { children: true }));
    };
  }, []);

  // The ground: painted the first time it is wanted.
  useEffect(() => {
    if (!layers) return;
    const { classic, classicLinks, desert } = layers;
    classic.visible = !visuals.desertMap;
    desert.visible = visuals.desertMap;
    if (visuals.desertMap && desert.children.length === 0) {
      const { canvas, x, y, unit } = groundCanvas(content);
      const ground = new Sprite(Texture.from(canvas));
      ground.position.set(x, y);
      ground.scale.set(unit);
      const details = drawDetails(content, propsRef.current.state.works);
      desert.addChild(ground, details.root);
      (desert as Container & { details?: Details }).details = details;
    }
    if (!visuals.desertMap && classic.children.length === 0) classic.addChild(drawClassicMap(content), classicLinks);
  }, [layers, content, visuals.desertMap]);

  // Roads and railroad built or destroyed since, on the map that is shown.
  useEffect(() => {
    if (!layers) return;
    if (visuals.desertMap) (layers.desert as Container & { details?: Details }).details?.setWorks(state.works);
    else drawClassicLinks(layers.classicLinks, content, state.works);
  }, [layers, content, state.works, visuals.desertMap]);

  // The lands around it, likewise. A map without known towns (the demo) has none.
  useEffect(() => {
    if (!layers) return;
    const { around } = layers;
    around.visible = visuals.geography;
    if (!visuals.geography) return;
    if (around.children.length === 0) {
      geographyRef.current = Geography.make(content);
      if (geographyRef.current) around.addChild(geographyRef.current.root);
    }
    geographyRef.current?.setZoom(zoom);
  }, [layers, content, visuals.geography, zoom]);

  useEffect(() => layers?.names.setZoom(visuals.desertMap ? zoom : null), [layers, zoom, visuals.desertMap]);

  // What just happened, shown moving. Before the counters, so that a unit on its way is not drawn at its goal first.
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (!layers) return;
    const last = props.log.length > 0 ? props.log[props.log.length - 1]!.n : 0;
    const from = seen.current ?? last;
    seen.current = last;
    if (last <= from) return;
    const fresh = props.log.filter((l) => l.n > from).map((l) => l.event);
    layers.effects.play(fresh, { content, state, human, visuals, scale: layers.world.scale.x });
  }, [layers, props.log, content, state, human, visuals]);

  const coloured = useRef(props.safeColours);
  useEffect(() => {
    if (!layers) return;
    const { counters, classicUnits, effects } = layers;
    // Counters are kept as long as they show the same, and that does not tell their colours.
    if (coloured.current !== props.safeColours) counters.clear();
    coloured.current = props.safeColours;
    const alpha = props.dimUnits ? 0.3 : 1;
    counters.root.alpha = alpha;
    classicUnits.alpha = alpha;
    counters.root.visible = visuals.counters;
    classicUnits.visible = !visuals.counters;
    if (visuals.counters) {
      counters.update({ content, state, human, selected: props.selectedUnits, reportAge: visuals.reportAge, travelling: new Set(effects.travelling.keys()), scale: zoom });
    } else {
      const standing = effects.travelling.size === 0 ? state : { ...state, units: Object.fromEntries(Object.entries(state.units).filter(([id]) => !effects.travelling.has(id))) };
      drawClassicUnits(classicUnits, content, standing, human, props.selectedUnits);
    }
  }, [layers, content, state, human, props.selectedUnits, props.dimUnits, visuals.counters, visuals.reportAge, zoom, travels, props.safeColours]);

  useEffect(() => {
    if (layers) drawView(layers.view, layers.marks, props.view, zoom);
  }, [layers, props.view, zoom, props.safeColours]);

  useEffect(() => {
    const { hexes } = mapIndex(content);
    const land = (h: HexId) => hexes.has(h) && !hexes.get(h)!.terrain.water;
    if (layers) drawLines(layers.lines, land, props.supplyEdge, props.front, props.frontBefore, zoom);
  }, [layers, content, props.supplyEdge, props.front, props.frontBefore, zoom, props.safeColours]);

  useEffect(() => layers?.sky.set(content, state.weather, visuals.weather), [layers, content, state.weather, visuals.weather]);

  const { lastMove, reach, targets, obligations, ordered, selectedHex, hoverPath } = props;
  const marks = JSON.stringify([lastMove, targets, obligations, ordered, selectedHex, props.pointed]);
  useEffect(() => {
    if (layers) drawOverlay(layers.overlay, propsRef.current);
  }, [layers, reach, marks]);
  useEffect(() => {
    if (layers) drawHover(layers.hover, hoverPath);
  }, [layers, hoverPath]);

  // Bring a place into view when asked.
  const { focus } = props;
  useEffect(() => {
    if (!layers || !focus) return;
    const { app, world } = layers;
    const s = Math.max(1.2, world.scale.x);
    const c = hexCenter(focus.hex);
    world.scale.set(s);
    world.position.set(app.screen.width / 2 - c.x * s, app.screen.height / 2 - c.y * s);
  }, [layers, focus]);

  return (
    <div className="map">
      <div className="map-canvas" ref={hostRef} />
      {props.children}
      <div className="map-tip" ref={tipRef} hidden={!props.tip}>
        {props.tip}
      </div>
    </div>
  );
}

/** Only the tiles on screen are drawn, and the small marks only when they can be made out. */
function cull(tiles: readonly DetailTile[], world: Container, app: Application) {
  const s = world.scale.x;
  const x0 = -world.x / s;
  const y0 = -world.y / s;
  const x1 = x0 + app.screen.width / s;
  const y1 = y0 + app.screen.height / s;
  const pad = HEX_SIZE * 2;
  for (const t of tiles) {
    t.root.visible = t.x - pad < x1 && t.x + t.size + pad > x0 && t.y - pad < y1 && t.y + t.size + pad > y0;
    t.fine.visible = s > 0.5;
  }
}

/** Beside the hex, on whichever side there is room. */
function placeTip(tip: HTMLDivElement | null, hex: HexId | null, world: Container, app: Application) {
  if (!tip || !hex || tip.hidden) return;
  const c = hexCenter(hex);
  const s = world.scale.x;
  const x = world.x + c.x * s;
  const y = world.y + c.y * s;
  const gap = HEX_SIZE * s + 10;
  const right = x + gap + tip.offsetWidth < app.screen.width;
  const left = right ? x + gap : Math.max(4, x - gap - tip.offsetWidth);
  const top = Math.min(Math.max(4, y - tip.offsetHeight / 2), Math.max(4, app.screen.height - tip.offsetHeight - 4));
  tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}

/** Place names, kept readable when zoomed out: the small places drop away and the big ones hold their size. */
class Names {
  readonly root = new Container();
  private readonly labels: { t: Text; major: boolean; x: number; y: number; w: number; h: number }[] = [];
  private readonly dots = new Graphics();

  constructor(content: GameContent) {
    this.root.eventMode = "none";
    this.root.addChild(this.dots);
    const seen = new Set<string>();
    for (const place of mapIndex(content).places.values()) {
      const { x, y } = hexCenter(place.hex);
      this.dots.circle(x, y - HEX_SIZE * 0.5, place.majorCity ? 3.5 : 2.5).fill(0x222222);
      if (seen.has(place.name)) continue; // one label for a city spread over several hexes
      seen.add(place.name);
      const t = new Text({
        text: place.name,
        style: { fontFamily: "Georgia, serif", fontSize: place.majorCity ? 13 : 10, fill: 0x1b1b1b, fontStyle: "italic", stroke: { color: 0xf4ead2, width: 3 } },
        resolution: 3,
      });
      t.anchor.set(0.5, 1);
      t.position.set(x, y - HEX_SIZE * 0.6);
      this.root.addChild(t);
      this.labels.push({ t, major: place.majorCity === true, x, y, w: t.width, h: t.height });
    }
    // The big towns choose their spot first.
    this.labels.sort((a, b) => Number(b.major) - Number(a.major));
  }

  /** Null: the plain look, the same at any zoom, with a dot where the drawn map has houses. */
  setZoom(zoom: number | null) {
    this.dots.visible = zoom === null;
    const scale = zoom ?? 1;
    const taken: { x: number; y: number; w: number; h: number }[] = [];
    for (const { t, major, x, y, w, h } of this.labels) {
      // Steady on screen when zoomed out; zoomed in, they grow more slowly than the map and so make room.
      const k = scale > 1 ? 1 / Math.sqrt(scale) : Math.max(1, (major ? 0.95 : 1) / scale);
      t.scale.set(k);
      t.visible = false;
      if (!major && scale <= 0.7) continue;
      // Above the hex, else below it, else not at this zoom.
      const spots = [y - HEX_SIZE * 0.6 - h * k, y + HEX_SIZE * 0.6];
      const top = spots.find((s) => !taken.some((o) => x - (w * k) / 2 < o.x + o.w && x + (w * k) / 2 > o.x && s < o.y + o.h && s + h * k > o.y));
      if (top === undefined) continue;
      t.visible = true;
      t.position.set(x, top + h * k);
      taken.push({ x: x - (w * k) / 2, y: top, w: w * k, h: h * k });
    }
  }
}

function drawOverlay(g: Graphics, p: MapViewProps) {
  g.clear();
  if (p.lastMove && p.lastMove.length > 1) {
    const pts = p.lastMove.map(hexCenter);
    g.moveTo(pts[0]!.x, pts[0]!.y);
    for (const q of pts.slice(1)) g.lineTo(q.x, q.y);
    g.stroke({ width: 3, color: 0x8a1c1c, alpha: 0.55, cap: "round", join: "round" });
  }
  if (p.reach) {
    for (const id of p.reach.cost.keys()) g.poly(hexCorners(id, 1.5)).fill(p.placing ? { color: 0x5fd06a, alpha: 0.35 } : { color: 0xffffff, alpha: 0.3 });
    // Pale on pale sand, the colour alone does not show where the reach ends.
    const edge = p.placing ? [] : outline(new Set(p.reach.cost.keys()));
    for (const line of edge) trace(g, line);
    if (edge.length > 0) g.stroke({ width: 5, color: 0xffffff, alpha: 0.7, join: "round" });
    for (const line of edge) trace(g, line);
    if (edge.length > 0) g.stroke({ width: 2.5, color: 0x1f4f8a, alpha: 0.9, join: "round" });
  }
  for (const id of p.targets) g.poly(hexCorners(id, 2)).stroke({ width: 2.5, color: 0xd0402a, alpha: 0.9 });
  for (const id of p.obligations) g.poly(hexCorners(id, 4)).stroke({ width: 2, color: 0xff9d00 });
  for (const id of p.ordered) g.poly(hexCorners(id, 1.5)).fill({ color: 0xd0402a, alpha: 0.3 });
  for (const id of p.pointed ?? []) g.poly(hexCorners(id, -3)).stroke({ width: 7, color: 0x10232e, alpha: 0.8 }).poly(hexCorners(id, -3)).stroke({ width: 4, color: 0x5fe0ff });
  if (p.selectedHex) {
    g.poly(hexCorners(p.selectedHex, 1)).fill({ color: 0xfff27a, alpha: 0.2 }).stroke({ width: 3, color: 0xffd400 });
  }
}

function drawHover(g: Graphics, path: readonly HexId[] | null) {
  g.clear();
  if (!path || path.length < 2) return;
  const pts = path.map(hexCenter);
  g.moveTo(pts[0]!.x, pts[0]!.y);
  for (const q of pts.slice(1)) g.lineTo(q.x, q.y);
  g.stroke({ width: 3.5, color: 0x1f4f8a, alpha: 0.85, cap: "round", join: "round" });
  const end = pts[pts.length - 1]!;
  g.circle(end.x, end.y, 5).fill(0x1f4f8a);
}

function centreOn(world: Container, app: Application, content: GameContent, state: GameState, human: Side) {
  // Frame the front: the player's units near the enemy, or all of them when none is, at a readable zoom.
  const units = Object.values(state.units).filter((u) => isMapHex(u.hex) && isCombatUnit(content, u) && !u.raider);
  const enemies = [...new Set(units.filter((u) => u.side !== human).map((u) => u.hex))];
  const own = [...new Set(units.filter((u) => u.side === human).map((u) => u.hex))].map((hex) => ({ hex, away: enemies.reduce((n, h) => Math.min(n, hexDistance(h, hex)), Infinity) }));
  const nearest = own.reduce((n, u) => Math.min(n, u.away), Infinity);
  const mine = own.filter((u) => u.away <= Math.max(4, nearest + 2) || enemies.length === 0).map((u) => hexCenter(u.hex));
  const pts = mine.length > 0 ? mine : [...mapIndex(content).hexes.keys()].map(hexCenter);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { x, y } of pts) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const scale = Math.max(0.4, Math.min(app.screen.width / (maxX - minX + 8 * HEX_SIZE), app.screen.height / (maxY - minY + 8 * HEX_SIZE), 2));
  world.scale.set(scale);
  world.position.set(app.screen.width / 2 - ((minX + maxX) / 2) * scale, app.screen.height / 2 - ((minY + maxY) / 2) * scale);
}

interface PointerActions {
  /** The hexes meant by a point on the map: more than one for a marker that stands for several stacks. */
  resolve(hex: HexId | null, x: number, y: number): readonly HexId[];
  click(hex: HexId, add: boolean, touch: boolean): void;
  open(hex: HexId): void;
  hover(hex: HexId | null): void;
}

const DOUBLE_CLICK_MS = 400;

/** Bring several hexes into view, close enough that every stack has a marker of its own. */
function zoomTo(world: Container, app: Application, hexes: readonly HexId[]) {
  const pts = hexes.map(hexCenter);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const s = Math.min(1.2, Math.max(0.5, Math.min(app.screen.width / (x1 - x0 + 8 * HEX_SIZE), app.screen.height / (y1 - y0 + 8 * HEX_SIZE))));
  world.scale.set(s);
  world.position.set(app.screen.width / 2 - ((x0 + x1) / 2) * s, app.screen.height / 2 - ((y0 + y1) / 2) * s);
}

/** Drag to pan, wheel or two fingers to zoom about the spot, click to pick a hex, double-click to open what stands there. */
function attachPanZoom(app: Application, world: Container, onMap: ReadonlyMap<HexId, unknown>, whole: () => Bounds | null, act: PointerActions): { zoomAt(x: number, y: number, by: number): void; /** The map has moved under the mouse. */ point(): void; remove(): void } {
  const stage = app.stage;
  stage.eventMode = "static";
  stage.hitArea = app.screen;
  let down: { x: number; y: number; wx: number; wy: number } | null = null;
  let dragged = false;
  let lastHover: HexId | null = null;
  /** Where the mouse is on the map. */
  let pointer: { x: number; y: number } | null = null;

  const worldHex = (gx: number, gy: number) => {
    const p = world.toLocal({ x: gx, y: gy });
    const hex = hexAt(p.x, p.y);
    return act.resolve(hex && onMap.has(hex) ? hex : null, p.x, p.y);
  };
  const point = () => {
    const hexes = pointer ? worldHex(pointer.x, pointer.y) : [];
    const hex = hexes.length === 1 ? hexes[0]! : null;
    if (hex === lastHover) return;
    lastHover = hex;
    act.hover(hex);
  };
  let last: { hex: HexId | null; at: number } = { hex: null, at: -Infinity };

  const zoomAt = (mx: number, my: number, by: number) => {
    const before = world.toLocal({ x: mx, y: my });
    // With the lands around the map, zooming out ends when the whole picture fits, and centres it.
    const all = whole();
    const least = all ? Math.min(app.screen.width / all.width, app.screen.height / all.height) : MIN_SCALE;
    const s = Math.min(MAX_SCALE, Math.max(least, world.scale.x * by));
    world.scale.set(s);
    if (all && s === least) world.position.set(app.screen.width / 2 - (all.x + all.width / 2) * s, app.screen.height / 2 - (all.y + all.height / 2) * s);
    else world.position.set(mx - before.x * s, my - before.y * s);
  };

  /** Fingers on the map. Two of them zoom and move it, and what they do is never a click. */
  const fingers = new Map<number, { x: number; y: number }>();
  let pinched = false;
  const pinch = (id: number, x: number, y: number) => {
    const other = [...fingers].find(([k]) => k !== id)?.[1];
    const old = fingers.get(id);
    if (!old || !other) return;
    const apart = (p: { x: number; y: number }) => Math.max(20, Math.hypot(p.x - other.x, p.y - other.y));
    world.position.set(world.x + (x - old.x) / 2, world.y + (y - old.y) / 2);
    zoomAt((x + other.x) / 2, (y + other.y) / 2, apart({ x, y }) / apart(old));
  };

  stage.on("pointerdown", (e) => {
    if (e.pointerType === "touch") {
      fingers.set(e.pointerId, { x: e.global.x, y: e.global.y });
      if (fingers.size > 1) {
        pinched = true;
        down = null;
        return;
      }
      pinched = false;
    }
    // Only the primary button (left mouse, touch, pen) pans and picks hexes.
    if (e.button !== 0) return;
    down = { x: e.global.x, y: e.global.y, wx: world.x, wy: world.y };
    dragged = false;
  });
  stage.on("globalpointermove", (e) => {
    if (fingers.has(e.pointerId)) {
      if (fingers.size === 2) pinch(e.pointerId, e.global.x, e.global.y);
      fingers.set(e.pointerId, { x: e.global.x, y: e.global.y });
      if (pinched) return;
    }
    if (down) {
      const dx = e.global.x - down.x;
      const dy = e.global.y - down.y;
      if (!dragged && Math.hypot(dx, dy) > CLICK_SLOP) dragged = true;
      if (dragged) world.position.set(down.wx + dx, down.wy + dy);
    }
    // A finger does not hover, and over a panel on top of the map the pointer is not on the map.
    const over = e.pointerType !== "touch" && (dragged || (e.nativeEvent as Event).target === app.canvas);
    pointer = over ? { x: e.global.x, y: e.global.y } : null;
    point();
  });
  const lift = (e: { pointerId: number }) => fingers.delete(e.pointerId);
  const up = (e: { pointerId: number; pointerType: string; global: { x: number; y: number }; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; nativeEvent: unknown }) => {
    lift(e);
    if (down && !dragged) {
      const hexes = worldHex(e.global.x, e.global.y);
      const add = e.ctrlKey || e.metaKey || e.shiftKey;
      // When the button was pressed, not when a busy page got round to it.
      const now = (e.nativeEvent as Event).timeStamp;
      const quick = now - last.at < DOUBLE_CLICK_MS;
      if (hexes.length > 1) {
        zoomTo(world, app, hexes);
        // The second click of a double click would land on whatever has moved under the pointer.
        last = { hex: null, at: now };
      } else if (hexes.length === 1 && !(quick && last.hex === null)) {
        const hex = hexes[0]!;
        if (quick && !add && last.hex === hex) {
          last = { hex: null, at: -Infinity };
          act.open(hex);
        } else {
          last = { hex: add ? null : hex, at: add ? -Infinity : now };
          act.click(hex, add, e.pointerType === "touch");
        }
      }
    }
    down = null;
  };
  stage.on("pointerup", up);
  const lost = (e: { pointerId: number }) => {
    lift(e);
    down = null;
  };
  stage.on("pointerupoutside", lost);
  stage.on("pointercancel", lost);

  const canvas = app.canvas;
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015));
  };
  // Leaving the map clears the hover, so panels fall back to the clicked hex.
  const leave = () => {
    pointer = null;
    point();
  };
  canvas.addEventListener("wheel", wheel, { passive: false });
  canvas.addEventListener("pointerleave", leave);
  // No browser menu on right click over the map.
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  return {
    zoomAt,
    point,
    remove: () => {
      canvas.removeEventListener("wheel", wheel);
      canvas.removeEventListener("pointerleave", leave);
    },
  };
}
