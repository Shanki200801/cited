"use client";
import type { Settings } from "@app/shared";
import { useCallback, useEffect, useState } from "react";
import { useShell } from "@/components/AppShell";
import { Button, Field, Notice, inputCls } from "@/components/ui";
import { api, postSse } from "@/lib/api";

const fmtSize = (b: number) => `${(b / 1e9).toFixed(1)} GB`;

export default function AdminPage() {
  const { user } = useShell();
  const [s, setS] = useState<Settings | null>(null);
  const [ollama, setOllama] = useState<Awaited<ReturnType<typeof api.ollama>> | null>(null);
  const [stats, setStats] = useState<Record<string, number> | null>(null);
  const [evals, setEvals] = useState<Awaited<ReturnType<typeof api.evalRuns>>>([]);
  const [msg, setMsg] = useState<{ tone: "ok" | "alert"; text: string } | null>(null);
  const [pull, setPull] = useState<{ name: string; text: string } | null>(null);

  const load = useCallback(async () => {
    const [a, b, c] = await Promise.all([api.adminSettings(), api.ollama(), api.stats()]);
    setS(a); setOllama(b); setStats(c);
    api.evalRuns().then(setEvals).catch(() => {});
  }, []);
  useEffect(() => { if (user.role === "admin") void load(); }, [user.role, load]);
  if (user.role !== "admin") return <p className="p-8">Admins only.</p>;
  if (!s) return <p className="p-8 text-slate">Loading…</p>;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try { setS(await api.saveAdminSettings(s!)); setMsg({ tone: "ok", text: "Settings saved." }); }
    catch (err) { setMsg({ tone: "alert", text: (err as Error).message }); }
  }

  async function pullModel(name: string) {
    setPull({ name, text: "Starting…" });
    try {
      await postSse("/admin/ollama/pull", { name }, {
        progress: (p) => setPull({ name, text: p.total ? `${p.status} ${Math.round((100 * (p.completed ?? 0)) / p.total)}%` : p.status }),
        done: () => setPull({ name, text: "Done" }),
        error: (d) => setPull({ name, text: `Failed: ${d.message}` }),
      });
    } finally {
      await load();
    }
  }

  const installed = new Set((ollama?.installed ?? []).map((m) => m.name.replace(/:latest$/, "")));
  const toggle = (k: keyof Settings["providersEnabled"]) => setS({ ...s, providersEnabled: { ...s.providersEnabled, [k]: !s.providersEnabled[k] } });

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[860px] px-5 py-8 pt-14 md:pt-8 space-y-10">
        <h1 className="font-serif text-3xl tracking-tight">Admin</h1>
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

        {stats && (
          <section className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            {[["Users", stats.users], ["Documents", stats.documents], ["Answers", stats.answers], ["Not found", stats.abstained], ["Helpful", stats.thumbs_up], ["Not helpful", stats.thumbs_down], ["Chunks", stats.chunks]].map(([k, v]) => (
              <div key={k as string} className="rounded-lg border border-rule bg-panel px-4 py-3"><p className="text-slate">{k}</p><p className="text-xl font-semibold">{v ?? 0}</p></div>
            ))}
          </section>
        )}

        <form onSubmit={save} className="space-y-4">
          <h2 className="font-semibold">Models and retrieval</h2>
          <Field label="Default answer model" hint="Format provider:model, e.g. groq:llama-3.3-70b-versatile or ollama:qwen2.5:1.5b-instruct">
            <input className={inputCls} value={s.defaultChatModel} onChange={(e) => setS({ ...s, defaultChatModel: e.target.value })} />
          </Field>
          <Field label="Models users may choose" hint="One per line.">
            <textarea className={`${inputCls} h-32 font-mono text-sm`} value={s.allowedChatModels.join("\n")} onChange={(e) => setS({ ...s, allowedChatModels: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })} />
          </Field>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">Providers</legend>
            {(["groq", "ollama", "openaiCompatible", "browser"] as const).map((k) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={s.providersEnabled[k]} onChange={() => toggle(k)} />
                {{ groq: "Groq (cloud)", ollama: "Ollama on this server", openaiCompatible: "Users' own API keys", browser: "In-browser models (WebGPU)" }[k]}
              </label>
            ))}
          </fieldset>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Not-found threshold" hint="Minimum similarity of the best passage before the model is asked. Tune with evals.">
              <input className={inputCls} type="number" step="0.01" min="0" max="1" value={s.abstainThreshold} onChange={(e) => setS({ ...s, abstainThreshold: Number(e.target.value) })} />
            </Field>
            <Field label="Passages per answer">
              <input className={inputCls} type="number" min="1" max="20" value={s.topK} onChange={(e) => setS({ ...s, topK: Number(e.target.value) })} />
            </Field>
          </div>
          <Field label="Embedding model" hint="Changing it requires re-indexing every document.">
            <input className={`${inputCls} bg-paper`} value={s.embedderId} readOnly />
          </Field>
          <Button variant="primary" type="submit">Save settings</Button>
        </form>

        <section className="space-y-3">
          <h2 className="font-semibold">Server models (Ollama)</h2>
          <p className="text-sm text-slate">Small models only. Downloads go to this server; on free hosting they may need re-downloading after a restart.</p>
          <ul className="divide-y divide-rule rounded-lg border border-rule bg-panel">
            {(ollama?.allowList ?? []).map((name) => (
              <li key={name} className="flex items-center justify-between gap-2 px-4 py-2 text-sm">
                <span>{name} {installed.has(name) && <span className="text-ok">· installed {fmtSize(ollama!.installed.find((m) => m.name.replace(/:latest$/, "") === name)!.size)}</span>}{pull?.name === name && <span className="text-slate"> · {pull.text}</span>}</span>
                {installed.has(name)
                  ? <Button variant="danger" onClick={async () => { await api.removeOllama(name); await load(); }}>Remove</Button>
                  : <Button onClick={() => pullModel(name)} disabled={!!pull && pull.text !== "Done" && !pull.text.startsWith("Failed")}>Download</Button>}
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-3">
          <h2 className="font-semibold">Evaluation runs</h2>
          {evals.length === 0 ? <p className="text-sm text-slate">No runs yet. Run <code>pnpm eval</code> to add one.</p> : (
            <div className="overflow-x-auto rounded-lg border border-rule bg-panel">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-rule text-left text-slate">
                  <th className="px-3 py-2 font-medium">When</th><th className="px-3 py-2 font-medium">Model</th>
                  <th className="px-3 py-2 font-medium">Hit@k</th><th className="px-3 py-2 font-medium">MRR</th>
                  <th className="px-3 py-2 font-medium">Faithful</th><th className="px-3 py-2 font-medium">Correct</th>
                  <th className="px-3 py-2 font-medium">Abstain F1</th><th className="px-3 py-2 font-medium">Leaks</th>
                </tr></thead>
                <tbody>
                  {evals.map((r) => (
                    <tr key={r.id} className="border-b border-rule last:border-0">
                      <td className="px-3 py-2">{new Date(r.created_at).toLocaleString()}</td>
                      <td className="px-3 py-2">{String(r.config.model ?? "")}</td>
                      {["hitAtK", "mrr", "faithfulness", "correctness", "abstentionF1"].map((k) => <td key={k} className="px-3 py-2">{r.metrics[k] !== undefined ? Number(r.metrics[k]).toFixed(2) : "—"}</td>)}
                      <td className="px-3 py-2">{(r.metrics.staleVersionLeakage ?? 0) + (r.metrics.crossUserLeakage ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
