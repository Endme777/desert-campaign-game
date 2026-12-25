/**
 * Sound effects, wind and rain, and music. The recordings are CC0 pieces from
 * OpenGameArt (see audio/CREDITS.md); rifle fire is made here from noise.
 *
 * The effects are built into the page itself. The music is optional: a build
 * made without the music files simply plays none.
 */
import type { WeatherKind } from "@desert/engine";
import type { Noise } from "./map/effects";
import bomb from "./audio/bomb.webm?inline";
import engine from "./audio/engine.webm?inline";
import gun from "./audio/gun.webm?inline";
import gunFar from "./audio/gun-far.webm?inline";
import plane from "./audio/plane.webm?inline";
import rain from "./audio/rain.webm?inline";
import wind from "./audio/wind.webm?inline";

const MUSIC = Object.entries(import.meta.glob<string>("./audio/music-*.webm", { query: "?url", import: "default", eager: true }))
  // The quiet pieces first, the march last.
  .sort(([a], [b]) => Number(a.includes("march")) - Number(b.includes("march")))
  .map(([, url]) => url);
export const HAS_MUSIC = MUSIC.length > 0;

export interface SoundSettings {
  readonly effects: boolean;
  /** 0 to 1. */
  readonly effectsVolume: number;
  readonly music: boolean;
  readonly musicVolume: number;
}

const FILES = { bomb, engine, gun, gunFar, plane, rain, wind } as const;
type Clip = keyof typeof FILES;

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let hiss: AudioBuffer | null = null;
let on = false;
let weather: { readonly kind: WeatherKind; stop(): void } | null = null;
const clips = new Map<Clip, Promise<AudioBuffer>>();
const last = new Map<Noise, number>();

function audio(): { ctx: AudioContext; out: GainNode } {
  if (!ctx || !out) {
    ctx = new AudioContext();
    out = ctx.createGain();
    out.connect(ctx.destination);
  }
  // Browsers keep sound off until the player has clicked somewhere.
  if (ctx.state === "suspended") void ctx.resume();
  return { ctx, out };
}

/** The bytes of a data address, read without a request so that it also works from a file on disk. */
function bytes(dataUrl: string): ArrayBuffer {
  const raw = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const buf = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) buf[i] = raw.charCodeAt(i);
  return buf.buffer;
}

function clip(name: Clip): Promise<AudioBuffer> {
  let c = clips.get(name);
  if (!c) clips.set(name, (c = audio().ctx.decodeAudioData(bytes(FILES[name]))));
  return c;
}

/** A buffer that repeats without a seam: its last seconds are blended into its first. */
function seamless(b: AudioBuffer, blend: number): AudioBuffer {
  const a = audio();
  const skip = Math.floor(0.08 * b.sampleRate); // silence some browsers leave at the start
  const src = b.getChannelData(0).subarray(skip, b.length - skip);
  const f = Math.floor(blend * b.sampleRate);
  const n = src.length - f;
  const res = a.ctx.createBuffer(1, n, b.sampleRate);
  const d = res.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = i < f ? src[i]! * Math.sqrt(i / f) + src[n + i]! * Math.sqrt(1 - i / f) : src[i]!;
  return res;
}

function play(name: Clip, volume: number, rate = 1, length?: number) {
  void clip(name).then((b) => {
    if (!on) return;
    const a = audio();
    const t = a.ctx.currentTime;
    const src = a.ctx.createBufferSource();
    src.buffer = b;
    src.playbackRate.value = rate;
    const g = a.ctx.createGain();
    src.connect(g).connect(a.out);
    if (length === undefined) g.gain.value = volume;
    else {
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(volume, t + length * 0.4);
      g.gain.linearRampToValueAtTime(0, t + length);
    }
    src.start(t);
    if (length !== undefined) src.stop(t + length + 0.05);
  }, ignore);
}

/** A burst of rifle fire, made from noise. */
function rifles() {
  const a = audio();
  if (!hiss) {
    hiss = a.ctx.createBuffer(1, a.ctx.sampleRate, a.ctx.sampleRate);
    const d = hiss.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  for (let i = 0; i < 6; i++) {
    const t = a.ctx.currentTime + i * 0.08 + Math.random() * 0.05;
    const src = a.ctx.createBufferSource();
    src.buffer = hiss;
    const f = a.ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(1700, t);
    f.frequency.exponentialRampToValueAtTime(500, t + 0.12);
    const g = a.ctx.createGain();
    g.gain.setValueAtTime(0.35, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    src.connect(f).connect(g).connect(a.out);
    src.start(t, Math.random() * 0.8, 0.15);
  }
}

const ignore = () => {};
const GAP: Record<Noise, number> = { gun: 110, bomb: 110, rifles: 160, engine: 700, plane: 900 };

export function playNoise(n: Noise) {
  if (!on) return;
  const now = performance.now();
  if (now - (last.get(n) ?? -1e9) < GAP[n]) return;
  last.set(n, now);
  // Never twice quite the same.
  const vary = 0.88 + Math.random() * 0.24;
  switch (n) {
    case "gun":
      return play(Math.random() < 0.5 ? "gun" : "gunFar", 0.6, vary);
    case "bomb":
      return play("bomb", 0.7, vary);
    case "rifles":
      return rifles();
    case "engine":
      // A car engine played low and slow makes a lorry.
      return play("engine", 0.13, 0.62 * vary, 1.3);
    case "plane":
      return play("plane", 0.16, 0.7 * vary, 3);
  }
}

function setWeather(kind: WeatherKind | null) {
  if ((weather?.kind ?? null) === kind) return;
  weather?.stop();
  weather = null;
  if (!kind) return;
  const a = audio();
  const g = a.ctx.createGain();
  g.gain.value = 0;
  g.connect(a.out);
  let src: AudioBufferSourceNode | null = null;
  let over = false;
  const level = { normal: 0.1, hot: 0.05, sandstorm: 0.75, rainstorm: 0.6 }[kind];
  void clip(kind === "rainstorm" ? "rain" : "wind").then((b) => {
    if (over) return;
    src = a.ctx.createBufferSource();
    src.buffer = seamless(b, 2.5);
    src.loop = true;
    src.playbackRate.value = kind === "sandstorm" ? 1.25 : 1;
    src.connect(g);
    src.start();
    g.gain.linearRampToValueAtTime(level, a.ctx.currentTime + 2.5);
  }, ignore);
  weather = {
    kind,
    stop() {
      over = true;
      g.gain.cancelScheduledValues(a.ctx.currentTime);
      g.gain.setTargetAtTime(0, a.ctx.currentTime, 0.5);
      src?.stop(a.ctx.currentTime + 3);
    },
  };
}

/** One piece after another, with a pause between them so that the desert is quiet for a while. */
const player = {
  el: null as HTMLAudioElement | null,
  next: 0,
  timer: 0,
  set(volume: number | null) {
    if (volume === null || !HAS_MUSIC) {
      window.clearTimeout(this.timer);
      this.timer = 0;
      this.el?.pause();
      return;
    }
    if (!this.el) {
      this.el = new Audio();
      this.el.addEventListener("ended", () => {
        this.next = (this.next + 1) % MUSIC.length;
        this.el!.removeAttribute("src");
        this.timer = window.setTimeout(() => {
          this.timer = 0;
          this.start();
        }, 25000);
      });
    }
    this.el.volume = volume;
    if (this.el.paused && this.timer === 0) this.start();
  },
  start() {
    const el = this.el!;
    if (!el.getAttribute("src")) el.src = MUSIC[this.next]!;
    // Refused until the first click, or when a file is missing: then there is no music, and nothing else changes.
    el.play().catch(ignore);
  },
};

/** Bring sound in line with the player's settings; `kind` null: no game is running, so no weather is heard. */
export function setSound(s: SoundSettings, kind: WeatherKind | null) {
  on = s.effects && s.effectsVolume > 0;
  if (on) audio().out.gain.value = s.effectsVolume;
  else if (out) out.gain.value = 0;
  setWeather(on ? kind : null);
  player.set(s.music && s.musicVolume > 0 ? s.musicVolume : null);
}
