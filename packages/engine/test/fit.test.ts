import { describe, expect, it } from "vitest";
import type { OrgPlace, UnitSize } from "../src/index.js";
import { fit } from "../src/organization.js";

interface U {
  id: string;
  name: string;
  category: string;
  size: UnitSize;
  inside: boolean;
}

const ORDER: Record<UnitSize, number> = { company: 0, battalion: 1, hq: 2, brigade: 3, superBrigade: 4, division: 5 };

/** Every combination in turn, without any shortcut but giving up when no better result is possible. */
function plain(places: readonly OrgPlace[], units: readonly U[]): Set<string> {
  const room = places.map((p) => p.upTo ?? 1);
  let best = new Set<string>();
  const chosen: string[] = [];
  const go = (i: number) => {
    if (chosen.length + (units.length - i) <= best.size) return;
    if (i === units.length) {
      best = new Set(chosen);
      return;
    }
    const u = units[i]!;
    places.forEach((p, k) => {
      const need = p.upTo && ORDER[u.size] <= ORDER[p.small ?? "company"] ? 1 : (p.upTo ?? 1);
      if (room[k]! < need || !p.of.includes(u.category) || (p.sizes && !p.sizes.includes(u.size))) return;
      room[k]! -= need;
      chosen.push(u.id);
      go(i + 1);
      chosen.pop();
      room[k]! += need;
    });
    go(i + 1);
  };
  go(0);
  return best;
}

describe("units and places on the organization chart (19.3)", () => {
  it("picks the same units as trying every combination", () => {
    let seed = 7;
    const roll = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % 65536 % n;
    const kinds = ["infantry", "tank", "artillery", "antitank"];
    const sizes: UnitSize[] = ["company", "battalion", "brigade"];
    for (let round = 0; round < 600; round++) {
      const places: OrgPlace[] = Array.from({ length: 1 + roll(5) }, () => ({
        of: kinds.filter(() => roll(2) === 0),
        ...(roll(3) === 0 ? { sizes: sizes.filter(() => roll(3) > 0) } : {}),
        ...(roll(3) === 0 ? { upTo: 2 + roll(2) } : {}),
        ...(roll(4) === 0 ? { small: "battalion" as const } : {}),
      }));
      const units: U[] = Array.from({ length: roll(8) }, (_, i) => ({ id: `u${i}`, name: `u${i}`, category: kinds[roll(4)]!, size: sizes[roll(3)]!, inside: true }));
      expect([...fit(places, units)]).toEqual([...plain(places, units)]);
    }
  });

  it("is quick for a large formation with more units than places", () => {
    const places: OrgPlace[] = Array.from({ length: 12 }, (_, i) => ({ of: i < 9 ? ["infantry"] : ["infantry", "tank"], ...(i % 3 === 0 ? { upTo: 3 } : {}) }));
    const units: U[] = Array.from({ length: 26 }, (_, i) => ({ id: `u${i}`, name: "", category: i % 7 === 6 ? "tank" : "infantry", size: "battalion", inside: true }));
    const from = Date.now();
    expect(fit(places, units).size).toBe(12);
    expect(Date.now() - from).toBeLessThan(1000);
  });
});
