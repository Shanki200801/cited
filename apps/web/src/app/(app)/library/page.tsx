"use client";
import type { DocumentSummary, SourceSummary, SyncPlan } from "@app/shared";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Notice, Pill } from "@/components/ui";
import { api } from "@/lib/api";
import { prefs } from "@/lib/prefs";
import { batches, manifest, partition, relativePath, topFolderName, type PickedFile } from "@/lib/folder";
import { DriveConnect } from "./DriveConnect";

const MAX_MB = 25;

type Pending = { sourceId: string; sourceName: string; plan: SyncPlan; toUpload: PickedFile[]; skipped: { path: string; reason: string }[] };

function statusPill(d: DocumentSummary) {
  const s = d.latest.status;
  if (s === "failed") return <Pill tone="alert">Failed</Pill>;
  if (s === "queued" || s === "parsing" || s === "embedding") return <Pill tone="busy">{s === "queued" ? "Queued" : s === "parsing" ? "Reading" : "Indexing"}</Pill>;
  return <Pill tone="ok">Ready</Pill>;
}

export default function LibraryPage() {
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  const [sources, setSources] = useState<SourceSummary[]>([]);
  const [message, setMessage] = useState<{ tone: "info" | "alert" | "ok"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [overview, setOverview] = useState<{ id: string; data?: Awaited<ReturnType<typeof api.overview>>; error?: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const resyncTarget = useRef<SourceSummary | null>(null);

  const [driveOn, setDriveOn] = useState(false);
  const load = useCallback(async () => {
    const [d, s] = await Promise.all([api.documents(), api.sources()]);
    setDocs(d);
    setSources(s);
  }, []);
  useEffect(() => { api.gdriveInfo().then((i) => setDriveOn(Boolean(i.serviceAccountEmail || i.pickerEnabled))).catch(() => {}); }, []);
  useEffect(() => { void load(); }, [load]);
  // Poll while anything is processing.
  useEffect(() => {
    if (!docs.some((d) => ["queued", "parsing", "embedding"].includes(d.latest.status))) return;
    const t = setInterval(() => void load(), 2000);
    return () => clearInterval(t);
  }, [docs, load]);

  async function uploadAll(sourceId: string | "default", files: PickedFile[]) {
    let queued = 0, unchanged = 0;
    const rejected: string[] = [];
    const groups = batches(files);
    for (const [i, group] of groups.entries()) {
      setBusy(`Uploading ${i + 1} of ${groups.length}…`);
      const r = await api.uploadFiles(sourceId, group);
      for (const x of r.results) {
        if (x.status === "queued") queued++;
        else if (x.status === "unchanged") unchanged++;
        else rejected.push(`${x.path} (${x.reason})`);
      }
    }
    return { queued, unchanged, rejected };
  }

  async function onFiles(list: FileList | null) {
    if (!list?.length) return;
    const { ok, skipped } = partition([...list].map((file) => ({ file, path: file.name })), MAX_MB);
    try {
      const r = await uploadAll("default", ok);
      const notes = [...skipped.map((s) => `${s.path} (${s.reason})`), ...r.rejected];
      setMessage({ tone: notes.length ? "alert" : "ok", text: `${r.queued} added${r.unchanged ? `, ${r.unchanged} unchanged` : ""}.${notes.length ? ` Skipped: ${notes.join(", ")}` : ""}` });
    } catch (e) {
      setMessage({ tone: "alert", text: (e as Error).message });
    } finally {
      setBusy(null);
      await load();
    }
  }

  async function onFolder(list: FileList | null) {
    if (!list?.length) return;
    const files = [...list];
    const picked = files.map((file) => ({ file, path: relativePath(file) }));
    const { ok, skipped } = partition(picked, MAX_MB);
    try {
      setBusy("Checking which files changed…");
      let source = resyncTarget.current;
      resyncTarget.current = null;
      source ??= await api.createSource("folder", topFolderName(files));
      const man = await manifest(ok);
      const plan = await api.syncPlan(source.id, man.map(({ path, sha256, size }) => ({ path, sha256, size })));
      const changed = new Set([...plan.new, ...plan.changed]);
      setPending({ sourceId: source.id, sourceName: source.name, plan, toUpload: man.filter((m) => changed.has(m.path)).map((m) => m.picked), skipped });
    } catch (e) {
      setMessage({ tone: "alert", text: (e as Error).message });
    } finally {
      setBusy(null);
      await load();
    }
  }

  async function applySync(deleteMissing: boolean) {
    if (!pending) return;
    const p = pending;
    setPending(null);
    try {
      const r = await uploadAll(p.sourceId, p.toUpload);
      let deleted = 0;
      if (deleteMissing && p.plan.missing.length) deleted = (await api.deleteDocuments(p.plan.missing.map((m) => m.documentId))).deleted;
      const notes = [...p.skipped.map((s) => `${s.path} (${s.reason})`), ...r.rejected];
      setMessage({ tone: notes.length ? "alert" : "ok", text: `${p.sourceName}: ${r.queued} added or updated, ${p.plan.unchanged.length} unchanged${deleted ? `, ${deleted} removed` : ""}.${notes.length ? ` Skipped: ${notes.slice(0, 10).join(", ")}${notes.length > 10 ? "…" : ""}` : ""}` });
    } catch (e) {
      setMessage({ tone: "alert", text: (e as Error).message });
    } finally {
      setBusy(null);
      await load();
    }
  }

  async function removeDocs(ids: string[]) {
    if (!ids.length) return;
    if (!window.confirm(`Delete ${ids.length} document${ids.length === 1 ? "" : "s"}? Their text, every version and any answer that quoted them are removed for good.`)) return;
    const r = await api.deleteDocuments(ids);
    setSelected(new Set());
    setMessage({ tone: "ok", text: `${r.deleted} document${r.deleted === 1 ? "" : "s"} deleted.` });
    await load();
  }

  async function removeSource(s: SourceSummary) {
    if (!window.confirm(`Remove “${s.name}” and its ${s.documentCount} document(s)? This cannot be undone.`)) return;
    await api.deleteSource(s.id);
    await load();
  }

  async function showOverview(id: string) {
    setOverview({ id });
    requestAnimationFrame(() => document.getElementById("overview")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    // Use the user's chosen server-side model; browser and own-key models fall back to the admin default.
    const m = prefs.getModel();
    try { setOverview({ id, data: await api.overview(id, m && !m.startsWith("openai-compatible:") && !m.startsWith("browser:") ? m : undefined) }); } catch (e) { setOverview({ id, error: (e as Error).message }); }
  }

  const bySource = sources.map((s) => ({ s, docs: docs.filter((d) => d.source.id === s.id) })).filter((g) => g.docs.length || g.s.kind !== "upload");

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1000px] px-5 py-8 pt-14 md:pt-8 space-y-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-serif text-3xl tracking-tight">Documents</h1>
            <p className="mt-1 text-slate">Only you can see these. Upload a newer file with the same name or path and it replaces the old version.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => fileInput.current?.click()} disabled={!!busy}>Add files</Button>
            <Button onClick={() => { resyncTarget.current = null; folderInput.current?.click(); }} disabled={!!busy}>Add a folder</Button>
          </div>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => { void onFiles(e.target.files); e.target.value = ""; }} />
          <input ref={folderInput} type="file" hidden multiple {...{ webkitdirectory: "", directory: "" }} onChange={(e) => { void onFolder(e.target.files); e.target.value = ""; }} />
        </header>

        {busy && <Notice>{busy}</Notice>}
        {message && <Notice tone={message.tone}>{message.text}</Notice>}

        {pending && (
          <section className="rounded-lg border border-signal bg-panel p-5 space-y-3" aria-label="Review folder sync">
            <h2 className="font-semibold">Sync “{pending.sourceName}”</h2>
            <ul className="text-sm space-y-0.5">
              <li>{pending.plan.new.length} new</li>
              <li>{pending.plan.changed.length} changed (the new version replaces the old one)</li>
              <li>{pending.plan.unchanged.length} unchanged</li>
              {pending.skipped.length > 0 && <li>{pending.skipped.length} skipped (unsupported or too large)</li>}
              {pending.plan.missing.length > 0 && (
                <li className="text-alert">{pending.plan.missing.length} no longer in the folder: {pending.plan.missing.slice(0, 5).map((m) => m.path).join(", ")}{pending.plan.missing.length > 5 ? "…" : ""}</li>
              )}
            </ul>
            <div className="flex flex-wrap gap-2">
              {pending.plan.missing.length > 0 && <Button variant="danger" onClick={() => applySync(true)}>Sync and delete missing</Button>}
              <Button variant="primary" onClick={() => applySync(false)}>{pending.plan.missing.length ? "Sync, keep missing" : "Sync"}</Button>
              <Button onClick={() => setPending(null)}>Cancel</Button>
            </div>
          </section>
        )}

        <DriveConnect onChange={load} setMessage={setMessage} sources={sources.filter((s) => s.kind === "gdrive")} />

        {docs.length === 0 ? (
          <div className="rounded-lg border border-dashed border-rule bg-panel px-6 py-12 text-center">
            <p className="font-medium">No documents yet</p>
            <p className="mt-1 text-sm text-slate">Add PDFs, Word, PowerPoint, Excel, CSV, HTML, Markdown or text files, or a whole folder{driveOn ? ", or a Google Drive folder" : ""}.</p>
          </div>
        ) : (
          <>
            {selected.size > 0 && (
              <div className="flex items-center gap-3 text-sm">
                <span>{selected.size} selected</span>
                <Button variant="danger" onClick={() => removeDocs([...selected])}>Delete selected</Button>
              </div>
            )}
            {(bySource.length ? bySource : [{ s: null as SourceSummary | null, docs }]).map(({ s, docs: group }) => (
              <section key={s?.id ?? "all"} className="space-y-2">
                {s && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-semibold">{s.name} <span className="font-normal text-sm text-slate">{s.kind === "folder" ? "Folder · " : s.kind === "gdrive" ? "Google Drive · " : ""}{group.length} document{group.length === 1 ? "" : "s"}</span></h2>
                    <div className="flex gap-2">
                      {s.kind === "folder" && <Button onClick={() => { resyncTarget.current = s; folderInput.current?.click(); }}>Sync again</Button>}
                      <Button variant="danger" onClick={() => removeSource(s)}>Remove</Button>
                    </div>
                  </div>
                )}
                <div className="overflow-x-auto rounded-lg border border-rule bg-panel">
                  <table className="w-full text-sm">
                    <thead className="text-left text-slate">
                      <tr className="border-b border-rule">
                        <th className="w-8 px-3 py-2"><span className="sr-only">Select</span></th>
                        <th className="px-3 py-2 font-medium">Name</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium">Pages</th>
                        <th className="px-3 py-2 font-medium">Version</th>
                        <th className="px-3 py-2"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.map((d) => (
                        <tr key={d.id} className="border-b border-rule last:border-0 align-top">
                          <td className="px-3 py-2">
                            <input type="checkbox" aria-label={`Select ${d.title}`} checked={selected.has(d.id)} onChange={(e) => setSelected((cur) => { const n = new Set(cur); if (e.target.checked) n.add(d.id); else n.delete(d.id); return n; })} />
                          </td>
                          <td className="px-3 py-2 max-w-[360px]">
                            <p className="truncate font-medium" title={d.externalKey}>{d.title}</p>
                            {d.externalKey !== d.title && <p className="truncate text-xs text-slate">{d.externalKey}</p>}
                            {d.latest.status === "failed" && <p className="text-xs text-alert">{d.latest.error}{d.current ? " — answers still use the previous version." : ""}</p>}
                            {d.current?.warnings?.length ? <p className="text-xs text-slate">{d.current.warnings.join("; ")}</p> : null}
                          </td>
                          <td className="px-3 py-2">{statusPill(d)}</td>
                          <td className="px-3 py-2 text-slate">{d.current?.pageCount ?? "—"}</td>
                          <td className="px-3 py-2 text-slate">v{d.current?.versionNo ?? d.latest.versionNo}{d.versionCount > 1 ? ` of ${d.versionCount}` : ""}</td>
                          <td className="px-3 py-2 whitespace-nowrap text-right">
                            {d.current && <button className="mr-3 text-signal hover:underline" onClick={() => showOverview(d.id)}>What&apos;s inside</button>}
                            <button className="text-alert hover:underline" onClick={() => removeDocs([d.id])}>Delete</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
          </>
        )}

        {overview && (
          <section id="overview" className="scroll-mt-6 rounded-lg border border-rule bg-panel p-5 space-y-3" aria-live="polite">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">{docs.find((d) => d.id === overview.id)?.title}</h2>
              <button className="text-sm text-slate hover:text-ink" onClick={() => setOverview(null)}>Close</button>
            </div>
            {!overview.data && !overview.error && <p className="text-sm text-slate">Reading the document…</p>}
            {overview.error && <Notice tone="alert">{overview.error}</Notice>}
            {overview.data && (
              <div className="space-y-3">
                <p className="prose-answer">{overview.data.summary}</p>
                {overview.data.keyPoints.length > 0 && (
                  <ul className="prose-answer">{overview.data.keyPoints.map((k, i) => <li key={i}>{k}</li>)}</ul>
                )}
                {overview.data.suggestedQuestions.length > 0 && (
                  <div className="text-sm">
                    <p className="font-medium">Questions you could ask</p>
                    <ul className="mt-1 list-disc pl-5 text-slate">{overview.data.suggestedQuestions.map((q, i) => <li key={i}><Link className="text-signal hover:underline" href={`/chat?q=${encodeURIComponent(q)}`}>{q}</Link></li>)}</ul>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
