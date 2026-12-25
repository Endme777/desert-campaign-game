// The detached test runner: works through runs/queue/ one or two jobs at a time, on its own, so test games and test
// runs carry on when no terminal is open. Start it with start-runner.ps1 (queue.mjs does so); stop it
// with runner-stop.cmd or by creating runs/STOP. Nothing starts it with Windows.
//
// Folders under runs/ (gitignored):
//   queue/<id>.json      waiting jobs, taken oldest first
//   active/<id>/         a running job: job.json, progress.json, checkpoint.json, log.txt
//   done/<id>/           finished jobs, with result.json (and crash.json for a game the computer could not go on with)
//   snapshots/<id>/      bundled code the games run from; trees/<id>/ checkouts the test-suite runs use
//   runner.log, status.json, runner.pid, config.json ({"parallel": 2, "memoryMb": 3072})
import { spawn, execSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { constants, freemem, setPriority, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const runs = join(repo, "runs");
const dirs = { queue: join(runs, "queue"), active: join(runs, "active"), done: join(runs, "done") };
for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });

const log = (msg) => appendFileSync(join(runs, "runner.log"), `${new Date().toISOString()} ${msg}\n`);
const config = () => {
  try {
    return { parallel: 2, memoryMb: 3072, ...JSON.parse(readFileSync(join(runs, "config.json"), "utf8")) };
  } catch {
    return { parallel: 2, memoryMb: 3072 };
  }
};

// One runner at a time.
const pidFile = join(runs, "runner.pid");
if (existsSync(pidFile)) {
  const old = Number(readFileSync(pidFile, "utf8"));
  try {
    process.kill(old, 0);
    console.log(`The runner is already going (process ${old}).`);
    process.exit(0);
  } catch {
    // Left over from a runner that is gone.
  }
}
writeFileSync(pidFile, String(process.pid));
try {
  setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  // As above.
}
if (existsSync(join(runs, "STOP"))) rmSync(join(runs, "STOP"));
log(`runner started, process ${process.pid}`);

/** Running jobs: id -> child process. */
const running = new Map();

function start(id, dir) {
  const job = JSON.parse(readFileSync(join(dir, "job.json"), "utf8"));
  const out = join(dir, "log.txt");
  const { memoryMb } = config();
  let child;
  if (job.kind === "game") {
    child = spawn(process.execPath, [`--max-old-space-size=${memoryMb}`, job.snapshot, dir], { cwd: dir, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  } else if (job.kind === "tests") {
    // The test suite runs in its own checkout of the snapshot commit (see queue.mjs).
    child = spawn("cmd.exe", ["/c", "pnpm", "exec", "vitest", "run", "--reporter=dot", ...(job.filter ? [job.filter] : [])], {
      cwd: job.tree,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NODE_OPTIONS: `--max-old-space-size=${memoryMb}` },
    });
  } else {
    log(`${id}: unknown kind ${job.kind}`);
    finish(id, dir, 1);
    return;
  }
  try {
    setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Priority is a courtesy; the job runs either way.
  }
  child.stdout.on("data", (b) => appendFileSync(out, b));
  child.stderr.on("data", (b) => appendFileSync(out, b));
  child.on("exit", (code) => {
    running.delete(id);
    if (stopping) return;
    finish(id, dir, code ?? 1);
  });
  running.set(id, child);
  log(`${id}: started (${job.kind}${job.kind === "game" ? ` ${job.scenario} seed ${job.seed}` : ""})`);
}

function finish(id, dir, code) {
  const job = JSON.parse(readFileSync(join(dir, "job.json"), "utf8"));
  if (job.kind === "tests" && !existsSync(join(dir, "result.json"))) {
    const text = existsSync(join(dir, "log.txt")) ? readFileSync(join(dir, "log.txt"), "utf8") : "";
    const summary = text.split("\n").filter((l) => /Test Files|Tests |FAIL|✗|×/.test(l)).slice(0, 40);
    writeFileSync(join(dir, "result.json"), JSON.stringify({ ok: code === 0, exitCode: code, summary }, null, 1));
  }
  if (!existsSync(join(dir, "result.json"))) writeFileSync(join(dir, "result.json"), JSON.stringify({ ok: false, exitCode: code, problems: ["The job ended without a result; see log.txt"] }, null, 1));
  renameSync(dir, join(dirs.done, id));
  log(`${id}: finished, exit ${code}`);
}

let stopping = false;
function stop(reason) {
  if (stopping) return;
  stopping = true;
  log(`stopping (${reason}); ${running.size} job(s) left in runs/active to resume next time`);
  for (const child of running.values()) {
    try {
      execSync(`taskkill /pid ${child.pid} /t /f`, { stdio: "ignore", windowsHide: true });
    } catch {
      // Already gone.
    }
  }
  try {
    rmSync(pidFile);
  } catch {
    // Already gone.
  }
  writeStatus();
  process.exit(0);
}
process.on("SIGINT", () => stop("interrupted"));
process.on("SIGTERM", () => stop("terminated"));

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

function writeStatus() {
  const active = readdirSync(dirs.active).map((id) => ({ id, job: readJson(join(dirs.active, id, "job.json")), progress: readJson(join(dirs.active, id, "progress.json")) }));
  const queued = readdirSync(dirs.queue).filter((f) => f.endsWith(".json")).sort();
  const done = readdirSync(dirs.done).sort().slice(-20).map((id) => ({ id, result: readJson(join(dirs.done, id, "result.json")) }));
  writeFileSync(join(runs, "status.json"), JSON.stringify({ runner: stopping ? null : process.pid, updated: new Date().toISOString(), active, queued, done }, null, 1));
}

// Jobs left in runs/active by a runner that stopped are taken up again first; games resume from their checkpoint.
const leftover = readdirSync(dirs.active).sort();

function tick() {
  if (existsSync(join(runs, "STOP"))) stop("STOP file");
  const { parallel } = config();
  // Room for another job only if the laptop keeps a sixth of its memory free.
  const roomy = () => freemem() / totalmem() > 1 / 6;
  while (running.size < parallel && (running.size === 0 || roomy())) {
    let id = leftover.shift();
    let dir;
    if (id) {
      dir = join(dirs.active, id);
      log(`${id}: resuming`);
    } else {
      const next = readdirSync(dirs.queue).filter((f) => f.endsWith(".json")).sort()[0];
      if (!next) break;
      id = next.replace(/\.json$/, "");
      dir = join(dirs.active, id);
      mkdirSync(dir, { recursive: true });
      renameSync(join(dirs.queue, next), join(dir, "job.json"));
    }
    start(id, dir);
  }
  writeStatus();
}

tick();
setInterval(tick, 5000);
