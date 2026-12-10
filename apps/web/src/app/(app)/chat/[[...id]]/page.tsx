"use client";
import { ABSTAIN_TEXT, type ChatMessageDto, type DocumentSummary, type SourceRef } from "@app/shared";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Answer, EvidencePane, pagesLabel } from "@/components/Answer";
import { useShell } from "@/components/AppShell";
import { ModelSelect, useModels } from "@/components/ModelPicker";
import { Notice } from "@/components/ui";
import { api, postSse } from "@/lib/api";
import { prefs } from "@/lib/prefs";
import { generate } from "@/lib/webllm";

type Draft = { content: string; sources: SourceRef[]; status: string };
type Evidence = { messageId: string; answer?: string; sources: SourceRef[]; activeN: number | null; heading: string };

export default function ChatPage() {
  const params = useParams<{ id?: string[] }>();
  const { refreshChats } = useShell();
  const [chatId, setChatId] = useState<string | null>(params.id?.[0] ?? null);
  const [messages, setMessages] = useState<ChatMessageDto[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [input, setInput] = useState("");
  const [suggestions, setSuggestions] = useState<{ question: string; documentId: string; title: string }[]>([]);
  // A suggested question from a document overview arrives as ?q=…
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q");
    if (q) setInput(q);
    api.suggestions().then(setSuggestions).catch(() => {});
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
  const [scope, setScope] = useState<string>("all");
  const { data: models, selected, current, choose } = useModels();
  const bottom = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    const id = params.id?.[0] ?? null;
    setChatId(id);
    setEvidence(null);
    setError(null);
    if (id) api.chat(id).then((c) => setMessages(c.messages)).catch((e) => setError(e.message));
    else setMessages([]);
  }, [params.id]);
  useEffect(() => { api.documents().then(setDocs).catch(() => setDocs([])); }, []);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [messages.length, draft?.content]);

  const readyDocs = (docs ?? []).filter((d) => d.current);
  const busy = draft !== null;

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const question = input.trim();
    if (!question || busy || !selected) return;
    setError(null);
    setInput("");
    let id = chatId;
    if (!id) {
      id = (await api.createChat()).id;
      setChatId(id);
      window.history.replaceState(null, "", `/chat/${id}`);
    }
    const temp: ChatMessageDto = { id: `tmp-${Date.now()}`, role: "user", content: question, citations: [], model: null, abstained: false, unverified: false, redacted: false, createdAt: new Date().toISOString() };
    setMessages((m) => [...m, temp]);
    setDraft({ content: "", sources: [], status: "Searching your documents…" });
    const documentIds = scope === "all" ? undefined : [scope];
    try {
      if (selected.startsWith("browser:")) await sendBrowser(id, question, documentIds);
      else await sendServer(id, question, documentIds);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDraft(null);
      void refreshChats();
    }
  }

  async function sendServer(id: string, question: string, documentIds?: string[]) {
    const byo = prefs.getByo();
    const headers: Record<string, string> = selected!.startsWith("openai-compatible:") && byo ? { "x-byo-key": JSON.stringify(byo) } : {};
    abort.current = new AbortController();
    await postSse(`/chats/${id}/messages`, { content: question, model: selected, documentIds }, {
      sources: (d) => setDraft((x) => x && { ...x, sources: d.sources, status: d.sources.length ? "Writing the answer…" : x.status }),
      token: (d) => setDraft((x) => x && { ...x, content: x.content + d.t }),
      done: (d) => setMessages((m) => [...m, d.message]),
      error: (d) => setError(d.message),
    }, { signal: abort.current.signal, headers });
  }

  async function sendBrowser(id: string, question: string, documentIds?: string[]) {
    const prep = await api.prepare(id, question, documentIds, selected!);
    if (prep.abstained) { setMessages((m) => [...m, prep.message]); return; }
    setDraft({ content: "", sources: prep.sources, status: "Loading the model in your browser…" });
    let text = "";
    for await (const t of generate(selected!.slice("browser:".length), prep.messages, (p) =>
      setDraft((x) => x && { ...x, status: `Loading the model in your browser… ${Math.round(p.progress * 100)}%` }))) {
      text += t;
      setDraft((x) => x && { ...x, content: text, status: "Writing the answer on your device…" });
    }
    const saved = await api.complete(id, prep.pendingId, text, selected!);
    setMessages((m) => [...m, saved]);
  }

  function openEvidence(m: ChatMessageDto, n: number | null, sources = m.citations, heading = "Sources") {
    setEvidence({ messageId: m.id, answer: m.content, sources, activeN: n, heading });
    if (n) setTimeout(() => document.getElementById(`evidence-${n}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 50);
  }

  async function rate(m: ChatMessageDto, rating: 1 | -1) {
    await api.feedback(m.id, rating);
    setMessages((ms) => ms.map((x) => (x.id === m.id ? { ...x, feedback: rating } : x)));
  }

  return (
    <div className="flex h-full">
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-end gap-2 border-b border-rule bg-panel px-4 py-2 pl-14 md:pl-4">
          <label className="flex items-center gap-2 text-sm text-slate">
            Ask about
            <select className="max-w-[220px] truncate rounded-md border border-rule bg-panel px-2 py-1 text-sm text-ink" value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="all">All documents ({readyDocs.length})</option>
              {readyDocs.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
          </label>
          {models && <ModelSelect value={selected} models={models.models} onChange={choose} />}
        </header>

        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto max-w-[760px] px-5 py-8 space-y-8">
            {messages.length === 0 && !draft && (
              <div className="pt-10">
                <h1 className="font-serif text-3xl tracking-tight">What do you need to find out?</h1>
                {docs && readyDocs.length === 0 ? (
                  <p className="mt-3 text-slate">You have no documents yet. <Link className="text-signal underline" href="/library">Add documents</Link> first, then ask about them here.</p>
                ) : (
                  <p className="mt-3 max-w-[58ch] text-slate">Ask about your {readyDocs.length} document{readyDocs.length === 1 ? "" : "s"}. Answers cite the exact passages they rely on; click a yellow number to read the source.</p>
                )}
                {suggestions.length > 0 && (
                  <ul className="mt-6 grid gap-2 sm:grid-cols-2">
                    {suggestions.map((s) => (
                      <li key={s.question}>
                        <button
                          className="group h-full w-full rounded-lg border border-rule bg-panel px-4 py-3 text-left transition-colors hover:border-signal"
                          onClick={() => { setInput(s.question); setScope(s.documentId); document.querySelector<HTMLTextAreaElement>("textarea")?.focus(); }}
                        >
                          <span className="block font-serif text-[16px] leading-snug">{s.question}</span>
                          <span className="mt-1 block truncate text-xs text-slate group-hover:text-signal">{s.title}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {current && <p className="mt-6 text-xs text-slate">Model: {current.label}. {current.privacy}</p>}
              </div>
            )}

            {messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="flex justify-end">
                  <p className="max-w-[80%] whitespace-pre-wrap rounded-lg bg-signal-soft px-4 py-2">{m.content}</p>
                </div>
              ) : (
                <article key={m.id} className="space-y-3">
                  {m.redacted ? (
                    <p className="italic text-slate">{m.content}</p>
                  ) : m.abstained ? (
                    <div className="space-y-3">
                      <p className="font-serif text-[17px]">{ABSTAIN_TEXT}</p>
                      {m.closest && m.closest.length > 0 && (
                        <div className="text-sm text-slate">
                          Closest passages, which don&apos;t answer the question:
                          <ul className="mt-1 space-y-1">
                            {m.closest.map((s) => (
                              <li key={s.n}>
                                <button className="text-left text-signal hover:underline" onClick={() => openEvidence(m, s.n, m.closest, "Closest passages")}>
                                  {s.title}, {pagesLabel(s)}
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  ) : (
                    <Answer content={m.content} sources={m.citations} activeN={evidence?.messageId === m.id ? evidence.activeN : null} onCite={(n) => openEvidence(m, n)} />
                  )}
                  {m.unverified && !m.redacted && (
                    <Notice tone="alert">This answer has no valid citation, so it could not be checked against your documents. Treat it with caution.</Notice>
                  )}
                  {!m.redacted && (
                    <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate">
                      {m.citations.length > 0 && (
                        <button className="hover:text-ink" onClick={() => openEvidence(m, null)}>{m.citations.length} source{m.citations.length === 1 ? "" : "s"}</button>
                      )}
                      {m.model && <span>{m.model.split(":").slice(1).join(":")}</span>}
                      {m.autoCited && <span title="The model did not cite its sources; Cited matched each sentence to the passage containing the same facts.">Sources matched automatically</span>}
                      <span className="flex items-center gap-1">
                        <button aria-label="Helpful" className={`rounded px-1 ${m.feedback === 1 ? "bg-[#e7f4ec] text-ok" : "hover:text-ink"}`} onClick={() => rate(m, 1)}>Helpful</button>
                        <button aria-label="Not helpful" className={`rounded px-1 ${m.feedback === -1 ? "bg-alert-soft text-alert" : "hover:text-ink"}`} onClick={() => rate(m, -1)}>Not helpful</button>
                      </span>
                    </footer>
                  )}
                </article>
              ),
            )}

            {draft && (
              <article className="space-y-2" aria-live="polite">
                {draft.content ? <Answer content={draft.content} sources={draft.sources} onCite={() => {}} /> : <p className="text-sm text-slate">{draft.status}</p>}
              </article>
            )}
            {error && <Notice tone="alert">{error}</Notice>}
            <div ref={bottom} />
          </div>
        </div>

        <form onSubmit={send} className="border-t border-rule bg-panel px-4 py-3">
          <div className="mx-auto flex max-w-[760px] items-end gap-2">
            <textarea
              className="min-h-[44px] max-h-48 flex-1 resize-y rounded-md border border-rule bg-paper px-3 py-2.5 outline-none focus:border-signal"
              placeholder="Ask a question about your documents"
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}
              aria-label="Question"
            />
            {busy && !selected?.startsWith("browser:") ? (
              <button type="button" className="h-[44px] rounded-md border border-rule px-4 text-sm" onClick={() => abort.current?.abort()}>Stop</button>
            ) : (
              <button type="submit" disabled={busy || !input.trim()} className="h-[44px] rounded-md bg-signal px-4 text-sm font-medium text-white disabled:opacity-40">Ask</button>
            )}
          </div>
        </form>
      </section>

      {evidence && (
        <div className="fixed inset-0 z-30 md:static md:z-auto md:w-[420px] md:shrink-0">
          <EvidencePane
            sources={evidence.sources}
            activeN={evidence.activeN}
            heading={evidence.heading}
            answer={evidence.answer}
            onSelect={(n) => setEvidence((e) => e && { ...e, activeN: n })}
            onClose={() => setEvidence(null)}
          />
        </div>
      )}
    </div>
  );
}
