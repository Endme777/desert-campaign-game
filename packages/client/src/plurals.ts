/** "1 unit", "3 units". */
export const count = (n: number, thing: string, many = `${thing}s`): string => `${n} ${n === 1 ? thing : many}`;

const SINGLE: Readonly<Record<string, string>> = { go: "goes", are: "is", were: "was", have: "has", carry: "carries" };

/** Settles every "(s)" in a text by the number before it: "1 supply unit(s) were lost" becomes "1 supply unit was lost". */
export function plurals(text: string): string {
  return text.replace(/(?<![\w/.,-])(\d[\d.,]*)((?: (?!\d+\b(?![/.]))[^\s:;,()]+)*? ?[^\s:;,()]+)\(s\)( (?:are|were|have|carry|go)\b)?/g, (_all, n: string, words: string, verb?: string) =>
    n === "1" ? `${n}${words}${verb ? ` ${SINGLE[verb.trim()]}` : ""}` : `${n}${words}s${verb ?? ""}`,
  );
}

/** "C", "B and C", "B, C and D". */
export const andList = (l: readonly string[]): string => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);

/** "1 L3 tankette", "2 L3 tankettes", "3 × 75/27 field gun": so many points of one kind of troops, vehicle or gun. */
export const things = (n: number, name: string): string =>
  /^\d/.test(name) ? `${n} × ${name}` : n === 1 ? `1 ${name}` : `${n} ${name}${/(gun|tank|tankette|howitzer|car|truck|mortar)$/i.test(name) ? "s" : ""}`;

/** "3 infantry points in Game-Turn 106, 5 L3 tankettes in Game-Turn 14": planned replacements, one entry for each kind and Game-Turn. */
export function plannedPoints(due: readonly { readonly label: string; readonly points: number; readonly turn: number }[]): string {
  const sums = new Map<string, { label: string; points: number; turn: number }>();
  for (const d of due) {
    const key = `${d.turn}/${d.label}`;
    sums.set(key, { label: d.label, turn: d.turn, points: d.points + (sums.get(key)?.points ?? 0) });
  }
  return [...sums.values()]
    .sort((a, b) => a.turn - b.turn)
    .map((d) => `${d.label === "Infantry" ? count(d.points, "infantry point") : things(d.points, d.label)} in Game-Turn ${d.turn}`)
    .join(", ");
}
