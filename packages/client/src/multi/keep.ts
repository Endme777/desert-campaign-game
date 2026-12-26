/** What the browser remembers of games with others: the player's seats, and the games it hosts. */
import { edition } from "@desert/content";
import { upgradeState } from "@desert/engine";
import type { SavedTable } from "./host";

export interface Seat {
  readonly token: string;
  readonly name: string;
}

export interface TableSave {
  readonly code: string;
  readonly savedAt: string;
  readonly scenarioName: string;
  readonly table: SavedTable;
}

const SEATS = "desert.seats.v1";
const TABLES = "desert.tables.v1";
const NAME = "desert.playerName";
const MAX_SEATS = 20;
/** The latest state of this many games. */
const MAX_TABLES = 3;

function read<T>(key: string, none: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T | null) ?? none;
  } catch {
    return none;
  }
}

function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

type Seats = readonly (Seat & { readonly code: string })[];

export const seatAt = (code: string): Seat | null => read<Seats>(SEATS, []).find((s) => s.code === code) ?? null;

export function rememberSeat(code: string, seat: Seat) {
  write(SEATS, [{ ...seat, code }, ...read<Seats>(SEATS, []).filter((s) => s.code !== code)].slice(0, MAX_SEATS));
}

export const knownTokens = (): readonly string[] => read<Seats>(SEATS, []).map((s) => s.token);

export const lastName = (): string => read<string>(NAME, "");
export const rememberName = (name: string) => void write(NAME, name);

export function tablesKept(): readonly TableSave[] {
  try {
    return read<TableSave[]>(TABLES, []).map(upgraded);
  } catch {
    return [];
  }
}

const upgraded = (s: TableSave): TableSave => ({ ...s, table: { ...s.table, state: upgradeState(s.table.state) } });

/** Keeps the game as it stands, in place of what was kept of it before. False: the browser has no room for it. */
export function keepTable(save: TableSave): boolean {
  const others = read<TableSave[]>(TABLES, []).filter((s) => s.code !== save.code).slice(0, MAX_TABLES - 1);
  for (let n = others.length; n >= 0; n--) if (write(TABLES, [save, ...others.slice(0, n)])) return true;
  return false;
}

export const forgetTable = (code: string) => void write(TABLES, read<TableSave[]>(TABLES, []).filter((s) => s.code !== code));

const FILE_KIND = "desert-campaign-table";

export const tableFileText = (save: TableSave): string => JSON.stringify({ ...save, kind: FILE_KIND });

export function parseTableFile(text: string): TableSave {
  let data: (Partial<TableSave> & { kind?: string }) | null = null;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`This file is damaged, or it is not a game file of ${edition.name}.`);
  }
  if (data?.kind !== FILE_KIND || !data.code || !data.table?.state || !Array.isArray(data.table.players)) throw new Error("This is not a saved game for several players. Games against the computer are opened on the first screen.");
  try {
    const { kind: _kind, ...save } = data;
    return upgraded(save as TableSave);
  } catch {
    throw new Error("This saved game file is damaged and cannot be opened.");
  }
}

export function downloadTable(save: TableSave) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([tableFileText(save)], { type: "application/json" }));
  a.download = `desert-campaign-together-${save.code}-GT${save.table.state.clock.turn}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
