import type { AiDifficulty, AiPosture, AiSettings } from "@desert/ai";
import { AI_DIFFICULTIES, AI_POSTURES } from "@desert/ai";
import type { Topic } from "@desert/engine";
import { TOPICS } from "@desert/engine";
import { setComfort, TEXT_SIZES, useComfort } from "../comfort";
import type { Visuals } from "../visuals";
import { VisualSwitches } from "./MapToolbar";

export interface Options {
  readonly ai: AiSettings;
  /** Show the computer's moves one by one, or skip straight to the report. */
  readonly animate: boolean;
  /** Pause between the computer's moves, in milliseconds. */
  readonly delayMs: number;
  /** Choices in the middle of combat the player makes; the game makes the others. */
  readonly asks: readonly Topic[];
}

const TOPIC_NAMES: readonly { id: Topic; label: string }[] = [
  { id: "losses", label: "Who takes your losses" },
  { id: "retreat", label: "How far and where your units fall back after an assault" },
  { id: "assignment", label: "Which troops fire at armor, assault or stay out of it" },
  { id: "barrage", label: "What your guns answer a barrage or an assault with" },
  { id: "captures", label: "Where captured vehicles and prisoners go, and what of your losses falls into enemy hands" },
  { id: "patrol", label: "What enemy patrols are told, and who is lost to patrols" },
  { id: "announce", label: "Whether a fast unit announces an assault, so that slower ones next to it cannot slip away" },
  { id: "repair", label: "Which wrecks are repaired, towed or left, and where they are towed to" },
  { id: "replacements", label: "Which units replacements are meant for" },
  { id: "fleet", label: "The fleet: when to attack Alexandria harbor, and how damage is spread over the ships" },
  { id: "air", label: "The air war: scrambles, patrols, turning back, ground crews, where new planes go" },
  { id: "withdrawals", label: "Which units and squadrons go home when the schedule leaves a choice" },
  { id: "supply", label: "Simple supply: where the convoys land, and whether supply units drive off from the enemy" },
];

const HANDLING = [
  { id: "safeColours", label: "Colors for the color-blind", hint: "Blue against orange instead of green against red, for the sides, the strength bars and the map views." },
  { id: "lessMotion", label: "Less motion", hint: "Units jump to their place, dice lie still, and no flashes or drifting storms." },
  { id: "confirmMoves", label: "Moves take a second click", hint: "The first click shows the way and the cost, the second one on the same hex moves. On a touch screen it is always so." },
] as const;

const KEY = "desert.options.v1";

export function loadOptions(fallback: Options): Options {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const { asksKnown = [], ...saved } = JSON.parse(raw) as Partial<Options> & { asksKnown?: Topic[] };
    // Kinds of choice added to the game since the options were stored start switched on.
    const asks = [...(saved.asks ?? []), ...TOPICS.filter((t) => !asksKnown.includes(t) && !saved.asks?.includes(t))];
    return { ...fallback, ...saved, asks };
  } catch {
    return fallback;
  }
}

export function storeOptions(o: Options) {
  localStorage.setItem(KEY, JSON.stringify({ ...o, asksKnown: TOPICS }));
}

export function OptionsPanel({ options, onChange, visuals, onVisuals }: { options: Options; onChange(o: Options): void; visuals: Visuals; onVisuals(v: Visuals): void }) {
  const comfort = useComfort();
  const s = options.ai;
  const difficulty = AI_DIFFICULTIES.find((d) => d.id === s.difficulty)!;
  const posture = AI_POSTURES.find((p) => p.id === s.posture)!;
  return (
    <section className="panel">
      <label className="check">
        <input type="checkbox" checked={options.animate} onChange={(e) => onChange({ ...options, animate: e.target.checked })} />
        Show the computer's moves (off: skip straight to the report)
      </label>
      {options.animate && (
        <label className="field">
          Speed
          <select value={options.delayMs} onChange={(e) => onChange({ ...options, delayMs: Number(e.target.value) })}>
            <option value={700}>Slow</option>
            <option value={350}>Normal</option>
            <option value={120}>Fast</option>
          </select>
        </label>
      )}
      <label className="field">
        Computer opponent
        <select value={s.difficulty} onChange={(e) => onChange({ ...options, ai: { ...s, difficulty: e.target.value as AiDifficulty } })}>
          {AI_DIFFICULTIES.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">{difficulty.description}</p>
      <label className="field">
        Style
        <select value={s.posture} onChange={(e) => onChange({ ...options, ai: { ...s, posture: e.target.value as AiPosture } })}>
          {AI_POSTURES.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">{posture.description}</p>
      <details className="options">
        <summary>Decisions in combat you make yourself</summary>
        <p className="hint">The game makes those not ticked. A change counts from the next order on.</p>
        {TOPIC_NAMES.map((t) => (
          <label key={t.id} className="check">
            <input type="checkbox" checked={options.asks.includes(t.id)} onChange={(e) => onChange({ ...options, asks: e.target.checked ? [...options.asks, t.id] : options.asks.filter((x) => x !== t.id) })} />
            {t.label}
          </label>
        ))}
      </details>
      <details className="options">
        <summary>Reading and handling</summary>
        <label className="field">
          Text size
          <select value={comfort.textSize} onChange={(e) => setComfort({ textSize: Number(e.target.value) })}>
            {TEXT_SIZES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        {HANDLING.map((h) => (
          <label key={h.id} className="check">
            <input type="checkbox" checked={comfort[h.id]} onChange={(e) => setComfort({ [h.id]: e.target.checked })} />
            {h.label}
            <small>{h.hint}</small>
          </label>
        ))}
      </details>
      <details className="options">
        <summary>Look and sound</summary>
        <VisualSwitches visuals={visuals} onChange={onVisuals} />
      </details>
    </section>
  );
}
