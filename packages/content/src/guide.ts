/*
 * The in-game rules guide: one Markdown page per rule concept in ../guide/
 * (format in guide/README.md). Only the small header is parsed here; it
 * gives the hover text for rule terms in the UI.
 */
export interface GuideEntry {
  readonly id: string;
  readonly term: string;
  readonly aliases: readonly string[];
  /** The hover text. */
  readonly short: string;
  /** Case numbers of the rules the page covers. */
  readonly rules: readonly string[];
  readonly related: readonly string[];
  /** The full page below the header. */
  readonly body: string;
}

const pages = import.meta.glob<string>("../guide/*.md", { eager: true, query: "?raw", import: "default" });

/** `[a, "b", c]` or a plain value. */
function parseValue(raw: string): string | string[] {
  const v = raw.trim();
  if (!v.startsWith("[")) return v;
  return v
    .slice(1, -1)
    .split(",")
    .map((s) => s.trim().replace(/^"(.*)"$/, "$1"))
    .filter((s) => s.length > 0);
}

function parsePage(text: string): GuideEntry | undefined {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return undefined;
  const fields: Record<string, string | string[]> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) fields[line.slice(0, i).trim()] = parseValue(line.slice(i + 1));
  }
  const str = (k: string) => (typeof fields[k] === "string" ? (fields[k] as string) : "");
  const list = (k: string) => (Array.isArray(fields[k]) ? (fields[k] as string[]) : []);
  const id = str("id");
  if (!id) return undefined;
  return { id, term: str("term") || id, aliases: list("aliases"), short: str("short"), rules: list("rules"), related: list("related"), body: m[2]!.trim() };
}

export const guide: Readonly<Record<string, GuideEntry>> = Object.fromEntries(
  Object.values(pages)
    .map(parsePage)
    .filter((e): e is GuideEntry => e !== undefined)
    .map((e) => [e.id, e]),
);

const byAlias = new Map<string, GuideEntry>();
for (const e of Object.values(guide)) {
  for (const a of e.aliases) {
    const key = a.toLowerCase();
    if (!byAlias.has(key)) byAlias.set(key, e);
  }
}

/** The guide page with this id, or else the first one that lists it as an alias. */
export function guideEntry(idOrAlias: string): GuideEntry | undefined {
  return guide[idOrAlias] ?? byAlias.get(idOrAlias.toLowerCase());
}
