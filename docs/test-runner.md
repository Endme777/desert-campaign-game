# Test runner

Long test games and full test runs go through a runner that is its own
Windows process, so they keep going when the program that queued them
disconnects or pauses. The computer has to stay on and awake; nothing starts the runner with Windows.

## Queueing

From the repository folder:

    node tools/runner/queue.mjs game italian-campaign-1940 --seeds 1,2 --logistics --air
    node tools/runner/queue.mjs game italian-advance-1940 --seed 3 --logistics --air --optional --last 4 --name trial
    node tools/runner/queue.mjs tests            # the whole suite
    node tools/runner/queue.mjs tests planner    # only files matching "planner"

Queueing starts the runner if it is not going. A game runs from a bundle of
the code as it is on disk at that moment (uncommitted edits included), made
under runs/snapshots/, so later edits and merges do not touch it. A test run
uses a checkout of the current commit under runs/trees/ (uncommitted edits
left out), set up from the local package store.

## Reading results

- runs/status.json, or `node tools/runner/status.mjs` (add `--watch`).
- runs/done/<job>/result.json: for a game, `ok`, the result, the score, the
  Game-Turn reached, commands, seconds, resumes and any problems; for a test
  run, the exit code and the summary lines. log.txt holds the output;
  crash.json holds the position and the command when the computer gave one
  the game refused; final-state.json is the last position, which the client
  can open as a bug report's state.
- runs/runner.log: what the runner started, resumed and finished.

## Running and stopping

- One or two jobs at a time (runs/config.json: `{"parallel": 2, "memoryMb": 3072}`).
  A second job starts only while a sixth of the memory is free. Jobs run at
  below-normal priority, so the computer stays usable.
- Games save a checkpoint each Game-Turn. Stopping (runs/STOP, or the stop
  file below) leaves them in runs/active; the next start resumes them from
  there. A resumed game's computer players start their plans afresh, so it
  can differ from an uninterrupted one from that point on.
- Double-click files in tools/runner/: runner-status.cmd (progress, refreshes
  itself), runner-stop.cmd, runner-start.cmd (resumes anything left).
