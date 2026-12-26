/**
 * The in-game rules guide: every page of the guide, with an index and a
 * search, opened from the header or from the "Read more" link of a term's
 * hover bubble. A link may name a passage of the page ("cohesion#effects"):
 * the view scrolls to it and marks it.
 *
 * The guide pages use a small part of Markdown: paragraphs, bulleted and
 * numbered lists, simple tables, bold, italics and links to other pages.
 * A paragraph that is only bold text starts a passage.
 */
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GuideEntry } from "@desert/content";
import { edition, guide, guideEntry } from "@desert/content";
import { useEscape } from "../escape";

/** Ask the guide to open at a page, and optionally at one of its passages. */
export function openGuide(id?: string, passage?: string) {
  window.dispatchEvent(new CustomEvent("desert:open-guide", { detail: { id, passage } }));
}

/** "page#passage" into its parts. */
export function splitGuideRef(ref: string): { id: string; passage?: string } {
  const i = ref.indexOf("#");
  return i < 0 ? { id: ref } : { id: ref.slice(0, i), passage: ref.slice(i + 1) };
}

export function passageSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

type Block =
  | { kind: "p"; text: string }
  | { kind: "passage"; text: string; slug: string; rest: string }
  | { kind: "ul" | "ol"; items: string[] }
  | { kind: "table"; rows: string[][] };

/** The page body as blocks. */
export function parseGuideBody(body: string): Block[] {
  const blocks: Block[] = [];
  const lines = body.split(/\r?\n/);
  let i = 0;
  const listItem = (l: string) => /^\s*([-*]|\d+\.)\s+/.exec(l);
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === "") {
      i++;
      continue;
    }
    if (line.trim().startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith("|")) {
        const cells = lines[i]!.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells);
        i++;
      }
      blocks.push({ kind: "table", rows });
      continue;
    }
    const li = listItem(line);
    if (li) {
      const kind = /\d/.test(li[1]!) ? "ol" : "ul";
      const items: string[] = [];
      while (i < lines.length && lines[i]!.trim() !== "") {
        const m = listItem(lines[i]!);
        if (m) items.push(lines[i]!.slice(m[0].length));
        else if (items.length > 0) items[items.length - 1] += " " + lines[i]!.trim();
        i++;
      }
      blocks.push({ kind, items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() !== "" && !listItem(lines[i]!) && !lines[i]!.trim().startsWith("|")) {
      para.push(lines[i]!.trim());
      i++;
    }
    const text = para.join(" ").replace(/^#+\s*/, "");
    // A paragraph opening with a bold phrase starts a passage; the rest of it is its first words.
    const head = /^\*\*([^*]+)\*\*\s*(.*)$/.exec(text);
    if (head || /^#+\s/.test(para[0] ?? "")) {
      const title = head ? head[1]!.replace(/[.:]\s*$/, "") : text;
      blocks.push({ kind: "passage", text: title, slug: passageSlug(title), rest: head ? head[2]! : "" });
    } else blocks.push({ kind: "p", text });
  }
  return blocks;
}

/** Bold, italics and [links](pageId) inside a line. */
function inline(text: string, go: (id: string) => void): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)]+)\)/g;
  let last = 0;
  let k = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(<strong key={k++}>{m[1]}</strong>);
    else if (m[2] !== undefined) out.push(<em key={k++}>{m[2]}</em>);
    else {
      const target = m[4]!;
      const known = guideEntry(splitGuideRef(target).id);
      out.push(
        known ? (
          <button key={k++} className="link" onClick={() => go(target)}>
            {m[3]}
          </button>
        ) : (
          <span key={k++}>{m[3]}</span>
        ),
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function GuidePage({ entry, passage, go }: { entry: GuideEntry; passage?: string; go: (ref: string) => void }) {
  const blocks = useMemo(() => parseGuideBody(entry.body), [entry]);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = passage ? root.current?.querySelector(`[data-passage="${passage}"]`) : null;
    if (el) el.scrollIntoView({ block: "start" });
    else root.current?.scrollTo({ top: 0 });
  }, [entry, passage]);
  return (
    <div className="guide-page" ref={root}>
      <h2>{entry.term}</h2>
      {entry.rules.length > 0 && <p className="muted">{edition.caseLabel}s {entry.rules.join(", ")}</p>}
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "p":
            return <p key={i}>{inline(b.text, go)}</p>;
          case "passage":
            return (
              <p key={i} data-passage={b.slug} className={b.slug === passage ? "passage marked" : "passage"}>
                <strong>{b.text}.</strong> {inline(b.rest, go)}
              </p>
            );
          case "ul":
            return (
              <ul key={i}>
                {b.items.map((t, j) => (
                  <li key={j}>{inline(t, go)}</li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={i}>
                {b.items.map((t, j) => (
                  <li key={j}>{inline(t, go)}</li>
                ))}
              </ol>
            );
          case "table":
            return (
              <table key={i}>
                <tbody>
                  {b.rows.map((r, j) => (
                    <tr key={j}>
                      {r.map((c, n) => (j === 0 ? <th key={n}>{inline(c, go)}</th> : <td key={n}>{inline(c, go)}</td>))}
                    </tr>
                  ))}
                </tbody>
              </table>
            );
        }
      })}
      {entry.related.length > 0 && (
        <p className="muted">
          See also:{" "}
          {entry.related
            .filter((r) => guideEntry(r))
            .map((r, i) => (
              <span key={r}>
                {i > 0 && ", "}
                <button className="link" onClick={() => go(r)}>
                  {guideEntry(r)!.term}
                </button>
              </span>
            ))}
        </p>
      )}
    </div>
  );
}

/** The guide window; it listens for openGuide() and shows nothing until asked. */
export function GuideView() {
  const [at, setAt] = useState<{ id?: string; passage?: string } | null>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    const on = (e: Event) => setAt((e as CustomEvent<{ id?: string; passage?: string }>).detail);
    window.addEventListener("desert:open-guide", on);
    return () => window.removeEventListener("desert:open-guide", on);
  }, []);
  useEscape(at !== null, () => setAt(null));
  const pages = useMemo(() => Object.values(guide).sort((a, b) => a.term.localeCompare(b.term)), []);
  if (!at) return null;
  const entry = at.id ? guideEntry(at.id) : undefined;
  const go = (ref: string) => {
    const r = splitGuideRef(ref);
    setAt({ id: r.id, passage: r.passage });
  };
  const q = query.trim().toLowerCase();
  const shown = q
    ? pages.filter((p) => p.term.toLowerCase().includes(q) || p.aliases.some((a) => a.toLowerCase().includes(q)) || p.rules.some((r) => r.startsWith(q)))
    : pages;
  return (
    <div className="modal-back guide-back" role="dialog" aria-modal="true" aria-label="Rules guide" onClick={() => setAt(null)}>
      <div className="modal guide" onClick={(e) => e.stopPropagation()}>
        <div className="guide-head">
          <strong>Rules guide</strong>
          <input placeholder="Search terms or case numbers" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="secondary" onClick={() => setAt(null)}>
            Close
          </button>
        </div>
        <div className="guide-body">
          <nav className="guide-index">
            {shown.map((p) => (
              <button key={p.id} className={p.id === entry?.id ? "link current" : "link"} onClick={() => go(p.id)}>
                {p.term}
              </button>
            ))}
          </nav>
          {entry ? (
            <GuidePage entry={entry} passage={at.passage} go={go} />
          ) : (
            <div className="guide-page">
              <h2>Rules guide</h2>
              <p>Pick a topic on the left, or search for a term{edition.caseLabel && ` or a ${edition.caseLabel.toLowerCase()} number`}.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
