/** "1 unit", "3 units". */
export const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? "" : "s"}`;

const SINGLE: Readonly<Record<string, string>> = { go: "goes", are: "is", were: "was", have: "has", carry: "carries" };

/** Settles every "(s)" in a text by the number before it: "1 supply unit(s) were lost" becomes "1 supply unit was lost". */
export function plurals(text: string): string {
  return text.replace(/(?<![\w/.,-])(\d[\d.,]*)((?: (?!\d+\b(?![/.]))[^\s:;,()]+)*? ?[^\s:;,()]+)\(s\)( (?:are|were|have|carry|go)\b)?/g, (_all, n: string, words: string, verb?: string) =>
    n === "1" ? `${n}${words}${verb ? ` ${SINGLE[verb.trim()]}` : ""}` : `${n}${words}s${verb ?? ""}`,
  );
}

/** "1 L3 tankette", "2 L3 tankettes", "3 × 75/27 field gun": so many points of one kind of troops, vehicle or gun. */
export const things = (n: number, name: string): string =>
  n === 1 ? `1 ${name}` : /^\d/.test(name) ? `${n} × ${name}` : `${n} ${name}${/(gun|tank|tankette|howitzer|car|truck|mortar)$/i.test(name) ? "s" : ""}`;
