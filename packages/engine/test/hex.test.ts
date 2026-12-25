import { describe, expect, it } from "vitest";
import { canonicalHexId, formatHexId, hexDistance, hexLine, neighbourIds, parseHexId } from "../src/index.js";

describe("hex ids", () => {
  it("round-trips printed ids", () => {
    for (const id of ["C4022", "C4808", "A0101", "E3612", "D3713"]) {
      expect(formatHexId(parseHexId(id))).toBe(id);
    }
  });

  it("treats column 34 of a section as column 01 of the next", () => {
    expect(parseHexId("C4034")).toEqual(parseHexId("D4001"));
    expect(canonicalHexId("C4034")).toBe("D4001");
  });

  it("puts the same hex number on adjacent sections 33 hexes apart", () => {
    expect(hexDistance("C4102", "D4102")).toBe(33);
  });

  it("rejects malformed ids", () => {
    expect(() => parseHexId("F1234")).toThrow();
    expect(() => parseHexId("C421")).toThrow();
  });
});

describe("hex geometry", () => {
  it("uses pointy-top rows with odd rows shifted west", () => {
    const n = neighbourIds("C2025");
    expect(new Set(n)).toEqual(new Set(["C2024", "C2026", "C2125", "C2126", "C1925", "C1926"]));
    const odd = neighbourIds("C2125");
    expect(new Set(odd)).toEqual(new Set(["C2124", "C2126", "C2224", "C2225", "C2024", "C2025"]));
  });

  it("has six neighbours, each at distance 1", () => {
    const n = neighbourIds("C4022");
    expect(n).toHaveLength(6);
    expect(new Set(n).size).toBe(6);
    for (const id of n) expect(hexDistance("C4022", id)).toBe(1);
  });

  it("is symmetric", () => {
    for (const id of neighbourIds("C2217")) expect(neighbourIds(id)).toContain("C2217");
  });

  it("draws contiguous lines", () => {
    const line = hexLine("C4808", "C4130");
    expect(line[0]).toBe("C4808");
    expect(line[line.length - 1]).toBe("C4130");
    expect(line).toHaveLength(hexDistance("C4808", "C4130") + 1);
    for (let i = 1; i < line.length; i++) expect(hexDistance(line[i - 1]!, line[i]!)).toBe(1);
  });
});
