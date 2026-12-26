/** Choices that come up while the planes are in the air, and on the fields when the enemy comes near. */
import { useState } from "react";
import type { Answer, Question } from "@desert/engine";
import { hexName, squadronName } from "../describe";
import { Buttons, Count, type QuestionProps } from "./QuestionPanel";
import { Term } from "./Term";

type Of<A extends Question["ask"]> = QuestionProps & { q: Extract<Question, { ask: A }> };
const put = <T,>(list: readonly T[], i: number, n: T) => list.map((x, k) => (k === i ? n : x));
const planes = (n: number) => `${n} ${n === 1 ? "plane" : "planes"}`;
const seen = (o: { readonly fighters: boolean; readonly others: boolean }) => (o.fighters && o.others ? "fighters and other planes" : o.fighters ? "fighters" : "planes without fighters");

export const AIR_QUESTIONS = ["scramble", "intercept", "airBattle", "groundUnit", "newPlanes", "escape", "matchUp", "maltaRaid"] as const;
type AirAsk = (typeof AIR_QUESTIONS)[number];
export const isAirQuestion = (q: Question): q is Extract<Question, { ask: AirAsk }> => (AIR_QUESTIONS as readonly string[]).includes(q.ask);

export function AirQuestion(p: QuestionProps & { q: Extract<Question, { ask: AirAsk }> }) {
  const { q } = p;
  switch (q.ask) {
    case "scramble":
      return <Scramble {...p} q={q} />;
    case "intercept":
      return <Intercept {...p} q={q} />;
    case "airBattle":
      return <AirBattle {...p} q={q} />;
    case "groundUnit":
      return <GroundUnit {...p} q={q} />;
    case "newPlanes":
      return <NewPlanes {...p} q={q} />;
    case "maltaRaid":
      return <MaltaRaid {...p} q={q} />;
    case "matchUp":
      return <MatchUp {...p} q={q} />;
    case "escape":
      return <Escape {...p} q={q} />;
  }
}

function Scramble(p: Of<"scramble">) {
  const { q, content } = p;
  const [pick, setPick] = useState(q.suggested.pick);
  return (
    <div className="battle">
      <h3>Squadron {squadronName(q.squadronId)} may scramble</h3>
      <p>
        {planes(q.planes)} {q.planes === 1 ? "stands" : "stand"} by to <Term id="cap">scramble</Term>
        {q.night ? " tonight" : ""}. Which enemy mission {q.planes === 1 ? "does it" : "do they"} go for?
      </p>
      {q.options.map((o, i) => (
        <label key={o.hex} className="check">
          <input type="radio" checked={pick === i} onChange={() => setPick(i)} />
          {hexName(p.content, o.hex)}: {seen(o)}, found on {o.need >= 6 ? "any roll" : `a roll of ${o.need} or less`}
        </label>
      ))}
      <label className="check">
        <input type="radio" checked={pick === null} onChange={() => setPick(null)} />
        Stay on the ground, ready for the next Stage
      </label>
      <Buttons p={p} answer={{ ask: "scramble", pick }} label={pick === null ? "Stay on the ground" : `Go for ${hexName(content, q.options[pick]!.hex)}`} />
    </div>
  );
}

const ROLE_WORDS = { bomb: "bomb the field", flak: "bomb its guns", strafe: "strafe the planes there", escort: "escort" } as const;

/** Who raids which of Malta's air facilities, and how (44.24-44.29). */
function MaltaRaid(p: Of<"maltaRaid">) {
  const { q, content, state } = p;
  const [groups, setGroups] = useState(q.suggested.groups);
  const answer: Answer = { ask: "maltaRaid", groups: groups.filter((g) => g.planes > 0) };
  const change = (i: number, x: Partial<(typeof groups)[number]>) => setGroups(put(groups, i, { ...groups[i]!, ...x }));
  const from = (r: (typeof q.rows)[number]) => (r.from === "base" ? "Italy and Sicily" : r.from === "outside" ? "strategic forces" : `${r.from}, ${hexName(content, state.air!.squadrons.find((s) => s.id === r.from)?.hex ?? "")}`);
  return (
    <div className="battle">
      <h3>The raid on Malta</h3>
      <p>
        These planes may go. Losses fall only on those in play: the strategic forces never lose any. Of each type no more may come from Africa than from the other two together. You may still call the raid off, but the{" "}
        <Term id="malta">Availability Level</Term> is used.
      </p>
      {q.rows.map((r, row) => (
        <div key={row} className="choice">
          <strong>
            {r.max} {content.rules.air?.aircraft[r.type]?.name ?? r.type}
          </strong>{" "}
          <span className="hint">({from(r)})</span>
          {groups.map((g, i) =>
            g.row !== row ? null : (
              <div key={i} className="row">
                <Count label="Planes" value={g.planes} max={r.max} onChange={(n) => change(i, { planes: n })} />
                <select aria-label="Task" value={g.role} onChange={(e) => change(i, { role: e.target.value as typeof g.role })}>
                  {r.can.map((x) => (
                    <option key={x} value={x}>
                      {ROLE_WORDS[x]}
                    </option>
                  ))}
                </select>
                <select aria-label="Air facility" value={g.field} onChange={(e) => change(i, { field: e.target.value })}>
                  {q.fields.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}, level {f.level}
                    </option>
                  ))}
                </select>
              </div>
            ),
          )}{" "}
          <button className="link" onClick={() => setGroups([...groups, { row, planes: 0, role: r.can[0]!, field: q.fields[0]!.id }])}>
            {groups.some((g) => g.row === row) ? "Send some elsewhere" : "Send some"}
          </button>
        </div>
      ))}
      <Buttons p={p} answer={answer} label={answer.groups.length > 0 ? "Send them" : "Call the raid off"} />
    </div>
  );
}

function Intercept(p: Of<"intercept">) {
  const { q, content } = p;
  const [pick, setPick] = useState(q.suggested.pick);
  return (
    <div className="battle">
      <h3>Patrol over {hexName(content, q.hex)}</h3>
      <p>
        {q.must
          ? `Your ${q.planes} fighters on offensive patrol find no enemy in their own hex and have to attack one of the missions next to it.`
          : `Enemy planes on their way elsewhere pass your ${q.planes} fighters on offensive patrol. The patrol may attack one mission, and then goes home.`}
      </p>
      {q.options.map((o, i) => (
        <label key={o.target} className="check">
          <input type="radio" checked={pick === i} onChange={() => setPick(i)} />
          The mission over {hexName(content, o.target)}: {seen(o)}
        </label>
      ))}
      {!q.must && (
        <label className="check">
          <input type="radio" checked={pick === null} onChange={() => setPick(null)} />
          Let them pass
        </label>
      )}
      <Buttons p={p} answer={{ ask: "intercept", pick }} label={pick === null ? "Let them pass" : "Attack"} />
    </div>
  );
}

const KIND_WORDS = { cap: "cover", capOffensive: "offensive patrol", scramble: "scrambled", strafe: "strafing", bomb: "bombing", suppress: "against the flak", recon: "reconnaissance", transport: "transport", drop: "airdrop" } as const;

function AirBattle(p: Of<"airBattle">) {
  const { q, content } = p;
  const [abort, setAbort] = useState<readonly number[]>(q.suggested.abort);
  const [drop, setDrop] = useState<readonly boolean[]>(q.suggested.drop);
  const [fight, setFight] = useState(q.suggested.fight);
  const answer: Answer = { ask: "airBattle", fight, abort, drop };
  const home = abort.reduce((n, x) => n + x, 0);
  const canDrop = q.rows.some((r) => r.canDrop);
  return (
    <div className="battle">
      <h3>
        Planes of both sides over {hexName(content, q.hex)}
        {q.night ? " at night" : ""}
      </h3>
      <p>
        The enemy has {planes(q.enemy.fighters)} on fighter missions and {q.enemy.others} on others.{" "}
        {q.rows.some((r) => r.mayAbort) ? (
          <>
            Before the <Term id="airCombat">air combat</Term> you may send planes home: they drop their mission, but are not shot at.
          </>
        ) : (
          <>
            None of your planes here can turn back before the <Term id="airCombat">air combat</Term>.
          </>
        )}
      </p>
      <table>
        <thead>
          <tr>
            <th>Planes</th>
            <th>Mission</th>
            <th>Turn back</th>
            {canDrop && <th>Drop</th>}
          </tr>
        </thead>
        <tbody>
          {q.rows.map((r, i) => {
            const name = content.rules.air?.aircraft[r.type]?.name ?? r.type;
            return (
              <tr key={i}>
                <td>
                  {r.planes} {name} <span className="hint">({squadronName(r.squadronId)})</span>
                </td>
                <td>{KIND_WORDS[r.kind]}</td>
                <td>
                  {r.mayAbort ? (
                    <>
                      <Count label={`${name} turning back`} value={abort[i]!} max={r.planes} onChange={(n) => setAbort(put(abort, i, n))} />
                      {r.behindScreen && <span className="hint"> behind {q.screen} fighter{q.screen === 1 ? " that stays" : "s that stay"}</span>}
                    </>
                  ) : (
                    <span className="hint">{r.kind === "capOffensive" ? "has to fight" : "too slow to get away"}</span>
                  )}
                </td>
                {canDrop && (
                  <td>
                    {r.canDrop && (
                      <label className="check">
                        <input type="checkbox" checked={drop[i]!} onChange={(e) => setDrop(put(drop, i, e.target.checked))} />
                        {r.canDrop === "tanks" ? "fuel tanks: fight better, reach less far home" : "bombs: fight as fighters, no bombing"}
                      </label>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!q.must && (
        <label className="check">
          <input type="checkbox" checked={!fight} onChange={(e) => setFight(!e.target.checked)} />
          Do not seek a fight. If the enemy does not either, all planes over the hex go home.
        </label>
      )}
      <Buttons p={p} answer={answer} label={home > 0 ? `Send ${planes(home)} home and go on` : "Go on"} />
    </div>
  );
}

function MatchUp(p: Of<"matchUp">) {
  const { q, content } = p;
  const [foe, setFoe] = useState(q.suggested.foe);
  const name = (t: string) => content.rules.air?.aircraft[t]?.name ?? t;
  const row = (t: string) => {
    const x = content.rules.air?.aircraft[t];
    return x ? `${x.name} (TacAir ${x.tacair}, maneuver ${x.maneuver})` : t;
  };
  return (
    <div className="battle">
      <h3>Fighter against fighter over {hexName(content, q.hex)}</h3>
      <p>
        You have more fighters and choose who takes on whom in the <Term id="airCombat">air combat</Term>. Every enemy fighter needs an opponent before any gets a second.
      </p>
      <table>
        <tbody>
          {q.attackers.map((a, i) => (
            <tr key={i}>
              <td>
                {row(a.type)}
                {a.rating > 0 && <span className="hint">, pilot rated {a.rating}</span>}
              </td>
              <td>
                <select aria-label={`Opponent of ${name(a.type)} ${i + 1}`} value={foe[i]} onChange={(e) => setFoe(put(foe, i, Number(e.target.value)))}>
                  {q.defenders.map((t, k) => (
                    <option key={k} value={k}>
                      {k + 1}. {row(t)}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Buttons p={p} answer={{ ask: "matchUp", foe }} label="Fight like this" />
    </div>
  );
}

function GroundUnit(p: Of<"groundUnit">) {
  const { q, content, state } = p;
  const [to, setTo] = useState(q.suggested.to);
  const field = (h: string) => state.air?.facilities.some((f) => f.hex === h && f.level > 0);
  return (
    <div className="battle">
      <h3>The enemy is next to the field at {hexName(content, q.hex)}</h3>
      <p>
        No troops of yours stand between the enemy and the ground crews of squadron {squadronName(q.squadronId)}. They have to leave now. Planes that are still on the field stay behind, and are captured if the enemy gets there.
      </p>
      <select aria-label="Where they drive" value={to ?? ""} onChange={(e) => setTo(e.target.value || null)}>
        {q.options.map((h) => (
          <option key={h} value={h}>
            {hexName(content, h)}
            {field(h) ? "" : " (no air facility)"}
          </option>
        ))}
        <option value="">stay, and be lost with the planes</option>
      </select>
      <Buttons p={p} answer={{ ask: "groundUnit", to }} label={to ? "Drive there" : "Stay"} />
    </div>
  );
}

function NewPlanes(p: Of<"newPlanes">) {
  const { q, content } = p;
  const [to, setTo] = useState(q.suggested.to);
  return (
    <div className="battle">
      <h3>New planes arrive</h3>
      <p>
        Planes left to the game go to <Term id="aircraft">squadrons</Term> that are short of them, the rest to a base in the rear.
        {Object.entries(q.limit).map(([h, n]) => ` ${hexName(content, h)} takes ${n === 0 ? "no more" : `${n} more`} now.`)}
      </p>
      <table>
        <tbody>
          {q.rows.map((r, i) => {
            const name = content.rules.air?.aircraft[r.type]?.name ?? r.type;
            return (
              <tr key={i}>
                <td>
                  {r.planes} {name}
                </td>
                <td>
                  <select aria-label={`Base for ${name}`} value={to[i] ?? ""} onChange={(e) => setTo(put(to, i, e.target.value || null))}>
                    <option value="">where they are needed</option>
                    {r.bases.map((h) => (
                      <option key={h} value={h}>
                        {hexName(content, h)}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Buttons p={p} answer={{ ask: "newPlanes", to }} label="Send them there" />
    </div>
  );
}

function Escape(p: Of<"escape">) {
  const { q, content } = p;
  return (
    <div className="battle">
      <h3>The enemy is next to the field at {hexName(content, q.hex)}</h3>
      <p>
        Squadron {squadronName(q.squadronId)} has {planes(q.planes)} ready there. Do they try to get away in an <Term id="flight">emergency flight</Term>? A die for each plane decides whether it gets off the ground.
      </p>
      <Buttons p={p} answer={{ ask: "escape", fly: true }} label="Fly out" />
      <button className="secondary" onClick={() => p.dispatch({ type: "Answer", side: p.human, answer: { ask: "escape", fly: false } })}>
        Stay on the field
      </button>
    </div>
  );
}
