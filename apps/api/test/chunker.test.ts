import { describe, expect, it } from "vitest";
import { chunkDocument, estimateTokens } from "../src/ingest/chunker";

const para = (n: number, word = "lorem") => Array.from({ length: n }, (_, i) => `${word}${i}`).join(" ") + ".";
const table = (rows: number) =>
  ["| Name | Value |", "|---|---|", ...Array.from({ length: rows }, (_, i) => `| row${i} | ${"v".repeat(30)}${i} |`)].join("\n");

describe("chunkDocument", () => {
  it("tracks heading path", () => {
    const chunks = chunkDocument({
      title: "Handbook",
      pages: [{ page: 1, markdown: `# Leave\n\n## Sick leave\n\n${para(20)}\n\n# Pay\n\n${para(20, "pay")}` }],
    }, { targetTokens: 30, maxTokens: 80 });
    const sick = chunks.find((c) => c.text.includes("lorem0"))!;
    expect(sick.headingPath).toEqual(["Leave", "Sick leave"]);
    const pay = chunks.find((c) => c.text.includes("pay0"))!;
    expect(pay.headingPath).toEqual(["Pay"]);
    expect(pay.embedText.startsWith("Handbook > Pay\n\n")).toBe(true);
  });

  it("merges short paragraphs up to the target", () => {
    const md = Array.from({ length: 10 }, (_, i) => `Short paragraph ${i}.`).join("\n\n");
    const chunks = chunkDocument({ title: "t", pages: [{ page: 1, markdown: md }] }, { targetTokens: 500 });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.text).toContain("Short paragraph 9.");
  });

  it("never splits a table mid-row", () => {
    const md = `${para(60)}\n\n${table(5)}\n\n${para(60, "after")}`;
    const chunks = chunkDocument({ title: "t", pages: [{ page: 1, markdown: md }] }, { targetTokens: 60, maxTokens: 120 });
    const withTable = chunks.filter((c) => c.text.includes("| row"));
    expect(withTable).toHaveLength(1);
    expect(withTable[0]!.isTable).toBe(true);
    for (let i = 0; i < 5; i++) expect(withTable[0]!.text).toContain(`| row${i} |`);
  });

  it("long table repeats header in every piece", () => {
    const chunks = chunkDocument({ title: "t", pages: [{ page: 4, markdown: table(60) }] }, { targetTokens: 100, maxTokens: 150 });
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.text.startsWith("| Name | Value |\n|---|---|\n")).toBe(true);
      expect(c.isTable).toBe(true);
      expect(c.pageFrom).toBe(4);
    }
    const all = chunks.map((c) => c.text).join("\n");
    for (let i = 0; i < 60; i++) expect(all).toContain(`| row${i} |`);
  });

  it("page range spans pages", () => {
    const chunks = chunkDocument(
      { title: "t", pages: [{ page: 1, markdown: "Alpha text." }, { page: 2, markdown: "Beta text." }] },
      { targetTokens: 500 },
    );
    expect(chunks).toHaveLength(1);
    expect([chunks[0]!.pageFrom, chunks[0]!.pageTo]).toEqual([1, 2]);
  });

  it("skips empty pages and returns [] for empty docs", () => {
    expect(chunkDocument({ title: "t", pages: [{ page: 1, markdown: "   " }] })).toEqual([]);
    const c = chunkDocument({ title: "t", pages: [{ page: 1, markdown: "" }, { page: 2, markdown: "Only." }] });
    expect(c[0]!.pageFrom).toBe(2);
  });

  it("no chunk exceeds maxTokens (huge paragraph is split by sentence)", () => {
    const huge = Array.from({ length: 200 }, (_, i) => `Sentence number ${i} has some words in it.`).join(" ");
    const chunks = chunkDocument({ title: "t", pages: [{ page: 1, markdown: huge }] }, { targetTokens: 100, maxTokens: 150 });
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) expect(c.tokens).toBeLessThanOrEqual(150);
    expect(chunks.map((c) => c.ord)).toEqual(chunks.map((_, i) => i));
  });

  it("adds overlap between consecutive prose chunks of the same section", () => {
    const sentences = Array.from({ length: 80 }, (_, i) => `Fact ${i} is here.`).join(" ");
    const chunks = chunkDocument({ title: "t", pages: [{ page: 1, markdown: sentences }] }, { targetTokens: 60, maxTokens: 90, overlapTokens: 15 });
    const lastOfFirst = chunks[0]!.text.split(". ").pop()!.replace(/\.$/, "");
    expect(chunks[1]!.text).toContain(lastOfFirst);
  });

  it("strips bold markers from headings", () => {
    const c = chunkDocument({ title: "t", pages: [{ page: 1, markdown: "# **6 Results**\n\nBody." }] });
    expect(c[0]!.headingPath).toEqual(["6 Results"]);
  });

  it("estimateTokens ~ chars/4", () => {
    expect(estimateTokens("abcdefgh")).toBe(2);
  });
});
