import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFakeEmbedder } from "../src/embed/fake";
import type { Embedder } from "../src/embed/types";
import { hybridSearch, keywordQuery, shouldAbstain } from "../src/retrieval/search";
import { rrf } from "../src/retrieval/rrf";
import { freshDb } from "./helpers/db";
import { createUser, ingest } from "./helpers/seed";

let db: pg.Pool;
const embedder = createFakeEmbedder();
let alice: { userId: string; sourceId: string };
let bob: { userId: string; sourceId: string };

beforeAll(async () => {
  db = await freshDb();
  alice = await createUser(db, "a@r.io");
  bob = await createUser(db, "b@r.io");
  await ingest(db, embedder, alice, "leave.md", "# Leave\n\nEmployees receive 24 days of annual leave each year.");
  await ingest(db, embedder, alice, "parts.md", "# Parts\n\nThe replacement valve has part number XK-4471 and costs 30 dollars.");
  await ingest(db, embedder, alice, "travel.md", "# Travel\n\nFlights must be booked through the travel desk two weeks ahead.");
  await ingest(db, embedder, bob, "bob.md", "# Bob\n\nBob's annual leave allowance is 99 days.");
});
afterAll(async () => { await db.end(); });

describe("rrf", () => {
  it("fuses ranked lists, rewarding items present in both", () => {
    const fused = rrf([["a", "b", "c"], ["c", "d"]], 60);
    expect(fused[0]).toBe("c");
    expect(new Set(fused)).toEqual(new Set(["a", "b", "c", "d"]));
  });
});

describe("keywordQuery", () => {
  it("ORs meaningful terms and drops stopwords/punctuation", () => {
    expect(keywordQuery("What is the part number XK-4471?")).toBe("part | number | xk | 4471");
    expect(keywordQuery("the of and")).toBe("");
  });
});

describe("hybridSearch", () => {
  it("finds the relevant chunk first", async () => {
    const r = await hybridSearch({ db, embedder }, alice.userId, "how many days of annual leave");
    expect(r.hits[0]!.title).toBe("leave.md");
    expect(r.hits[0]!.text).toContain("24 days");
    expect(r.hits[0]).toMatchObject({ pageFrom: 1, pageTo: 1, headingPath: ["Leave"] });
  });

  it("exact term found via keyword when the vector side is useless", async () => {
    const blind: Embedder = { ...embedder, embedQuery: async () => Array(384).fill(1 / Math.sqrt(384)) };
    const r = await hybridSearch({ db, embedder: blind }, alice.userId, "XK-4471");
    expect(r.hits[0]!.title).toBe("parts.md");
    expect(r.keywordHit).toBe(true);
  });

  it("never returns another user's chunks", async () => {
    const r = await hybridSearch({ db, embedder }, alice.userId, "Bob annual leave allowance 99 days");
    expect(r.hits.some((h) => h.text.includes("99"))).toBe(false);
  });

  it("never returns superseded chunks", async () => {
    await ingest(db, embedder, alice, "leave.md", "# Leave\n\nEmployees receive 30 days of annual leave each year.");
    const r = await hybridSearch({ db, embedder }, alice.userId, "days of annual leave");
    const texts = r.hits.map((h) => h.text).join(" ");
    expect(texts).toContain("30 days");
    expect(texts).not.toContain("24 days");
  });

  it("documentIds filter restricts results", async () => {
    const d = await db.query("SELECT id FROM documents WHERE external_key='travel.md'");
    const r = await hybridSearch({ db, embedder }, alice.userId, "annual leave", { documentIds: [d.rows[0].id] });
    expect(r.hits.every((h) => h.title === "travel.md")).toBe(true);
  });

  it("abstains on an unrelated query", async () => {
    const r = await hybridSearch({ db, embedder }, alice.userId, "volcano eruption in Iceland");
    expect(shouldAbstain(r, 0.3)).toBe(true);
    const ok = await hybridSearch({ db, embedder }, alice.userId, "annual leave days employees");
    expect(shouldAbstain(ok, 0.3)).toBe(false);
  });

  it("user with no documents gets no hits and abstains", async () => {
    const empty = await createUser(db, "c@r.io");
    const r = await hybridSearch({ db, embedder }, empty.userId, "anything at all");
    expect(r.hits).toEqual([]);
    expect(shouldAbstain(r, 0.3)).toBe(true);
  });
});
