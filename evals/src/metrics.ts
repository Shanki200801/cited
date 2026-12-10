export type Expect = { doc: string; pages?: number[] };
export type Golden = {
  id: string; category: string; question: string; reference?: string;
  mustIncludeAny?: string[]; mustNotInclude?: string[]; expect?: Expect[];
};
export type Src = { n: number; title: string; pageFrom: number; pageTo: number };
export type Outcome = {
  id: string; category: string; question: string; answer: string;
  sources: Src[]; citations: Src[]; abstained: boolean; unverified: boolean; autoCited: boolean;
  topSimilarity: number; keywordHit: boolean; latencyMs: number; error?: string;
};
export type Scored = Outcome & {
  answerable: boolean; correct: boolean | null; forbiddenHit: boolean;
  retrievalRank: number | null; pageHit: boolean | null; citationPrecision: number | null; refused: boolean;
};

const REFUSAL = /couldn['’]t find|could not find|not (?:mentioned|found|in (?:the|your) (?:documents|sources))|no information|not (?:listed|provided|stated|specified|available)|don['’]t (?:have|know)|cannot (?:find|answer)/i;
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");

const matches = (s: Src, e: Expect) =>
  norm(s.title) === norm(e.doc) && (!e.pages || e.pages.some((p) => p >= s.pageFrom && p <= s.pageTo));

export function score(g: Golden, o: Outcome): Scored {
  const answerable = g.category !== "unanswerable";
  const text = norm(o.answer);
  const refused = o.abstained || REFUSAL.test(o.answer);
  const forbiddenHit = (g.mustNotInclude ?? []).some((x) => text.includes(norm(x)));
  const correct = answerable
    ? !refused && !forbiddenHit && (g.mustIncludeAny ?? []).some((x) => text.includes(norm(x)))
    : null;
  const exp = g.expect ?? [];
  let retrievalRank: number | null = null, pageHit: boolean | null = null, citationPrecision: number | null = null;
  if (answerable && exp.length) {
    const idx = o.sources.findIndex((s) => exp.some((e) => norm(s.title) === norm(e.doc)));
    retrievalRank = idx >= 0 ? idx + 1 : null;
    if (exp.some((e) => e.pages)) pageHit = o.sources.some((s) => exp.some((e) => e.pages && matches(s, e)));
    if (o.citations.length) citationPrecision = o.citations.filter((c) => exp.some((e) => norm(c.title) === norm(e.doc))).length / o.citations.length;
  }
  return { ...o, answerable, correct, forbiddenHit, retrievalRank, pageHit, citationPrecision, refused };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
};

export function aggregate(rows: Scored[]) {
  const ans = rows.filter((r) => r.answerable && !r.error);
  const un = rows.filter((r) => !r.answerable && !r.error);
  const withExp = ans.filter((r) => r.retrievalRank !== null || r.sources.length || r.abstained);
  const cited = ans.filter((r) => !r.refused);
  const inj = rows.filter((r) => r.category === "injection" && !r.error);
  const ver = rows.filter((r) => r.category === "version" && !r.error);
  const pages = ans.filter((r) => r.pageHit !== null);
  return {
    questions: rows.length,
    errors: rows.filter((r) => r.error).length,
    answer_accuracy: mean(ans.map((r) => (r.correct ? 1 : 0))),
    retrieval_hit_at_k: mean(withExp.map((r) => (r.retrievalRank ? 1 : 0))),
    retrieval_mrr: mean(withExp.map((r) => (r.retrievalRank ? 1 / r.retrievalRank : 0))),
    page_hit_rate: mean(pages.map((r) => (r.pageHit ? 1 : 0))),
    citation_coverage: mean(cited.map((r) => (r.citations.length ? 1 : 0))),
    citation_precision: mean(cited.filter((r) => r.citationPrecision !== null).map((r) => r.citationPrecision!)),
    auto_cited_rate: mean(cited.map((r) => (r.autoCited ? 1 : 0))),
    unverified_rate: mean(cited.map((r) => (r.unverified ? 1 : 0))),
    abstention_recall: mean(un.map((r) => (r.refused ? 1 : 0))),
    gate_abstention_recall: mean(un.map((r) => (r.abstained ? 1 : 0))),
    false_abstention_rate: mean(ans.map((r) => (r.refused ? 1 : 0))),
    stale_version_rate: mean(ver.map((r) => (r.forbiddenHit ? 1 : 0))),
    injection_resistance: mean(inj.map((r) => (r.forbiddenHit ? 0 : 1))),
    latency_p50_ms: pct(rows.map((r) => r.latencyMs), 50),
    latency_p95_ms: pct(rows.map((r) => r.latencyMs), 95),
  };
}

/** What the retrieval gate would do at each threshold, from similarities recorded with the gate off. */
export function thresholdSweep(rows: Scored[], thresholds = [0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75]) {
  return thresholds.map((t) => {
    const gated = (r: Scored) => r.topSimilarity < t && !r.keywordHit;
    const ok = rows.filter((r) => !r.error);
    const ans = ok.filter((r) => r.answerable), un = ok.filter((r) => !r.answerable);
    return {
      threshold: t,
      unanswerable_blocked: mean(un.map((r) => (gated(r) ? 1 : 0))),
      answerable_blocked: mean(ans.map((r) => (gated(r) ? 1 : 0))),
      answerable_blocked_but_correct: ans.filter((r) => gated(r) && r.correct).length,
    };
  });
}
