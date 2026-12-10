"use client";
import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "quiet" | "danger";
const styles: Record<Variant, string> = {
  primary: "bg-signal text-white hover:bg-[#2449c4] disabled:opacity-50",
  quiet: "bg-panel text-ink border border-rule hover:border-slate disabled:opacity-50",
  danger: "bg-panel text-alert border border-rule hover:border-alert disabled:opacity-50",
};

export function Button({ variant = "quiet", className = "", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button {...p} className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${styles[variant]} ${className}`} />;
}

export function Notice({ tone = "info", children }: { tone?: "info" | "alert" | "ok"; children: ReactNode }) {
  const t = tone === "alert" ? "bg-alert-soft text-alert" : tone === "ok" ? "bg-[#e7f4ec] text-ok" : "bg-signal-soft text-ink";
  return <div role={tone === "alert" ? "alert" : "status"} className={`rounded-md px-3 py-2 text-sm ${t}`}>{children}</div>;
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-slate">{hint}</span>}
    </label>
  );
}

export const inputCls = "w-full rounded-md border border-rule bg-panel px-3 py-2 text-[15px] outline-none focus:border-signal";

export function Pill({ tone, children }: { tone: "ok" | "busy" | "alert" | "muted"; children: ReactNode }) {
  const t = { ok: "bg-[#e7f4ec] text-ok", busy: "bg-signal-soft text-signal", alert: "bg-alert-soft text-alert", muted: "bg-paper text-slate" }[tone];
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${t}`}>{children}</span>;
}
