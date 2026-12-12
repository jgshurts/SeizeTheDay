import request from "supertest";
import { app } from "./app";
import { prisma } from "./lib/prisma";
import { signToken } from "./lib/auth";
import { hashPassword } from "./lib/password";

const DAY = "2026-10-13";

type Ids = {
  admin: bigint;
  member: bigint;
  todo: bigint;
  done: bigint;
  blocked: bigint;
  pgA: bigint;
};
let ids: Ids;
let adminToken: string;
let memberToken: string;

const asAdmin = () => withToken(adminToken);
const asMember = () => withToken(memberToken);

function withToken(token: string) {
  const auth = { Authorization: `Bearer ${token}` };
  return {
    get: (url: string) => request(app).get(url).set(auth),
    post: (url: string, body?: object) => request(app).post(url).set(auth).send(body),
    patch: (url: string, body: object) => request(app).patch(url).set(auth).send(body),
    delete: (url: string) => request(app).delete(url).set(auth),
  };
}

async function resetDatabase() {
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE tasks, notes, event_project_tags, projects, statuses, priority_groups, users RESTART IDENTITY CASCADE`,
  );

  const admin = await prisma.user.create({
    data: { firstName: "Ada", lastName: "Admin", nickname: "ada", email: "ada@example.com", isAdmin: true },
  });
  const member = await prisma.user.create({
    data: { firstName: "Mel", lastName: "Member", nickname: "mel", email: "mel@example.com" },
  });
  const todo = await prisma.status.create({ data: { statusCode: "N", ordinal: 1, isDefault: true } });
  const blocked = await prisma.status.create({ data: { statusCode: "B", ordinal: 2, isBlocked: true } });
  const done = await prisma.status.create({ data: { statusCode: "D", ordinal: 3, isComplete: true } });
  const pgA = await prisma.priorityGroup.create({ data: { prty: 1, prtyCode: "A" } });

  ids = { admin: admin.id, member: member.id, todo: todo.id, done: done.id, blocked: blocked.id, pgA: pgA.id };
  adminToken = signToken({ userId: admin.id.toString(), nickname: admin.nickname });
  memberToken = signToken({ userId: member.id.toString(), nickname: member.nickname });
}

beforeEach(resetDatabase);

afterAll(async () => {
  await prisma.$disconnect();
});

async function createTask(as: ReturnType<typeof withToken>, body: object = {}) {
  const res = await as.post("/api/tasks", { description: "a task", datePlanned: DAY, ...body });
  expect(res.status).toBe(201);
  return res.body as { id: string; description: string };
}

async function createNote(as: ReturnType<typeof withToken>, noteText = "a note") {
  const res = await as.post("/api/notes", { contextDate: DAY, noteText });
  expect(res.status).toBe(201);
  return res.body as { id: string; shortRef: string };
}

describe("note search", () => {
  it("filters the user's own notes by keywords, date range and project, newest first", async () => {
    const mk = (as: ReturnType<typeof withToken>, contextDate: string, noteText: string) =>
      as.post("/api/notes", { contextDate, noteText });
    await mk(asMember(), "2026-10-01", "Budget meeting notes");
    await mk(asMember(), "2026-10-10", "Budget review with Sam");
    await mk(asMember(), "2026-10-20", "Lunch ideas");
    await mk(asAdmin(), "2026-10-10", "Budget secret");

    const texts = async (qs: string) =>
      (await asMember().get(`/api/notes/search?${qs}`)).body.map((n: { noteText: string }) => n.noteText);

    expect(await texts("")).toEqual(["Lunch ideas", "Budget review with Sam", "Budget meeting notes"]);
    expect(await texts("q=budget")).toEqual(["Budget review with Sam", "Budget meeting notes"]);
    expect(await texts("q=budget sam")).toEqual(["Budget review with Sam"]);
    expect(await texts('q="review with"')).toEqual(["Budget review with Sam"]);
    expect(await texts("startDate=2026-10-05&endDate=2026-10-15")).toEqual(["Budget review with Sam"]);
    expect(await texts("order=asc")).toEqual(["Budget meeting notes", "Budget review with Sam", "Lunch ideas"]);
    expect((await asMember().get("/api/notes/search?startDate=nope")).status).toBe(400);
  });

  it("stores normalized tags and searches by them (all tags must match)", async () => {
    const mk = async (as: ReturnType<typeof withToken>, noteText: string, tags: string[]) =>
      (await as.post("/api/notes", { contextDate: DAY, noteText, tags })).body;
    const a = await mk(asMember(), "one", ["#Work", " Q4 plan ", "work"]);
    await mk(asMember(), "two", ["work"]);
    await mk(asMember(), "three", []);
    await mk(asAdmin(), "other", ["work"]);
    expect(a.tags).toEqual(["work", "q4-plan"]);

    const texts = async (qs: string) =>
      (await asMember().get(`/api/notes/search?${qs}`)).body.map((n: { noteText: string }) => n.noteText).sort();
    expect(await texts("tags=work")).toEqual(["one", "two"]);
    expect(await texts("tags=Work,q4-plan")).toEqual(["one"]);
    expect(await texts("tags=nope")).toEqual([]);

    const patched = await asMember().patch(`/api/notes/${a.id}`, { tags: ["later"] });
    expect(patched.body.tags).toEqual(["later"]);
    expect((await asMember().patch(`/api/notes/${a.id}`, { tags: [1] })).status).toBe(400);

    const list = await asMember().get("/api/notes/tags");
    expect(list.body).toEqual([
      { tag: "later", count: 1 },
      { tag: "work", count: 1 },
    ]);
  });
});

describe("task isolation", () => {
  it("keeps each user's tasks out of every other user's lists", async () => {
    await createTask(asAdmin(), { description: "admin secret" });
    await createTask(asMember(), { description: "member secret" });

    const lists = [
      `/api/tasks?date=${DAY}`,
      `/api/tasks/unfinished?before=2026-12-31`,
      `/api/tasks/search?q=secret`,
      `/api/tasks/export?status=all`,
    ];
    for (const url of lists) {
      const res = await asMember().get(url);
      expect(res.status).toBe(200);
      expect(res.body.map((t: { description: string }) => t.description)).toEqual(["member secret"]);
    }
  });

  it("treats another user's task as not found for edits and deletes", async () => {
    const task = await createTask(asAdmin());
    expect((await asMember().patch(`/api/tasks/${task.id}`, { description: "hijacked" })).status).toBe(404);
    expect((await asMember().delete(`/api/tasks/${task.id}`)).status).toBe(404);
  });

  it("renumbers only the acting user's own list", async () => {
    const adminTask = await createTask(asAdmin(), { priorityGroupId: ids.pgA.toString(), prtyOrdinal: 7 });
    await createTask(asMember(), { priorityGroupId: ids.pgA.toString(), prtyOrdinal: 5 });

    expect((await asMember().post("/api/tasks/renumber", { date: DAY })).status).toBe(204);
    const untouched = await prisma.task.findUnique({ where: { id: BigInt(adminTask.id) } });
    expect(untouched?.prtyOrdinal).toBe(7);
  });

  it("renumbers by the user's interval, keeping order and skipping completed tasks", async () => {
    expect((await asMember().patch("/api/users/me/preferences", { renumberInterval: 3 })).status).toBe(200);
    const pg = ids.pgA.toString();
    const late = await createTask(asMember(), { priorityGroupId: pg, prtyOrdinal: 40 });
    const early = await createTask(asMember(), { priorityGroupId: pg, prtyOrdinal: 2 });
    const mid = await createTask(asMember(), { priorityGroupId: pg, prtyOrdinal: 9 });
    const done = await createTask(asMember(), {
      priorityGroupId: pg,
      prtyOrdinal: 5,
      statusId: ids.done.toString(),
    });

    expect((await asMember().post("/api/tasks/renumber", { date: DAY })).status).toBe(204);

    const ordinalOf = async (id: string) =>
      (await prisma.task.findUnique({ where: { id: BigInt(id) } }))?.prtyOrdinal;
    // Original order preserved, spaced 3, 6, 9 rather than 1, 2, 3.
    expect([await ordinalOf(early.id), await ordinalOf(mid.id), await ordinalOf(late.id)]).toEqual([3, 6, 9]);
    expect(await ordinalOf(done.id)).toBe(5);
  });
});

describe("task delegation", () => {
  async function delegatedTask(body: object = {}) {
    return createTask(asAdmin(), { assigneeId: ids.member.toString(), description: "delegated", ...body });
  }

  it("shows a delegated task on both the owner's and the assignee's day", async () => {
    await delegatedTask();
    for (const as of [asAdmin(), asMember()]) {
      const res = await as.get(`/api/tasks?date=${DAY}`);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].assignee.nickname).toBe("mel");
      expect(res.body[0].owner.nickname).toBe("ada");
    }
  });

  it("lets the assignee change status, date and priority", async () => {
    const task = await delegatedTask();
    const res = await asMember().patch(`/api/tasks/${task.id}`, {
      statusId: ids.done.toString(),
      datePlanned: "2026-10-14",
      priorityGroupId: ids.pgA.toString(),
      prtyOrdinal: 2,
    });
    expect(res.status).toBe(200);
    expect(res.body.statusId).toBe(ids.done.toString());
    expect(res.body.completedAt).not.toBeNull();
  });

  it.each([
    ["description", "renamed"],
    ["projectId", null],
    ["assigneeId", "1"],
    ["blockerNoteId", null],
  ])("keeps %s owner-only", async (field, value) => {
    const task = await delegatedTask();
    const res = await asMember().patch(`/api/tasks/${task.id}`, { [field]: value });
    expect(res.status).toBe(403);
  });

  it("keeps deletion owner-only", async () => {
    const task = await delegatedTask();
    expect((await asMember().delete(`/api/tasks/${task.id}`)).status).toBe(403);
    expect((await asAdmin().delete(`/api/tasks/${task.id}`)).status).toBe(204);
  });

  it("rejects delegating to a user that doesn't exist", async () => {
    const res = await asAdmin().post("/api/tasks", {
      description: "x",
      datePlanned: DAY,
      assigneeId: "999999",
    });
    expect(res.status).toBe(400);
  });
});

describe("note isolation and linking", () => {
  it("keeps each user's notes off other users' day pages and refs", async () => {
    const note = await createNote(asAdmin());
    expect((await asMember().get(`/api/notes?date=${DAY}`)).body).toEqual([]);
    expect((await asMember().get(`/api/notes/by-ref/${note.shortRef}`)).status).toBe(404);
    expect((await asMember().patch(`/api/notes/${note.id}`, { noteText: "x" })).status).toBe(404);
    expect((await asMember().delete(`/api/notes/${note.id}`)).status).toBe(404);
  });

  it("opens a note to the assignee of a delegated task that mentions it", async () => {
    const note = await createNote(asAdmin(), "the plan");
    await createTask(asAdmin(), {
      assigneeId: ids.member.toString(),
      description: `follow @${note.shortRef} please`,
    });

    const read = await asMember().get(`/api/notes/by-ref/${note.shortRef}`);
    expect(read.status).toBe(200);
    expect(read.body.noteText).toBe("the plan");

    expect((await asMember().patch(`/api/notes/${note.id}`, { noteText: "updated" })).status).toBe(200);
    expect((await asMember().patch(`/api/notes/${note.id}`, { projectId: null })).status).toBe(403);
    expect((await asMember().delete(`/api/notes/${note.id}`)).status).toBe(403);
    // Still not on the assignee's own day page.
    expect((await asMember().get(`/api/notes?date=${DAY}`)).body).toEqual([]);
  });

  it("opens a delegated task's blocker note to the assignee", async () => {
    const note = await createNote(asAdmin());
    const task = await createTask(asAdmin(), { assigneeId: ids.member.toString() });
    expect((await asAdmin().patch(`/api/tasks/${task.id}`, { blockerNoteId: note.id })).status).toBe(200);
    expect((await asMember().get(`/api/notes/by-ref/${note.shortRef}`)).status).toBe(200);
  });

  it("doesn't open a note whose ref merely starts the same way", async () => {
    const note = await createNote(asAdmin());
    await createTask(asAdmin(), {
      assigneeId: ids.member.toString(),
      description: `see @${note.shortRef}X`,
    });
    expect((await asMember().get(`/api/notes/by-ref/${note.shortRef}`)).status).toBe(404);
  });

  it("won't attach another user's note as a blocker", async () => {
    const note = await createNote(asAdmin());
    const task = await createTask(asMember());
    expect((await asMember().patch(`/api/tasks/${task.id}`, { blockerNoteId: note.id })).status).toBe(400);
  });
});

describe("project isolation", () => {
  it("keeps projects per-user", async () => {
    const res = await asAdmin().post("/api/projects", { name: "Admin's project" });
    expect(res.status).toBe(201);
    const projectId = res.body.id as string;

    expect((await asMember().get("/api/projects")).body).toEqual([]);
    expect((await asMember().patch(`/api/projects/${projectId}`, { name: "x" })).status).toBe(404);
    expect((await asMember().delete(`/api/projects/${projectId}`)).status).toBe(404);
    expect(
      (await asMember().post("/api/tasks", { description: "x", datePlanned: DAY, projectId })).status,
    ).toBe(400);
    expect((await asMember().post("/api/notes", { contextDate: DAY, projectId })).status).toBe(400);
    expect(
      (await asMember().patch("/api/calendar/events/evt1/project", { projectId })).status,
    ).toBe(400);
  });
});

describe("admin-only settings", () => {
  it("lets only admins change statuses, priority groups and users", async () => {
    expect((await asMember().post("/api/statuses", { statusCode: "X", ordinal: 9 })).status).toBe(403);
    expect((await asMember().patch(`/api/statuses/${ids.todo}`, { description: "x" })).status).toBe(403);
    expect((await asMember().delete(`/api/priority-groups/${ids.pgA}`)).status).toBe(403);
    expect(
      (
        await asMember().post("/api/users", {
          firstName: "E",
          lastName: "V",
          nickname: "eve",
          email: "eve@example.com",
        })
      ).status,
    ).toBe(403);
    expect((await asMember().patch(`/api/users/${ids.admin}`, { isAdmin: false })).status).toBe(403);

    expect((await asAdmin().post("/api/statuses", { statusCode: "X", ordinal: 9 })).status).toBe(201);
  });

  it("lets everyone read the shared statuses", async () => {
    expect((await asMember().get("/api/statuses")).body).toHaveLength(3);
  });

  it("hides other users' emails from non-admins", async () => {
    const res = await asMember().get("/api/users");
    expect(res.body).toHaveLength(2);
    expect(res.body[0].email).toBeUndefined();
    expect((await asAdmin().get("/api/users")).body[0].email).toBeDefined();
  });

  it("won't let an admin remove their own admin access", async () => {
    expect((await asAdmin().patch(`/api/users/${ids.admin}`, { isAdmin: false })).status).toBe(400);
  });
});

describe("password sign-in", () => {
  const PASSWORD = "correct horse battery";

  const login = (identifier: string, password: string) =>
    request(app).post("/api/auth/login").send({ identifier, password });

  async function inviteLink(as: ReturnType<typeof withToken>, userId: bigint) {
    const res = await as.post(`/api/users/${userId}/invite`);
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  it("rejects sign-in for an account that has no password yet", async () => {
    expect((await login("mel", PASSWORD)).status).toBe(401);
  });

  it("lets an invited user choose a password, then sign in with nickname or email", async () => {
    const token = await inviteLink(asAdmin(), ids.member);

    const preview = await request(app).get(`/api/auth/invite/${token}`);
    expect(preview.body).toEqual({ firstName: "Mel", nickname: "mel" });

    const accepted = await request(app).post(`/api/auth/invite/${token}`).send({ password: PASSWORD });
    expect(accepted.status).toBe(200);
    expect(accepted.body.token).toBeTruthy();

    expect((await login("mel", PASSWORD)).status).toBe(200);
    expect((await login("MEL@example.com", PASSWORD)).status).toBe(200);
    expect((await login("mel", "wrong password!")).status).toBe(401);
  });

  it("gives the same answer for an unknown user as for a wrong password", async () => {
    const unknown = await login("nobody", PASSWORD);
    const wrong = await login("ada", PASSWORD);
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
  });

  it("spends an invite link on first use", async () => {
    const token = await inviteLink(asAdmin(), ids.member);
    await request(app).post(`/api/auth/invite/${token}`).send({ password: PASSWORD });
    const again = await request(app).post(`/api/auth/invite/${token}`).send({ password: "another long password" });
    expect(again.status).toBe(404);
    expect((await request(app).get(`/api/auth/invite/${token}`)).status).toBe(404);
  });

  it("refuses an expired invite link", async () => {
    const token = await inviteLink(asAdmin(), ids.member);
    await prisma.user.update({ where: { id: ids.member }, data: { inviteExpiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).get(`/api/auth/invite/${token}`)).status).toBe(404);
  });

  it("refuses a password that is too short", async () => {
    const token = await inviteLink(asAdmin(), ids.member);
    const res = await request(app).post(`/api/auth/invite/${token}`).send({ password: "short" });
    expect(res.status).toBe(400);
    expect((await request(app).get(`/api/auth/invite/${token}`)).status).toBe(200);
  });

  it("stores only a hash of the password and of the invite token", async () => {
    const token = await inviteLink(asAdmin(), ids.member);
    const pending = await prisma.user.findUnique({ where: { id: ids.member } });
    expect(pending?.inviteTokenHash).toBeTruthy();
    expect(pending?.inviteTokenHash).not.toBe(token);

    await request(app).post(`/api/auth/invite/${token}`).send({ password: PASSWORD });
    const user = await prisma.user.findUnique({ where: { id: ids.member } });
    expect(user?.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(user?.passwordHash).not.toContain(PASSWORD);
    expect(user?.inviteTokenHash).toBeNull();
  });

  it("only lets admins issue invite links", async () => {
    expect((await asMember().post(`/api/users/${ids.admin}/invite`)).status).toBe(403);
  });

  it("lets a user change their password only with the current one", async () => {
    await prisma.user.update({ where: { id: ids.member }, data: { passwordHash: await hashPassword(PASSWORD) } });

    const bad = await asMember().patch("/api/users/me/password", {
      currentPassword: "not the password",
      newPassword: "a brand new password",
    });
    expect(bad.status).toBe(400);

    const ok = await asMember().patch("/api/users/me/password", {
      currentPassword: PASSWORD,
      newPassword: "a brand new password",
    });
    expect(ok.status).toBe(204);
    expect((await login("mel", "a brand new password")).status).toBe(200);
    expect((await login("mel", PASSWORD)).status).toBe(401);
  });

  it("shows admins who can sign in yet", async () => {
    await prisma.user.update({ where: { id: ids.admin }, data: { passwordHash: await hashPassword(PASSWORD) } });
    await inviteLink(asAdmin(), ids.member);
    const users = (await asAdmin().get("/api/users")).body;
    const byNick = Object.fromEntries(users.map((u: { nickname: string }) => [u.nickname, u]));
    expect(byNick.ada).toMatchObject({ hasPassword: true, invitePending: false });
    expect(byNick.mel).toMatchObject({ hasPassword: false, invitePending: true });
    expect(JSON.stringify(users)).not.toMatch(/passwordHash|\$2[aby]\$/);
  });
});

describe("project lists and single-task read", () => {
  async function projectWithItems() {
    const projectId = (await asAdmin().post("/api/projects", { name: "P" })).body.id as string;
    const early = await createTask(asAdmin(), { description: "early", datePlanned: "2026-01-05", projectId });
    const late = await createTask(asAdmin(), { description: "late", datePlanned: "2026-12-05", projectId });
    await createTask(asAdmin(), { description: "no project" });
    await asAdmin().post("/api/notes", { contextDate: DAY, noteText: "in project", projectId });
    await createNote(asAdmin(), "elsewhere");
    return { projectId, early, late };
  }

  it("lists a project's tasks across dates, oldest first", async () => {
    const { projectId } = await projectWithItems();
    const res = await asAdmin().get(`/api/projects/${projectId}/tasks`);
    expect(res.status).toBe(200);
    expect(res.body.map((t: { description: string }) => t.description)).toEqual(["early", "late"]);
  });

  it("lists only a project's notes", async () => {
    const { projectId } = await projectWithItems();
    const res = await asAdmin().get(`/api/projects/${projectId}/notes`);
    expect(res.body.map((n: { noteText: string }) => n.noteText)).toEqual(["in project"]);
  });

  it("treats another user's project as not found", async () => {
    const { projectId } = await projectWithItems();
    expect((await asMember().get(`/api/projects/${projectId}/tasks`)).status).toBe(404);
    expect((await asMember().get(`/api/projects/${projectId}/notes`)).status).toBe(404);
  });

  it("reads one task by id for its owner only", async () => {
    const { early } = await projectWithItems();
    const ok = await asAdmin().get(`/api/tasks/${early.id}`);
    expect(ok.status).toBe(200);
    expect(ok.body.description).toBe("early");
    expect((await asMember().get(`/api/tasks/${early.id}`)).status).toBe(404);
    expect((await asAdmin().get("/api/tasks/999999")).status).toBe(404);
  });
});

describe("API tokens", () => {
  async function mintToken(as: ReturnType<typeof withToken>, scope: "read" | "full" = "full") {
    const res = await as.post(`/api/auth/api-tokens/${scope}`);
    expect(res.status).toBe(201);
    return res.body.token as string;
  }
  const bearer = (token: string) => withToken(token);

  it("authenticates as the owning user only", async () => {
    const adminApi = bearer(await mintToken(asAdmin()));
    const task = await createTask(asAdmin(), { description: "mine" });
    expect((await adminApi.get(`/api/tasks/${task.id}`)).body.description).toBe("mine");

    const memberApi = bearer(await mintToken(asMember()));
    expect((await memberApi.get(`/api/tasks/${task.id}`)).status).toBe(404);
  });

  it("lets a full token write and a read token only read", async () => {
    const full = bearer(await mintToken(asAdmin(), "full"));
    const read = bearer(await mintToken(asAdmin(), "read"));

    const created = await full.post("/api/tasks", { description: "via api", datePlanned: DAY });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    expect((await read.get(`/api/tasks/${id}`)).status).toBe(200);
    expect((await read.post("/api/tasks", { description: "x", datePlanned: DAY })).status).toBe(403);
    expect((await read.patch(`/api/tasks/${id}`, { description: "x" })).status).toBe(403);
    expect((await read.delete(`/api/tasks/${id}`)).status).toBe(403);
    expect((await read.get(`/api/tasks/${id}`)).body.description).toBe("via api");

    expect((await full.delete(`/api/tasks/${id}`)).status).toBe(204);
  });

  it("keeps the two scopes independent", async () => {
    const full = await mintToken(asAdmin(), "full");
    const read = await mintToken(asAdmin(), "read");
    expect(full).toMatch(/^std_rw_/);
    expect(read).toMatch(/^std_ro_/);

    await mintToken(asAdmin(), "read");
    expect((await bearer(read).get("/api/projects")).status).toBe(401);
    expect((await bearer(full).get("/api/projects")).status).toBe(200);
  });

  it("never stores the raw token, and reports status without it", async () => {
    const token = await mintToken(asAdmin(), "read");
    const rows = await prisma.apiToken.findMany();
    expect(JSON.stringify(rows, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).not.toContain(token);

    const status = (await asAdmin().get("/api/auth/api-tokens")).body;
    expect(status.read.exists).toBe(true);
    expect(status.full.exists).toBe(false);
    expect(JSON.stringify(status)).not.toContain(token);
  });

  it("stops working once deleted", async () => {
    const token = await mintToken(asAdmin(), "full");
    expect((await asAdmin().delete("/api/auth/api-tokens/full")).status).toBe(204);
    expect((await bearer(token).get("/api/projects")).status).toBe(401);
    expect((await asAdmin().get("/api/auth/api-tokens")).body.full.exists).toBe(false);
  });

  it("rejects made-up tokens and unknown scopes", async () => {
    expect((await bearer("std_nope").get("/api/projects")).status).toBe(401);
    expect((await asAdmin().post("/api/auth/api-tokens/admin")).status).toBe(404);
  });

  it("cannot manage tokens or users, even when full", async () => {
    const api = bearer(await mintToken(asAdmin(), "full"));
    expect((await api.post("/api/auth/api-tokens/full")).status).toBe(403);
    expect((await api.delete("/api/auth/api-tokens/full")).status).toBe(403);
    expect((await api.get("/api/users")).status).toBe(403);
  });

  it("records last use", async () => {
    const token = await mintToken(asAdmin(), "read");
    await bearer(token).get("/api/projects");
    expect((await asAdmin().get("/api/auth/api-tokens")).body.read.lastUsedAt).not.toBeNull();
  });
});

describe("ingest tokens and the MCP endpoint", () => {
  async function mint(scope: "read" | "full" | "ingest") {
    const res = await asAdmin().post(`/api/auth/api-tokens/${scope}`);
    expect(res.status).toBe(201);
    return res.body.token as string;
  }

  // Calls an MCP tool over the Streamable HTTP endpoint.
  async function callTool(token: string, name: string, args: object = {}) {
    const res = await request(app)
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    return res;
  }
  const textOf = (res: { body: { result?: { content: { text: string }[] } } }) =>
    JSON.parse(res.body.result!.content[0].text);

  it("lets an ingest token create but not read back, edit or delete", async () => {
    const ingest = withToken(await mint("ingest"));
    expect((await ingest.get("/api/projects")).status).toBe(200);
    const created = await ingest.post("/api/tasks", { description: "from agent", datePlanned: DAY });
    expect(created.status).toBe(201);
    expect((await ingest.post("/api/notes", { contextDate: DAY, noteText: "summary" })).status).toBe(201);

    const id = created.body.id as string;
    expect((await ingest.get(`/api/tasks/${id}`)).status).toBe(403);
    expect((await ingest.patch(`/api/tasks/${id}`, { description: "x" })).status).toBe(403);
    expect((await ingest.delete(`/api/tasks/${id}`)).status).toBe(403);
    expect((await ingest.get("/api/tasks/search?q=agent")).status).toBe(403);
    expect((await ingest.get("/api/users")).status).toBe(403);
    expect((await ingest.post("/api/auth/api-tokens/full")).status).toBe(403);
  });

  it("won't let an ingest token delegate a task to someone else", async () => {
    const ingest = withToken(await mint("ingest"));
    const res = await ingest.post("/api/tasks", {
      description: "x",
      datePlanned: DAY,
      assigneeId: ids.member.toString(),
    });
    expect(res.status).toBe(403);
  });

  it("creates a task and a note through MCP, for the token's user only", async () => {
    const token = await mint("ingest");
    const t = await callTool(token, "create_task", { description: "email todo", date: DAY });
    expect(t.status).toBe(200);
    const taskId = textOf(t).id as string;
    const n = await callTool(token, "create_note", { date: DAY, text: "Daily summary", tags: ["email"] });
    expect(textOf(n).id).toBeDefined();

    const day = await callTool(token, "list_tasks_for_day", { date: DAY });
    expect(textOf(day).map((x: { id: string }) => x.id)).toContain(taskId);
    const notes = await callTool(token, "list_notes_for_day", { date: DAY });
    expect(textOf(notes)[0].preview).toBe("Daily summary");

    // Landed on the admin's list, and nobody else's.
    expect((await asAdmin().get(`/api/tasks/${taskId}`)).body.description).toBe("email todo");
    expect((await asMember().get(`/api/tasks?date=${DAY}`)).body).toEqual([]);
  });

  it("reports validation problems as tool errors", async () => {
    const token = await mint("ingest");
    const res = await callTool(token, "create_task", { description: "x", date: DAY, projectId: "99999" });
    expect(res.body.result.isError).toBe(true);
    expect(res.body.result.content[0].text).toMatch(/project/i);
  });

  it("exposes no edit or delete tools", async () => {
    const token = await mint("ingest");
    const res = await request(app)
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const names = res.body.result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual(["create_note", "create_task", "list_notes_for_day", "list_projects", "list_tasks_for_day"]);
  });

  it("refuses MCP callers that aren't ingest or full tokens", async () => {
    for (const token of [await mint("read"), adminToken]) {
      const res = await callTool(token, "list_projects");
      expect(res.status).toBe(403);
    }
    expect((await callTool("std_nope", "list_projects")).status).toBe(401);
    expect((await request(app).post("/mcp").send({})).status).toBe(401);
  });
});
