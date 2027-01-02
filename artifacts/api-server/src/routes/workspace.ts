import { eq } from "drizzle-orm";
import { Router } from "express";
import { collegePrepReminderEmails, collegePrepWorkspaces, db } from "@workspace/db";
import {
  DeleteWorkspaceResponse,
  GetWorkspaceResponse,
  SaveWorkspaceBody,
  SaveWorkspaceResponse,
} from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { ensureCollegePrepUser, requirePaidAccess } from "../lib/college-prep-access";
import { apiError } from "../lib/responses";

const router = Router();

router.get("/workspace", requireAuth, async (req, res): Promise<void> => {
  const userId = req.collegePrepUserId!;
  try {
    await ensureCollegePrepUser(userId);
    if (!(await requirePaidAccess(userId))) {
      res.status(402).json(apiError("subscription_required"));
      return;
    }

    const [workspace] = await db.select({
      data: collegePrepWorkspaces.data,
      updatedAt: collegePrepWorkspaces.updatedAt,
    })
      .from(collegePrepWorkspaces)
      .where(eq(collegePrepWorkspaces.userId, userId))
      .limit(1);

    res.json(GetWorkspaceResponse.parse({
      workspace: workspace?.data ?? null,
      updatedAt: workspace?.updatedAt ?? null,
    }));
  } catch {
    req.log.warn("Private workspace could not be loaded.");
    res.status(503).json(apiError("workspace_unavailable"));
  }
});

router.put("/workspace", requireAuth, async (req, res): Promise<void> => {
  const userId = req.collegePrepUserId!;
  const parsed = SaveWorkspaceBody.safeParse(req.body);
  if (!parsed.success) {
    req.log.warn({ issues: parsed.error.issues.length }, "Workspace save request did not match the API contract.");
    res.status(400).json(apiError("invalid_workspace"));
    return;
  }

  try {
    await ensureCollegePrepUser(userId);
    if (!(await requirePaidAccess(userId))) {
      res.status(402).json(apiError("subscription_required"));
      return;
    }

    await db.insert(collegePrepWorkspaces)
      .values({ userId, data: parsed.data.workspace as Record<string, unknown> })
      .onConflictDoUpdate({
        target: collegePrepWorkspaces.userId,
        set: { data: parsed.data.workspace as Record<string, unknown>, updatedAt: new Date() },
      });

    res.json(SaveWorkspaceResponse.parse({ saved: true }));
  } catch {
    req.log.warn("Private workspace could not be saved.");
    res.status(503).json(apiError("workspace_save_failed"));
  }
});

router.delete("/workspace", requireAuth, async (req, res): Promise<void> => {
  try {
    await db.transaction(async (tx) => {
      await tx.delete(collegePrepWorkspaces)
        .where(eq(collegePrepWorkspaces.userId, req.collegePrepUserId!));
      // Queued and past reminder messages belong to the deleted records.
      await tx.delete(collegePrepReminderEmails)
        .where(eq(collegePrepReminderEmails.userId, req.collegePrepUserId!));
    });
    res.json(DeleteWorkspaceResponse.parse({ deleted: true }));
  } catch {
    req.log.warn("Private workspace could not be deleted.");
    res.status(503).json(apiError("workspace_delete_failed"));
  }
});

export default router;
