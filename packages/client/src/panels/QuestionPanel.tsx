/**
 * A choice in the middle of a command, mostly in combat: who takes the losses, how far to fall
 * back, who fires at tanks and who assaults, what the guns fire at. What the
 * game would do is filled in, so taking it is one click.
 */
import type { ReactNode } from "react";
import { useState } from "react";
import type { Answer, BarrageOrder, BarrageTarget, Command, GameContent, GameEvent, GameState, HexId, Question, Side, SiteKind, Unit } from "@desert/engine";
import { absorbed, answerError, barrageTargets, elementType, knownTarget, landGuns, optionalInAssault, sentIn, shoreGuns } from "@desert/engine";
import { AIR_TARGETS, hexName, squadronName, vehicleName } from "../describe";
import { things } from "../plurals";
import { AirQuestion, isAirQuestion } from "./AirQuestions";
import { FightLog, UnitLine } from "./Battle";
import { Term } from "./Term";

export interface QuestionProps {
  content: GameContent;
  state: GameState;
  human: Side;
  question: Question;
  fight: readonly GameEvent[];
  dispatch(cmd: Command): void;
}

/** One entry of a unit's list in words: the battalion inside a formation, and what it has. */
export function elementName(content: GameContent, u: Unit | undefined, at: number): string {
  const e = u?.elements[at];
  if (!u || !e) return "?";
  const own = e.group ? u.members.find((m) => m.id === e.group)?.name : undefined;
  const type = elementType(content, e).name;
  // Most battalions inside a formation are called after what they have: once is enough.
  if (own?.replace(/ \d+$/, "").endsWith(`: ${type}`)) return own;
  return `${own ?? u.name}: ${type}`;
}

const CAUSES: Readonly<Record<Extract<Question, { ask: "losses" }>["cause"], { text: string; term: string }>> = {
  barrage: { text: "The barrage hit home", term: "barrage" },
  antiArmor: { text: "Anti-tank fire hit your vehicles", term: "antiArmor" },
  assault: { text: "Losses in the close assault", term: "assaultLosses" },
  guns: { text: "Forward guns were overrun or damaged", term: "assaultLosses" },
  standing: { text: "Losses for standing fast", term: "retreatCombat" },
  patrol: { text: "A patrol cost you", term: "patrol" },
};

type Props = QuestionProps;

export function QuestionPanel(p: Props) {
  const { question: q } = p;
  const body =
    isAirQuestion(q) ? <AirQuestion {...p} q={q} /> : q.ask === "losses" ? <Losses {...p} q={q} /> : q.ask === "fallBack" ? <FallBack {...p} q={q} /> : q.ask === "assignment" ? <Assignment {...p} q={q} /> : q.ask === "handOver" ? <HandOver {...p} q={q} /> : q.ask === "place" ? <Place {...p} q={q} /> : q.ask === "describe" ? <Describe {...p} q={q} /> : q.ask === "announce" ? <Announce {...p} q={q} /> : q.ask === "repair" ? <Repair {...p} q={q} /> : q.ask === "mend" ? <Mend {...p} q={q} /> : q.ask === "assign" ? <Assign {...p} q={q} /> : q.ask === "pick" ? <Pick {...p} q={q} /> : q.ask === "choose" ? <Choose {...p} q={q} /> : q.ask === "lanes" ? <Lanes {...p} q={q} /> : q.ask === "shipDamage" ? <ShipDamage {...p} q={q} /> : q.ask === "withdraw" ? <Withdraw {...p} q={q} /> : <Guns {...p} q={q} />;
  return (
    <>
      {body}
      {p.fight.length > 0 && (
        <section aria-label="The battle so far">
          <h3>The battle so far</h3>
          <FightLog content={p.content} state={p.state} human={p.human} events={p.fight} />
        </section>
      )}
    </>
  );
}

type Of<A extends Question["ask"]> = Props & { q: Extract<Question, { ask: A }> };

/** Confirm, or let the game make this kind of choice until the combat is over. */
export function Buttons({ p, answer, label }: { p: Props; answer: Answer; label: string }) {
  const error = answerError(p.question, answer);
  return (
    <div className="actions">
      <button className="secondary" onClick={() => p.dispatch({ type: "Answer", side: p.human, answer: { ...p.question.suggested, rest: true } })}>
        Decide all questions like this for me
      </button>
      <button disabled={!!error} onClick={() => p.dispatch({ type: "Answer", side: p.human, answer })}>
        {label}
      </button>
      {error && <span className="warn">{error}.</span>}
    </div>
  );
}

export function Count({ value, max, onChange, label }: { value: number; max: number; onChange(n: number): void; label: string }) {
  return (
    <input
      type="number"
      aria-label={label}
      min={0}
      max={max}
      value={value}
      onChange={(e) => onChange(Math.max(0, Math.min(max, Math.floor(Number(e.target.value) || 0))))}
    />
  );
}

const put = (list: readonly number[], i: number, n: number) => list.map((x, k) => (k === i ? n : x));
const round = (n: number) => Math.round(n * 10) / 10;

function Losses(p: Of<"losses">) {
  const { q, state, content } = p;
  const [take, setTake] = useState<readonly number[]>(q.suggested.take);
  const cause = CAUSES[q.cause];
  return (
    <div className="battle">
      <h3>
        {cause.text} {q.items.some((i) => state.units[i.unitId]?.hex === q.hex) ? "in" : "in the fight for"} {hexName(content, q.hex)}
      </h3>
      <p>
        <Term id={cause.term}>Losses</Term> worth at least <strong>{round(q.points)}</strong> point{q.points === 1 ? "" : "s"} have to come off these. Who takes them?
      </p>
      <table>
        <thead>
          <tr>
            <th>Battalion</th>
            <th>Has</th>
            <th>Each absorbs</th>
            <th>Loses</th>
          </tr>
        </thead>
        <tbody>
          {q.items.map((x, i) => {
            const name = elementName(content, state.units[x.unitId], x.at);
            return (
              <tr key={i}>
                <td>
                  {name}
                  {x.quarter && <span className="hint"> (at most a quarter of the losses)</span>}
                </td>
                <td>{x.toe}</td>
                <td>{round(x.worth)}</td>
                <td>
                  <Count label={`Losses of ${name}`} value={take[i]!} max={x.toe} onChange={(n) => setTake(put(take, i, n))} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p>
        Chosen: {round(absorbed(q, take))} of {round(q.points)}.
      </p>
      <Buttons p={p} answer={{ ask: "losses", take }} label="Take these losses" />
    </div>
  );
}


function Repair(p: Of<"repair">) {
  const { q, content } = p;
  const [orders, setOrders] = useState(q.suggested.orders);
  const set = (i: number, next: Partial<(typeof orders)[number]>) => setOrders(orders.map((o, k) => (k === i ? { ...o, ...next } : o)));
  return (
    <div className="battle">
      <h3>Repair and towing</h3>
      <p>
        Say how many points of each wreck to <Term id="repair">repair</Term> where they are and how many to tow towards the nearest facility. What was towed is not repaired in this Stage. The rest is left alone.
        {p.state.logistics ? " Repairs use up stores and fuel, whether they succeed or not." : ""}
      </p>
      <table>
        <thead>
          <tr>
            <th>Wreck</th>
            <th>Repair</th>
            <th>Tow</th>
          </tr>
        </thead>
        <tbody>
          {q.rows.map((r, i) => {
            const o = orders[i]!;
            const name = `${things(r.toe, vehicleName(content, r.type))}, ${r.destroyed ? "destroyed" : "broken down"}, ${hexName(content, r.hex)}`;
            return (
              <tr key={r.id}>
                <td>{name}</td>
                <td>{r.repair ? <Count label={`Repair ${name}`} value={o.repair} max={r.toe} onChange={(n) => set(i, { repair: n, tow: Math.min(o.tow, r.toe - n) })} /> : "\u2013"}</td>
                <td>
                  {r.options.length > 0 ? (
                    <>
                      <Count label={`Tow ${name}`} value={o.tow} max={r.toe} onChange={(n) => set(i, { tow: n, repair: Math.min(o.repair, r.toe - n), to: o.to ?? r.options[0]! })} /> to{" "}
                      <select aria-label={`Tow ${name} to`} value={o.to ?? r.options[0]!} onChange={(e) => set(i, { to: e.target.value })}>
                        {r.options.map((h) => (
                          <option key={h} value={h}>
                            {hexName(content, h)}
                          </option>
                        ))}
                      </select>
                    </>
                  ) : (
                    "\u2013"
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Buttons p={p} answer={{ ask: "repair", orders }} label="Give these orders" />
    </div>
  );
}

function Mend(p: Of<"mend">) {
  const { q, content } = p;
  const [pick, setPick] = useState(q.suggested.pick);
  const text = (t: (typeof q.options)[number]) => (["light", "medium", "heavy"] as const).filter((k) => t[k] > 0).map((k) => `${t[k]} ${k}`).join(" and ");
  return (
    <div className="battle">
      <h3>Trucks repaired at {hexName(content, q.hex)}</h3>
      <label className="field">
        <span>
          Which <Term id="repair">Truck Points</Term>
        </span>
        <select value={pick} onChange={(e) => setPick(Number(e.target.value))}>
          {q.options.map((t, i) => (
            <option key={i} value={i}>
              {text(t)}
            </option>
          ))}
        </select>
      </label>
      <Buttons p={p} answer={{ ask: "mend", pick }} label="Repair these" />
    </div>
  );
}

function Assign(p: Of<"assign">) {
  const { q, state, content } = p;
  const [shares, setShares] = useState<readonly number[]>(q.suggested.shares);
  const [more, setMore] = useState(false);
  const shown = q.options.map((id, i) => ({ id, i })).filter(({ i }) => more || i < 8 || shares[i]! > 0);
  return (
    <div className="battle">
      <h3>
        {things(q.toe, vehicleName(content, q.type))} at {hexName(content, q.hex)}
      </h3>
      <p>
        <Term id="replacements">Replacement points</Term> are meant for a unit from the start and travel to it. Share them out among the units that have room, the nearest first.
      </p>
      {shown.map(({ id, i }) => {
        const u = state.units[id];
        if (!u) return null;
        return (
          <label key={id} className="field">
            {u.name}, {hexName(content, u.hex)}
            <Count label={`For ${u.name}`} value={shares[i]!} max={q.toe} onChange={(n) => setShares(put(shares, i, n))} />
          </label>
        );
      })}
      {!more && shown.length < q.options.length && (
        <button className="secondary" onClick={() => setMore(true)}>
          Show all {q.options.length} units
        </button>
      )}
      <Buttons p={p} answer={{ ask: "assign", shares }} label="Assign them" />
    </div>
  );
}

/** One of a few ways to go. */
function Pick(p: Of<"pick">) {
  const { q, content } = p;
  const [pick, setPick] = useState(q.suggested.pick);
  const where = hexName(content, q.hex);
  const text: { title: string; body: ReactNode; option(o: (typeof q.options)[number]): string; done: string } =
    q.about === "supplyFlees"
      ? {
          title: `The enemy has come up to your supply unit at ${where}`,
          body: (
            <>
              A <Term id="supplyUnit">supply unit</Term> with trucks to spare may drive off before it is taken.
            </>
          ),
          option: (o) => (o.hex === q.hex ? "It stays" : `It drives to ${hexName(content, o.hex!)}`),
          done: "Do this",
        }
      : q.about === "raiderSlips"
      ? {
          title: `The enemy drives into the hex of your raiders at ${where}`,
          body: (
            <>
              Your <Term id="desertRaiders">desert raiders</Term> may slip away before the enemy looks for them. If they stay, a 6 finds them.
            </>
          ),
          option: (o) => (o.hex === q.hex ? "They stay" : `They go to ${hexName(content, o.hex!)}`),
          done: "Do this",
        }
      : q.about === "maltaFlak"
      ? {
          title: "Anti-aircraft guns for Malta?",
          body: <>Once a month one anti-aircraft replacement point may go to Malta: a heavy one is worth four AA Points there, a light one a single point.</>,
          option: (o) => ["None this month", "A light point", "A heavy point"][o.n!]!,
          done: "Decide",
        }
      : q.about === "maltaDefence"
      ? {
          title: "Enemy planes are coming to Malta",
          body: <>Your ready fighters on the island may meet them. Those that fly have to be refitted afterwards.</>,
          option: (o) => (o.n === 0 ? "They stay on the ground" : `${o.n} fighters go up`),
          done: "Give the order",
        }
      : q.about === "raidedTruck"
      ? {
          title: `Raiders have caught your convoy at ${where}`,
          body: <>One Truck Point is lost. You say of which kind; the raiders then choose what was on it.</>,
          option: (o) => `A ${["light", "medium", "heavy"][o.n!]} one`,
          done: "Give it up",
        }
      : q.about === "raidedCargo"
      ? {
          title: `Your raiders have caught a convoy at ${where}`,
          body: <>The enemy loses a Truck Point. You say what was on it.</>,
          option: (o) => ["ammunition", "fuel", "stores", "water", "replacements on their way to the front"][o.n!]!,
          done: "Burn it",
        }
      : q.about === "raidedPlanes"
      ? {
          title: `Your raiders are among the planes at ${where}`,
          body: <>A tenth of the planes there go up in flames. You say of which type first.</>,
          option: (o) => `${o.n} ${content.rules.air?.aircraft[o.type!]?.name ?? o.type}`,
          done: "Burn them",
        }
      : q.about === "searchRaider"
      ? {
          title: `Enemy raiders at ${where}`,
          body: (
            <>
              Your unit has come across <Term id="desertRaiders">desert raiders</Term>. It may look for them for 1 CP, once a Stage, and finds them on a 6.
            </>
          ),
          option: (o) => (o.n === 0 ? "Leave them alone" : "Look for them"),
          done: "Do this",
        }
      : q.about === "convoyReacts"
      ? {
          title: `The enemy has come up to your convoy at ${where}`,
          body: <>Trucks that stand with your troops may drive off now. If the troops are beaten and leave, the enemy takes the trucks that stay.</>,
          option: (o) => (o.hex === q.hex ? "It stays" : `It drives to ${hexName(content, o.hex!)}`),
          done: "Do this",
        }
      : q.about === "harborAttack"
      ? {
          title: "Attack the fleet at Alexandria?",
          body: (
            <>
              Without the Air Game you have a few <Term id="fleetBombardment">attacks on the harbor</Term> in the whole game, one a Stage at most. They hit the ships that stay in port this Stage.
            </>
          ),
          option: (o) => (o.n === 0 ? "Not now" : `Attack (${o.n} left)`),
          done: "Give the order",
        }
      : {
          title: "New supply units",
          body: <>So many arrive at once that some may come in at {where} instead of the first port.</>,
          option: (o) => (o.n === 0 ? "None there" : `${o.n} at ${where}`),
          done: "Land them so",
        };
  return (
    <div className="battle">
      <h3>{text.title}</h3>
      <p>{text.body}</p>
      <p>
        <select aria-label={text.title} value={pick} onChange={(e) => setPick(Number(e.target.value))}>
          {q.options.map((o, i) => (
            <option key={i} value={i}>
              {text.option(o)}
            </option>
          ))}
        </select>
      </p>
      <Buttons p={p} answer={{ ask: "pick", pick }} label={text.done} />
    </div>
  );
}

const TARGET_NAMES: Record<string, string> = { bomb: "Bombers", recon: "Reconnaissance planes", transport: "Transports", drop: "Planes with an airdrop", fighter: "Fighters on patrol", strafe: "Strafers and dive-bombers", armor: "Armor", gun: "Guns", infantry: "Infantry" };

/** What the flak fires at (46.27), or whom bombs pin (41.31). */
function Choose(p: Of<"choose">) {
  const { q, content, state } = p;
  const [picks, setPicks] = useState<readonly number[]>(q.suggested.picks);
  const where = hexName(content, q.hex);
  const flak = q.about === "flak";
  return (
    <div className="battle">
      <h3>{flak ? `Your flak at ${where}` : `Your bombs fall at ${where}`}</h3>
      <p>
        {flak ? (
          <>
            Your <Term id="flak">anti-aircraft guns</Term> may fire at as many of these missions as you like. Each needs its own ammunition.
          </>
        ) : (
          <>
            They <Term id="pinned">pin</Term> {q.most} battalion{q.most === 1 ? "" : "s"}; a tank or gun battalion counts as two, a company as a third. Units you know of are named, of the others you only learn their class.
          </>
        )}
      </p>
      {q.items.map((x, i) => (
        <label key={i} className="check">
          <input type="checkbox" checked={picks.includes(i)} onChange={(e) => setPicks(e.target.checked ? [...picks, i].sort((a, b) => a - b) : picks.filter((n) => n !== i))} />
          {flak ? `${TARGET_NAMES[x.kind] ?? x.kind}: ${x.planes}${x.night ? " at night" : ""}` : `${x.unitId ? `${state.units[x.unitId]?.name ?? x.unitId}, ` : ""}${TARGET_NAMES[x.kind] ?? x.kind} ${q.items.slice(0, i + 1).filter((y) => y.kind === x.kind && y.unitId === x.unitId).length}`}
          {flak ? "" : ` (counts as ${x.worth})`}
        </label>
      ))}
      <Buttons p={p} answer={{ ask: "choose", picks }} label={flak ? "Fire" : "Pin them"} />
    </div>
  );
}

/** Which units or squadrons leave the theatre (20.82, 20.85, 34.85). */
function Withdraw(p: Of<"withdraw">) {
  const { q, content } = p;
  const [ids, setIds] = useState<readonly string[]>(q.suggested.ids);
  const one = q.count === 1;
  const planes = q.what === "squadrons";
  return (
    <div className="battle">
      <h3>{q.instead ? `${planes ? squadronName(q.instead) : q.instead} is due to go home` : `${q.count} ${planes ? (one ? "squadron" : "squadrons") : one ? "unit" : "units"} ${one ? "has" : "have"} to go home`}</h3>
      <p>
        {q.instead ? (
          <>
            It cannot make its <Term id="withdrawals">withdrawal</Term> as it is and would be lost. One of the same kind that can leave may go in its place.
          </>
        ) : (
          <>
            The <Term id="withdrawals">withdrawal</Term> schedule leaves you the choice. {planes ? "Planes and pilots go along." : "Those that cannot leave as they are will be lost."}
          </>
        )}
      </p>
      <table>
        <thead>
          <tr>
            <th />
            <th>{planes ? "Squadron" : "Unit"}</th>
            <th>{planes ? "Ready planes" : "TOE"}</th>
            <th>Where</th>
          </tr>
        </thead>
        <tbody>
          {q.options.map((o) => (
            <tr key={o.id}>
              <td>
                <input
                  type={one ? "radio" : "checkbox"}
                  aria-label={planes ? squadronName(o.name) : o.name}
                  checked={ids.includes(o.id)}
                  onChange={(e) => setIds(one ? [o.id] : e.target.checked ? [...ids, o.id] : ids.filter((x) => x !== o.id))}
                />
              </td>
              <td>{planes ? squadronName(o.name) : o.name}</td>
              <td>
                {o.toe} of {o.max}
              </td>
              <td>
                {hexName(content, o.hex)}
                {!o.able && <span className="warn"> would be lost</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Buttons p={p} answer={{ ask: "withdraw", ids }} label={one ? "Send this one" : "Send these"} />
    </div>
  );
}

/** Damage points spread over the enemy's ships. */
function ShipDamage(p: Of<"shipDamage">) {
  const { q, state } = p;
  const [take, setTake] = useState<readonly number[]>(q.suggested.take);
  const left = q.points - take.reduce((n, x) => n + x, 0);
  return (
    <div className="battle">
      <h3>{q.points} damage point{q.points === 1 ? "" : "s"} on the enemy's ships</h3>
      <p>
        Every point takes one off a ship's guns. One with none left is sunk; one below half its printed rating cannot leave <Term id="fleet">port</Term> until it is repaired.
      </p>
      {q.ships.map((s, i) => {
        const ship = state.ships.find((x) => x.id === s.id);
        return (
          <label key={s.id} className="field">
            {ship?.name ?? s.id} (guns {s.gun} of {ship?.faceGun ?? s.gun})
            <input type="number" min={0} max={s.gun} value={take[i] ?? 0} onChange={(e) => setTake(take.map((n, j) => (j === i ? Math.max(0, Math.min(s.gun, Number(e.target.value) || 0)) : n)))} />
          </label>
        );
      })}
      {left !== 0 && <p className="hint">{left > 0 ? `${left} still to spread` : `${-left} too many`}</p>}
      <Buttons p={p} answer={{ ask: "shipDamage", take }} label="Hit them" />
    </div>
  );
}

/** Which ports the convoys of the simple supply rules sail to. */
function Lanes(p: Of<"lanes">) {
  const { q, content } = p;
  const [load, setLoad] = useState(q.suggested.load);
  const [people, setPeople] = useState(q.suggested.people);
  const set = (lane: number, next: { units?: number; points?: number; depots?: number }) => setLoad(load.map((l) => (l.lane === lane ? { ...l, ...next } : l)));
  const lanes = content.scenario.logistics?.lanes ?? [];
  const rear = content.scenario.logistics?.rear;
  const left = (k: "units" | "points" | "depots") => (q[k] ?? 0) - load.reduce((n, l) => n + (l[k] ?? 0), 0);
  const depots = q.depots ?? 0;
  const drive = (port: string) => {
    const s = rear?.stations.find((x) => x.id === port);
    return s ? `, then ${s.supplyStages ?? s.truckStages} Stages by road to the map` : "";
  };
  return (
    <div className="battle">
      <h3>Convoys to Africa, Game-Turn {q.turn}</h3>
      <p>
        {q.units} <Term id="supplyUnit">supply units</Term>
        {depots > 0 ? (
          <>
            , {depots} <Term id="depot">depots</Term> for the air force
          </>
        ) : null}
        {q.points > 0 ? (
          <>
            {" "}
            and {q.points} <Term id="motorizationPoints">motorization points</Term>
          </>
        ) : null}{" "}
        wait for ships. A convoy takes up to {q.max.units} supply units{depots > 0 ? `, ${q.max.depots ?? 0} depots` : ""} and {q.max.points} motorization points. The enemy may bomb the convoys, and hits harder the nearer to the enemy they land. What stays behind waits for the next Game-Turn.
      </p>
      <table>
        <thead>
          <tr>
            <th>Convoy</th>
            <th>Supply units</th>
            {depots > 0 && <th>Depots</th>}
            {q.points > 0 && <th>Motorization points</th>}
          </tr>
        </thead>
        <tbody>
          {load.map((l) => {
            const lane = lanes.find((x) => x.id === l.lane);
            const name = lane?.name ?? `Lane ${l.lane}`;
            return (
              <tr key={l.lane}>
                <td>
                  {name}
                  <span className="hint">{lane ? drive(lane.port) : ""}</span>
                </td>
                <td>
                  <Count label={`Supply units, ${name}`} value={l.units} max={q.max.units} onChange={(n) => set(l.lane, { units: n })} />
                </td>
                {depots > 0 && (
                  <td>
                    <Count label={`Depots, ${name}`} value={l.depots ?? 0} max={q.max.depots ?? 0} onChange={(n) => set(l.lane, { depots: n })} />
                  </td>
                )}
                {q.points > 0 && (
                  <td>
                    <Count label={`Motorization points, ${name}`} value={l.points} max={q.max.points} onChange={(n) => set(l.lane, { points: n })} />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p>
        Left behind: {left("units")} supply units{depots > 0 ? `, ${left("depots")} depots` : ""}{q.points > 0 ? `, ${left("points")} motorization points` : ""}.
      </p>
      {q.people > 0 && (
        <label className="field">
          The {q.people} <Term id="replacements">Replacement Points</Term> of that Game-Turn sail with
          <select value={people} onChange={(e) => setPeople(Number(e.target.value))}>
            {q.lanes.map((id) => (
              <option key={id} value={id}>
                {lanes.find((x) => x.id === id)?.name ?? `Lane ${id}`}
              </option>
            ))}
          </select>
        </label>
      )}
      <Buttons p={p} answer={{ ask: "lanes", load, people }} label="Send them so" />
    </div>
  );
}

function Announce(p: Of<"announce">) {
  const { q, state } = p;
  const say = (assault: boolean) => p.dispatch({ type: "Answer", side: p.human, answer: { ask: "announce", assault } });
  const names = q.against.map((id) => state.units[id]?.name ?? id).join(" and ");
  const before = (state.announced ?? []).filter((a) => a.unitId !== q.unitId && q.against.some((id) => a.against.includes(id))).map((a) => state.units[a.unitId]?.name ?? a.unitId);
  return (
    <div className="battle">
      <h3>
        {state.units[q.unitId]?.name} has caught {names}
      </h3>
      <p>
        Your unit is much faster. If it announces a <Term id="closeAssault">close assault</Term> on them now, they cannot <Term id="reaction">react</Term> and slip away, but it has to make that assault in this Combat Segment.
      </p>
      {before.length > 0 && (
        <p className="hint">
          {before.join(" and ")} {before.length === 1 ? "has" : "have"} already announced one. Each unit that comes up gives them a new chance to slip away, so you are asked again.
        </p>
      )}
      <div className="actions">
        <button className="secondary" onClick={() => say(false)}>
          Let them react
        </button>
        <button onClick={() => say(true)}>Announce the assault</button>
      </div>
    </div>
  );
}

function HandOver(p: Of<"handOver">) {
  const { q, content } = p;
  const [take, setTake] = useState<readonly number[]>(q.suggested.take);
  const sum = q.items.reduce((n, x, i) => n + take[i]! * x.worth, 0);
  return (
    <div className="battle">
      <h3>Part of your losses in {hexName(content, q.hex)} fell into enemy hands</h3>
      <p>
        Points worth at least <strong>{round(q.points)}</strong>: men become <Term id="prisoners">prisoners</Term>, tanks and guns can be used against you. Which are they?
      </p>
      {q.items.map((x, i) => {
        const name = content.elementTypes[x.type]?.name ?? x.type;
        return (
          <label key={i} className="field">
            {name}, {x.toe} lost, worth {round(x.worth)} each
            <Count label={`${name} captured`} value={take[i]!} max={x.toe} onChange={(n) => setTake(put(take, i, n))} />
          </label>
        );
      })}
      <p>
        Chosen: {round(sum)} of {round(q.points)}.
      </p>
      <Buttons p={p} answer={{ ask: "handOver", take }} label="These were captured" />
    </div>
  );
}

function Place(p: Of<"place">) {
  const { q, content } = p;
  const [to, setTo] = useState<HexId>(q.suggested.to ?? q.from);
  const wreck = q.what === "wreck";
  const what = wreck ? `${q.points} ${content.elementTypes[q.type ?? ""]?.name ?? "vehicle"} point${q.points === 1 ? "" : "s"}` : `${q.points} prisoner point${q.points === 1 ? "" : "s"}`;
  return (
    <div className="battle">
      <h3>
        You captured {what}, now at {hexName(content, q.from)}
      </h3>
      <p>
        {wreck ? <Term id="repair">Wrecked vehicles</Term> : <Term id="prisoners">Prisoners</Term>} may be taken up to three hexes away at once.
      </p>
      <label className="field">
        Where to
        <select value={to} onChange={(e) => setTo(e.target.value)}>
          {q.options.map((h) => (
            <option key={h} value={h}>
              {hexName(content, h)}
              {h === q.from ? " (stay there)" : ""}
            </option>
          ))}
        </select>
      </label>
      {wreck && (
        <button className="secondary" onClick={() => p.dispatch({ type: "Answer", side: p.human, answer: { ask: "place", to: null } })}>
          Destroy them
        </button>
      )}
      <Buttons p={p} answer={{ ask: "place", to }} label="Take them there" />
    </div>
  );
}

function Describe(p: Of<"describe">) {
  const { q, content } = p;
  const [told, setTold] = useState<Readonly<Record<string, number>>>(() => Object.fromEntries(q.suggested.told.map((t) => [t.id, t.toe])));
  const n = Math.min(q.count, q.items.length);
  return (
    <div className="battle">
      <h3>{q.planes ? "Enemy planes look at" : "An enemy patrol looks into"} {hexName(content, q.hex)}</h3>
      <p>
        {q.planes ? (
          <>
            They have found <strong>{n}</strong> of your battalions there. You
          </>
        ) : (
          <>
            It learns about <strong>{n}</strong> of your battalions there. You pick them, and
          </>
        )}{" "}
        may give their strength up to two points too high or too low. <Term id="patrol">Patrols</Term> cannot tell a <Term id="dummyTanks">dummy tank battalion</Term> from a real one.
      </p>
      {q.items.map((x) => (
        <label key={x.id} className="check">
          <input
            type="checkbox"
            checked={x.id in told}
            onChange={(e) => setTold(e.target.checked ? { ...told, [x.id]: Math.max(x.least, Math.min(x.most, x.toe)) } : Object.fromEntries(Object.entries(told).filter(([id]) => id !== x.id)))}
          />{" "}
          {x.name}
          {x.dummy ? "" : ` (really ${x.toe})`}{" "}
          {x.id in told && (
            <select aria-label={`Strength told for ${x.name}`} value={told[x.id]} onChange={(e) => setTold({ ...told, [x.id]: Number(e.target.value) })}>
              {Array.from({ length: x.most - x.least + 1 }, (_, i) => x.least + i).map((v) => (
                <option key={v} value={v}>
                  {v} TOE
                </option>
              ))}
            </select>
          )}
        </label>
      ))}
      <Buttons p={p} answer={{ ask: "describe", told: Object.entries(told).map(([id, toe]) => ({ id, toe })) }} label="Tell them this" />
    </div>
  );
}

function FallBack(p: Of<"fallBack">) {
  const { q, state, content } = p;
  const [to, setTo] = useState<HexId>(q.suggested.to);
  const u = state.units[q.unitId];
  return (
    <div className="battle">
      <h3>
        {u?.name} has to fall back {q.hexes} hex{q.hexes === 1 ? "" : "es"}
      </h3>
      {u && <UnitLine content={content} unit={u} />}
      <p>
        <Term id="retreatCombat">Every hex it does not go</Term> costs it more of its strength.
      </p>
      <label className="field">
        Where to
        <select value={to} onChange={(e) => setTo(e.target.value)}>
          {q.options.map((o) => (
            <option key={o.to} value={o.to}>
              {o.to === u?.hex ? "Stand fast" : hexName(content, o.to)}: {o.extraPct > 0 ? `another ${o.extraPct}% lost` : "no further losses"}{o.abandons ? ", across the salt marsh, leaving its vehicles behind" : ""}
            </option>
          ))}
        </select>
      </label>
      <Buttons p={p} answer={{ ask: "fallBack", to }} label="Confirm" />
    </div>
  );
}

function Assignment(p: Of<"assignment">) {
  const { q, state, content } = p;
  const [antiArmor, setAntiArmor] = useState<readonly number[]>(q.suggested.antiArmor);
  const [assault, setAssault] = useState<readonly number[]>(q.suggested.assault);
  const sum = (list: readonly number[], f: (r: (typeof q.rows)[number]) => number) => round(q.rows.reduce((n, r, i) => n + list[i]! * f(r), 0));
  // Points of a unit that attack elsewhere count as well, and are not known here.
  const entry = (r: (typeof q.rows)[number]) => state.units[r.unitId]?.elements[r.at];
  const split = q.rows.some((r) => (entry(r)?.toe ?? r.toe) > r.toe);
  // A unit of which nothing goes is not part of the assault.
  const goes = (i: number) => antiArmor[i]! + assault[i]!;
  const part = new Set(q.rows.filter((_, i) => goes(i) > 0).map((r) => r.unitId));
  const sent = sentIn(q.rows.flatMap((r, i) => (part.has(r.unitId) ? [{ toe: r.toe, goes: goes(i), optional: !!entry(r) && optionalInAssault(elementType(content, entry(r)!)) }] : [])));
  const pinned = [...new Set(q.rows.map((r) => r.unitId))].flatMap((id) => state.units[id]?.elements.flatMap((e, i) => (e.pinned && e.toe > 0 && elementType(content, e).kind !== "hq" ? [elementName(content, state.units[id], i)] : [])) ?? []);
  return (
    <div className="battle">
      <h3>
        {q.attacking ? "Your assault on" : "The enemy assaults"} {hexName(content, q.target)}
      </h3>
      <p>
        Say what each battalion does: fire at <Term id="antiArmor">armor</Term>, fight in the <Term id="closeAssault">close assault</Term>, or neither.
        {q.enemyArmor ? " As far as you know, the enemy has armor there." : " You know of no armor there."} You cannot be sure: if there turns out to be none, no more than half of the points set to fire at it can join the close assault.
        {q.attacking
          ? " With less than half of your points sent in, it is a probe."
          : " Troops held back spend no ammunition but share the losses; with nobody in the fight, all of them run."}
      </p>
      <table>
        <thead>
          <tr>
            <th>Battalion</th>
            <th>Has</th>
            <th>Fire at armor</th>
            <th>Close assault</th>
          </tr>
        </thead>
        <tbody>
          {q.rows.map((r, i) => {
            const name = elementName(content, state.units[r.unitId], r.at);
            return (
              <tr key={i}>
                <td>{name}</td>
                <td>{r.toe}</td>
                <td>
                  {r.antiArmor > 0 ? (
                    <>
                      <Count label={`${name} firing at armor`} value={antiArmor[i]!} max={r.toe} onChange={(n) => { setAntiArmor(put(antiArmor, i, n)); setAssault(put(assault, i, Math.min(assault[i]!, r.toe - n))); }} /> × {round(r.antiArmor)}
                    </>
                  ) : (
                    "\u2013"
                  )}
                </td>
                <td>
                  {r.assault ? (
                    <>
                      <Count label={`${name} in the close assault`} value={assault[i]!} max={r.toe} onChange={(n) => { setAssault(put(assault, i, n)); setAntiArmor(put(antiArmor, i, Math.min(antiArmor[i]!, r.toe - n))); }} /> × {round(r.rating)}
                    </>
                  ) : (
                    "\u2013"
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p>
        In raw points: {sum(antiArmor, (r) => r.antiArmor)} at armor, {sum(assault, (r) => r.rating)} in the close assault.
      </p>
      {q.attacking && !split && sent.probe && (
        <p className="warn">
          Only {sent.going} of the {sent.able} points that could go are sent in, less than half: this will be a <Term id="probe">probe</Term>.
        </p>
      )}
      {pinned.length > 0 && <p className="hint">Pinned by the barrage and out of this fight: {pinned.join(", ")}.</p>}
      <Buttons p={p} answer={{ ask: "assignment", antiArmor, assault }} label="Into battle" />
    </div>
  );
}

/** What a unit's guns fire at: nothing, a hex as the gunners see fit, all together at a kind of battalion, or at a reported unit. */
export function aimText(aims: Readonly<Record<BarrageTarget, number>>): { value: BarrageTarget; label: string }[] {
  const names = { infantry: "infantry battalion", armor: "armored battalion", gun: "gun battalion" } as const;
  return (["infantry", "armor", "gun"] as const).filter((k) => aims[k] > 0).map((k) => ({ value: k, label: `one of ${aims[k]} ${names[k]}${aims[k] === 1 ? "" : "s"}` }));
}

/** Reported enemy units in a hex, which guns may pick by name (12.23). */
export function reported(state: GameState, human: Side, hex: HexId): Unit[] {
  return Object.values(state.units).filter((u) => u.side !== human && u.hex === hex && knownTarget(state, human, u.id));
}

/** `hex|class|unit` of a gun's aim, as the pick lists hold it. */
export function groupShots(picks: Readonly<Record<string, string>>): BarrageOrder[] {
  const out = new Map<string, string[]>();
  for (const [id, v] of Object.entries(picks)) if (v) out.set(v, [...(out.get(v) ?? []), id]);
  return [...out].map(([v, units]) => {
    const [target, aim, at] = v.split("|");
    if (aim?.startsWith("site:")) return { target: target!, units, site: aim.slice(5) as SiteKind };
    return { target: target!, units, ...(aim ? { aim: aim as BarrageTarget } : {}), ...(at ? { at } : {}) };
  });
}

/** An order to fire at ships, without the guns that already have a target inland. */
function seawardOnly(content: GameContent, state: GameState, b: BarrageOrder, inland: boolean): BarrageOrder {
  const id = b.units[0]!;
  const u = state.units[id];
  if (!inland || !u) return b;
  const guns = (b.guns?.[id] ?? shoreGuns(content, u)).filter((i) => !landGuns(content, u).includes(i));
  return guns.length > 0 ? { ...b, guns: { [id]: guns } } : { ...b, units: [] };
}

function Guns(p: Of<"barrage">) {
  const { q, state, content, human } = p;
  const [ships, setShips] = useState<Readonly<Record<string, HexId>>>(() => Object.fromEntries((q.suggested.ships ?? []).map((o) => [o.shipId, o.target])));
  const [atShips, setAtShips] = useState<Readonly<Record<string, BarrageOrder>>>(() => Object.fromEntries(q.suggested.barrages.flatMap((b) => (b.atShips ? b.units.map((id) => [id, b]) : []))));
  const [picks, setPicks] = useState<Readonly<Record<string, string>>>(() => Object.fromEntries(q.suggested.barrages.filter((b) => !b.atShips).flatMap((b) => b.units.map((id) => [id, `${b.target}|${b.aim ?? ""}|${b.at ?? ""}`]))));
  return (
    <div className="battle">
      <h3>Your guns can answer</h3>
      <p>
        The enemy stands next to them. A <Term id="barrage">barrage</Term> can pin or thin out who is about to attack, but it uses ammunition. Guns with the same target fire together.
      </p>
      {q.guns.map((g) => {
        const u = state.units[g.unitId];
        if (!u) return null;
        return (
          <label key={g.unitId} className="field">
            {u.name}
            <select value={picks[g.unitId] ?? ""} onChange={(e) => setPicks({ ...picks, [g.unitId]: e.target.value })}>
              <option value="">Hold fire</option>
              {g.targets.map((h) => (
                <optgroup key={h} label={hexName(content, h)}>
                  <option value={`${h}||`}>{hexName(content, h)}: as the gunners see fit</option>
                  {aimText(barrageTargets(content, state, h, human)).map((a) => (
                    <option key={a.value} value={`${h}|${a.value}|`}>
                      {hexName(content, h)}: {a.label}
                    </option>
                  ))}
                  {reported(state, human, h).map((e) => (
                    <option key={e.id} value={`${h}||${e.id}`}>
                      {hexName(content, h)}: {e.name}
                    </option>
                  ))}
                </optgroup>
              ))}
              {(g.sites ?? []).flatMap((t) =>
                t.kinds.map((k) => (
                  <option key={`${t.hex}${k}`} value={`${t.hex}|site:${k}|`}>
                    {hexName(content, t.hex)}: {AIR_TARGETS[k]}
                  </option>
                )),
              )}
            </select>
            <UnitLine content={content} unit={u} />
            {g.ships && (
              <span className="check">
                <input
                  type="checkbox"
                  aria-label={`${u.name}: fire at the ships`}
                  checked={!!atShips[g.unitId]}
                  onChange={(e) => {
                    const { [g.unitId]: _old, ...rest } = atShips;
                    // With a target inland as well, only guns that cannot fire there turn to the sea.
                    setAtShips(e.target.checked ? { ...rest, [g.unitId]: { target: u.hex, units: [g.unitId], atShips: true, guns: { [g.unitId]: shoreGuns(content, u) } } } : rest);
                  }}
                />
                at the ships off the coast
              </span>
            )}
          </label>
        );
      })}
      {(q.warships ?? []).map((w) => (
        <label key={w.shipId} className="field">
          {state.ships.find((s) => s.id === w.shipId)?.name ?? w.shipId}
          <select
            value={ships[w.shipId] ?? ""}
            onChange={(e) => {
              const { [w.shipId]: _old, ...rest } = ships;
              setShips(e.target.value ? { ...rest, [w.shipId]: e.target.value } : rest);
            }}
          >
            <option value="">Hold fire</option>
            {w.targets.map((h) => (
              <option key={h} value={h}>
                {hexName(content, h)}
              </option>
            ))}
          </select>
        </label>
      ))}
      <Buttons p={p} answer={{ ask: "barrage", barrages: [...groupShots(picks), ...Object.values(atShips).map((b) => seawardOnly(content, state, b, !!picks[b.units[0]!]))].filter((b) => b.units.length > 0), ships: Object.entries(ships).map(([shipId, target]) => ({ shipId, target })) }} label="Give these orders" />
    </div>
  );
}
