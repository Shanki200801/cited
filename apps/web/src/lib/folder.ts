"use client";
import { isSupportedFile, type SyncFile } from "@app/shared";

export type PickedFile = { file: File; path: string };

/** Relative path inside a picked folder, without the top folder name. */
export function relativePath(file: File): string {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
  const parts = rel.split("/");
  return parts.length > 1 ? parts.slice(1).join("/") : rel;
}

export function topFolderName(files: File[]): string {
  const rel = (files[0] as File & { webkitRelativePath?: string } | undefined)?.webkitRelativePath ?? "";
  return rel.split("/")[0] || "Folder";
}

export async function sha256(file: File): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function partition(files: PickedFile[], maxMb: number) {
  const ok: PickedFile[] = [], skipped: { path: string; reason: string }[] = [];
  for (const f of files) {
    if (f.path.split("/").some((seg) => seg.startsWith("."))) continue; // hidden files/folders
    if (!isSupportedFile(f.path)) skipped.push({ path: f.path, reason: "unsupported type" });
    else if (f.file.size > maxMb * 1024 * 1024) skipped.push({ path: f.path, reason: `larger than ${maxMb} MB` });
    else if (f.file.size === 0) skipped.push({ path: f.path, reason: "empty" });
    else ok.push(f);
  }
  return { ok, skipped };
}

export async function manifest(files: PickedFile[]): Promise<(SyncFile & { picked: PickedFile })[]> {
  const out = [];
  for (const f of files) out.push({ path: f.path, sha256: await sha256(f.file), size: f.file.size, picked: f });
  return out;
}

/** Groups files into upload batches of at most ~4 MB / 20 files (fits proxy body limits). */
export function batches(files: PickedFile[], maxBytes = 4 * 1024 * 1024, maxFiles = 20): PickedFile[][] {
  const out: PickedFile[][] = [];
  let cur: PickedFile[] = [], size = 0;
  for (const f of files) {
    if (cur.length && (size + f.file.size > maxBytes || cur.length >= maxFiles)) { out.push(cur); cur = []; size = 0; }
    cur.push(f); size += f.file.size;
  }
  if (cur.length) out.push(cur);
  return out;
}
