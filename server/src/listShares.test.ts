import request from "supertest";
import { app } from "./app";
import { prisma } from "./lib/prisma";
import { signToken } from "./lib/auth";
import { newApiToken } from "./lib/password";
import { isShareExpired } from "./lib/shareExpiry";

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE tasks, notes, event_project_tags, projects, statuses, priority_groups, users RESTART IDENTITY CASCADE`,
  );
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function makeUser(nickname: string) {
  const user = await prisma.user.create({
    data: { firstName: nickname, lastName: "T", nickname, email: `${nickname}@example.com` },
  });
  return { id: user.id, auth: { Authorization: `Bearer ${signToken({ userId: user.id.toString(), nickname })}` } };
}

async function setup() {
  const owner = await makeUser("owner");
  const make = async (description: string) => {
    const task = await prisma.task.create({
      data: { description, datePlanned: new Date(), ownerId: owner.id, assigneeId: owner.id },
    });
    const item = await prisma.checklistItem.create({ data: { taskId: task.id, label: `${description} item` } });
    return { task, item, url: `/api/tasks/${task.id}/share` };
  };
  return { owner, shopping: await make("shopping"), private_: await make("private") };
}

const share = async (url: string, auth: { Authorization: string }) => (await request(app).post(url).set(auth)).body.token as string;
const view = (token: string) => request(app).get("/api/shared-list").set("X-List-Token", token);
const tick = (token: string, id: bigint) =>
  request(app).patch(`/api/shared-list/items/${id}`).set("X-List-Token", token).send({ isDone: true });

describe("shared list links", () => {
  it("expires on completion or after seven days", () => {
    const sharedAt = new Date("2026-12-01T00:00:00Z");
    const open = { sharedAt, datePlanned: sharedAt, completedAt: null };
    expect(isShareExpired(open, new Date("2026-12-07T23:00:00Z"))).toBe(false);
    expect(isShareExpired(open, new Date("2026-12-08T01:00:00Z"))).toBe(true);
    expect(isShareExpired({ ...open, completedAt: sharedAt }, sharedAt)).toBe(true);
  });

  it("shows and ticks only the shared list, without signing in", async () => {
    const { owner, shopping, private_ } = await setup();
    const token = await share(shopping.url, owner.auth);
    expect(await share(shopping.url, owner.auth)).toBe(token);

    const res = await view(token);
    expect(res.body).toEqual({
      name: "shopping",
      sharedBy: "owner",
      bannerColor: null,
      items: [{ id: shopping.item.id.toString(), label: "shopping item", isDone: false }],
    });
    expect((await tick(token, shopping.item.id)).status).toBe(204);
    expect((await tick(token, private_.item.id)).status).toBe(404);
    expect((await prisma.checklistItem.findUniqueOrThrow({ where: { id: private_.item.id } })).isDone).toBe(false);
    expect((await view("nonsense")).status).toBe(404);
    expect((await request(app).get("/api/shared-list")).status).toBe(404);
  });

  it("stops working when revoked, and replaces an expired link", async () => {
    const { owner, shopping } = await setup();
    const first = await share(shopping.url, owner.auth);
    await prisma.listShare.update({ where: { taskId: shopping.task.id }, data: { createdAt: new Date("2020-01-01") } });
    expect((await view(first)).status).toBe(404);
    const second = await share(shopping.url, owner.auth);
    expect(second).not.toBe(first);
    expect((await view(second)).status).toBe(200);

    expect((await request(app).delete(shopping.url).set(owner.auth)).status).toBe(204);
    expect((await view(second)).status).toBe(404);
  });

  it("can only be created by the owner, signed in, on an open task", async () => {
    const { owner, shopping } = await setup();
    const other = await makeUser("other");
    expect((await request(app).post(shopping.url).set(other.auth)).status).toBe(404);

    const api = newApiToken("FULL");
    await prisma.apiToken.create({ data: { userId: owner.id, scope: "FULL", tokenHash: api.tokenHash } });
    expect((await request(app).post(shopping.url).set("Authorization", `Bearer ${api.token}`)).status).toBe(403);

    await prisma.task.update({ where: { id: shopping.task.id }, data: { completedAt: new Date() } });
    expect((await request(app).post(shopping.url).set(owner.auth)).status).toBe(409);
  });
});
