/**
 * Holds every file in packages/content/data/ against the types the engine reads it with. The engine passes over
 * a setting it does not know without a word, so a misspelt or misplaced one would simply never take effect.
 *
 *   node tools/check-scenarios.mjs
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const data = join(root, "packages/content/data");
const work = join(root, "packages/content/.check");
const names = readdirSync(data).filter((f) => f.endsWith(".json"));

rmSync(work, { recursive: true, force: true });
mkdirSync(work);
try {
  for (const f of names) {
    const value = JSON.parse(readFileSync(join(data, f), "utf8"));
    const type = value.scenario ? "ScenarioFile" : value.hexes ? "TracedMap & { readonly notice?: string }" : "NonNullable<MapData[\"wells\"]>";
    // Written out as a literal: only then does the compiler report properties the type does not have.
    writeFileSync(join(work, f.replace(/\.json$/, ".ts")), `import type { MapData } from "@desert/engine";\nimport type { ScenarioFile, TracedMap } from "../src/local.js";\nexport type Used = [MapData, ScenarioFile, TracedMap];\nexport const file: ${type} = ${JSON.stringify(value, null, 1)};\n`);
  }
  writeFileSync(join(work, "tsconfig.json"), JSON.stringify({ extends: "../tsconfig.json", include: ["*.ts", "../src/import-meta.d.ts"] }));
  const r = spawnSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", work, "--pretty", "false"], { encoding: "utf8", cwd: work });
  const found = `${r.stdout}${r.stderr}`.trim();
  if (r.status !== 0) {
    console.error(`Scenario files: the engine does not read all of this.\n${found}`);
    process.exitCode = 1;
  } else console.log(`Scenario files: ${names.length} looked at, every setting is one the engine reads.`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
