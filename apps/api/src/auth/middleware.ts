import type { NextFunction, Request, Response } from "express";
import type pg from "pg";
import { HttpError } from "../http";
import { type SessionUser, userForToken } from "./service";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: SessionUser;
    }
  }
}

export const SESSION_COOKIE = "sid";

export function loadUser(db: pg.Pool) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = req.cookies?.[SESSION_COOKIE];
      if (typeof token === "string" && token) req.user = (await userForToken(db, token)) ?? undefined;
      next();
    } catch (e) {
      next(e);
    }
  };
}

export function requireUser(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, "Not signed in"));
  next();
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, "Not signed in"));
  if (req.user.role !== "admin") return next(new HttpError(403, "Admins only"));
  next();
}

/** The signed-in user; only call behind requireUser. */
export function me(req: Request): SessionUser {
  if (!req.user) throw new HttpError(401, "Not signed in");
  return req.user;
}
