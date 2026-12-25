/**
 * Questions the computer answers on its own judgment rather than with the
 * suggestion: whom its bombs pin (41.31), whether an AA replacement point
 * goes to Malta (44.18), and how a raid on Malta is spread over the island's
 * facilities (44.26). Everything else takes the suggestion.
 */
import type { Answer, GameContent, GameState, Question, Side } from "@desert/engine";
import { placesAt } from "@desert/engine";

/** At most this many facilities are raided at once. */
const RAID_FIELDS = 4;

/**
 * A raid on Malta: the bomb table gives more for each bomb in small loads than in big ones, so the bombers are
 * shared out evenly over up to four airfields, those with squadrons on them first, then the biggest (tried over
 * many throws: about half as many levels again as two fields). Fighters fly escort over the first of them.
 */
function maltaRaid(content: GameContent, state: GameState, q: Extract<Question, { ask: "maltaRaid" }>): Answer {
  const base = state.air?.facilities.find((f) => f.hex === content.scenario.air?.malta?.malta);
  if (!base) return q.suggested;
  const users = new Map<string, number>();
  for (const f of placesAt(content, base, state.air!.squadrons).values()) users.set(f, (users.get(f) ?? 0) + 1);
  const fields = q.fields
    .filter((f) => f.level > 0 && f.kind === "airfield")
    .sort((a, b) => (users.get(b.id) ?? 0) - (users.get(a.id) ?? 0) || b.level - a.level || a.id.localeCompare(b.id))
    .slice(0, RAID_FIELDS);
  if (fields.length === 0) return q.suggested;
  const groups: { row: number; planes: number; role: "bomb" | "escort" | "strafe" | "flak"; field: string }[] = [];
  q.rows.forEach((r, row) => {
    if (r.can.includes("bomb")) {
      fields.forEach((f, i) => {
        const planes = Math.floor(r.max / fields.length) + (i < r.max % fields.length ? 1 : 0);
        if (planes > 0) groups.push({ row, planes, role: "bomb", field: f.id });
      });
      return;
    }
    const role = r.can.includes("escort") ? "escort" : r.can[0];
    if (role && r.max > 0) groups.push({ row, planes: r.max, role, field: fields[0]!.id });
  });
  return groups.length > 0 ? { ask: "maltaRaid", groups } : q.suggested;
}

export function answerFor(content: GameContent, state: GameState, _side: Side, q: Question): Answer {
  if (q.ask === "choose" && q.about === "pins") {
    // Tanks and guns first (they count two and are worth most when they cannot act), then the rest, up to the bomb result.
    const order = q.items.map((x, i) => ({ x, i })).sort((a, b) => Number(!!b.x.unitId) - Number(!!a.x.unitId) || b.x.worth - a.x.worth || a.i - b.i);
    const picks: number[] = [];
    let left = q.most ?? Infinity;
    for (const { x, i } of order) {
      if (x.worth > left + 1e-9) continue;
      picks.push(i);
      left -= x.worth;
    }
    return picks.length > 0 ? { ask: "choose", picks: picks.sort((a, b) => a - b) } : q.suggested;
  }
  if (q.ask === "maltaRaid") return maltaRaid(content, state, q);
  if (q.ask === "pick" && q.about === "maltaFlak") {
    // While the island is short of guns, a heavy point goes there each month (worth most at Malta), else a light one.
    const m = content.scenario.air?.malta;
    const aa = state.air?.maltaAa ?? 0;
    if (m && aa < (m.aaMax ?? Infinity)) {
      const heavy = q.options.findIndex((o) => o.n === 2);
      const light = q.options.findIndex((o) => o.n === 1);
      const pick = heavy >= 0 ? heavy : light;
      if (pick >= 0) return { ask: "pick", pick };
    }
  }
  return q.suggested;
}
