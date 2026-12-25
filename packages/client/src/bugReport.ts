/**
 * Bug reports for playtesters: one file with the game as it stands, the start of the Game-Turn, the recent event log
 * and the settings, which can be opened again from the start screen to see what the tester saw.
 */
import { edition } from "@desert/content";
import type { GameContent, GameState, Side } from "@desert/engine";
import type { AiSettings } from "@desert/ai";
import type { LogEntry, TurnSnapshot } from "./session";
import { upgradeState } from "@desert/engine";

declare const __APP_VERSION__: string;

/** The build's version, as shown on the start screen and written into bug reports. */
export const APP_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";

export interface BugReport {
  readonly kind: "desert-campaign-bug-report";
  readonly version: string;
  readonly writtenAt: string;
  readonly browser: string;
  readonly contentId: string;
  readonly contentSource: GameContent["source"];
  readonly scenarioName: string;
  readonly human: Side;
  readonly ai: AiSettings;
  readonly note: string;
  readonly turnStart: TurnSnapshot | null;
  readonly state: GameState;
  readonly log: readonly LogEntry[];
}

export function makeBugReport(content: GameContent, human: Side, ai: AiSettings, note: string, state: GameState, turnStart: TurnSnapshot | null, log: readonly LogEntry[]): BugReport {
  return {
    kind: "desert-campaign-bug-report",
    version: APP_VERSION,
    writtenAt: new Date().toISOString(),
    browser: typeof navigator === "undefined" ? "" : navigator.userAgent,
    contentId: content.id,
    contentSource: content.source,
    scenarioName: content.scenario.name,
    human,
    ai,
    note,
    turnStart,
    state,
    log,
  };
}

/** Offers the report to the browser as a file download. */
export function downloadBugReport(report: BugReport) {
  const blob = new Blob([JSON.stringify(report)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = report.writtenAt.replace(/[:.]/g, "-").slice(0, 19);
  a.href = url;
  a.download = `desert-campaign-report-${report.contentId}-GT${report.state.clock.turn}-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Reads a bug report file; the game it holds can be continued from where the tester was. */
export async function readBugReport(file: File): Promise<BugReport> {
  let parsed: BugReport;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error(`This file is damaged, or it is not a ${edition.name} bug report.`);
  }
  if (parsed?.kind !== "desert-campaign-bug-report" || !parsed.state) throw new Error(`This is not a ${edition.name} bug report.`);
  return { ...parsed, state: upgradeState(parsed.state) };
}
