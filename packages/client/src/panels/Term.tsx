/**
 * A rule term with a hover definition from the in-game guide (or, for terms
 * it has no page for, the glossary). Wrap any rules word in the UI:
 * <Term id="cpa">CPA</Term>. The id may also be one of a guide page's aliases,
 * and may name a passage of the page: <Term id="cohesion#effects">.
 * Terms with a guide page get a "Read more" link that opens the guide there;
 * the bubble stays open while the pointer is on it.
 */
import type { ReactNode } from "react";
import { useBubble } from "./bubble";
import { openGuide, splitGuideRef } from "./GuideView";
import { edition, glossary, guideEntry } from "@desert/content";

const MAX_CASES = 5; // case numbers shown in the bubble; long pages cite dozens

function caseList(rules: readonly string[]): string {
  const shown = rules.slice(0, MAX_CASES).join(", ");
  return rules.length > MAX_CASES ? `${shown} …` : shown;
}

export function Term({ id, children }: { id: string; children: ReactNode }) {
  const ref = splitGuideRef(id);
  const page = guideEntry(ref.id);
  const old = glossary[ref.id];
  const entry = page
    ? { term: page.term, definition: page.short, rule: page.rules.length > 0 ? caseList(page.rules) : undefined }
    : old;
  const b = useBubble();

  if (!entry) return <>{children}</>;
  return (
    <span className="term" ref={b.anchor} tabIndex={0} onMouseEnter={b.show} onMouseLeave={b.hide} onFocus={b.show} onBlur={b.hide}>
      {children}
      {b.open && (
        <span
          className="term-tip"
          role="tooltip"
          ref={b.tip}
          style={b.style}
          onMouseEnter={b.show}
          onMouseLeave={b.hide}
          // Inside a label or button, a click on the bubble must not tick the box or press the button.
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <strong>{entry.term}</strong>
          <span>{entry.definition}</span>
          {entry.rule && <em>{edition.caseLabel}{entry.rule.includes(",") ? "s" : ""} {entry.rule}</em>}
          {page && (
            <button
              className="link"
              onClick={(e) => {
                e.stopPropagation();
                b.close();
                openGuide(page.id, ref.passage);
              }}
            >
              Read more
            </button>
          )}
        </span>
      )}
    </span>
  );
}

/** Rule words that get a hover bubble when they turn up in event and report text. */
const TEXT_TERMS: readonly (readonly [RegExp, string])[] = [
  [/\bclose assault\b|\bassaults?\b|\bassaulted\b/i, "closeAssault"],
  [/\bprobes?\b/i, "probe"],
  [/\bbarrages?\b|\bbarraged\b/i, "barrage"],
  [/\bcohesion\b/i, "cohesion"],
  [/\bmorale\b/i, "morale"],
  [/\breserves?\b/i, "reserve"],
  [/\bbreaks? down\b|\bbroke down\b|\bbreakdown\b/i, "breakdown"],
  [/\brepair(ed|s)?\b/i, "repair"],
  [/\breplacements?\b|\breplacement points?\b/i, "replacements"],
  [/\breinforcements?\b/i, "reinforcements"],
  [/\binitiative\b/i, "initiative"],
  [/\bsurrender(s|ed)?\b/i, "surrender"],
  [/\bprisoners?\b/i, "prisoners"],
  [/\bpatrols?\b/i, "patrol"],
  [/\bpinned\b/i, "pinned"],
  [/\bengaged\b/i, "engaged"],
  [/\bwithdraw(s|n|al)?\b/i, "withdrawals"],
  [/\boverrun\b/i, "overrun"],
  [/\bminefields?\b/i, "minefields"],
  [/\bsupply units?\b/i, "supplyUnit"],
  [/\btrucks?\b|\btruck points?\b/i, "trucks"],
  [/\bwater\b/i, "water"],
  [/\bfuel\b/i, "fuel"],
  [/\bammunition\b|\bammo\b/i, "ammo"],
  [/\bstores\b/i, "stores"],
  [/\bweather\b/i, "weather"],
  [/\bTOE\b/, "toeStrength"],
  [/\bstrength unknown\b/i, "fogOfWar"],
  [/\bmotorized\b/i, "motorized"],
  [/\bfortifications?\b/i, "fortification"],
  [/\bconvoys?\b/i, "axisConvoy"],
  [/\bsquadrons?\b/i, "aircraft"],
  [/\bheld\b|\breleased\b/i, "heldUnits"],
];

/** Plain text with each rule word's first appearance wrapped in a hover term. */
export function TermText({ text }: { text: string }) {
  const hits: { start: number; end: number; id: string }[] = [];
  for (const [re, id] of TEXT_TERMS) {
    const m = re.exec(text);
    if (!m) continue;
    const start = m.index;
    const end = start + m[0].length;
    if (hits.some((h) => start < h.end && end > h.start)) continue;
    hits.push({ start, end, id });
  }
  if (hits.length === 0) return <>{text}</>;
  hits.sort((a, b) => a.start - b.start);
  const out: ReactNode[] = [];
  let at = 0;
  hits.forEach((h, i) => {
    if (h.start > at) out.push(text.slice(at, h.start));
    out.push(
      <Term key={i} id={h.id}>
        {text.slice(h.start, h.end)}
      </Term>,
    );
    at = h.end;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}
