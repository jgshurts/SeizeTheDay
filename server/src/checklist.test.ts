import request from "supertest";
import { app } from "./app";
import { prisma } from "./lib/prisma";
import { signToken } from "./lib/auth";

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
  const auth = { Authorization: `Bearer ${signToken({ userId: user.id.toString(), nickname })}` };
  return {
    id: user.id.toString(),
    get: (url: string) => request(app).get(url).set(auth),
    post: (url: string, body: object) => request(app).post(url).set(auth).send(body),
    put: (url: string, body: object) => request(app).put(url).set(auth).send(body),
    patch: (url: string, body: object) => request(app).patch(url).set(auth).send(body),
    delete: (url: string) => request(app).delete(url).set(auth),
  };
}

async function setup() {
  const owner = await makeUser("owner");
  const helper = await makeUser("helper");
  const stranger = await makeUser("stranger");
  const task = await owner.post("/api/tasks", {
    description: "pack",
    datePlanned: "2026-12-23",
    assigneeId: helper.id,
  });
  return { owner, helper, stranger, url: `/api/tasks/${task.body.id}/checklist`, taskId: task.body.id as string };
}

describe("task checklist", () => {
  it("adds, checks, lists and deletes items", async () => {
    const { owner, url } = await setup();
    const a = await owner.post(url, { label: "  passport  " });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ label: "passport", isDone: false });
    await owner.post(url, { label: "charger" });

    expect((await owner.patch(`${url}/${a.body.id}`, { isDone: true })).body.isDone).toBe(true);
    expect((await owner.get(url)).body.map((i: { label: string }) => i.label)).toEqual(["passport", "charger"]);

    expect((await owner.delete(`${url}/${a.body.id}`)).status).toBe(204);
    expect((await owner.get(url)).body).toHaveLength(1);
  });

  it("lets the assignee check items but not add or delete them", async () => {
    const { owner, helper, url } = await setup();
    const item = (await owner.post(url, { label: "passport" })).body;
    expect((await helper.get(url)).body).toHaveLength(1);
    expect((await helper.patch(`${url}/${item.id}`, { isDone: true })).status).toBe(200);
    expect((await helper.post(url, { label: "x" })).status).toBe(403);
    expect((await helper.delete(`${url}/${item.id}`)).status).toBe(403);
  });

  it("hides the list from other users and from other tasks' URLs", async () => {
    const { owner, stranger, url } = await setup();
    const item = (await owner.post(url, { label: "passport" })).body;
    expect((await stranger.get(url)).status).toBe(404);
    expect((await stranger.patch(`${url}/${item.id}`, { isDone: true })).status).toBe(404);

    const mine = await stranger.post("/api/tasks", { description: "other", datePlanned: "2026-12-23" });
    const crossed = `/api/tasks/${mine.body.id}/checklist/${item.id}`;
    expect((await stranger.delete(crossed)).status).toBe(404);
  });

  it("lets only the owner reword an item", async () => {
    const { owner, helper, url } = await setup();
    const item = (await owner.post(url, { label: "milk" })).body;
    await owner.patch(`${url}/${item.id}`, { isDone: true });

    const renamed = await owner.patch(`${url}/${item.id}`, { label: "  oat milk " });
    expect(renamed.body).toMatchObject({ label: "oat milk", isDone: true });
    expect((await owner.patch(`${url}/${item.id}`, { label: "  " })).status).toBe(400);
    expect((await owner.patch(`${url}/${item.id}`, {})).status).toBe(400);
    expect((await helper.patch(`${url}/${item.id}`, { label: "x" })).status).toBe(403);
  });

  it("keeps a dragged order, adding new items at the bottom", async () => {
    const { owner, helper, url } = await setup();
    const ids: string[] = [];
    for (const label of ["milk", "apples", "cheese"]) ids.push((await owner.post(url, { label })).body.id);
    const labels = async () => (await owner.get(url)).body.map((i: { label: string }) => i.label);

    const order = [ids[1], ids[0], ids[2]];
    expect((await owner.put(`${url}/order`, { ids: order })).status).toBe(204);
    await owner.patch(`${url}/${ids[1]}`, { isDone: true });
    await owner.post(url, { label: "bread" });
    expect(await labels()).toEqual(["apples", "milk", "cheese", "bread"]);

    expect((await owner.put(`${url}/order`, { ids: order })).status).toBe(409);
    expect((await owner.put(`${url}/order`, { ids: "nope" })).status).toBe(400);
    expect((await helper.put(`${url}/order`, { ids: order })).status).toBe(403);
  });

  it("rejects bad input and goes away with its task", async () => {
    const { owner, url, taskId } = await setup();
    expect((await owner.post(url, { label: "   " })).status).toBe(400);
    expect((await owner.get("/api/tasks/abc/checklist")).status).toBe(404);
    await owner.post(url, { label: "passport" });
    await owner.delete(`/api/tasks/${taskId}`);
    expect(await prisma.checklistItem.count()).toBe(0);
  });
});

describe("importing a list from a text file", () => {
  const text = "Groceries\n---\nMilk\nEggs";

  it("creates the task with its items in file order", async () => {
    const ada = await makeUser("ada");
    const res = await ada.post("/api/tasks/import", { text, datePlanned: "2026-12-24" });
    expect(res.status).toBe(201);
    expect(res.body.description).toBe("Groceries");

    const items = await ada.get(`/api/tasks/${res.body.id}/checklist`);
    expect(items.body.map((i: { label: string }) => i.label)).toEqual(["Milk", "Eggs"]);
  });

  it("creates nothing for a file it can't read", async () => {
    const ada = await makeUser("ada");
    const res = await ada.post("/api/tasks/import", { text: "", datePlanned: "2026-12-24" });
    expect(res.status).toBe(400);
    expect(await prisma.task.count()).toBe(0);
  });
});
