/** Finding a place on the map, a hex, or one of the player's own units, by typing part of its name. */
import type { GameContent, GameState, HexId, Side } from "@desert/engine";
import { hiddenRaider, isMapHex, mapIndex } from "@desert/engine";
import { hexName } from "./describe";

export interface Found {
  readonly id: string;
  readonly label: string;
  readonly where: string;
  readonly hex: HexId;
  readonly unitId?: string;
}

/** Lower case and without accents, so that "Beda Fomm" and "beda fomm" are the same. */
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** `state` must be the player's own view. Names that begin with what was typed come first, places before units. */
export function findOnMap(content: GameContent, state: GameState, human: Side, typed: string, most = 8): Found[] {
  const q = plain(typed.trim());
  if (!q) return [];
  const { hexes, places } = mapIndex(content);
  const out: { rank: number; found: Found }[] = [];
  const rank = (...names: string[]) => {
    const all = names.map(plain);
    if (all.some((n) => n.startsWith(q))) return 0;
    if (all.some((n) => n.split(/[\s/-]+/).some((w) => w.startsWith(q)))) return 1;
    return all.some((n) => n.includes(q)) ? 2 : null;
  };
  const seen = new Set<string>();
  for (const p of places.values()) {
    // A city over several hexes is one place.
    if (seen.has(p.name)) continue;
    seen.add(p.name);
    const r = rank(p.name);
    if (r !== null) out.push({ rank: r * 2, found: { id: `p:${p.hex}`, label: p.name, where: p.hex, hex: p.hex } });
  }
  for (const u of Object.values(state.units)) {
    if (u.side !== human || hiddenRaider(u, human) || !isMapHex(u.hex)) continue;
    const r = rank(u.name, u.short);
    if (r !== null) out.push({ rank: r * 2 + 1, found: { id: `u:${u.id}`, label: u.name, where: hexName(content, u.hex), hex: u.hex, unitId: u.id } });
  }
  const hex = typed.trim().toUpperCase();
  if (hexes.has(hex)) out.push({ rank: -1, found: { id: `h:${hex}`, label: `Hex ${hex}`, where: places.get(hex)?.name ?? "", hex } });
  return out
    .sort((a, b) => a.rank - b.rank || a.found.label.localeCompare(b.found.label))
    .slice(0, most)
    .map((x) => x.found);
}
