import express, { Request, Router } from "express";
import { SkillRequestSignatureVerifier, TimestampVerifier } from "ask-sdk-express-adapter";
import { prisma } from "../lib/prisma";
import { asyncHandler } from "../lib/asyncHandler";
import { INCOMPLETE_FILTER } from "./tasks";
import { matchListTask } from "../lib/alexaListMatch";
import { addDays, addSplits, itemKey, normalizeName, parseNewList, SEARCH_DAYS, todayIn } from "../lib/alexaPhrases";

// The endpoint of a personal, development-mode Alexa skill. It can create a
// task and add checklist items to one, nothing else. There is no account
// linking: one Alexa user (ALEXA_USER_ID) on one skill (ALEXA_SKILL_ID) acts
// as one SeizeTheDay account (ALEXA_ACCOUNT_EMAIL).

export interface AlexaEnvelope {
  session?: { new?: boolean; attributes?: Record<string, unknown> };
  context: {
    System: {
      application: { applicationId: string };
      user: { userId: string };
      device?: { deviceId: string };
      apiEndpoint?: string;
      apiAccessToken?: string;
    };
  };
  request: {
    type: string;
    intent?: { name: string; slots?: Record<string, { value?: string }> };
  };
}

export interface AlexaDeps {
  // Throws unless Amazon signed exactly these bytes, recently.
  verify(body: string, headers: Request["headers"]): Promise<void>;
  timeZone(envelope: AlexaEnvelope): Promise<string>;
}

const signatureVerifier = new SkillRequestSignatureVerifier();
const timestampVerifier = new TimestampVerifier();

const amazon: AlexaDeps = {
  async verify(body, headers) {
    await signatureVerifier.verify(body, headers);
    await timestampVerifier.verify(body);
  },
  async timeZone({ context: { System } }) {
    const res = await fetch(`${System.apiEndpoint}/v2/devices/${System.device?.deviceId}/settings/System.timeZone`, {
      headers: { Authorization: `Bearer ${System.apiAccessToken}` },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error(`Time zone lookup failed (${res.status})`);
    return (await res.json()) as string;
  },
};

interface Reply {
  text: string;
  keepOpen?: boolean;
  // The task "add milk" goes to when no list is named.
  listTaskId?: string;
}

// One line per request, so "nothing happened" can be traced from the journal.
function log(message: string) {
  console.log(`[alexa] ${message}`);
}

const HELP = "You can say, create a list called packing, or, add sunscreen to packing.";

function upcomingTasks(userId: bigint, today: string) {
  return prisma.task.findMany({
    where: {
      AND: [
        { ownerId: userId },
        {
          datePlanned: {
            gte: new Date(`${today}T00:00:00.000Z`),
            lte: new Date(`${addDays(today, SEARCH_DAYS)}T00:00:00.000Z`),
          },
        },
        INCOMPLETE_FILTER,
      ],
    },
    select: { id: true, description: true },
    orderBy: [{ datePlanned: "asc" }, { id: "asc" }],
  });
}

async function createList(userId: bigint, phrase: string, today: string): Promise<Reply> {
  const { name, date, dayWord } = parseNewList(phrase, today);
  const wanted = normalizeName(name);
  if (!wanted) return { text: HELP, keepOpen: true };

  // Only an exact name counts as "already there"; anything looser would stop
  // a new list from being made because an older one sounds similar.
  const existing = (await upcomingTasks(userId, today)).find((t) => normalizeName(t.description) === wanted);
  if (existing) {
    return { text: `You already have ${existing.description}. What should I add?`, keepOpen: true, listTaskId: existing.id.toString() };
  }

  const status = await prisma.status.findFirst({ where: { isDefault: true } });
  const task = await prisma.task.create({
    data: {
      description: wanted,
      datePlanned: new Date(`${date}T00:00:00.000Z`),
      ownerId: userId,
      assigneeId: userId,
      statusId: status?.id ?? null,
    },
  });
  return { text: `I created ${wanted} for ${dayWord}. What should I add?`, keepOpen: true, listTaskId: task.id.toString() };
}

async function addItem(
  userId: bigint,
  phrase: string,
  today: string,
  sessionTaskId: string | undefined,
  // True for a one-shot "tell seize the day to add ...".
  oneShot: boolean,
): Promise<Reply> {
  const tasks = await upcomingTasks(userId, today);
  let item = phrase.trim();
  let task: { id: bigint; description: string } | null = null;

  const splits = addSplits(phrase);
  for (const split of splits) {
    task = matchListTask(split.name, tasks);
    if (task) {
      item = split.item;
      break;
    }
  }
  // No list named: carry on with the one this conversation is about.
  if (!task) task = tasks.find((t) => t.id.toString() === sessionTaskId) ?? null;
  if (!task) {
    const text = splits.length
      ? `I couldn't find ${splits[0].name} in the next week.`
      : "Which list? Say, for example, add sunscreen to packing.";
    return { text, keepOpen: true };
  }

  // Either way the conversation goes on as it would after an add.
  const then = { keepOpen: !oneShot, listTaskId: task.id.toString() };
  const items = await prisma.checklistItem.findMany({
    where: { taskId: task.id },
    select: { label: true, position: true },
  });
  if (items.some((i) => itemKey(i.label) === itemKey(item))) {
    return { text: "That is already on your list.", ...then };
  }
  await prisma.checklistItem.create({
    data: { taskId: task.id, label: item, position: Math.max(-1, ...items.map((i) => i.position)) + 1 },
  });
  // In a conversation, stay for the next item: once the skill closes, "add
  // eggs" goes to Alexa's own shopping list, which also says it added it.
  return { text: `Added ${item} to ${task.description}.`, ...then };
}

async function handle(envelope: AlexaEnvelope, deps: AlexaDeps): Promise<Reply> {
  const { userId: alexaUserId } = envelope.context.System.user;
  if (alexaUserId !== process.env.ALEXA_USER_ID) {
    console.warn(`Alexa request from an unlinked user. To link it, set ALEXA_USER_ID=${alexaUserId}`);
    return { text: "This Alexa account isn't linked. The server log has its ID." };
  }
  const account = await prisma.user.findUnique({
    where: { email: process.env.ALEXA_ACCOUNT_EMAIL ?? "" },
    select: { id: true },
  });
  if (!account) return { text: "The linked Seize the Day account wasn't found." };

  const { type, intent } = envelope.request;
  if (type === "LaunchRequest") return { text: HELP, keepOpen: true };

  const sessionTaskId = envelope.session?.attributes?.listTaskId as string | undefined;
  const phrase = intent?.slots?.phrase?.value?.trim();

  switch (intent?.name) {
    case "CreateListIntent":
    case "AddItemIntent": {
      if (!phrase) return { text: HELP, keepOpen: true };
      const zone = await deps.timeZone(envelope).catch((err) => {
        console.warn(err);
        return "UTC";
      });
      const today = todayIn(zone);
      return intent.name === "CreateListIntent"
        ? createList(account.id, phrase, today)
        : addItem(account.id, phrase, today, sessionTaskId, envelope.session?.new === true);
    }
    case "AMAZON.StopIntent":
    case "AMAZON.CancelIntent":
    case "AMAZON.NavigateHomeIntent":
      return { text: "Done." };
    default:
      return { text: HELP, keepOpen: true };
  }
}

export function createAlexaRouter(deps: AlexaDeps = amazon): Router {
  const router = Router();
  // The signature covers the raw body, so this router reads it itself and
  // must be mounted ahead of the app-wide JSON parser.
  router.post("/", express.text({ type: "*/*", limit: "200kb" }), asyncHandler(async (req, res) => {
    const skillId = process.env.ALEXA_SKILL_ID;
    if (!skillId) {
      log("rejected: ALEXA_SKILL_ID is not set");
      res.status(404).json({ error: "Not found" });
      return;
    }
    let envelope: AlexaEnvelope;
    try {
      await deps.verify(req.body as string, req.headers);
      envelope = JSON.parse(req.body as string) as AlexaEnvelope;
    } catch (err) {
      log(`rejected: could not verify (${err instanceof Error ? err.message : String(err)})`);
      res.status(400).json({ error: "Request could not be verified" });
      return;
    }
    const applicationId = envelope.context?.System?.application?.applicationId;
    if (applicationId !== skillId) {
      log(`rejected: skill ID ${applicationId} doesn't match ALEXA_SKILL_ID`);
      res.status(403).json({ error: "Unknown skill" });
      return;
    }

    // Nothing to say back when Alexa is only reporting the session is over.
    const { type, intent } = envelope.request;
    const what = [type, intent?.name, intent?.slots?.phrase?.value && JSON.stringify(intent.slots.phrase.value)]
      .filter(Boolean)
      .join(" ");
    if (type === "SessionEndedRequest") {
      log(what);
      res.json({ version: "1.0", response: {} });
      return;
    }

    const { text, keepOpen, listTaskId } = await handle(envelope, deps);
    log(`${what} -> ${JSON.stringify(text)}`);
    res.json({
      version: "1.0",
      sessionAttributes: { ...envelope.session?.attributes, ...(listTaskId ? { listTaskId } : {}) },
      response: {
        outputSpeech: { type: "PlainText", text },
        // Asked after a few seconds of silence, giving a second chance to
        // answer before Alexa closes the conversation.
        ...(keepOpen ? { reprompt: { outputSpeech: { type: "PlainText", text: "Anything else?" } } } : {}),
        shouldEndSession: !keepOpen,
      },
    });
  }));
  return router;
}
