import { Router, Response } from "express";
import { prisma } from "../lib/prisma";
import { requireAuth, AuthedRequest } from "../middleware/requireAuth";
import { asyncHandler } from "../lib/asyncHandler";
import { currentUserId, taskAccess, TaskAccess } from "../lib/access";

// Mounted at /api/tasks/:taskId/checklist. The owner manages the list; the
// assignee of a delegated task can read it and check items off, in line with
// what else they may change on the task.
export const checklistRouter = Router({ mergeParams: true });
checklistRouter.use(requireAuth);

const ID_PATTERN = /^\d+$/;

// Answers 404 itself (so ids can't be probed) and returns null when the
// request's user has no access to the task.
async function accessibleTask(
  req: AuthedRequest,
  res: Response,
): Promise<{ id: bigint; access: NonNullable<TaskAccess> } | null> {
  const { taskId } = req.params;
  const task = ID_PATTERN.test(taskId) ? await prisma.task.findUnique({ where: { id: BigInt(taskId) } }) : null;
  const access = task ? taskAccess(task, currentUserId(req)) : null;
  if (!task || !access) {
    res.status(404).json({ error: "Task not found" });
    return null;
  }
  return { id: task.id, access };
}

// The item must belong to the task in the URL, not merely exist.
async function itemOfTask(taskId: bigint, itemId: string) {
  if (!ID_PATTERN.test(itemId)) return null;
  return prisma.checklistItem.findFirst({ where: { id: BigInt(itemId), taskId } });
}

function ownerOnly(res: Response) {
  res.status(403).json({ error: "Only the task's owner can add, delete or reorder checklist items" });
}

checklistRouter.get("/", asyncHandler(async (req: AuthedRequest, res) => {
  const task = await accessibleTask(req, res);
  if (!task) return;
  res.json(await prisma.checklistItem.findMany({ where: { taskId: task.id }, orderBy: [{ position: "asc" }, { id: "asc" }] }));
}));

checklistRouter.post("/", asyncHandler(async (req: AuthedRequest, res) => {
  const task = await accessibleTask(req, res);
  if (!task) return;
  if (task.access !== "owner") return ownerOnly(res);

  const label = typeof req.body?.label === "string" ? req.body.label.trim() : "";
  if (!label) {
    res.status(400).json({ error: "label is required" });
    return;
  }
  // New items go to the bottom, wherever the others have been dragged.
  const last = await prisma.checklistItem.aggregate({ where: { taskId: task.id }, _max: { position: true } });
  const position = (last._max.position ?? -1) + 1;
  res.status(201).json(await prisma.checklistItem.create({ data: { taskId: task.id, label, position } }));
}));

// Saves a dragged arrangement: every item id of the list, in its new order.
checklistRouter.put("/order", asyncHandler(async (req: AuthedRequest, res) => {
  const task = await accessibleTask(req, res);
  if (!task) return;
  if (task.access !== "owner") return ownerOnly(res);

  const ids: unknown = req.body?.ids;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string" && ID_PATTERN.test(id))) {
    res.status(400).json({ error: "ids (array of item ids) is required" });
    return;
  }
  const current = await prisma.checklistItem.findMany({ where: { taskId: task.id }, select: { id: true } });
  const known = new Set(current.map((i) => i.id.toString()));
  // Also catches a list that changed elsewhere while it was being dragged.
  if (ids.length !== known.size || new Set(ids).size !== ids.length || !ids.every((id) => known.has(id))) {
    res.status(409).json({ error: "The list has changed; reload it and try again" });
    return;
  }
  await prisma.$transaction(
    ids.map((id, position) => prisma.checklistItem.update({ where: { id: BigInt(id) }, data: { position } })),
  );
  res.status(204).send();
}));

checklistRouter.patch("/:itemId", asyncHandler(async (req: AuthedRequest, res) => {
  const task = await accessibleTask(req, res);
  if (!task) return;
  const item = await itemOfTask(task.id, req.params.itemId);
  if (!item) {
    res.status(404).json({ error: "Item not found" });
    return;
  }
  const { isDone, label } = (req.body ?? {}) as { isDone?: unknown; label?: unknown };
  // Rewording an item is the owner's, like the task's own description.
  if (label !== undefined && task.access !== "owner") {
    res.status(403).json({ error: "Only the task's owner can edit checklist items" });
    return;
  }
  const trimmed = typeof label === "string" ? label.trim() : undefined;
  const badLabel = label !== undefined && !trimmed;
  const badDone = isDone !== undefined && typeof isDone !== "boolean";
  if (badLabel || badDone || (label === undefined && isDone === undefined)) {
    res.status(400).json({ error: "Send isDone (true or false) and/or a non-empty label" });
    return;
  }
  const data = { isDone: isDone as boolean | undefined, label: trimmed };
  res.json(await prisma.checklistItem.update({ where: { id: item.id }, data }));
}));

checklistRouter.delete("/:itemId", asyncHandler(async (req: AuthedRequest, res) => {
  const task = await accessibleTask(req, res);
  if (!task) return;
  if (task.access !== "owner") return ownerOnly(res);
  const item = await itemOfTask(task.id, req.params.itemId);
  if (!item) {
    res.status(404).json({ error: "Item not found" });
    return;
  }
  await prisma.checklistItem.delete({ where: { id: item.id } });
  res.status(204).send();
}));
