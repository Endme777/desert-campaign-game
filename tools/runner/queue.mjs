// Queues work for the detached test runner and starts the runner if it is not going.
//
//   node tools/runner/queue.mjs game <scenario> [--seed 1] [--seeds 1,2] [--logistics] [--air] [--optional] [--last N] [--from checkpoint.json] [--name x]
//   node tools/runner/queue.mjs tests [vitest filter]
//
// A game runs from a bundle of the code as it is on disk now (uncommitted edits included). A test run uses a
// checkout of the current commit (uncommitted edits left out).
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeSnapshot, repo } from "./snapshot.mjs";

const [kind, ...rest] = process.argv.slice(2);
const flag = (name) => rest.includes(`--${name}`);
const value = (name) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const queue = join(repo, "runs", "queue");
mkdirSync(queue, { recursive: true });
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "");
const queued = [];

if (kind === "game") {
  const scenario = rest[0];
  if (!scenario || scenario.startsWith("--")) throw new Error("Name the scenario, e.g. italian-campaign-1940");
  const seeds = (value("seeds") ?? value("seed") ?? "1").split(",").map(Number);
  const snap = await makeSnapshot();
  for (const seed of seeds) {
    const name = `${stamp()}-${value("name") ?? scenario}-s${seed}`;
    const job = { kind: "game", scenario, seed, logistics: flag("logistics"), air: flag("air"), optional: flag("optional"), snapshot: snap.file, snapshotId: snap.id };
    if (value("last")) job.lastTurn = Number(value("last"));
    // Start from another game's checkpoint (its state only), e.g. a late Game-Turn of a long run.
    if (value("from")) job.from = value("from");
    writeFileSync(join(queue, `${name}.json`), JSON.stringify(job, null, 1));
    queued.push(name);
  }
} else if (kind === "tests") {
  const commit = execSync("git rev-parse --short HEAD", { cwd: repo }).toString().trim();
  const tree = join(repo, "runs", "trees", commit);
  if (!existsSync(tree)) {
    execSync(`git worktree add --detach "${tree}" ${commit}`, { cwd: repo, stdio: "inherit" });
    // From the local package store only: the same packages the project already uses, nothing downloaded.
    execSync("pnpm install --offline --frozen-lockfile", { cwd: tree, stdio: "inherit" });
  }
  const name = `${stamp()}-tests-${commit}`;
  writeFileSync(join(queue, `${name}.json`), JSON.stringify({ kind: "tests", commit, tree, filter: rest[0] }, null, 1));
  queued.push(name);
} else {
  console.log("usage: queue.mjs game <scenario> [--seeds 1,2] [--logistics] [--air] [--optional] [--last N] | queue.mjs tests [filter]");
  process.exit(1);
}
console.log(`Queued: ${queued.join(", ")}`);
execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${join(repo, "tools", "runner", "start-runner.ps1")}"`, { stdio: "inherit" });
