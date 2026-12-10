/**
 * Structure-aware markdown chunker.
 *
 * - Splits pages into blocks (heading / table / text), tracking the heading path.
 * - Packs blocks into chunks up to `targetTokens`, never above `maxTokens`.
 * - Tables are atomic; a table bigger than `maxTokens` is split by row groups with the
 *   header row(s) repeated so every piece is a self-describing table.
 * - Long prose is split on sentence boundaries; consecutive prose chunks of one section
 *   share a small sentence overlap.
 */

export type Chunk = {
  ord: number;
  text: string;
  embedText: string;
  headingPath: string[];
  pageFrom: number;
  pageTo: number;
  isTable: boolean;
  tokens: number;
};

export type ChunkOptions = { targetTokens?: number; maxTokens?: number; overlapTokens?: number };

type Block = { kind: "heading" | "table" | "text"; text: string; page: number; path: string[] };

export const estimateTokens = (s: string): number => Math.ceil(s.length / 4);

const HEADING = /^(#{1,6})\s+(.*)$/;
const TABLE_SEP = /^\|?\s*:?-{3,}/;

function cleanHeading(s: string): string {
  return s.replace(/\*\*|__/g, "").replace(/^[*_]+|[*_]+$/g, "").replace(/\s+/g, " ").trim();
}

function parseBlocks(pages: { page: number; markdown: string }[]): Block[] {
  const blocks: Block[] = [];
  let stack: { level: number; text: string }[] = [];
  for (const { page, markdown } of pages) {
    const lines = markdown.split(/\r?\n/);
    let i = 0;
    while (i < lines.length) {
      const line = lines[i]!;
      const trimmed = line.trim();
      if (!trimmed) { i++; continue; }
      const h = HEADING.exec(trimmed);
      if (h) {
        const level = h[1]!.length;
        const text = cleanHeading(h[2]!);
        if (text) {
          stack = [...stack.filter((s) => s.level < level), { level, text }];
          blocks.push({ kind: "heading", text: trimmed, page, path: stack.map((s) => s.text) });
        }
        i++;
        continue;
      }
      const path = stack.map((s) => s.text);
      if (trimmed.startsWith("```")) {
        const buf = [line];
        i++;
        while (i < lines.length && !lines[i]!.trim().startsWith("```")) buf.push(lines[i++]!);
        if (i < lines.length) buf.push(lines[i++]!);
        blocks.push({ kind: "text", text: buf.join("\n"), page, path });
        continue;
      }
      if (trimmed.startsWith("|")) {
        const buf: string[] = [];
        while (i < lines.length && lines[i]!.trim().startsWith("|")) buf.push(lines[i++]!.trim());
        blocks.push({ kind: "table", text: buf.join("\n"), page, path });
        continue;
      }
      const buf: string[] = [];
      while (i < lines.length) {
        const t = lines[i]!.trim();
        if (!t || HEADING.test(t) || t.startsWith("|") || t.startsWith("```")) break;
        buf.push(lines[i++]!);
      }
      blocks.push({ kind: "text", text: buf.join("\n"), page, path });
    }
  }
  return blocks;
}

function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).filter(Boolean);
}

/** Splits prose into pieces of at most `limit` tokens (sentences, then words as a fallback). */
function splitProse(text: string, limit: number): string[] {
  const units: string[] = [];
  for (const s of splitSentences(text)) {
    if (estimateTokens(s) <= limit) { units.push(s); continue; }
    let cur = "";
    for (const w of s.split(/\s+/)) {
      if (cur && estimateTokens(`${cur} ${w}`) > limit) { units.push(cur); cur = w; }
      else cur = cur ? `${cur} ${w}` : w;
    }
    if (cur) units.push(cur);
  }
  const out: string[] = [];
  let cur = "";
  for (const u of units) {
    if (cur && estimateTokens(`${cur} ${u}`) > limit) { out.push(cur); cur = u; }
    else cur = cur ? `${cur} ${u}` : u;
  }
  if (cur) out.push(cur);
  return out;
}

/** Splits a markdown table into row groups, each prefixed with the header row(s). */
function splitTable(table: string, limit: number): string[] {
  const lines = table.split("\n");
  const headerLen = lines.length > 1 && TABLE_SEP.test(lines[1]!) ? 2 : 1;
  const header = lines.slice(0, headerLen).join("\n");
  const rows = lines.slice(headerLen);
  const out: string[] = [];
  let cur: string[] = [];
  for (const row of rows) {
    const candidate = [header, ...cur, row].join("\n");
    if (cur.length && estimateTokens(candidate) > limit) {
      out.push([header, ...cur].join("\n"));
      cur = [row];
    } else cur.push(row);
  }
  if (cur.length) out.push([header, ...cur].join("\n"));
  return out;
}

export function chunkDocument(
  input: { title: string; pages: { page: number; markdown: string }[] },
  opts: ChunkOptions = {},
): Chunk[] {
  const target = opts.targetTokens ?? 500;
  const max = Math.max(opts.maxTokens ?? 700, target);
  const overlap = opts.overlapTokens ?? 60;
  const minBeforeHeading = Math.floor(target * 0.3);

  // Expand oversize blocks first so packing only deals with blocks that fit.
  const blocks: Block[] = [];
  for (const b of parseBlocks(input.pages)) {
    if (estimateTokens(b.text) <= max) { blocks.push(b); continue; }
    const pieces = b.kind === "table" ? splitTable(b.text, target) : splitProse(b.text, target);
    for (const text of pieces) blocks.push({ ...b, text, kind: b.kind === "table" ? "table" : "text" });
  }

  const out: Chunk[] = [];
  type Cur = { parts: string[]; chars: number; content: number; pageFrom: number; pageTo: number; path: string[] | null; isTable: boolean; last: Block | null };
  let cur: Cur | null = null;
  const fresh = (page: number): Cur => ({ parts: [], chars: 0, content: 0, pageFrom: page, pageTo: page, path: null, isTable: false, last: null });
  const tokensOf = (c: Cur) => Math.ceil(c.chars / 4);

  const flush = (): string | null => {
    if (!cur || cur.content === 0) { cur = null; return null; }
    const text = cur.parts.join("\n\n");
    const headingPath = cur.path ?? [];
    const prefix = headingPath.length ? `${input.title} > ${headingPath.join(" > ")}` : input.title;
    out.push({
      ord: out.length, text, embedText: `${prefix}\n\n${text}`, headingPath,
      pageFrom: cur.pageFrom, pageTo: cur.pageTo, isTable: cur.isTable, tokens: estimateTokens(text),
    });
    const last = cur.last;
    cur = null;
    if (!last || last.kind !== "text") return null;
    // Sentence overlap from the tail of the last prose block.
    const tail: string[] = [];
    let t = 0;
    for (const s of splitSentences(last.text).reverse()) {
      const st = estimateTokens(s);
      if (t + st > overlap) break;
      tail.unshift(s);
      t += st;
    }
    return tail.length ? tail.join(" ") : null;
  };

  const add = (b: Block, isContent: boolean) => {
    cur ??= fresh(b.page);
    if (cur.parts.length === 0) cur.pageFrom = b.page;
    cur.parts.push(b.text);
    cur.chars += b.text.length + (cur.parts.length > 1 ? 2 : 0);
    cur.pageTo = b.page;
    if (isContent) {
      cur.content++;
      cur.path ??= b.path;
      if (b.kind === "table") cur.isTable = true;
    }
    cur.last = b;
  };

  for (const b of blocks) {
    if (b.kind === "heading") {
      if (cur && cur.content > 0 && tokensOf(cur) >= minBeforeHeading) flush();
      add(b, false);
      continue;
    }
    const bt = estimateTokens(b.text);
    let overlapText: string | null = null;
    const mustFlush =
      cur !== null && cur.content > 0 &&
      (Math.ceil((cur.chars + 2 + b.text.length) / 4) > max || tokensOf(cur) >= target || (b.kind === "table" && cur.isTable && cur.last?.kind === "table"));
    if (mustFlush) {
      const sameSection = cur!.last?.kind === "text" && b.kind === "text";
      const tail = flush();
      overlapText = sameSection ? tail : null;
    }
    if (overlapText && estimateTokens(overlapText) + bt + 1 <= max) {
      cur = fresh(b.page);
      cur.parts.push(overlapText);
      cur.chars += overlapText.length;
    }
    add(b, true);
  }
  flush();
  return out;
}
