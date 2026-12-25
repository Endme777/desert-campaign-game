/*
 * Keeps material of the tabletop game that inspired this one out of the repository.
 *
 *   node tools/guard.mjs             looks at every tracked file
 *   node tools/guard.mjs --staged    looks at what is about to be committed (the pre-commit hook)
 *   node tools/guard.mjs --message <file>    looks at a commit message (the commit-msg hook)
 *
 * Everywhere it looks for names and kinds of files that have no place here. On a computer that has the original's data
 * and rules text, it also compares with them: ids and make-up of units, its table of formations, its schedules of arrivals, the terrain of its map, and eight words in a row
 * from its rules. Those are read from a folder outside this repository and are never copied here:
 *
 *   git config desert.private <folder with packages/content/data and "Campaign Rules">
 *   git config --add desert.word <another word that should stay out>
 *
 * It finds copies. It cannot tell whether something was redrawn too closely: that still needs an eye.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const git = (...a) => execFileSync("git", a, { maxBuffer: 1 << 28 });
const config = (key) => {
  try {
    return git("config", "--get-all", key).toString().split("\n").map((x) => x.trim()).filter(Boolean);
  } catch {
    return [];
  }
};
const staged = process.argv.includes("--staged");
const message = process.argv.includes("--message") ? process.argv[process.argv.indexOf("--message") + 1] : null;
const home = config("desert.private")[0];
const problems = [];
const report = (where, what) => problems.push(`${where}: ${what}`);

const FORBIDDEN = [/campaign for north africa/i, /\bSPI\b/, /decision games/i, /\bvassal\b/i, /board ?game/i, /rulebook/i, /\b1979\b/, /1,500 hour/i, /[A-Z]:\\Users/i, ...config("desert.word").map((w) => new RegExp(`\\b${w.replace(/[^\w ]/g, "\\$&")}\\b`, "i"))];
/** This file has to name what it looks for. */
const SELF = "tools/guard.mjs";
const lines = (name, text) => text.split("\n").forEach((line, i) => FORBIDDEN.some((f) => f.test(line)) && report(`${name}:${i + 1}`, line.trim().slice(0, 140)));

if (message) {
  lines("commit message", readFileSync(message, "utf8").split("\n").filter((l) => !l.startsWith("#") && !/^Co-Authored-By:/i.test(l)).join("\n"));
  finish("the commit message");
}

// ------------------------------------------------------------------ the original, if this computer has it
const ids = new Set();
const parts = new Set();
const traced = { hexes: {}, sides: new Set() };
const chart = new Set();
const plans = new Set();
const book = new Set();
const words = (t) => t.toLowerCase().match(/[a-z0-9']+/g) ?? [];
const sideKey = (h) => `${[h[0], h[1]].sort().join()}${h[2]}`;
const partsOf = (u) => (u.elements?.length >= 4 && new Set(u.elements.map((e) => e.toe)).size > 2 ? `${u.elements.map((e) => e.toe).join(",")}|${Object.values(u.trucks ?? {}).join(",")}` : "");
const unitsOf = (d) => [...(d.scenario?.units ?? []), ...(d.scenario?.reinforcements ?? []).map((r) => r.unit)];
/** The entries of a table of formations, without the names of the formations in it. */
const formations = (d) =>
  Object.values(d.rules?.organization?.chart ?? {}).flat().filter((e) => e.places?.length > 2)
    .map((e) => JSON.stringify([e.places.map((p) => [p.of.map((x) => (/[.-]/.test(x) ? "*" : x)), p.sizes ?? []]), e.fromTurn ?? 0, e.toTurn ?? 0]));
/** What arrives when: replacements by their total and pace, pilots by their table. */
const schedules = (d) => [
  ...((d.production ?? d.rules?.production)?.items ?? []).filter((i) => i.total > 20).map((i) => `${i.side} ${i.total} ${JSON.stringify((i.bands ?? []).slice(0, 1))}`),
  ...(d.pilotArrivals ?? d.scenario?.air?.pilotArrivals ?? []).map((x) => JSON.stringify(x.table)),
];
if (home) {
  const data = join(home, "packages/content/data");
  const text = join(home, "Campaign Rules");
  if (!existsSync(data) || !existsSync(text)) throw new Error(`desert.private names ${home}, but the original's data or rules text is not there`);
  for (const f of readdirSync(data).filter((x) => x.endsWith(".json"))) {
    const d = JSON.parse(readFileSync(join(data, f), "utf8"));
    if (d.hexes) {
      Object.assign(traced.hexes, d.hexes);
      for (const h of d.hexsides) traced.sides.add(sideKey(h));
    }
    for (const f of formations(d)) chart.add(f);
    for (const f of schedules(d)) plans.add(f);
    for (const id of Object.keys(d.elementTypes ?? {})) if (/[./-]/.test(id)) ids.add(id);
    for (const u of unitsOf(d)) {
      if (u.id.length > 5 && u.id.includes("-")) ids.add(u.id);
      if (partsOf(u)) parts.add(partsOf(u));
    }
  }
  for (const f of readdirSync(text).filter((x) => x.endsWith(".txt"))) {
    const w = words(readFileSync(join(text, f), "utf8"));
    for (let i = 0; i + 8 <= w.length; i++) book.add(w.slice(i, i + 8).join(" "));
  }
  if (ids.size === 0 || parts.size === 0 || chart.size === 0 || plans.size === 0 || book.size === 0 || traced.sides.size === 0) throw new Error("The original's data was found but could not be read, so nothing can be compared with it");
  // Work from this computer goes out under the public name, not a private address.
  if (staged) {
    const who = git("var", "GIT_AUTHOR_IDENT").toString() + git("var", "GIT_COMMITTER_IDENT").toString();
    if ((who.match(/@users\.noreply\.github\.com>/g) ?? []).length !== 2) report("author", "set user.name and user.email of this clone to the public GitHub name and its noreply address");
  }
}

// ------------------------------------------------------------------ the files
const list = (staged ? git("diff", "--cached", "--name-only", "--diff-filter=d", "-z") : git("ls-files", "-z")).toString().split("\0").filter(Boolean);
for (const name of list) {
  if (/\.webm$/.test(name) || name === "pnpm-lock.yaml" || name === "LICENSE" || name === SELF) continue;
  if (/\.(png|jpe?g|gif|webp|pdf|tiff?|zip|bundle|nc)$/i.test(name)) {
    report(name, "a kind of file that has no place here");
    continue;
  }
  const text = (staged ? git("show", `:${name}`) : readFileSync(name)).toString("utf8");
  lines(name, text);
  // The numbers of the rules hold for any map: a hex in them can only come from another one.
  if (name === "tools/scenarios/numbers.json") for (const h of new Set(text.match(/"[A-E]\d{4}"/g) ?? [])) report(name, `a hex, ${h}, among the numbers of the rules`);
  if (!home) continue;
  const known = [...new Set([...text.matchAll(/["'`]([^"'`\n]{3,40})["'`]/g)].map((m) => m[1]))].filter((q) => ids.has(q));
  if (known.length > 0) report(name, `ids from the original's data: ${known.slice(0, 8).join(", ")}${known.length > 8 ? ` and ${known.length - 8} more` : ""}`);
  const w = words(text);
  const same = [];
  for (let i = 0; i + 8 <= w.length; i++) {
    const run = w.slice(i, i + 8);
    if (run.filter((x) => x.length > 1 && !/^\d+$/.test(x)).length > 2 && book.has(run.join(" "))) same.push(run.join(" "));
  }
  if (same.length > 0) report(name, `wording of the original's rules: "${same[0]}"${same.length > 1 ? ` and ${same.length - 1} more` : ""}`);
  if (!/^(packages\/content\/data|tools\/scenarios)\/.*\.json$/.test(name)) continue;
  const d = JSON.parse(text);
  if (d.hexes) {
    const both = Object.keys(d.hexes).filter((h) => traced.hexes[h] && (d.hexes[h] !== "clear" || traced.hexes[h] !== "clear"));
    if (both.length > 200 && both.filter((h) => d.hexes[h] === traced.hexes[h]).length / both.length > 0.85) report(name, "the terrain follows the original's map");
    const sides = d.hexsides ?? [];
    if (sides.length > 50 && sides.filter((h) => traced.sides.has(sideKey(h))).length / sides.length > 0.4) report(name, "the hexsides follow the original's map");
  }
  const planned = schedules(d).filter((f) => plans.has(f)).length;
  if (planned > 2 || (d.pilotArrivals ?? d.scenario?.air?.pilotArrivals ?? []).some((x) => plans.has(JSON.stringify(x.table)))) report(name, `the schedule of replacements or pilots follows the original's: ${planned} entries`);
  const own = formations(d);
  const taken = own.filter((f) => chart.has(f)).length;
  if (taken > 5 && taken / own.length > 0.5) report(name, `the table of formations follows the original's: ${taken} of ${own.length} entries`);
  for (const u of unitsOf(d)) if (partsOf(u) && parts.has(partsOf(u))) report(name, `${u.id} is built from the same parts as a unit of the original`);
}
finish(`${list.length} files`);

function finish(what) {
  if (problems.length > 0) {
    console.error(`Not fit for this repository, ${problems.length} problem${problems.length > 1 ? "s" : ""}:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`Guard: ${what} looked at${home && !message ? ", compared with the original" : ""}, nothing found.${home || message ? "" : " The original's data is not on this computer (desert.private is not set), so only names were checked."}`);
  process.exit(0);
}
