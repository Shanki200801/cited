"use client";
import type { ModelInfo, ModelsResponse } from "@app/shared";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { prefs } from "@/lib/prefs";
import { hasWebGPU } from "@/lib/webllm";

/** Loads available models and the user's saved choice (falling back to the admin default). */
export function useModels() {
  const [data, setData] = useState<ModelsResponse | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    api.models().then((d) => {
      setData(d);
      const saved = prefs.getModel();
      const usable = (ref: string | null) => !!ref && d.models.some((m) => m.ref === ref && m.available);
      setSelected(usable(saved) ? saved : d.default);
    }).catch(() => {});
  }, []);
  const choose = (ref: string) => { prefs.setModel(ref); setSelected(ref); };
  const current: ModelInfo | undefined = data?.models.find((m) => m.ref === selected);
  return { data, selected, current, choose };
}

export function ModelSelect({ value, models, onChange }: { value: string | null; models: ModelInfo[]; onChange: (ref: string) => void }) {
  const gpu = typeof window !== "undefined" && hasWebGPU();
  const groups: [string, ModelInfo[]][] = [
    ["On this server or provider", models.filter((m) => m.provider === "groq" || m.provider === "ollama")],
    ["Your own API key", models.filter((m) => m.provider === "openai-compatible")],
    ["In your browser", models.filter((m) => m.provider === "browser")],
  ];
  return (
    <select
      aria-label="Model"
      className="max-w-[260px] truncate rounded-md border border-rule bg-panel px-2 py-1 text-sm"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
    >
      {groups.filter(([, ms]) => ms.length).map(([label, ms]) => (
        <optgroup key={label} label={label}>
          {ms.map((m) => {
            const disabled = !m.available || (m.provider === "browser" && !gpu);
            return <option key={m.ref} value={m.ref} disabled={disabled}>{m.label}{disabled ? ` — ${m.provider === "browser" && !gpu ? "needs WebGPU" : m.note ?? "unavailable"}` : ""}</option>;
          })}
        </optgroup>
      ))}
    </select>
  );
}
