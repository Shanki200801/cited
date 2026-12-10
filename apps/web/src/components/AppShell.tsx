"use client";
import type { ChatSummary, User } from "@app/shared";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";

type Ctx = { user: User; chats: ChatSummary[]; refreshChats: () => Promise<void> };
const ShellCtx = createContext<Ctx | null>(null);
export const useShell = () => useContext(ShellCtx)!;

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [navOpen, setNavOpen] = useState(false);

  const refreshChats = useCallback(async () => { setChats(await api.chats()); }, []);
  useEffect(() => {
    api.me().then((u) => { setUser(u); void refreshChats(); }).catch(() => router.replace("/login"));
  }, [router, refreshChats]);
  useEffect(() => setNavOpen(false), [pathname]);

  if (!user) return <div className="grid min-h-screen place-items-center text-slate">Loading…</div>;

  const nav = [
    { href: "/chat", label: "Ask" },
    { href: "/library", label: "Documents" },
    { href: "/settings", label: "Settings" },
    ...(user.role === "admin" ? [{ href: "/admin", label: "Admin" }] : []),
  ];
  const active = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <ShellCtx.Provider value={{ user, chats, refreshChats }}>
      <div className="flex h-screen">
        <button className="md:hidden fixed top-3 left-3 z-30 rounded-md border border-rule bg-panel px-2 py-1 text-sm" onClick={() => setNavOpen((v) => !v)} aria-label="Menu">☰</button>
        <aside className={`${navOpen ? "translate-x-0" : "-translate-x-full"} md:translate-x-0 fixed md:static z-20 h-full w-64 shrink-0 border-r border-rule bg-panel flex flex-col transition-transform`}>
          <div className="px-5 pt-5 pb-4">
            <Link href="/chat" className="font-serif text-2xl tracking-tight">Cited</Link>
          </div>
          <nav className="px-3 space-y-0.5">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} className={`block rounded-md px-3 py-1.5 text-sm ${active(n.href) ? "bg-signal-soft text-signal font-medium" : "hover:bg-paper"}`}>{n.label}</Link>
            ))}
          </nav>
          <div className="mt-6 px-5 flex items-center justify-between">
            <span className="text-xs font-medium text-slate">Conversations</span>
            <button className="text-xs text-signal hover:underline" onClick={() => router.push("/chat")}>New</button>
          </div>
          <ul className="mt-1 flex-1 overflow-y-auto px-3 pb-3">
            {chats.length === 0 && <li className="px-3 py-1 text-xs text-slate">No conversations yet.</li>}
            {chats.map((c) => (
              <li key={c.id}>
                <Link href={`/chat/${c.id}`} className={`block truncate rounded-md px-3 py-1.5 text-sm ${pathname === `/chat/${c.id}` ? "bg-paper font-medium" : "hover:bg-paper text-slate"}`}>{c.title}</Link>
              </li>
            ))}
          </ul>
          <div className="border-t border-rule px-5 py-3 text-xs text-slate flex items-center justify-between gap-2">
            <span className="truncate" title={user.email}>{user.email}</span>
            <button className="hover:text-ink" onClick={async () => { await api.logout(); router.replace("/login"); }}>Sign out</button>
          </div>
        </aside>
        <main className="flex-1 min-w-0 overflow-hidden">{children}</main>
      </div>
    </ShellCtx.Provider>
  );
}
