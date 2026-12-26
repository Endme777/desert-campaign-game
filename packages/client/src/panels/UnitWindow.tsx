/** The window for managing one unit: its log sheet, the units it stands with, and every order the rules know for it. */
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import type { Command, GameContent, GameState, HexId, Side, Unit } from "@desert/engine";
import { tankSquad, bareHeadquarters, battleGroupError, chartPlaces, combatToe, hasPlaceFor, defendsItself, headquartersInDanger, hexDistance, isRommel, mustUnassign } from "@desert/engine";
import { hexName, SIZE_NAMES } from "../describe";
import { statusOf } from "../forces";
import type { OrderGroup, UnitOrder } from "../orders";
import { battleGroupMates, counterFor, notMyMovement, unitOrders } from "../orders";
import { Term } from "./Term";
import { UnitFacts, UnitStrengths } from "./UnitSheet";
import { count, things } from "../plurals";

interface Props {
  content: GameContent;
  /** The player's own view. */
  state: GameState;
  human: Side;
  unitId: string;
  busy: boolean;
  error: string | null;
  onManage(id: string): void;
  onShow(unit: Unit): void;
  onCommand(cmd: Command): void;
  onClose(): void;
}

const GROUPS: readonly { readonly id: OrderGroup; readonly name: string }[] = [
  { id: "readiness", name: "Readiness" },
  { id: "organization", name: "Organization" },
  { id: "replacements", name: "Replacements" },
  { id: "engineers", name: "Engineers" },
  { id: "supplies", name: "Supplies here" },
  { id: "special", name: "Special orders" },
];

export function UnitWindow(props: Props) {
  const { content, state, human, busy, onCommand } = props;
  // A unit taken into a formation is managed there from then on.
  const unit = counterFor(state, props.unitId);
  const orders = useMemo(() => (unit ? unitOrders(content, state, human, unit.id) : []), [content, state, human, unit]);
  // An order that cannot be taken back is asked about first.
  const [sure, setSure] = useState<string | null>(null);
  const { onClose } = props;
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const gone = !unit || unit.side !== human;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (!unit || gone) return null;

  const mine = Object.values(state.units).filter((u) => u.side === human);
  const here = mine.filter((u) => u.hex === unit.hex);
  const parent = unit.assignedTo ? counterFor(state, unit.assignedTo) : undefined;
  const family = mine.filter((u) => u.id !== unit.id && u.hex !== unit.hex && (u.id === parent?.id || u.assignedTo === unit.id || (unit.assignedTo !== null && u.assignedTo === unit.assignedTo)));
  const closed = busy ? "The computer is playing" : notMyMovement(state, human);
  const of = (g: OrderGroup) => orders.filter((o) => o.group === g);
  const button = (o: UnitOrder, className = "secondary") =>
    o.sure && sure === o.id ? (
      <span key={o.id}>
        <span className="warn">{o.sure}</span>{" "}
        <button className="secondary" onClick={() => setSure(null)}>
          Go back
        </button>{" "}
        <button disabled={busy || o.blocked !== null} onClick={() => { setSure(null); onCommand(o.command); }}>
          {o.label}
        </button>
      </span>
    ) : (
      <button key={o.id} className={className} disabled={busy || o.blocked !== null} title={o.blocked ?? undefined} onClick={() => (o.sure ? setSure(o.id) : onCommand(o.command))}>
        {o.term ? <Term id={o.term}>{o.label}</Term> : o.label}
      </button>
    );
  const list = (os: readonly UnitOrder[]) =>
    os.map((o) => (
      <div key={o.id} className="order">
        {button(o)}
        {o.blocked && o.blocked !== closed && <span className="hint">{o.blocked}</span>}
      </div>
    ));

  const sections: Record<OrderGroup, ReactNode> = {
    readiness: (
      <>
        {unit.reserve === 2 && (
          <p className="hint">
            In <Term id="reserve">Reserve II</Term>: the game asks in the Reserve Release Segment whether to release it.
          </p>
        )}
        {unit.morale < unit.trainedMorale && (
          <p className="hint">
            <Term id="training">Training</Term>: {count(unit.trainingStages, "Stage")} counted towards the next point of morale.
          </p>
        )}
        {list(of("readiness"))}
      </>
    ),
    organization: content.rules.organization ? <Organization {...props} unit={unit} parent={parent} orders={of("organization")} button={button} list={list} closed={closed} /> : null,
    replacements: <Replacements content={content} state={state} human={human} unit={unit} orders={list(of("replacements"))} />,
    engineers: of("engineers").length > 0 ? list(of("engineers")) : null,
    supplies: of("supplies").length > 0 ? list(of("supplies")) : null,
    special: of("special").length > 0 ? list(of("special")) : null,
  };
  const entry = (u: Unit, where: boolean) => (
    <li key={u.id}>
      <button className={u.id === unit.id ? "pick on" : "pick"} aria-current={u.id === unit.id} onClick={() => props.onManage(u.id)}>
        {u.name}
        <span className="hint">
          {where ? hexName(content, u.hex) : `${combatToe(content, u)} TOE`}
          {statusOf(content, u).length > 0 && `, ${statusOf(content, u).join(", ")}`}
        </span>
      </button>
    </li>
  );
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label={`Manage ${unit.name}`} onClick={onClose}>
      <div className="modal unit-window" onClick={(e) => e.stopPropagation()}>
        <div className="step-head">
          <strong>{unit.name}</strong>
          <div className="row">
            <button className="secondary" onClick={() => props.onShow(unit)}>
              Show on the map
            </button>
            <button onClick={onClose}>Close</button>
          </div>
        </div>
        <div className="unit-cols">
          <nav aria-label="Units">
            <h3>At {hexName(content, unit.hex)}</h3>
            <ul>{here.map((u) => entry(u, false))}</ul>
            {family.length > 0 && (
              <>
                <h3>Same formation, elsewhere</h3>
                <ul>{family.map((u) => entry(u, true))}</ul>
              </>
            )}
          </nav>
          <div className="panel sheet">
            <p>
              <Term id="unitSize">{SIZE_NAMES[unit.size]}</Term>
            </p>
            <UnitFacts content={content} state={state} unit={unit} />
            <UnitStrengths content={content} unit={unit} />
          </div>
          <div className="orders">
            {bareHeadquarters(content, unit) && !isRommel(content, unit) && <BareHeadquarters {...props} unit={unit} />}
            {closed && <p className="warn">{busy ? "The computer is playing. Orders are possible again in your own movement." : `${closed}. Until then you can only look.`}</p>}
            {props.error && <p className="error">{props.error}</p>}
            {GROUPS.map(
              (g) =>
                sections[g.id] && (
                  <section key={g.id}>
                    <h3>{g.name}</h3>
                    {sections[g.id]}
                  </section>
                ),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Organization(
  props: Props & {
    unit: Unit;
    parent: Unit | undefined;
    orders: readonly UnitOrder[];
    button(o: UnitOrder, className?: string): ReactNode;
    list(os: readonly UnitOrder[]): ReactNode;
    closed: string | null;
  },
) {
  const { content, state, human, unit, parent, orders, button, list, busy, closed } = props;
  const places = chartPlaces(content, state, unit);
  const names = content.rules.organization?.chartNames ?? {};
  const label = (c: string) => names[c] ?? c;
  const over = mustUnassign(content, state, unit);
  const leaving = orders.filter((o) => o.command.type === "Unassign");
  const joining = orders.filter((o) => !o.about);
  const toe = (id: string) => unit.elements.reduce((n, e) => n + (e.group === id ? e.toe : 0), 0);
  // Blocked for the same reason in every row: said once.
  const why = (o: UnitOrder) => {
    const m = unit.members.find((x) => x.id === o.about);
    const text = m && o.blocked ? o.blocked.replace(m.name, "it") : o.blocked;
    return text && text[0]!.toUpperCase() + text.slice(1);
  };
  const detach = orders.filter((o) => o.command.type === "Detach").map(why);
  const common = detach.length > 1 && detach.every((w) => w === detach[0]) ? detach[0]! : null;
  const reasons = (id: string) => orders.filter((o) => o.about === id && o.blocked && o.blocked !== closed && o.command.type !== "Unassign").map(why).filter((w) => w !== common);
  // Inside the formation's own window its name in front of every battalion says nothing.
  const short = (name: string) => (name.startsWith(`${unit.name}: `) ? name.slice(unit.name.length + 2) : name);
  return (
    <>
      {parent && (
        <p>
          Belongs to{" "}
          <button className="link" onClick={() => props.onManage(parent.id)}>
            {parent.name}
          </button>{" "}
          ({hexName(content, parent.hex)}).{parent.hex !== unit.hex && " To attach it, bring both to the same hex."}
        </p>
      )}
      {places && (
        <p className="hint">
          <Term id="orgChart">Make-up</Term>: {label(unit.orgType!)}, {places.filled} assigned units in its {places.places.length} places
          {places.assigned > places.filled ? ` (and ${places.assigned - places.filled} from before that fit none)` : ""}:{" "}
          {places.places.map((p) => p.of.map(label).join(" or ") + (p.upTo ? ` (up to ${p.upTo} small units)` : "")).join("; ")}
        </p>
      )}
      {over && leaving.length > 0 && (
        <div className="warn">
          <p>
            Its make-up has changed: {over.count} {over.count === 1 ? "unit has" : "units have"} to leave. Pick before you move anything, or the weakest go.
          </p>
          {list(leaving)}
        </div>
      )}
      {unit.members.length > 0 && (
        <table className="members">
          <caption>
            Units inside
            {common && common !== closed && <span className="hint where">None can be detached now. {common}.</span>}
          </caption>
          <tbody>
            {unit.members.map((m) => (
              <tr key={m.id}>
                <td>
                  {short(m.name)}
                  {m.under ? (
                    <span className="hint"> (with {short(unit.members.find((x) => x.id === m.under)?.name ?? "")})</span>
                  ) : (
                    m.assignedTo !== unit.id && <span className="hint"> (attached)</span>
                  )}
                  {reasons(m.id).map((r) => (
                    <span key={r} className="hint where">
                      {r}
                    </span>
                  ))}
                </td>
                <td>{toe(m.id)}</td>
                <td>{orders.filter((o) => o.about === m.id && o.command.type !== "Unassign").map((o) => button(o, "jump"))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list(joining)}
      {unit.members.length === 0 && joining.length === 0 && !unit.garrison && <p className="hint">No formation in this hex to attach it to.</p>}
      <BattleGroup key={unit.id} content={content} state={state} human={human} unit={unit} busy={busy} onCommand={props.onCommand} />
    </>
  );
}

/** What a headquarters without troops can still do, and which units could fill it again (3.33-3.36, 19.62). */
function BareHeadquarters({ content, state, human, unit, onManage }: Props & { unit: Unit }) {
  const free =
    unit.orgType && content.rules.organization
      ? Object.values(state.units)
          .filter((u) => u.side === human && u.members.length === 0 && !u.garrison && !u.abroad && (u.size === "battalion" || u.size === "company") && combatToe(content, u) > 0)
          .filter((u) => (u.assignedTo === null || !state.units[u.assignedTo]) && hasPlaceFor(content, state, unit, u))
          .sort((a, b) => hexDistance(a.hex, unit.hex) - hexDistance(b.hex, unit.hex) || a.name.localeCompare(b.name))
          .slice(0, 6)
      : [];
  const own = Object.values(state.units).filter((u) => u.assignedTo === unit.id);
  if (tankSquad(content, unit)) {
    return (
      <div className={headquartersInDanger(content, state, unit) ? "warn" : "hint"}>
        <p>
          It mends tanks of its own army in its hex, even destroyed ones, or tows them. It cannot fight, takes no room in a stack and keeps out of enemy zones of
          control. Alone next to the enemy it is lost, and comes back {content.rules.repair?.squads?.returnTurns} Game-Turns later.
        </p>
      </div>
    );
  }
  return (
    <div className={headquartersInDanger(content, state, unit) ? "warn" : "hint"}>
      <p>
        {unit.cadre ? "All its troops are lost, only the headquarters is left. " : "A headquarters without troops in it. "}
        It cannot attack, has no zone of control and takes no room in a stack.{" "}
        {defendsItself(content, unit)
          ? "Alone in its hex it can hold off a weak attack, but a strong one will capture it."
          : headquartersInDanger(content, state, unit)
            ? "It stands alone next to the enemy and will be captured: move it away."
            : "Alone next to the enemy it is captured."}
      </p>
      {unit.cadre && own.length === 0 && (
        <p>{free.length > 0 ? "The lost battalions do not come back, but these units could take their places. Bring one to the same hex, then attach it from its own window before anything moves:" : "The lost battalions do not come back. Independent battalions can take their places; none that fits is on the map now."}</p>
      )}
      {unit.cadre && own.length === 0 && (
        <ul>
          {free.map((u) => (
            <li key={u.id}>
              <button className="link" onClick={() => onManage(u.id)}>
                {u.name}
              </button>{" "}
              ({hexName(content, u.hex)})
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Pick the units that form a battle group with this one (19.7). */
function BattleGroup({ content, state, human, unit, busy, onCommand }: { content: GameContent; state: GameState; human: Side; unit: Unit; busy: boolean; onCommand(cmd: Command): void }) {
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const mates = battleGroupMates(content, state, human, unit.id);
  if (mates.length === 0 && battleGroupError(content, state, human, [unit.id])) return null;
  const ids = [unit.id, ...mates.filter((u) => chosen.includes(u.id)).map((u) => u.id)];
  const why = battleGroupError(content, state, human, ids);
  return (
    <div className="choice">
      <p>
        <Term id="battleGroup">Battle group</Term> {mates.length > 0 ? "with:" : "of this unit alone"}
      </p>
      {mates.map((u) => (
        <label key={u.id} className="check">
          <input type="checkbox" checked={chosen.includes(u.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, u.id] : chosen.filter((x) => x !== u.id))} />
          {u.name}
        </label>
      ))}
      <button className="secondary" disabled={busy || why !== null} onClick={() => onCommand({ type: "FormBattleGroup", side: human, unitIds: ids })}>
        Form the battle group
      </button>
      {why && ids.length > 1 && <p className="hint">{why}</p>}
    </div>
  );
}

/** What the unit is missing, and what is on its way to it. */
function Replacements({ content, state, human, unit, orders }: { content: GameContent; state: GameState; human: Side; unit: Unit; orders: ReactNode }) {
  const name = (type: string) => content.elementTypes[type]?.name ?? type;
  const missing = new Map<string, number>();
  for (const e of unit.elements) if (e.toe < e.max) missing.set(e.type, (missing.get(e.type) ?? 0) + e.max - e.toe);
  const coming = state.replacements.filter((r) => r.side === human && r.unitId === unit.id);
  const where = (hex: HexId) => (hex === unit.hex ? "here" : `at ${hexName(content, hex)}`);
  const due = (state.production?.due ?? []).filter((d) => d.side === human && [d.type, ...(d.fits ?? [])].some((t) => t && missing.has(t)));
  return (
    <>
      <p>
        {missing.size === 0 ? (bareHeadquarters(content, unit) && !tankSquad(content, unit) ? "No troops to replace: the headquarters is at full " : "At full ") : "Missing from full "}
        <Term id="toeStrength">strength</Term>
        {missing.size > 0 && `: ${[...missing].map(([t, n]) => things(n, name(t))).join(", ")}`}.
      </p>
      {coming.map((r) => (
        <p key={r.id}>
          On their way: {r.toe} {name(r.type)} {where(r.hex)}
          {r.trainingLeft > 0 ? `, ${count(r.trainingLeft, "Stage")} of training left` : ""}.
        </p>
      ))}
      {missing.size > 0 && (
        <p className="hint">
          <Term id="replacements">Replacement points</Term> go to the nearest unit with room for them by themselves.
          {due.length > 0 && ` Planned for the army: ${due.map((d) => `${d.points} ${d.label} in Game-Turn ${d.turn}`).join(", ")}.`}
        </p>
      )}
      {orders}
    </>
  );
}
