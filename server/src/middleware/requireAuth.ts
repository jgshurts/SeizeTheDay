import { NextFunction, Request, Response } from "express";
import { REFRESH_AFTER_HOURS, signToken, verifyToken } from "../lib/auth";
import { API_TOKEN_PREFIX, hashInviteToken } from "../lib/password";
import { prisma } from "../lib/prisma";

export interface AuthedRequest extends Request {
  user?: { userId: string; nickname: string };
  // True when the caller used an integration API token rather than a login
  // session. Such callers can use the data endpoints but not manage tokens
  // or users (see requireSession).
  viaApiToken?: boolean;
  apiScope?: "READ" | "FULL" | "INGEST";
}

// last_used_at is only rewritten when it's this stale, so a chatty
// integration doesn't turn every read into a write.
const LAST_USED_GRANULARITY_MS = 60 * 60 * 1000;

// Methods that can't change anything; the only ones a READ token may use.
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// What an INGEST token may call, and nothing else: add tasks and notes, plus
// the reads an agent needs to pick a project and avoid creating duplicates.
// It's an allowlist so a new endpoint is closed to it until added here.
const INGEST_ALLOWED = new Set([
  "GET /api/projects",
  "GET /api/tasks",
  "GET /api/notes",
  "POST /api/tasks",
  "POST /api/notes",
  "POST /mcp",
]);

function ingestMayCall(req: AuthedRequest): boolean {
  const path = req.originalUrl.split("?")[0].replace(/\/+$/, "");
  if (!INGEST_ALLOWED.has(`${req.method} ${path}`)) return false;
  // Delegating a task to another user would reach beyond the token's own
  // user, so it isn't part of "create".
  const body = req.body as Record<string, unknown> | undefined;
  return !(body && typeof body === "object" && body.assigneeId);
}

type ApiTokenResult = "ok" | "unknown" | "read-only" | "ingest-only";

async function authenticateApiToken(token: string, req: AuthedRequest): Promise<ApiTokenResult> {
  const row = await prisma.apiToken.findUnique({
    where: { tokenHash: hashInviteToken(token) },
    select: { id: true, scope: true, lastUsedAt: true, user: { select: { id: true, nickname: true } } },
  });
  if (!row) return "unknown";
  if (row.scope === "READ" && !SAFE_METHODS.has(req.method)) return "read-only";
  if (row.scope === "INGEST" && !ingestMayCall(req)) return "ingest-only";

  req.user = { userId: row.user.id.toString(), nickname: row.user.nickname };
  req.viaApiToken = true;
  req.apiScope = row.scope;
  const last = row.lastUsedAt?.getTime() ?? 0;
  if (Date.now() - last > LAST_USED_GRANULARITY_MS) {
    await prisma.apiToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
  }
  return "ok";
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : undefined;

  if (!token) {
    return res.status(401).json({ error: "Not authenticated" });
  }

  if (token.startsWith(API_TOKEN_PREFIX)) {
    try {
      const result = await authenticateApiToken(token, req);
      if (result === "ok") return next();
      if (result === "read-only") return res.status(403).json({ error: "This API token is read-only" });
      if (result === "ingest-only") {
        return res.status(403).json({ error: "This API token can only create tasks and notes" });
      }
    } catch (err) {
      return next(err);
    }
    return res.status(401).json({ error: "Invalid API token" });
  }

  try {
    const { userId, nickname, iat } = verifyToken(token);
    req.user = { userId, nickname };
    // Sliding session: an aging token is swapped for a fresh one, which the
    // client stores in place of the old one.
    if (iat !== undefined && Date.now() / 1000 - iat > REFRESH_AFTER_HOURS * 3600) {
      res.setHeader("X-Refreshed-Token", signToken({ userId, nickname }));
    }
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}

// For endpoints an integration must never reach: minting tokens (a leaked
// token could otherwise replace itself and outlive a revoke) and user
// administration. Mount after requireAuth.
export function requireSession(req: AuthedRequest, res: Response, next: NextFunction) {
  if (req.viaApiToken) {
    return res.status(403).json({ error: "Not available to API tokens" });
  }
  next();
}
