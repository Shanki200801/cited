import { ABSTAIN_TEXT, type Citation, type SourceRef } from "@app/shared";

export type Validated = { content: string; citations: Citation[]; unverified: boolean; abstained: boolean; autoCited: boolean };

const MARKER = /\[(\d+(?:\s*,\s*\d+)*)\]/g;

/**
 * Keeps only citation markers that point at a provided source; strips the rest.
 * An answer with no valid citation that is not an abstention is flagged `unverified`.
 */
export function validateCitations(answer: string, sources: SourceRef[]): Validated {
  const first = validateOnce(answer, sources);
  if (!first.unverified) return { ...first, autoCited: false };
  const auto = attributeCitations(first.content, sources);
  if (!auto.matched) return { ...first, autoCited: false };
  return { ...validateOnce(auto.content, sources), autoCited: true };
}

function validateOnce(answer: string, sources: SourceRef[]): Omit<Validated, "autoCited"> {
  // Some models (gpt-oss) cite as 【1】 or 【1†L3】; normalise, and merge "【1】 [1]" duplicates.
  answer = answer.replace(/【\s*(\d+)[^】]*】/g, "[$1]").replace(/\[(\d+)\](\s*\[\1\])+/g, "[$1]");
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

const STOP = new Set("a an and are as at be by for from has have in is it of on or that the this to was were with will per".split(" "));
const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+(?:[.,]\d+)*/gu) ?? []).filter((w) => !STOP.has(w));
const numbers = (s: string) => s.match(/\d+(?:[.,]\d+)*/g) ?? [];

/**
 * Fallback for models that ignore the citation format: attaches [n] to a sentence only when
 * every number in it and at least 60% of its content words appear in source n. Conservative
 * by design — a sentence that matches no source stays uncited.
 */
export function attributeCitations(answer: string, sources: SourceRef[]): { content: string; matched: number } {
  const srcWords = sources.map((s) => new Set(words(`${s.title} ${s.snippet}`)));
  const srcText = sources.map((s) => s.snippet);
  let matched = 0;
  // A sentence ends at . ! ? followed by whitespace or the end, so "4.2 million" stays one sentence.
  const content = answer.replace(/[^\n]+?(?:[.!?](?=\s|$)|(?=\n)|$)/g, (sentence) => {
    const w = words(sentence);
    if (w.length < 3 || /\[\d/.test(sentence)) return sentence;
    let best = -1, bestScore = 0;
    sources.forEach((_, i) => {
      if (!numbers(sentence).every((n) => srcText[i]!.includes(n))) return;
      const score = w.filter((x) => srcWords[i]!.has(x)).length / w.length;
      if (score > bestScore) { bestScore = score; best = i; }
    });
    if (best < 0 || bestScore < 0.6) return sentence;
    matched++;
    const m = /^(.*?)([.!?]?)(\s*)$/s.exec(sentence)!;
    return `${m[1]} [${sources[best]!.n}]${m[2]}${m[3]}`;
  });
  return { content, matched };
}
