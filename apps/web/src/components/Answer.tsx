"use client";
import type { SourceRef } from "@app/shared";
import { Children, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { claimTerms, sentencesOf, supports, type Terms } from "@/lib/highlight";
import remarkGfm from "remark-gfm";

/** Turns "[1, 2]" citation markers into links the renderer swaps for chips. */
export function linkCitations(md: string): string {
  return md.replace(/\[(\d+(?:\s*,\s*\d+)*)\](?!\()/g, (_m, list: string) =>
    list.split(",").map((n) => `[${n.trim()}](#cite-${n.trim()})`).join(""),
  );
}

export function CiteChip({ n, active, onClick, title }: { n: number; active?: boolean; onClick?: () => void; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={`Source ${n}${title ? `: ${title}` : ""}`}
      className={`mx-0.5 inline-flex h-[1.35em] min-w-[1.35em] -translate-y-[1px] items-center justify-center rounded px-1 align-middle font-sans text-[12px] font-semibold text-ink transition-colors ${active ? "bg-ink text-marker" : "bg-marker hover:bg-[#f5d52e]"}`}
    >
      {n}
    </button>
  );
}

export function Answer({ content, sources, activeN, onCite }: { content: string; sources: SourceRef[]; activeN?: number | null; onCite: (n: number) => void }) {
  const byN = new Map(sources.map((s) => [s.n, s]));
  return (
    <div className="prose-answer">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            const m = /^#cite-(\d+)$/.exec(href ?? "");
            if (m) {
              const n = Number(m[1]);
              const s = byN.get(n);
              return <CiteChip n={n} active={activeN === n} title={s ? `${s.title}, ${pagesLabel(s)}` : undefined} onClick={() => onCite(n)} />;
            }
            return <a href={href} target="_blank" rel="noreferrer noopener" className="text-signal underline">{children}</a>;
          },
        }}
      >
        {linkCitations(content)}
      </ReactMarkdown>
    </div>
  );
}

export function pagesLabel(s: Pick<SourceRef, "pageFrom" | "pageTo">) {
  return s.pageFrom === s.pageTo ? `page ${s.pageFrom}` : `pages ${s.pageFrom}–${s.pageTo}`;
}

/** Converter markers such as "<!-- Slide number: 2 -->" become a plain "Slide 2" line; other HTML comments go. */
const cleanSnippet = (md: string) =>
  md.replace(/<!--\s*Slide number:\s*(\d+)\s*-->/gi, "*Slide $1*").replace(/<!--[\s\S]*?-->/g, "").trim();

const textOf = (node: ReactNode): string =>
  typeof node === "string" || typeof node === "number" ? String(node)
    : Array.isArray(node) ? node.map(textOf).join("")
    : node && typeof node === "object" && "props" in node ? textOf((node as { props: { children?: ReactNode } }).props.children) : "";

/** Markdown renderers that mark the sentences / cells supporting the answer. */
function highlighter(t: Terms): Components {
  const marked = (children: ReactNode) => Children.map(children, (c) =>
    typeof c !== "string" ? c : sentencesOf(c).map((s, i) => (supports(s, t) ? <mark key={i} className="hl">{s}</mark> : s)));
  return {
    p: ({ children }) => <p>{marked(children)}</p>,
    li: ({ children }) => <li>{marked(children)}</li>,
    td: ({ children }) => <td>{supports(textOf(children), t, { cell: true }) ? <mark className="hl">{children}</mark> : children}</td>,
  };
}

export function EvidencePane({ sources, activeN, onSelect, onClose, heading, answer }: {
  sources: SourceRef[]; activeN: number | null; onSelect: (n: number) => void; onClose: () => void; heading: string; answer?: string;
}) {
  return (
    <aside className="flex h-full w-full flex-col border-l border-rule bg-panel" aria-label="Sources">
      <div className="flex items-center justify-between border-b border-rule px-5 py-3">
        <h2 className="text-sm font-semibold">{heading}</h2>
        <button className="text-sm text-slate hover:text-ink" onClick={onClose}>Close</button>
      </div>
      <ol className="flex-1 overflow-y-auto">
        {sources.map((s) => (
          <li
            key={s.n}
            id={`evidence-${s.n}`}
            className={`cursor-pointer border-b border-rule px-5 py-4 transition-colors ${activeN === s.n ? "bg-white" : "hover:bg-paper"}`}
            onClick={() => onSelect(s.n)}
          >
            <div className="flex items-start gap-2">
              <CiteChip n={s.n} active={activeN === s.n} />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium" title={s.externalKey}>{s.title}</p>
                <p className="text-xs text-slate">
                  {pagesLabel(s)}{s.headingPath.length ? ` · ${s.headingPath.join(" › ")}` : ""}
                </p>
              </div>
            </div>
            {(() => {
              const terms = activeN === s.n && answer ? claimTerms(answer, s.n) : null;
              return (
                <div key={`${s.n}-${activeN === s.n}`} className={`evidence mt-3 ${activeN === s.n ? "" : "line-clamp-6"}`}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={terms ? highlighter(terms) : undefined}>{cleanSnippet(s.snippet)}</ReactMarkdown>
                </div>
              );
            })()}
            {activeN === s.n && answer && claimTerms(answer, s.n) && (
              <p className="mt-2 text-xs text-slate">Highlighted: the parts of this passage that the answer relies on.</p>
            )}
          </li>
        ))}
      </ol>
    </aside>
  );
}
