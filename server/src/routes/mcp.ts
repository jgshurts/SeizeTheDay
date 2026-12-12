import { Request, Router } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { requireAuth, AuthedRequest } from "../middleware/requireAuth";

// A remote MCP server (Streamable HTTP, stateless) so an agent running in
// Claude's cloud can add tasks and notes. It is deliberately a thin wrapper:
// each tool calls this same server's REST API over loopback with the
// caller's own token, so validation, per-user scoping and the INGEST
// allowlist (middleware/requireAuth.ts) are the single source of truth.
// There are no edit or delete tools.
export const mcpRouter = Router();
mcpRouter.use(requireAuth);

// Only API tokens that can create things may use it: not a login session,
// and not a READ token (which couldn't create anything anyway).
mcpRouter.use((req: AuthedRequest, res, next) => {
  if (req.apiScope !== "INGEST" && req.apiScope !== "FULL") {
    res.status(403).json({ error: "The MCP endpoint needs an ingest or full-access API token" });
    return;
  }
  next();
});

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

class ApiCallError extends Error {}

function apiCaller(req: Request) {
  // The port this request actually arrived on, so it works behind any
  // proxy setup and under test.
  const base = `http://127.0.0.1:${req.socket.localPort}`;
  const authorization = req.headers.authorization ?? "";
  return async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
    const res = await fetch(base + path, {
      method,
      headers: { Authorization: authorization, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new ApiCallError(payload.error ?? `Request failed (${res.status})`);
    return payload;
  };
}

type TextResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const ok = (data: unknown): TextResult => ({ content: [{ type: "text", text: JSON.stringify(data) }] });

async function run(fn: () => Promise<unknown>): Promise<TextResult> {
  try {
    return ok(await fn());
  } catch (err) {
    if (err instanceof ApiCallError) return { content: [{ type: "text", text: err.message }], isError: true };
    throw err;
  }
}

function buildServer(call: ReturnType<typeof apiCaller>) {
  const server = new McpServer({ name: "seize-the-day", version: "1.0.0" });

  server.registerTool(
    "list_projects",
    { description: "List the user's projects (id and name). Use an id as projectId when creating a task or note." },
    () =>
      run(async () => {
        const projects = (await call("GET", "/api/projects")) as { id: string; name: string; description: string | null }[];
        return projects.map(({ id, name, description }) => ({ id, name, description }));
      }),
  );

  server.registerTool(
    "list_tasks_for_day",
    {
      description:
        "List the tasks planned for one day. Call this before create_task so you don't add a to-do that already exists.",
      inputSchema: { date: DATE },
    },
    ({ date }) =>
      run(async () => {
        const tasks = (await call("GET", `/api/tasks?date=${date}`)) as {
          id: string;
          description: string;
          datePlanned: string;
          status: { statusCode: string } | null;
          project: { name: string } | null;
        }[];
        return tasks.map((t) => ({
          id: t.id,
          description: t.description,
          status: t.status?.statusCode ?? null,
          project: t.project?.name ?? null,
        }));
      }),
  );

  server.registerTool(
    "list_notes_for_day",
    {
      description: "List the notes written for one day. Call this before create_note so a re-run doesn't add a second summary.",
      inputSchema: { date: DATE },
    },
    ({ date }) =>
      run(async () => {
        const notes = (await call("GET", `/api/notes?date=${date}`)) as {
          id: string;
          noteText: string | null;
          tags: string[];
        }[];
        return notes.map((n) => ({ id: n.id, tags: n.tags, preview: (n.noteText ?? "").slice(0, 200) }));
      }),
  );

  server.registerTool(
    "create_note",
    {
      description: "Add a note to a day's planner page, for example a daily email summary. Markdown is fine.",
      inputSchema: {
        date: DATE.describe("The planner day the note belongs to"),
        text: z.string().min(1).describe("The note's text"),
        projectId: z.string().optional().describe("A project id from list_projects"),
        tags: z.array(z.string()).optional(),
      },
    },
    ({ date, text, projectId, tags }) =>
      run(async () => {
        const note = (await call("POST", "/api/notes", {
          contextDate: date,
          noteText: text,
          projectId: projectId ?? null,
          ...(tags ? { tags } : {}),
        })) as { id: string; shortRef: string | null };
        return { id: note.id, shortRef: note.shortRef };
      }),
  );

  server.registerTool(
    "create_task",
    {
      description:
        "Add a to-do to a day's task list. Call list_tasks_for_day first and skip anything already there. It is created for the user themself and starts with the default status.",
      inputSchema: {
        description: z.string().min(1).describe("What needs doing, in one line"),
        date: DATE.describe("The day to plan it for"),
        projectId: z.string().optional().describe("A project id from list_projects"),
      },
    },
    ({ description, date, projectId }) =>
      run(async () => {
        const task = (await call("POST", "/api/tasks", {
          description,
          datePlanned: date,
          projectId: projectId ?? null,
        })) as { id: string };
        return { id: task.id };
      }),
  );

  return server;
}

// Stateless: a fresh server and transport per request, nothing held between
// calls, so it needs no session storage and behaves the same behind any
// number of instances.
mcpRouter.post("/", async (req: AuthedRequest, res, next) => {
  try {
    const server = buildServer(apiCaller(req));
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    next(err);
  }
});

const notAllowed = (_req: Request, res: import("express").Response) => {
  res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
};
mcpRouter.get("/", notAllowed);
mcpRouter.delete("/", notAllowed);
