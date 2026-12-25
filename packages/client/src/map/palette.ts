import type { Side } from "@desert/engine";

/** Terrain fills by terrain id. Ids not listed get a neutral sand. */
export const TERRAIN_COLOURS: Record<string, number> = {
  sea: 0x3d6d8f,
  clear: 0xeedcae,
  desert: 0xe6d3a3,
  gravel: 0xd8c49a,
  saltmarsh: 0xbfc8b0,
  heavyVegetation: 0x9fb37a,
  delta: 0xb9c98b,
  rough: 0xc9ae7a,
  mountain: 0xa88a62,
  escarpment: 0x9c7a4e,
  town: 0xd9c08e,
  city: 0xcdb284,
};
export const DEFAULT_TERRAIN = 0xe2d0a2;

/** Hexside features by type id, drawn along the shared edge. */
export const HEXSIDE_STYLE: Record<string, { color: number; width: number }> = {
  ridge: { color: 0x7a5a32, width: 2 },
  slope: { color: 0x8c6a3e, width: 2 },
  escarpment: { color: 0x5a3c1c, width: 3.5 },
  wadi: { color: 0x6f8a5a, width: 2 },
  minorRiver: { color: 0x3d6d8f, width: 2.5 },
  majorRiver: { color: 0x2b5677, width: 4 },
};
export const DEFAULT_HEXSIDE = { color: 0x5a3c1c, width: 2.5 };

export const SIDE_COLOURS: Record<Side, { fill: number; ink: number }> = {
  axis: { fill: 0x7d8b4a, ink: 0x1d2410 },
  commonwealth: { fill: 0xc98a4b, ink: 0x2b1708 },
};

export const LINK_COLOURS = { road: 0x5b3a1e, track: 0x8a6a45, rail: 0x2b2b2b } as const;
