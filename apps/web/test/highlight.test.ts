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
