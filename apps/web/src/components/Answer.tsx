"use client";
import type { SourceRef } from "@app/shared";
import ReactMarkdown from "react-markdown";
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
              return <CiteChip n={n} active={activeN === n} title={s ? `${s.title}, p. ${s.pageFrom}` : undefined} onClick={() => onCite(n)} />;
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

export function EvidencePane({ sources, activeN, onSelect, onClose, heading }: {
  sources: SourceRef[]; activeN: number | null; onSelect: (n: number) => void; onClose: () => void; heading: string;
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
            className={`border-b border-rule px-5 py-4 ${activeN === s.n ? "bg-marker-soft" : ""}`}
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
            <div className={`evidence mt-3 ${activeN === s.n ? "" : "line-clamp-6"}`}>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{s.snippet}</ReactMarkdown>
            </div>
          </li>
        ))}
      </ol>
    </aside>
  );
}
