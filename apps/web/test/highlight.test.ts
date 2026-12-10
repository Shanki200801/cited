import assert from "node:assert/strict";
import { test } from "node:test";
import { claimTerms, sentencesOf, supports } from "../src/lib/highlight.ts";

const slide = "Revenue increased 18% year over year to €4.2 million.\nCustomer churn fell from 6.1% to 4.3%.\nHeadcount at quarter end: 57.";

test("sentence split never loses text", () => {
  const parts = sentencesOf(slide);
  assert.equal(parts.join(""), slide);
  assert.equal(parts.filter((p) => p.trim()).length, 3);
});

test("highlights only the passage sentences that back the cited claim", () => {
  const t = claimTerms("Revenue grew 18% to 4.2 million EUR [1]. Churn is unknown.", 1)!;
  const hits = sentencesOf(slide).filter((s) => supports(s, t));
  assert.deepEqual(hits, ["Revenue increased 18% year over year to €4.2 million."]);
});

test("no terms when the source is not cited", () => {
  assert.equal(claimTerms("Revenue grew 18% [2].", 1), null);
});

test("a shared short number alone does not mark an unrelated sentence", () => {
  const t = claimTerms("The Blue Freight contract has an annual value of 48,500 EUR and ends on 30 September 2026 [1].", 1)!;
  assert.equal(supports("Either party may terminate for material breach with 30 days written notice.", t), false);
  assert.equal(supports("30 Sep 2026", t, { cell: true }), true);
  assert.equal(supports("48,500", t, { cell: true }), true);
});

test("prose with a short number still matches when the words agree", () => {
  const t = claimTerms("Full-time employees receive 24 days of paid annual leave per calendar year [1].", 1)!;
  assert.equal(supports("Full-time employees are entitled to 24 days of paid annual leave per calendar year.", t), true);
});
