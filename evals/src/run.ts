/**
 * Golden-set evaluation against a running Cited API.
 *
 *   pnpm eval                       # fresh eval user, admin default model
 *   pnpm eval --model groq:llama-3.3-70b-versatile
 *   pnpm eval --sweep               # gate off, then report what each abstain threshold would do (admin login needed)
 *
 * Env: EVAL_API (default http://localhost:4000), EVAL_EMAIL/EVAL_PASSWORD (use an existing, e.g. admin, account).
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { Client } from "./client";
import { aggregate, score, thresholdSweep, type Golden, type Outcome, type Scored } from "./metrics";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };

const base = process.env.EVAL_API ?? "http://localhost:4000";
const model = opt("model");
const only = opt("only");
const api = new Client(base);

async function auth(): Promise<{ email: string; admin: boolean; temporary: boolean }> {
  const email = process.env.EVAL_EMAIL ?? `eval-${randomBytes(4).toString("hex")}@cited.local`;
  const password = process.env.EVAL_PASSWORD ?? randomBytes(12).toString("hex");
  let res = await api.req("POST", "/api/auth/login", { email, password });
  if (!res.ok) res = await api.req("POST", "/api/auth/signup", { email, password });
  if (!res.ok) throw new Error(`cannot sign in as ${email}: ${res.status} ${await res.text()}`);
  const me = await api.json<{ role: string }>("GET", "/api/auth/me");
  return { email, admin: me.role === "admin", temporary: !process.env.EVAL_PASSWORD };
}

async function upload(files: string[]) {
  const form = new FormData();
  for (const f of files) {
    form.append("files", new Blob([readFileSync(f)]), basename(f));
    form.append("paths", basename(f));
  }
  return api.json("POST", "/api/sources/default/files", form);
}

async function waitReady(minVersion: Record<string, number> = {}, timeoutMs = 10 * 60_000) {
  const start = Date.now();
  for (;;) {
    const docs = await api.json<any[]>("GET", "/api/documents");
    const pending = docs.filter((d) => d.latest.status !== "ready" && d.latest.status !== "failed"
      || (minVersion[d.title] ?? 0) > (d.current?.versionNo ?? 0) && d.latest.status !== "failed");
    const failed = docs.filter((d) => d.latest.status === "failed");
    if (failed.length) console.warn("failed:", failed.map((d) => `${d.title}: ${d.latest.error}`).join("; "));
    if (!pending.length) return docs;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${pending.map((d) => d.title).join(", ")}`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

async function ask(g: Golden): Promise<Outcome> {
  const chat = await api.json<{ id: string }>("POST", "/api/chats");
  const t0 = Date.now();
  const base: Outcome = { id: g.id, category: g.category, question: g.question, answer: "", sources: [], citations: [],
    abstained: false, unverified: false, autoCited: false, topSimilarity: 0, keywordHit: false, latencyMs: 0 };
  try {
    const events = await api.sse(`/api/chats/${chat.id}/messages`, { content: g.question, ...(model ? { model } : {}) });
    const src = events.find((e) => e.event === "sources")?.data;
    const done = events.find((e) => e.event === "done")?.data?.message;
    const err = events.find((e) => e.event === "error")?.data;
    if (err || !done) throw new Error(err?.message ?? "no answer");
    return { ...base, answer: done.content, sources: src?.sources ?? [], citations: done.citations ?? [],
      abstained: done.abstained, unverified: done.unverified, autoCited: Boolean(done.autoCited),
      topSimilarity: src?.retrieval?.topSimilarity ?? 0, keywordHit: Boolean(src?.retrieval?.keywordHit), latencyMs: Date.now() - t0 };
  } catch (e) {
    return { ...base, error: (e as Error).message, latencyMs: Date.now() - t0 };
  } finally {
    await api.req("DELETE", `/api/chats/${chat.id}`);
  }
}

const fmt = (v: number, k: string) => (k.endsWith("_ms") ? `${Math.round(v)} ms` : `${(v * 100).toFixed(1)}%`);

function report(cfg: Record<string, unknown>, metrics: Record<string, number>, rows: Scored[], sweep?: ReturnType<typeof thresholdSweep>) {
  const lines = [`# Eval run ${new Date().toISOString()}`, "", "```json", JSON.stringify(cfg, null, 2), "```", "", "| Metric | Value |", "|---|---|"];
  for (const [k, v] of Object.entries(metrics)) lines.push(`| ${k} | ${k === "questions" || k === "errors" ? v : fmt(v, k)} |`);
  if (sweep) {
    lines.push("", "## Abstain threshold sweep (gate off during run)", "", "| threshold | unanswerable blocked | answerable blocked | of which answered correctly |", "|---|---|---|---|");
    for (const s of sweep) lines.push(`| ${s.threshold} | ${fmt(s.unanswerable_blocked, "")} | ${fmt(s.answerable_blocked, "")} | ${s.answerable_blocked_but_correct} |`);
  }
  lines.push("", "## Per question", "", "| id | category | ok | rank | sim | cites | answer |", "|---|---|---|---|---|---|---|");
  for (const r of rows) {
    const ok = r.error ? "error" : r.answerable ? (r.correct ? "yes" : "no") : r.refused ? "abstained" : "ANSWERED";
    const ans = (r.error ?? r.answer).replace(/\s+/g, " ").replace(/\|/g, "\\|").slice(0, 140);
    lines.push(`| ${r.id} | ${r.category} | ${ok} | ${r.retrievalRank ?? "-"} | ${r.topSimilarity.toFixed(2)} | ${r.citations.map((c) => c.n).join(",")}${r.autoCited ? " (auto)" : ""} | ${ans} |`);
  }
  return lines.join("\n") + "\n";
}

async function main() {
  const who = await auth();
  console.log(`eval as ${who.email} against ${base}${model ? ` with ${model}` : ""}`);
  const sweep = flag("sweep");
  if (sweep && !who.admin) {
    if (who.temporary) await api.req("DELETE", "/api/auth/account");
    throw new Error("--sweep needs an admin account (EVAL_EMAIL in ADMIN_EMAILS)");
  }
  const settings = who.admin ? await api.json("GET", "/api/admin/settings") : null;

  const v1 = join(root, "corpus/files/v1"), v2 = join(root, "corpus/files/v2");
  const existing = await api.json<any[]>("GET", "/api/documents");
  if (!existing.some((d) => d.title === "vendor-notes.md")) {
    await upload(readdirSync(v1).map((f) => join(v1, f)));
    await waitReady();
  }
  await upload(readdirSync(v2).map((f) => join(v2, f)));
  await waitReady({ "employee-handbook.docx": 2 });

  const golden = (parse(readFileSync(join(root, "golden.yaml"), "utf8")) as Golden[]).filter((g) => !only || g.id === only || g.category === only);
  try {
    if (sweep) await api.json("PUT", "/api/admin/settings", { ...settings, abstainThreshold: 0 });
    const rows: Scored[] = [];
    for (const g of golden) {
      const o = await ask(g);
      const s = score(g, o);
      rows.push(s);
      console.log(`${s.error ? "ERR" : s.answerable ? (s.correct ? " ok" : "BAD") : s.refused ? " ok" : "BAD"}  ${g.id.padEnd(20)} ${(s.error ?? s.answer).replace(/\s+/g, " ").slice(0, 90)}`);
    }
    const metrics = aggregate(rows);
    const cfg = { api: base, model: model ?? (settings as any)?.defaultChatModel ?? "default", sweep, abstainThreshold: sweep ? 0 : (settings as any)?.abstainThreshold, golden: golden.length };
    const sw = sweep ? thresholdSweep(rows) : undefined;
    const md = report(cfg, metrics, rows, sw);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    mkdirSync(join(root, "results"), { recursive: true });
    writeFileSync(join(root, "results", `${stamp}.md`), md);
    writeFileSync(join(root, "results", `${stamp}.json`), JSON.stringify({ cfg, metrics, sweep: sw, rows }, null, 2));
    console.log("\n" + Object.entries(metrics).map(([k, v]) => `${k.padEnd(24)} ${k === "questions" || k === "errors" ? v : fmt(v, k)}`).join("\n"));
    console.log(`\nreport: evals/results/${stamp}.md`);
    if (who.admin) await api.req("POST", "/api/admin/evals", { config: cfg, metrics, report: md });
  } finally {
    if (sweep) await api.json("PUT", "/api/admin/settings", settings);
    if (who.temporary) await api.req("DELETE", "/api/auth/account");
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
