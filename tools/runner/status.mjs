// Shows what the test runner is doing. --watch refreshes every five seconds.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { repo } from "./snapshot.mjs";

const runs = join(repo, "runs");
const read = (f) => {
  try {
    return JSON.parse(readFileSync(f, "utf8"));
  } catch {
    return undefined;
  }
};
const alive = () => {
  const pid = existsSync(join(runs, "runner.pid")) ? Number(readFileSync(join(runs, "runner.pid"), "utf8")) : 0;
  if (!pid) return 0;
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    return 0;
  }
};
const time = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)} min ${s % 60} s`);
const describe = (job) => (job?.kind === "game" ? `${job.scenario}, seed ${job.seed}${job.logistics ? ", Logistics" : ""}${job.air ? ", Air" : ""}${job.lastTurn ? `, to Game-Turn ${job.lastTurn}` : ""}` : job?.kind === "tests" ? `test suite at ${job.commit}` : "?");

function show() {
  const lines = [];
  const pid = alive();
  lines.push(pid ? `Test runner: running (process ${pid})` : "Test runner: not running");
  lines.push("");
  const dir = (d) => (existsSync(join(runs, d)) ? readdirSync(join(runs, d)).sort() : []);
  const active = dir("active");
  lines.push(`Running now (${active.length}):`);
  for (const id of active) {
    const job = read(join(runs, "active", id, "job.json"));
    const p = read(join(runs, "active", id, "progress.json"));
    lines.push(`  ${describe(job)}`);
    if (p) lines.push(`    Game-Turn ${p.turn} of ${p.lastTurn}, ${time(p.seconds)} so far, score ${p.score ? `Axis ${p.score.axis} / Commonwealth ${p.score.commonwealth}` : "-"}${p.problems ? `, ${p.problems} problem(s)` : ""}${p.resumes ? `, resumed ${p.resumes}x` : ""}`);
  }
  const queued = dir("queue").filter((f) => f.endsWith(".json"));
  lines.push("", `Waiting (${queued.length}):`);
  for (const f of queued) lines.push(`  ${describe(read(join(runs, "queue", f)))}`);
  const done = dir("done").slice(-10);
  lines.push("", "Finished (latest 10):");
  for (const id of done) {
    const r = read(join(runs, "done", id, "result.json"));
    const job = read(join(runs, "done", id, "job.json"));
    const what = r?.result ? `${r.result.winner} ${r.result.level}` : r?.summary ? r.summary.slice(-2).join(" / ").trim() : "";
    lines.push(`  ${r?.ok ? "OK    " : "PROBLEM"} ${describe(job)}  ${what}${r?.seconds ? `  (${time(r.seconds)})` : ""}`);
    for (const p of (r?.problems ?? []).slice(0, 3)) lines.push(`          ${p}`);
  }
  lines.push("", `Results and logs: ${join(runs, "done")}`);
  return lines.join("\n");
}

if (process.argv.includes("--watch")) {
  const loop = () => {
    console.clear();
    console.log(show());
    console.log("\nRefreshes every 5 seconds. Close this window when done; the tests keep running.");
  };
  loop();
  setInterval(loop, 5000);
} else console.log(show());
