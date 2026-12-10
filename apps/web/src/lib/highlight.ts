// Finds which parts of a cited passage support the answer, so the evidence pane can
// highlight them like a marker pen. Pure string matching on numbers and content words.

const STOP = new Set(
  "a an and are as at be been by can could did do does for from had has have how in into is it its may must not of on or per that the their there these this those to was were what when where which who will with would you your".split(" "),
);
const words = (s: string) => (s.toLowerCase().match(/[\p{L}][\p{L}'-]{2,}/gu) ?? []).filter((w) => !STOP.has(w));
const numbers = (s: string) => (s.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ""));

export type Terms = { numbers: Set<string>; words: Set<string> };

/** Numbers and words from the answer sentences that cite source `n`. */
export function claimTerms(answer: string, n: number): Terms | null {
  const cites = new RegExp(`\\[(?:\\d+\\s*,\\s*)*${n}(?:\\s*,\\s*\\d+)*\\]`);
  const sentences = answer.split(/(?<=[.!?])\s+|\n+/).filter((s) => cites.test(s));
  if (!sentences.length) return null;
  const text = sentences.join(" ").replace(/\[[\d,\s]+\]/g, " ");
  return { numbers: new Set(numbers(text).filter((x) => x.length > 1 || text.includes(`${x} `))), words: new Set(words(text)) };
}

/** True when a sentence or table cell from the passage backs one of the claims. */
export function supports(text: string, t: Terms): boolean {
  if (numbers(text).some((x) => t.numbers.has(x))) return true;
  const w = words(text);
  if (w.length < 3) return false;
  const hits = w.filter((x) => t.words.has(x)).length;
  return hits >= 3 && hits / w.length >= 0.35;
}

/** Splits prose into sentences and lines. Zero-width split, so joining the parts gives back the input exactly
 * (an earlier match()-based version silently dropped text such as "€4." in "€4.2 million"). */
export const sentencesOf = (s: string) => s.split(/(?<=[.!?])(?=\s)|(?<=\n)/);
