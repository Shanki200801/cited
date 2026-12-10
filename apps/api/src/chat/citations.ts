import { ABSTAIN_TEXT, type Citation, type SourceRef } from "@app/shared";

export type Validated = { content: string; citations: Citation[]; unverified: boolean; abstained: boolean };

const MARKER = /\[(\d+(?:\s*,\s*\d+)*)\]/g;

/**
 * Keeps only citation markers that point at a provided source; strips the rest.
 * An answer with no valid citation that is not an abstention is flagged `unverified`.
 */
export function validateCitations(answer: string, sources: SourceRef[]): Validated {
  const byN = new Map(sources.map((s) => [s.n, s]));
  const used = new Set<number>();
  let content = answer.replace(MARKER, (_m, list: string) => {
    const ok = list.split(",").map((x) => Number(x.trim())).filter((n) => byN.has(n));
    ok.forEach((n) => used.add(n));
    return ok.length ? `[${ok.join(", ")}]` : "";
  });
  content = content.replace(/[ \t]+([.,;:!?])/g, "$1").replace(/[ \t]{2,}/g, " ").trim();
  const abstained = content.toLowerCase().startsWith(ABSTAIN_TEXT.toLowerCase().slice(0, 30));
  const citations = [...used].sort((a, b) => a - b).map((n) => byN.get(n)!);
  return { content, citations, abstained, unverified: !abstained && citations.length === 0 };
}
