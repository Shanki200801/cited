"use client";
import type { SourceSummary } from "@app/shared";
import { useEffect, useState } from "react";
import { Button, inputCls } from "@/components/ui";
import { api } from "@/lib/api";

type Info = Awaited<ReturnType<typeof api.gdriveInfo>>;
type SetMessage = (m: { tone: "info" | "alert" | "ok"; text: string } | null) => void;

declare global {
  interface Window {
    google?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    gapi?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  }
}

function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(s);
  });
}

export function DriveConnect({ sources, onChange, setMessage }: { sources: SourceSummary[]; onChange: () => Promise<void>; setMessage: SetMessage }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => { api.gdriveInfo().then(setInfo).catch(() => setInfo(null)); }, []);
  if (!info || (!info.serviceAccountEmail && !info.pickerEnabled)) return null;

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setBusy("Connecting…");
    try {
      const src = (await api.createSource("gdrive", "Google Drive folder", { folderUrl: link })) as SourceSummary;
      setLink("");
      setOpen(false);
      await sync(src, false);
    } catch (err) {
      setMessage({ tone: "alert", text: (err as Error).message });
    } finally {
      setBusy(null);
      await onChange();
    }
  }

  async function sync(s: SourceSummary, confirmDeletes: boolean) {
    setBusy(`Syncing ${s.name}…`);
    try {
      const r = await api.syncDrive(s.id, confirmDeletes);
      const missing = r.plan.missing.length;
      if (missing && !confirmDeletes) {
        if (window.confirm(`${missing} file(s) are no longer in “${s.name}”: ${r.plan.missing.slice(0, 5).map((m) => m.path).join(", ")}. Delete them here too?`)) {
          return await sync(s, true);
        }
      }
      setMessage({ tone: "ok", text: `${s.name}: ${r.queued} added or updated, ${r.plan.unchanged.length} unchanged${r.deleted ? `, ${r.deleted} removed` : ""}.` });
    } catch (err) {
      setMessage({ tone: "alert", text: (err as Error).message });
    } finally {
      setBusy(null);
      await onChange();
    }
  }

  async function pickFiles() {
    if (!info?.clientId || !info.apiKey) return;
    setBusy("Opening Google Drive…");
    try {
      await Promise.all([loadScript("https://accounts.google.com/gsi/client"), loadScript("https://apis.google.com/js/api.js")]);
      await new Promise<void>((r) => window.gapi.load("picker", () => r()));
      const token: string = await new Promise((resolve, reject) => {
        const client = window.google.accounts.oauth2.initTokenClient({
          client_id: info.clientId, scope: "https://www.googleapis.com/auth/drive.file",
          callback: (resp: { access_token?: string; error?: string }) => (resp.access_token ? resolve(resp.access_token) : reject(new Error(resp.error ?? "Google sign-in cancelled"))),
        });
        client.requestAccessToken();
      });
      const g = window.google.picker;
      const ids: string[] = await new Promise((resolve) => {
        const view = new g.DocsView().setIncludeFolders(true).setSelectFolderEnabled(false);
        new g.PickerBuilder().addView(view).enableFeature(g.Feature.MULTISELECT_ENABLED)
          .setOAuthToken(token).setDeveloperKey(info.apiKey)
          .setCallback((d: { action: string; docs?: { id: string }[] }) => {
            if (d.action === g.Action.PICKED) resolve((d.docs ?? []).map((x) => x.id));
            if (d.action === g.Action.CANCEL) resolve([]);
          }).build().setVisible(true);
      });
      if (!ids.length) return;
      setBusy(`Importing ${ids.length} file(s)…`);
      let src = sources.find((s) => s.config?.mode === "picker");
      src ??= (await api.createSource("gdrive", "Google Drive files", { mode: "picker" })) as SourceSummary;
      const r = await api.importDriveFiles(src.id, token, ids);
      const q = r.results.filter((x) => x.status === "queued").length;
      const rej = r.results.filter((x) => x.status === "rejected");
      setMessage({ tone: rej.length ? "alert" : "ok", text: `${q} file(s) imported.${rej.length ? ` Skipped: ${rej.map((x) => `${x.path} (${x.reason})`).join(", ")}` : ""}` });
    } catch (err) {
      setMessage({ tone: "alert", text: (err as Error).message });
    } finally {
      setBusy(null);
      await onChange();
    }
  }

  const folders = sources.filter((s) => s.config?.mode !== "picker");
  return (
    <section className="rounded-lg border border-rule bg-panel p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Google Drive</h2>
          <p className="text-sm text-slate">Keep a Drive folder in sync, or import individual files.</p>
        </div>
        <div className="flex gap-2">
          {info.serviceAccountEmail && <Button onClick={() => setOpen((v) => !v)} disabled={!!busy}>Connect a folder</Button>}
          {info.pickerEnabled && <Button onClick={pickFiles} disabled={!!busy}>Choose files</Button>}
        </div>
      </div>
      {busy && <p className="text-sm text-slate">{busy}</p>}
      {open && info.serviceAccountEmail && (
        <form onSubmit={connect} className="space-y-3 border-t border-rule pt-3">
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>In Google Drive, share the folder with <code className="rounded bg-paper px-1 select-all">{info.serviceAccountEmail}</code> as Viewer.</li>
            <li>Paste the folder link below. Only your account can sync it, and only if your Google address is on the folder.</li>
          </ol>
          <input className={inputCls} placeholder="https://drive.google.com/drive/folders/…" value={link} onChange={(e) => setLink(e.target.value)} required />
          <Button variant="primary" type="submit" disabled={!!busy}>Connect and sync</Button>
        </form>
      )}
      {folders.length > 0 && (
        <ul className="space-y-1 border-t border-rule pt-3 text-sm">
          {folders.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2">
              <span className="truncate">{s.name} <span className="text-slate">· {s.documentCount} files{s.lastSyncedAt ? ` · synced ${new Date(s.lastSyncedAt).toLocaleString()}` : ""}</span></span>
              <Button onClick={() => sync(s, false)} disabled={!!busy}>Sync now</Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
