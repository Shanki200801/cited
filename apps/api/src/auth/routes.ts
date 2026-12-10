import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { AppDeps } from "../app";
import { ah } from "../http";
import { SESSION_COOKIE, me, requireUser } from "./middleware";
import { createSession, destroySession, login, signup } from "./service";

const Credentials = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
});

export function authRoutes({ db, config }: AppDeps): Router {
  const r = Router();
  r.use(
    rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, skip: () => config.NODE_ENV === "test" }),
  );

  const setCookie = (res: import("express").Response, token: string, expires: Date) =>
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      // Secure whenever the site is served over https (plain-http localhost runs keep working).
      secure: config.WEB_ORIGIN.startsWith("https://"),
      expires,
      path: "/",
    });

  r.post("/signup", ah(async (req, res) => {
    const { email, password } = Credentials.parse(req.body);
    const user = await signup(db, config.adminEmails, email, password);
    const s = await createSession(db, user.id);
    setCookie(res, s.token, s.expires).status(201).json(user);
  }));

  r.post("/login", ah(async (req, res) => {
    const { email, password } = z.object({ email: z.string(), password: z.string() }).parse(req.body);
    const user = await login(db, email, password);
    const s = await createSession(db, user.id);
    setCookie(res, s.token, s.expires).json(user);
  }));

  r.post("/logout", ah(async (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (typeof token === "string") await destroySession(db, token);
    res.clearCookie(SESSION_COOKIE, { path: "/" }).json({ ok: true });
  }));

  // "Delete means gone": cascades to sources, documents, versions, chunks, chats, messages, feedback.
  r.delete("/account", requireUser, ah(async (req, res) => {
    await db.query("DELETE FROM users WHERE id=$1", [me(req).id]);
    res.clearCookie(SESSION_COOKIE, { path: "/" }).json({ ok: true });
  }));

  r.get("/me", requireUser, (req, res) => {
    res.json(me(req));
  });
  return r;
}
