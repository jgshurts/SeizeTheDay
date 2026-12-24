import express from "express";
import request from "supertest";
import { app } from "./app";
import { prisma } from "./lib/prisma";
import { createAlexaRouter } from "./routes/alexa";
import { matchListTask } from "./lib/alexaListMatch";
import { addDays, addSplits, parseNewList, todayIn } from "./lib/alexaPhrases";

const skill = express();
skill.use(
  "/api/alexa",
  createAlexaRouter({ verify: async () => {}, timeZone: async () => "UTC" }),
);

const today = todayIn("UTC");
let userId: bigint;

beforeEach(async () => {
  jest.spyOn(console, "log").mockImplementation(() => {});
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE tasks, notes, event_project_tags, projects, statuses, priority_groups, users RESTART IDENTITY CASCADE`,
  );
  const user = await prisma.user.create({
    data: { firstName: "A", lastName: "T", nickname: "a", email: "a@example.com" },
  });
  userId = user.id;
  process.env.ALEXA_SKILL_ID = "skill-1";
  process.env.ALEXA_USER_ID = "alexa-me";
  process.env.ALEXA_ACCOUNT_EMAIL = "a@example.com";
});

afterAll(async () => {
  await prisma.$disconnect();
});

function send(
  intent: string,
  phrase?: string,
  { attributes = {}, user = "alexa-me", skillId = "skill-1", target = skill, isNew = false } = {},
) {
  return request(target)
    .post("/api/alexa")
    .set("Content-Type", "application/json")
    .send(
      JSON.stringify({
        session: { new: isNew, attributes },
        context: { System: { application: { applicationId: skillId }, user: { userId: user } } },
        request: {
          type: "IntentRequest",
          intent: { name: intent, slots: phrase ? { phrase: { value: phrase } } : {} },
        },
      }),
    );
}

const makeTask = (description: string, daysOut: number) =>
  prisma.task.create({
    data: {
      description,
      datePlanned: new Date(`${addDays(today, daysOut)}T00:00:00.000Z`),
      ownerId: userId,
      assigneeId: userId,
    },
  });

const labels = async (taskId: bigint) =>
  (await prisma.checklistItem.findMany({ where: { taskId }, orderBy: { position: "asc" } })).map((i) => i.label);

describe("alexa phrases", () => {
  it("separates the day from a new list's name", () => {
    // 2026-12-23 is a Wednesday.
    expect(parseNewList("packing for Friday", "2026-12-23")).toEqual({ name: "packing", date: "2026-12-25", dayWord: "Friday" });
    expect(parseNewList("gifts for tomorrow", "2026-12-23").date).toBe("2026-12-24");
    expect(parseNewList("gifts for birthday", "2026-12-23")).toMatchObject({ name: "gifts for birthday", date: "2026-12-23" });
  });

  it("splits item from list name, rightmost first", () => {
    expect(addSplits("ticket to Boston to packing")[0]).toEqual({ item: "ticket to Boston", name: "packing" });
    expect(addSplits("milk")).toEqual([]);
  });

  it("matches exact names first, then whole words, earliest first", () => {
    const tasks = ["Backpack repair", "Pack for Boston", "Boston hotel", "The Packing list"].map((description, i) => ({
      id: BigInt(i),
      description,
    }));
    expect(matchListTask("packing", tasks)?.description).toBe("The Packing list");
    expect(matchListTask("pack", tasks)?.description).toBe("Pack for Boston");
    expect(matchListTask("boston", tasks)?.description).toBe("Pack for Boston");
    expect(matchListTask("the list", tasks)).toBeNull();
    expect(matchListTask("ton", tasks)).toBeNull();
  });
});

describe("alexa endpoint", () => {
  it("creates a list, then adds to it with and without naming it", async () => {
    const created = await send("CreateListIntent", "packing for tomorrow");
    expect(created.body.response.shouldEndSession).toBe(false);
    const task = await prisma.task.findFirstOrThrow();
    expect(task.description).toBe("packing");
    expect(task.datePlanned.toISOString().slice(0, 10)).toBe(addDays(today, 1));

    await send("AddItemIntent", "sunscreen to the packing list");
    await send("AddItemIntent", "ticket to Chicago", { attributes: created.body.sessionAttributes });
    expect(await labels(task.id)).toEqual(["sunscreen", "ticket to Chicago"]);
  });

  it("stays open for more items, except after a one-shot add", async () => {
    await makeTask("packing", 0);
    const during = await send("AddItemIntent", "socks to packing");
    expect(during.body.response.shouldEndSession).toBe(false);
    const oneShot = await send("AddItemIntent", "hat to packing", { isNew: true });
    expect(oneShot.body.response.shouldEndSession).toBe(true);
  });

  it("doesn't add an item that's already on the list", async () => {
    const task = await makeTask("packing", 0);
    await send("AddItemIntent", "sunscreen to packing");
    const again = await send("AddItemIntent", "the Sunscreen to packing");
    expect(again.body.response.outputSpeech.text).toBe("That is already on your list.");
    expect(again.body.response.shouldEndSession).toBe(false);
    expect(await labels(task.id)).toEqual(["sunscreen"]);
  });

  it("doesn't create a second list of the same name", async () => {
    await makeTask("Packing", 2);
    await send("CreateListIntent", "packing");
    expect(await prisma.task.count()).toBe(1);
  });

  it("searches only today and the next seven days", async () => {
    await makeTask("packing", -1);
    await makeTask("packing", 8);
    const near = await makeTask("packing", 7);
    await send("AddItemIntent", "socks to packing");
    expect(await labels(near.id)).toEqual(["socks"]);

    expect((await send("AddItemIntent", "socks to gifts")).body.response.outputSpeech.text).toContain("couldn't find gifts");
    expect(await prisma.checklistItem.count()).toBe(1);
  });

  it("serves only the configured skill and Alexa user", async () => {
    expect((await send("CreateListIntent", "x", { skillId: "other" })).status).toBe(403);
    jest.spyOn(console, "warn").mockImplementation(() => {});
    await send("CreateListIntent", "x", { user: "someone-else" });
    expect(await prisma.task.count()).toBe(0);

    delete process.env.ALEXA_SKILL_ID;
    expect((await send("CreateListIntent", "x")).status).toBe(404);
  });

  it("rejects a request Amazon didn't sign", async () => {
    expect((await send("CreateListIntent", "x", { target: app })).status).toBe(400);
    expect(await prisma.task.count()).toBe(0);
  });
});
