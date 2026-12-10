"use client";
// Per-browser preferences. The BYO API key lives only here (localStorage), never on our server.

export type ByoKey = { baseUrl: string; apiKey: string; model: string };

const K_MODEL = "cited.model";
const K_BYO = "cited.byo";

export const prefs = {
  getModel: (): string | null => (typeof window === "undefined" ? null : localStorage.getItem(K_MODEL)),
  setModel: (ref: string | null) => (ref ? localStorage.setItem(K_MODEL, ref) : localStorage.removeItem(K_MODEL)),
  getByo: (): ByoKey | null => {
    if (typeof window === "undefined") return null;
    try { return JSON.parse(localStorage.getItem(K_BYO) ?? "null"); } catch { return null; }
  },
  setByo: (k: ByoKey | null) => (k ? localStorage.setItem(K_BYO, JSON.stringify(k)) : localStorage.removeItem(K_BYO)),
};
