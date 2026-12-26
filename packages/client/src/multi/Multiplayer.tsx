/** Everything on the screen of a game for several players around the game itself: hosting, joining, the lobby and the table. */
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { GameContent, Side } from "@desert/engine";
import { airAvailable, logisticsAvailable, setupAvailable } from "@desert/engine";
import { availableContent, edition } from "@desert/content";
import { SIDE_NAMES } from "../describe";
import type { Options } from "../panels/OptionsPanel";
import { Guard } from "../panels/Guard";
import { GuideView } from "../panels/GuideView";
import type { SavedTable } from "./host";
import { Host } from "./host";
import type { Seat, TableSave } from "./keep";
import { downloadTable, forgetTable, keepTable, knownTokens, lastName, parseTableFile, rememberName, rememberSeat, seatAt, tablesKept } from "./keep";
import type { Invitation, Pipe, Reply } from "./network";
import { answer, invite, newCode, readCode } from "./network";
import type { PlayerInfo, TableSetup } from "./protocol";
import { MAX_CHAT, MAX_NAME, newToken } from "./protocol";
import type { Role } from "./roles";
import { ROLE_INFO, ROLES } from "./roles";
import type { TableView } from "./table";
import { meAt, Table } from "./table";

const SIDES: readonly Side[] = ["axis", "commonwealth"];
const contentOf = (s: Pick<TableSetup, "contentId" | "source">): GameContent | null => availableContent.find((c) => c.id === s.contentId && c.source === s.source) ?? null;

/** Soon, but not on a timer: browsers slow those down for windows in the background, and the host's may be there. */
const soon = (() => {
  const waiting: (() => void)[] = [];
  let channel: MessageChannel | null = null;
  return (run: () => void) => {
    if (!channel) {
      channel = new MessageChannel();
      channel.port1.onmessage = () => waiting.shift()?.();
    }
    waiting.push(run);
    channel.port2.postMessage(null);
  };
})();

interface Joined {
  /** The table's name; the browsers find their seats and saved games by it. */
  readonly code: string;
  readonly table: Table;
  /** Set in the host's own browser. */
  readonly host: Host | null;
  /** The host's: invitations no reply has been taken for yet, by their id. They wait here, so the host may play on meanwhile. */
  readonly invited: Map<string, Invitation>;
  /** The host's: seats whoever comes in over this pipe. */
  readonly admit: (pipe: Pipe) => void;
  /** A player's: goes on over a new connection. */
  readonly connect: (pipe: Pipe) => void;
  leave(): void;
}

function saveOf(code: string, table: SavedTable): TableSave {
  return { code, savedAt: new Date().toISOString(), scenarioName: contentOf(table.setup)?.scenario.name ?? "", table };
}

/** Opens a table in this browser and sits down at it. */
function openTable(seat: Seat, options: Options, from: TableSetup | SavedTable, code = newCode()): Joined {
  let timer: number | null = null;
  const keep = () => {
    timer = null;
    const saved = host.save();
    if (saved) keepTable(saveOf(code, saved));
  };
  const host: Host = new Host({ content: contentOf, ai: options.ai, owner: seat.token, soon, changed: () => (timer ??= window.setTimeout(keep, 3_000)) }, from);
  rememberSeat(code, seat);
  const table = new Table(seat.token, seat.name);
  // The host's own player goes through the same door as the others, only without a network in between.
  let line: ReturnType<Table["attach"]> | null = null;
  const early: Parameters<ReturnType<Table["attach"]>["receive"]>[0][] = [];
  const wire = host.connect({ send: (m) => (line ? line.receive(m) : early.push(m)), close: () => line?.lost() });
  line = table.attach((m) => wire.receive(m));
  for (const m of early) line.receive(m);
  const flush = () => {
    if (timer !== null) window.clearTimeout(timer);
    keep();
  };
  window.addEventListener("pagehide", flush);
  const invited = new Map<string, Invitation>();
  return {
    code,
    table,
    host,
    invited,
    admit: (pipe) => {
      const guest = host.connect({ send: (m) => pipe.send(m), close: () => pipe.close() });
      pipe.onMessage = (m) => guest.receive(m);
      pipe.onClose = () => guest.lost();
    },
    connect: () => {},
    leave: () => {
      window.removeEventListener("pagehide", flush);
      flush();
      for (const i of invited.values()) i.cancel();
      invited.clear();
      host.close();
    },
  };
}

/** Sits down at another browser's table. The seat stays when the connection breaks; a new invitation mends it. */
function joinTable(code: string, seat: Seat, first: Pipe): Joined {
  const table = new Table(seat.token, seat.name);
  let now: Pipe | null = null;
  const connect = (pipe: Pipe) => {
    now?.close();
    now = pipe;
    const line = table.attach((m) => pipe.send(m));
    pipe.onMessage = (m) => line.receive(m as Parameters<typeof line.receive>[0]);
    pipe.onClose = () => line.lost();
  };
  rememberSeat(code, seat);
  connect(first);
  return { code, table, host: null, invited: new Map(), admit: () => {}, connect, leave: () => now?.close() };
}

export function Multiplayer({ options, onQuit, screen }: { options: Options; onQuit(): void; screen(content: GameContent, table: Table, view: TableView, tools: ReactNode, quit: () => void): ReactNode }) {
  const [joined, setJoined] = useState<Joined | null>(null);
  const current = useRef<Joined | null>(null);
  current.current = joined;
  useEffect(() => () => current.current?.leave(), []);
  if (!joined) return <Entrance options={options} onQuit={onQuit} onJoined={setJoined} />;
  return (
    <AtTable
      joined={joined}
      options={options}
      screen={screen}
      onLeave={() => {
        joined.leave();
        setJoined(null);
      }}
    />
  );
}

// ---------------------------------------------------------------- the way in

function Entrance({ options, onQuit, onJoined }: { options: Options; onQuit(): void; onJoined(j: Joined): void }) {
  const [name, setName] = useState(lastName);
  const [error, setError] = useState<string | null>(null);
  const [saves, setSaves] = useState(tablesKept);
  const [open, setOpen] = useState<TableSave | null>(null);
  const named = name.trim().length > 0;
  const seat = (): Seat => ({ token: newToken(), name: name.trim() });
  const openWith = (from: TableSetup | SavedTable, s: Seat, code?: string) => {
    rememberName(name.trim());
    try {
      onJoined(openTable(s, options, from, code));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const first = availableContent[0]!;
  return (
    <div className="start together">
      <h1>Play with others</h1>
      <p className="sub">One player hosts: their browser runs the game, so that window has to stay open while you play. The others join with an invitation the host sends them, by any chat or mail.</p>
      <p className="hint">The browsers connect directly. To find its own internet address for a code, each asks a public server of Cloudflare, which sees that address but nothing of the game. Some networks do not allow direct connections.</p>
      <label className="field side-choice">
        <span>Your name</span>
        <input type="text" value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="start-columns">
        <div>
          <h2>Join a game</h2>
          <div className="panel scenario">
            <Accept
              disabled={!named}
              seats
              onPipe={(pipe, table, old) => {
                rememberName(name.trim());
                onJoined(joinTable(table, old ? { ...old, name: name.trim() } : seat(), pipe));
              }}
            />
          </div>
          <h2>Host a game</h2>
          <div className="panel scenario">
            <p>You choose the scenario and the rules next. A side nobody takes is played by the computer.</p>
            <button disabled={!named} onClick={() => openWith({ contentId: first.id, source: first.source, logistics: false, air: false, optional: {}, setUp: false }, seat())}>
              Open a table
            </button>
            <p className="hint">The host's browser knows the secrets of both sides, although it does not show them. Let somebody host whom everybody trusts.</p>
          </div>
        </div>
        <div>
          <h2>Go on with a saved game</h2>
          <div className="panel scenario">
            <p className="hint">Anybody with the file of a game can host it from then on. Open it here:</p>
            <input
              type="file"
              accept=".json,application/json"
              aria-label="Open the file of a game with others"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  setOpen(parseTableFile(await file.text()));
                  setError(null);
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                }
              }}
            />
          </div>
          {open && <Reopen save={open} disabled={!named} onOpen={(token) => openWith(open.table, { token, name: name.trim() }, open.code)} />}
          {saves.map((s) => (
            <Reopen
              key={s.code}
              save={s}
              disabled={!named}
              onOpen={(token) => openWith(s.table, { token, name: name.trim() }, s.code)}
              onDelete={() => {
                forgetTable(s.code);
                setSaves(tablesKept());
              }}
            />
          ))}
        </div>
      </div>
      <button className="secondary" onClick={onQuit}>
        Main menu
      </button>
    </div>
  );
}

function Reopen({ save, disabled, onOpen, onDelete }: { save: TableSave; disabled: boolean; onOpen(token: string): void; onDelete?: () => void }) {
  const { players, state } = save.table;
  const [who, setWho] = useState(() => {
    // Among the games this browser hosted it was the host's; somebody else's file is opened by one of the others.
    const mine = onDelete ? [save.table.owner] : knownTokens();
    return players.find((p) => mine.includes(p.token))?.token ?? players[0]?.token ?? "";
  });
  return (
    <div className="panel scenario">
      <p>
        <strong>{save.scenarioName}</strong>, Game-Turn {state.clock.turn}, saved {new Date(save.savedAt).toLocaleString()}
      </p>
      <label className="field side-choice">
        <span>You were</span>
        <select value={who} onChange={(e) => setWho(e.target.value)}>
          {players.map((p) => (
            <option key={p.id} value={p.token}>
              {p.name}
              {p.side ? `, ${SIDE_NAMES[p.side]}` : ""}
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <button disabled={disabled} onClick={() => onOpen(who || newToken())}>
          Host it
        </button>
        {onDelete && (
          <button className="secondary" onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- at the table

function AtTable({ joined, options, screen, onLeave }: { joined: Joined; options: Options; screen: Parameters<typeof Multiplayer>[0]["screen"]; onLeave(): void }) {
  const { table, host, code } = joined;
  const view = useSyncExternalStore(table.watch, table.now);
  const me = meAt(view);
  const content = view.room ? contentOf(view.room.setup) : null;
  const [showTable, setShowTable] = useState(false);
  const [read, setRead] = useState(0);
  useEffect(() => {
    if (showTable) setRead(view.chat.length);
  }, [showTable, view.chat.length]);

  // The Commander-in-Chief's options say which choices in the middle of a battle the side makes itself.
  const playing = view.game?.key;
  const chief = !!me?.side && (me.roles.includes("chief") || !view.room!.players.some((p) => p.side === me.side && p.here && p.roles.includes("chief")));
  const side = me?.side ?? null;
  useEffect(() => {
    if (playing !== undefined && chief && side && view.status === "joined") void table.order({ type: "SetAsks", side, topics: options.asks }, 0);
  }, [playing, chief, side, view.status, options.asks, table]);

  const quit = useCallback(() => {
    const question = host ? "Close the table? The game stops for everybody. It is kept in this browser, and you can host it again." : "Leave the table? Your seat is kept: a new invitation from the host brings you back to it.";
    if (view.status === "refused" || window.confirm(question)) onLeave();
  }, [host, view.status, onLeave]);

  if (view.status === "refused") {
    return (
      <div className="start" role="alert">
        <h1>You are no longer at the table</h1>
        <p>{view.why}</p>
        <button onClick={onLeave}>Back</button>
      </div>
    );
  }
  if (!view.room || !me) {
    return (
      <div className="start">
        <h1>Coming to the table</h1>
        <p>{view.status === "lost" ? "The connection was lost. Ask the host for a new invitation." : "One moment…"}</p>
        <button className="secondary" onClick={onLeave}>
          Give up
        </button>
      </div>
    );
  }
  const status = view.status === "lost" && (
    <details className="mend" open>
      <summary className="error" role="status">
        The connection to the host is lost
      </summary>
      <p className="hint">Your seat is kept. Ask the host for a new invitation and paste it here; the game then goes on where it stands.</p>
      <Accept onPipe={(pipe) => joined.connect(pipe)} />
    </details>
  );
  const notice = view.notice && (
    <p className="start-note" role="status">
      {view.notice} <button className="secondary" onClick={table.dismissNotice}>Close</button>
    </p>
  );
  const saveNow = host?.playing
    ? () => {
        const saved = host.save();
        if (saved) downloadTable(saveOf(code, saved));
      }
    : undefined;
  if (!view.game || !me.side || !content) {
    return (
      <>
        <Lobby joined={joined} table={table} host={host} view={view} me={me} onLeave={quit}>
          {status}
          {notice}
        </Lobby>
        <GuideView />
      </>
    );
  }
  const unread = view.chat.length - read;
  const mates = view.room.players.filter((p) => p.side === me.side);
  const tools = (
    <>
      <button aria-pressed={showTable} onClick={() => setShowTable(!showTable)} title="Who plays what, and messages">
        Table{!showTable && unread > 0 ? ` (${unread} new)` : ""}
      </button>
      {mates.length > 1 && (
        <button aria-pressed={me.busy} className="secondary" onClick={() => table.setBusy(!me.busy)} title="While this is on, your team cannot end the phase; only the Commander-in-Chief can. It goes off by itself when the phase ends.">
          {me.busy ? "Still busy ✓" : "Still busy"}
        </button>
      )}
      {(status || notice) && <div className="table-alert">{status}{notice}</div>}
      {showTable && (
        <div className="table-box" role="dialog" aria-label="The table">
          <div className="step-head">
            <strong>The table</strong>
            <button className="secondary" onClick={() => setShowTable(false)}>
              Close
            </button>
          </div>
          <Seats table={table} view={view} me={me} host={host} />
          <Chat table={table} view={view} me={me} />
          {host && <Invite joined={joined} />}
          {saveNow && (
            <>
              <button onClick={saveNow}>Save the game to a file</button>
              <p className="hint">Whoever opens this file can host the game from then on, and could see the secrets of both sides in it.</p>
            </>
          )}
        </div>
      )}
    </>
  );
  return (
    <Guard
      key={view.game.key}
      fallback={(error) => (
        <div className="start" role="alert">
          <h1>The game hit an error</h1>
          <p>The game goes on at the host's. Press "Go on" to open it again on your screen.</p>
          <p className="error">{error.message}</p>
          <div className="row">
            <button onClick={() => table.reopen()}>Go on</button>
            <button className="secondary" onClick={quit}>
              Leave the table
            </button>
          </div>
        </div>
      )}
    >
      {screen(content, table, view, tools, quit)}
    </Guard>
  );
}

function Lobby({ joined, table, host, view, me, onLeave, children }: { joined: Joined; table: Table; host: Host | null; view: TableView; me: PlayerInfo; onLeave(): void; children: ReactNode }) {
  const room = view.room!;
  const { setup } = room;
  const [error, setError] = useState<string | null>(null);
  const content = contentOf(setup);
  const started = room.phase === "playing";
  return (
    <div className="start together">
      <h1>The table</h1>
      <p className="sub">{started ? "The game is running. Take a seat to join in." : host ? "Invite the others, choose the game, and begin when everybody has a seat." : "Take a seat. The host begins the game."}</p>
      {children}
      <div className="start-columns">
        <div>
          <h2>Players</h2>
          <Seats table={table} view={view} me={me} host={host} />
          <h2>The game</h2>
          <div className="panel scenario">{host && !started ? <Choose host={host} setup={setup} /> : <SetupText setup={setup} content={content} />}</div>
          {error && <p className="error">{error}</p>}
          <div className="row">
            {host && !started && (
              <button disabled={!room.players.some((p) => p.side)} onClick={() => setError(host.start())}>
                Begin the game
              </button>
            )}
            {!host && !started && <p className="hint">The host begins the game.</p>}
            <button className="secondary" onClick={onLeave}>
              Leave the table
            </button>
          </div>
        </div>
        <div>
          {host && (
            <>
              <h2>Invite a player</h2>
              <Invite joined={joined} />
            </>
          )}
          <h2>Messages</h2>
          <Chat table={table} view={view} me={me} />
          <h2>The posts</h2>
          <div className="panel">
            {ROLES.map((r) => (
              <p key={r}>
                <strong>{ROLE_INFO[r].name}:</strong> {ROLE_INFO[r].job}
              </p>
            ))}
            <p className="hint">One player may hold several posts. What belongs to a post nobody holds is decided by the Commander-in-Chief.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function SetupText({ setup, content }: { setup: TableSetup; content: GameContent | null }) {
  if (!content) return <p className="error">This scenario is not in your copy of the game. Load the page again.</p>;
  const rules = [setup.logistics && "the Logistics Game", setup.air && "the Air Game", setup.setUp && "the players place their own forces", setup.optional.historicalShifts && "historical changes of assignment", setup.optional.refitPerPlane && "refit plane by plane", setup.optional.aces && "make your own aces"].filter(Boolean);
  return (
    <>
      <h3>{content.scenario.name}</h3>
      <p>{content.scenario.description}</p>
      <p className="hint">Rules: {rules.length > 0 ? `the Land Game with ${rules.join(", ")}` : "the Land Game"}.</p>
    </>
  );
}

function Choose({ host, setup }: { host: Host; setup: TableSetup }) {
  const c = contentOf(setup)!;
  const set = (change: Partial<TableSetup>) => {
    const next = { ...setup, ...change };
    const chosen = contentOf(next)!;
    const logistics = next.logistics && logisticsAvailable(chosen);
    const air = next.air && airAvailable(chosen, logistics);
    const { historicalShifts, refitPerPlane, aces } = next.optional;
    host.choose({
      ...next,
      logistics,
      air,
      setUp: next.setUp && SIDES.some((s) => setupAvailable(chosen, s)),
      optional: { historicalShifts: !!historicalShifts && (chosen.scenario.historicalShifts ?? []).length > 0, refitPerPlane: air && !!refitPerPlane, aces: air && !!aces && !chosen.scenario.noAces },
    });
  };
  const box = (label: string, on: boolean, change: Partial<TableSetup>) => (
    <label className="check">
      <input type="checkbox" checked={on} onChange={() => set(change)} />
      {label}
    </label>
  );
  const o = setup.optional;
  return (
    <>
      <label className="field side-choice">
        <span>Scenario</span>
        <select
          value={`${c.source}:${c.id}`}
          onChange={(e) => {
            const next = availableContent.find((x) => `${x.source}:${x.id}` === e.target.value);
            if (next) set({ contentId: next.id, source: next.source });
          }}
        >
          {availableContent.map((x) => (
            <option key={`${x.source}:${x.id}`} value={`${x.source}:${x.id}`}>
              {x.scenario.name}
            </option>
          ))}
        </select>
      </label>
      <p>{c.scenario.description}</p>
      {logisticsAvailable(c) && box("The full Logistics Game", setup.logistics, { logistics: !setup.logistics })}
      {airAvailable(c, setup.logistics) && box("The Air Game", setup.air, { air: !setup.air })}
      {SIDES.some((s) => setupAvailable(c, s)) && box("The players place their own forces, within the rules", setup.setUp, { setUp: !setup.setUp })}
      {(c.scenario.historicalShifts ?? []).length > 0 && box("Optional rule: historical changes of assignment", !!o.historicalShifts, { optional: { ...o, historicalShifts: !o.historicalShifts } })}
      {setup.air && box("Optional rule: refit plane by plane", !!o.refitPerPlane, { optional: { ...o, refitPerPlane: !o.refitPerPlane } })}
      {setup.air && !c.scenario.noAces && box("Optional rule: make your own aces", !!o.aces, { optional: { ...o, aces: !o.aces } })}
      <p className="hint">Without the Logistics and Air Games there is little for those two commanders to do.</p>
    </>
  );
}

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A code to be sent on, and the button that copies it. */
function CodeBox({ code, label }: { code: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="code-box">
      <textarea ref={field} readOnly rows={4} value={code} aria-label={label} onFocus={(e) => e.target.select()} />
      <button
        onClick={() =>
          navigator.clipboard.writeText(code).then(
            () => setCopied(true),
            // Where the browser does not let the page copy, the text is at least marked.
            () => field.current?.select(),
          )
        }
      >
        {copied ? "Copied ✓" : "Copy"}
      </button>
    </div>
  );
}

/** The host's part in bringing players in: an invitation goes out to each, and their replies come back in any order. */
function Invite({ joined }: { joined: Joined }) {
  const { invited } = joined;
  const [out, setOut] = useState<Invitation | null>(() => [...invited.values()].at(-1) ?? null);
  const [reply, setReply] = useState("");
  const [state, setState] = useState<"idle" | "making" | "connecting">("idle");
  const [note, setNote] = useState<string | null>(null);
  const begin = () => {
    setNote(null);
    setState("making");
    invite(joined.code)
      .then(
        (i) => {
          invited.set(i.id, i);
          setOut(i);
        },
        (e: unknown) => setNote(said(e)),
      )
      .finally(() => setState("idle"));
  };
  const accept = async () => {
    setNote(null);
    setState("connecting");
    try {
      const { id } = await readCode("reply", reply);
      const to = invited.get(id);
      if (!to) throw new Error("This reply belongs to an invitation that is used up or no longer open. Send that player a new one.");
      invited.delete(id);
      setReply("");
      setOut((o) => (o === to ? ([...invited.values()].at(-1) ?? null) : o));
      joined.admit(await to.accept(reply));
      setNote("Connected.");
    } catch (e) {
      setNote(said(e));
    }
    setState("idle");
  };
  return (
    <div className="panel invite">
      {out && (
        <>
          <p>1. Send this invitation to one player, by any chat or mail:</p>
          <CodeBox key={out.id} code={out.code} label="Invitation" />
        </>
      )}
      <button className={out ? "secondary" : undefined} disabled={state === "making"} onClick={begin}>
        {state === "making" ? "Making it…" : out ? "Invite another player" : "Make an invitation"}
      </button>
      {(out || state === "connecting") && (
        <>
          <p>2. Paste the reply they send you:</p>
          <textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} aria-label="Reply" spellCheck={false} />
          <button disabled={!reply.trim() || state === "connecting"} onClick={() => void accept()}>
            {state === "connecting" ? "Connecting…" : "Connect"}
          </button>
          {invited.size > 1 && <p className="hint">{invited.size} invitations are open. Replies may come back in any order.</p>}
        </>
      )}
      {note && <p className={note === "Connected." ? undefined : "error"} role="status">{note}</p>}
      <p className="hint">Each player needs an invitation of their own, also to come back after a lost connection. You may play on while you wait for the reply, but do not close or reload this page. The codes hold your internet addresses: send them only to people you play with.</p>
    </div>
  );
}

/** A player's part: the invitation comes in, a reply goes back. */
function Accept({ disabled, seats, onPipe }: { disabled?: boolean; /** Offer the seat this browser had at the table. */ seats?: boolean; onPipe(pipe: Pipe, table: string, old: Seat | null): void }) {
  const [text, setText] = useState("");
  const [reply, setReply] = useState<Reply | null>(null);
  const [making, setMaking] = useState(false);
  const [back, setBack] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const live = useRef<Reply | null>(null);
  const old = reply && seats ? seatAt(reply.table) : null;
  const done = useRef<(pipe: Pipe) => void>(() => {});
  done.current = (pipe) => {
    // The connection now belongs to the table.
    live.current = null;
    onPipe(pipe, reply!.table, old && back ? old : null);
  };
  useEffect(() => () => live.current?.cancel(), []);
  const make = async () => {
    setError(null);
    setMaking(true);
    try {
      const r = await answer(text);
      live.current = r;
      setReply(r);
      r.pipe.then(
        (pipe) => (live.current === r ? done.current(pipe) : pipe.close()),
        (e: unknown) => {
          if (live.current !== r) return;
          live.current = null;
          setReply(null);
          setError(said(e));
        },
      );
    } catch (e) {
      setError(said(e));
    }
    setMaking(false);
  };
  return (
    <div className="invite">
      {!reply && (
        <>
          <textarea rows={4} value={text} placeholder="Paste the invitation the host sent you" aria-label="Invitation" spellCheck={false} onChange={(e) => setText(e.target.value)} />
          <button disabled={disabled || making || !text.trim()} onClick={() => void make()}>
            {making ? "Making the reply…" : "Make the reply"}
          </button>
        </>
      )}
      {reply && (
        <>
          <p>Send this reply back to the host. The table opens here by itself once the host has pasted it, so keep this page open.</p>
          <CodeBox code={reply.code} label="Reply" />
          {old && (
            <label className="check">
              <input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} />
              Go back to the seat you had there ({old.name})
            </label>
          )}
          <button
            className="secondary"
            onClick={() => {
              live.current = null;
              reply.cancel();
              setReply(null);
              setText("");
            }}
          >
            Start over
          </button>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** Who sits where. Players take and leave their own posts here. */
function Seats({ table, view, me, host }: { table: Table; view: TableView; me: PlayerInfo; host: Host | null }) {
  const room = view.room!;
  const started = room.phase === "playing";
  const here = (side: Side) => room.players.filter((p) => p.side === side);
  const taken = (side: Side) => new Set(here(side).filter((p) => p !== me && p.here).flatMap((p) => p.roles));
  const line = (p: PlayerInfo) => (
    <li key={p.id} className={p.here ? undefined : "away"}>
      <strong>{p.name}</strong>
      {p === me && " (you)"}
      {p.host && ", host"}
      {p.side && p.roles.length > 0 && `: ${p.roles.length === ROLES.length ? "all posts" : p.roles.map((r) => ROLE_INFO[r].short).join(", ")}`}
      {!p.here && " · away"}
      {p.busy && p.side === me.side && " · still busy"}
      {host && !p.host && (
        <button
          className="secondary"
          onClick={() => {
            if (window.confirm(`Take ${p.name} from the table? Their posts become free.`)) host.remove(p.id);
          }}
        >
          Remove
        </button>
      )}
    </li>
  );
  const without = room.players.filter((p) => !p.side);
  return (
    <div className="seats">
      {SIDES.map((side) => (
        <div key={side} className="panel">
          <h3>{SIDE_NAMES[side]}</h3>
          <ul>{here(side).map(line)}</ul>
          {here(side).length === 0 && <p className="hint">Nobody yet: the computer plays this side.</p>}
          {me.side === side ? (
            <div className="posts">
              {ROLES.map((r) => {
                const mine = me.roles.includes(r);
                return (
                  <label key={r} className="check" title={ROLE_INFO[r].job}>
                    <input type="checkbox" checked={mine} disabled={!mine && taken(side).has(r)} onChange={() => table.sit(side, mine ? me.roles.filter((x) => x !== r) : [...me.roles, r])} />
                    {ROLE_INFO[r].name}
                  </label>
                );
              })}
            </div>
          ) : (
            !(started && me.side) && (
              <button onClick={() => table.sit(side, ROLES.filter((r: Role) => !taken(side).has(r)))}>Join the {SIDE_NAMES[side]}</button>
            )
          )}
        </div>
      ))}
      {without.length > 0 && <ul>{without.map(line)}</ul>}
    </div>
  );
}

function Chat({ table, view, me }: { table: Table; view: TableView; me: PlayerInfo }) {
  const [text, setText] = useState("");
  const [to, setTo] = useState<"all" | "side">("all");
  const target = me.side ? to : "all";
  const end = useRef<HTMLDivElement>(null);
  const count = view.chat.length;
  useEffect(() => {
    if (end.current) end.current.scrollTop = end.current.scrollHeight;
  }, [count]);
  const lines = useMemo(() => view.chat.map((c, i) => (
    <p key={i}>
      <strong>{c.name}</strong>
      {c.to === "side" && <em> (to your side)</em>}: {c.text}
    </p>
  )), [view.chat]);
  return (
    <form
      className="panel chat"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim() || view.status !== "joined") return;
        table.say(target, text.trim());
        setText("");
      }}
    >
      <div className="chat-lines" ref={end} role="log" aria-label="Messages">
        {lines.length > 0 ? lines : <p className="hint">No messages yet.</p>}
      </div>
      <div className="row">
        <select value={target} disabled={!me.side} onChange={(e) => setTo(e.target.value as "all" | "side")} aria-label="Who reads it">
          <option value="all">To everybody</option>
          <option value="side">To your side</option>
        </select>
        <input type="text" value={text} maxLength={MAX_CHAT} onChange={(e) => setText(e.target.value)} aria-label="Message" />
        <button>Send</button>
      </div>
    </form>
  );
}
