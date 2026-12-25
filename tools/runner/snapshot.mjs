// Bundles the test game (packages/content/runner/job.ts), with the engine, the computer players and the content on
// this computer, into one file under runs/snapshots/. Queued games run that file, so edits
// and merges made while they wait or run do not touch them.
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export async function makeSnapshot() {
  const commit = execSync("git rev-parse --short HEAD", { cwd: repo }).toString().trim();
  const dirty = execSync("git status --porcelain -- packages", { cwd: repo }).toString().trim() !== "";
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "");
  const id = `${stamp}-${commit}${dirty ? "-edited" : ""}`;
  const outDir = join(repo, "runs", "snapshots", id);
  if (existsSync(join(outDir, "job.mjs"))) return { id, file: join(outDir, "job.mjs") };
  mkdirSync(outDir, { recursive: true });
  // Vite comes with the client package.
  const require = createRequire(join(repo, "packages", "client", "package.json"));
  const { build } = await import(pathToFileURL(require.resolve("vite")).href);
  await build({
    configFile: false,
    logLevel: "warn",
    root: join(repo, "packages", "content"),
    ssr: { noExternal: true },
    build: {
      ssr: join(repo, "packages", "content", "runner", "job.ts"),
      outDir,
      emptyOutDir: false,
      target: "node22",
      minify: false,
      rollupOptions: { output: { format: "es", entryFileNames: "job.mjs" } },
    },
  });
  writeFileSync(join(outDir, "snapshot.json"), JSON.stringify({ id, commit, edited: dirty, made: new Date().toISOString() }, null, 1));
  return { id, file: join(outDir, "job.mjs") };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(await makeSnapshot());
