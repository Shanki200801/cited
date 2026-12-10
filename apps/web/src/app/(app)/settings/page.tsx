"use client";
import { BROWSER_MODELS } from "@app/shared";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ModelSelect, useModels } from "@/components/ModelPicker";
import { Button, Field, Notice, inputCls } from "@/components/ui";
import { api } from "@/lib/api";
import { prefs } from "@/lib/prefs";
import { deleteModel, hasWebGPU, isCached, loadModel } from "@/lib/webllm";

export default function SettingsPage() {
  const router = useRouter();
  const { data, selected, current, choose } = useModels();
  const [byo, setByo] = useState({ baseUrl: "", apiKey: "", model: "" });
  const [saved, setSaved] = useState<string | null>(null);
  const [gpu, setGpu] = useState(false);
  const [cached, setCached] = useState<Record<string, boolean>>({});
  const [progress, setProgress] = useState<Record<string, string>>({});

  useEffect(() => {
    const k = prefs.getByo();
    if (k) setByo(k);
    setGpu(hasWebGPU());
    if (hasWebGPU()) for (const m of BROWSER_MODELS) void isCached(m.model).then((c) => setCached((x) => ({ ...x, [m.model]: c })));
  }, []);

  function saveByo(e: React.FormEvent) {
    e.preventDefault();
    if (!byo.baseUrl.startsWith("https://")) { setSaved("The base URL must start with https://"); return; }
    prefs.setByo(byo);
    choose("openai-compatible:custom");
    setSaved("Saved in this browser. Your key is sent with each question and never stored on our server.");
  }

  async function download(model: string) {
    try {
      await loadModel(model, (p) => setProgress((x) => ({ ...x, [model]: `${Math.round(p.progress * 100)}%` })));
      setCached((x) => ({ ...x, [model]: true }));
      setProgress((x) => ({ ...x, [model]: "" }));
    } catch (e) {
      setProgress((x) => ({ ...x, [model]: `Failed: ${(e as Error).message}` }));
    }
  }

  async function removeAccount() {
    if (!window.confirm("Delete your account? All documents, versions, chats and answers are erased immediately. This cannot be undone.")) return;
    await api.deleteAccount();
    router.replace("/signup");
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[760px] px-5 py-8 pt-14 md:pt-8 space-y-10">
        <h1 className="font-serif text-3xl tracking-tight">Settings</h1>

        <section className="space-y-3">
          <h2 className="font-semibold">Answer model</h2>
          {data && <ModelSelect value={selected} models={data.models} onChange={choose} />}
          {current && <p className="text-sm text-slate">{current.privacy}</p>}
          <p className="text-sm text-slate">Retrieval always runs on our server with your documents only. The model writes the answer from the passages it is given.</p>
        </section>

        <section className="space-y-3">
          <h2 className="font-semibold">Models in your browser</h2>
          {!gpu ? (
            <Notice>Your browser has no WebGPU, so in-browser models are unavailable. Recent Chrome or Edge on a desktop supports it.</Notice>
          ) : (
            <ul className="divide-y divide-rule rounded-lg border border-rule bg-panel">
              {BROWSER_MODELS.map((m) => (
                <li key={m.model} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div>
                    <p className="text-sm font-medium">{m.label}</p>
                    <p className="text-xs text-slate">{cached[m.model] ? "Downloaded" : "Not downloaded"}{progress[m.model] ? ` · ${progress[m.model]}` : ""}</p>
                  </div>
                  <div className="flex gap-2">
                    {cached[m.model] ? (
                      <>
                        <Button onClick={() => choose(`browser:${m.model}`)}>{selected === `browser:${m.model}` ? "In use" : "Use"}</Button>
                        <Button variant="danger" onClick={async () => { await deleteModel(m.model); setCached((x) => ({ ...x, [m.model]: false })); }}>Remove</Button>
                      </>
                    ) : (
                      <Button onClick={() => download(m.model)} disabled={!!progress[m.model] && !progress[m.model]!.startsWith("Failed")}>Download</Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-slate">Small models run privately on your device but make more mistakes. Answers are still checked for valid citations.</p>
        </section>

        <section className="space-y-3">
          <h2 className="font-semibold">Use your own API key</h2>
          <form onSubmit={saveByo} className="space-y-3 rounded-lg border border-rule bg-panel p-4">
            <Field label="Base URL" hint="Any OpenAI-compatible endpoint, e.g. https://api.openai.com/v1 or https://api.groq.com/openai/v1">
              <input className={inputCls} value={byo.baseUrl} onChange={(e) => setByo({ ...byo, baseUrl: e.target.value })} placeholder="https://…" />
            </Field>
            <Field label="API key"><input className={inputCls} type="password" value={byo.apiKey} onChange={(e) => setByo({ ...byo, apiKey: e.target.value })} /></Field>
            <Field label="Model name"><input className={inputCls} value={byo.model} onChange={(e) => setByo({ ...byo, model: e.target.value })} placeholder="gpt-4o-mini" /></Field>
            {saved && <Notice>{saved}</Notice>}
            <div className="flex gap-2">
              <Button variant="primary" type="submit">Save and use</Button>
              <Button type="button" onClick={() => { prefs.setByo(null); setByo({ baseUrl: "", apiKey: "", model: "" }); setSaved("Removed from this browser."); }}>Forget key</Button>
            </div>
          </form>
        </section>

        <section className="space-y-3">
          <h2 className="font-semibold">Account</h2>
          <Button variant="danger" onClick={removeAccount}>Delete my account and all data</Button>
        </section>
      </div>
    </div>
  );
}
