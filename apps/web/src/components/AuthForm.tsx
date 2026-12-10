"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";
import { Button, Field, Notice, inputCls } from "./ui";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await (mode === "signup" ? api.signup(email, password) : api.login(email, password));
      router.replace(mode === "signup" ? "/library" : "/chat");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-[880px] grid md:grid-cols-[1.1fr_1fr] gap-12 items-center">
        <section>
          <h1 className="font-serif text-[44px] leading-[1.1] tracking-tight">Answers you can check.</h1>
          <p className="mt-4 max-w-[46ch] text-slate">
            Add your contracts, policies, manuals and reports. Ask in plain language. Every claim in an answer links to the
            passage it came from, and when your documents don&apos;t say, Cited tells you so.
          </p>
          <div className="mt-8 rounded-lg border border-rule bg-panel p-4 max-w-[46ch]">
            <p className="font-serif text-[16px] leading-relaxed">
              Notice periods are <mark className="hl">30 days for employees in their first year</mark>
              <span className="mx-1 rounded bg-marker px-1.5 font-sans text-xs font-semibold">1</span>
              and 60 days after that
              <span className="mx-1 rounded bg-marker px-1.5 font-sans text-xs font-semibold">2</span>.
            </p>
            <p className="mt-3 border-l-2 border-marker pl-3 text-xs text-slate">1 · Employment contract 2024.pdf, page 4</p>
          </div>
        </section>
        <form onSubmit={submit} className="rounded-xl border border-rule bg-panel p-6 space-y-4 shadow-[0_1px_0_var(--rule)]">
          <h2 className="text-lg font-semibold">{mode === "signup" ? "Create your account" : "Sign in"}</h2>
          {error && <Notice tone="alert">{error}</Notice>}
          <Field label="Email">
            <input className={inputCls} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Password" hint={mode === "signup" ? "At least 8 characters." : undefined}>
            <input className={inputCls} type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={mode === "signup" ? 8 : 1} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button variant="primary" type="submit" disabled={busy} className="w-full justify-center py-2">
            {busy ? "Please wait…" : mode === "signup" ? "Create account" : "Sign in"}
          </Button>
          <p className="text-sm text-slate">
            {mode === "signup" ? <>Have an account? <Link className="text-signal underline" href="/login">Sign in</Link></> : <>New here? <Link className="text-signal underline" href="/signup">Create an account</Link></>}
          </p>
          <p className="text-xs text-slate">Your documents are visible only to your account. Delete a document and it is gone, including answers that quoted it.</p>
        </form>
      </div>
    </main>
  );
}
