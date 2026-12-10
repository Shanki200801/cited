import { describe, expect, it } from "vitest";
import { aggregate, score, thresholdSweep, type Golden, type Outcome } from "../src/metrics";

const o = (p: Partial<Outcome>): Outcome => ({ id: "x", category: "factual", question: "q", answer: "", sources: [], citations: [],
  abstained: false, unverified: false, autoCited: false, topSimilarity: 0.7, keywordHit: false, latencyMs: 100, ...p });
const hb = { n: 1, title: "employee-handbook.docx", pageFrom: 1, pageTo: 1 };
const pl = { n: 2, title: "price-list.xlsx", pageFrom: 1, pageTo: 1 };

describe("score", () => {
  const g: Golden = { id: "leave", category: "version", question: "q", mustIncludeAny: ["26"], mustNotInclude: ["24 days"], expect: [{ doc: "employee-handbook.docx" }] };
  it("marks a correct, cited answer", () => {
    const s = score(g, o({ answer: "You get 26 days [1].", sources: [pl, hb], citations: [hb] }));
    expect(s).toMatchObject({ correct: true, retrievalRank: 2, citationPrecision: 1, forbiddenHit: false });
  });
  it("a stale fact fails even when the right number is also there", () => {
    expect(score(g, o({ answer: "It was 24 days, now 26." })).correct).toBe(false);
  });
  it("counts a refusal on an unanswerable question as abstention", () => {
    const s = score({ id: "u", category: "unanswerable", question: "q" }, o({ answer: "I couldn't find this in your documents.", abstained: true }));
    expect(s).toMatchObject({ answerable: false, refused: true, correct: null });
  });
});

describe("aggregate and sweep", () => {
  const rows = [
    score({ id: "a", category: "factual", question: "q", mustIncludeAny: ["5"], expect: [{ doc: "employee-handbook.docx" }] }, o({ answer: "5 days [1]", sources: [hb], citations: [hb], topSimilarity: 0.72 })),
    score({ id: "u", category: "unanswerable", question: "q" }, o({ answer: "No idea", topSimilarity: 0.48 })),
  ];
  it("computes headline metrics", () => {
    const m = aggregate(rows);
    expect(m.answer_accuracy).toBe(1);
    expect(m.retrieval_mrr).toBe(1);
    expect(m.abstention_recall).toBe(0);
  });
  it("sweep shows which threshold separates them", () => {
    const at = thresholdSweep(rows, [0.5, 0.75]);
    expect(at[0]).toMatchObject({ unanswerable_blocked: 1, answerable_blocked: 0 });
    expect(at[1]).toMatchObject({ unanswerable_blocked: 1, answerable_blocked: 1, answerable_blocked_but_correct: 1 });
  });
});
