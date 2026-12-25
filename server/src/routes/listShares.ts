import crypto from "crypto";
import { NextFunction, Response, Router } from "express";
import { prisma } from "../lib/prisma";
import { asyncHandler } from "../lib/asyncHandler";
import { currentUserId } from "../lib/access";
import { isShareExpired } from "../lib/shareExpiry";
import { AuthedRequest, requireAuth, requireSession } from "../middleware/requireAuth";

// Mounted at /api/tasks/:taskId/share: the owner's control over the link.
// Login sessions only, so an API token can't mint or read one.
export const listShareRouter = Router({ mergeParams: true });
listShareRouter.use(requireAuth, requireSession);

// 404 unless the signed-in user owns the task; an assignee can't share it on.
listShareRouter.use(asyncHandler(async (req: AuthedRequest, res: Response, next: NextFunction) => {
  const { taskId } = req.params;
  const task = /^\d+$/.test(taskId)
    ? await prisma.task.findFirst({ where: { id: BigInt(taskId), ownerId: currentUserId(req) }, select: { id: true, datePlanned: true, completedAt: true } })
    : null;
  if (!task) {
    res.status(404).json({ error: "Task not found" });
    return;
  }
  res.locals.taskId = task.id;
  res.locals.task = task;
  next();
}));

// The link's token, making one if the list isn't shared yet.
listShareRouter.post("/", asyncHandler(async (_req, res) => {
  const taskId = res.locals.taskId as bigint;
  const { datePlanned, completedAt } = res.locals.task as { datePlanned: Date; completedAt: Date | null };
  if (completedAt) {
    res.status(409).json({ error: "A completed task's list can't be shared" });
    return;
  }
  // An expired link stays dead; sharing again starts over with a new one.
  const old = await prisma.listShare.findUnique({ where: { taskId } });
  if (old && isShareExpired({ sharedAt: old.createdAt, datePlanned, completedAt }, new Date())) {
    await prisma.listShare.deleteMany({ where: { taskId } });
  }
  const share = await prisma.listShare.upsert({
    where: { taskId },
    create: { taskId, token: crypto.randomBytes(32).toString("base64url") },
    update: {},
  });
  res.json({ token: share.token });
}));

listShareRouter.delete("/", asyncHandler(async (_req, res) => {
  await prisma.listShare.deleteMany({ where: { taskId: res.locals.taskId as bigint } });
  res.status(204).send();
}));

// Mounted at /api/shared-list, open to anyone with a token. It can read one
// list and check or uncheck its items, and nothing else.
export const sharedListRouter = Router();

// The token comes in a header rather than the URL, which would be logged.
sharedListRouter.use(asyncHandler(async (req, res, next) => {
  const token = req.get("X-List-Token");
  const share = token
    ? await prisma.listShare.findUnique({
        where: { token },
        include: {
          task: {
            select: {
              id: true,
              description: true,
              datePlanned: true,
              completedAt: true,
              // Just enough to say who sent the link, in their banner color.
              owner: { select: { firstName: true, themeBannerColor: true } },
            },
          },
        },
      })
    : null;
  if (!share || isShareExpired({ ...share.task, sharedAt: share.createdAt }, new Date())) {
    res.status(404).json({ error: "This link no longer works" });
    return;
  }
  res.locals.task = share.task;
  next();
}));

const ITEM_FIELDS = { id: true, label: true, isDone: true } as const;

sharedListRouter.get("/", asyncHandler(async (_req, res) => {
  const { id, description, owner } = res.locals.task as {
    id: bigint;
    description: string;
    owner: { firstName: string; themeBannerColor: string | null };
  };
  const items = await prisma.checklistItem.findMany({
    where: { taskId: id },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: ITEM_FIELDS,
  });
  res.json({ name: description, sharedBy: owner.firstName, bannerColor: owner.themeBannerColor, items });
}));

sharedListRouter.patch("/items/:itemId(\\d+)", asyncHandler(async (req, res) => {
  const { isDone } = (req.body ?? {}) as { isDone?: unknown };
  if (typeof isDone !== "boolean") {
    res.status(400).json({ error: "isDone (true or false) is required" });
    return;
  }
  // Scoped to the shared task, so a token can't reach another list's items.
  const { count } = await prisma.checklistItem.updateMany({
    where: { id: BigInt(req.params.itemId), taskId: (res.locals.task as { id: bigint }).id },
    data: { isDone },
  });
  if (!count) {
    res.status(404).json({ error: "Item not found" });
    return;
  }
  res.status(204).send();
}));
