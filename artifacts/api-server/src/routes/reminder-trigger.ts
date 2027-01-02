import { createHash, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { runScheduledReminders } from "../lib/reminder-scheduler";
import { apiError } from "../lib/responses";

const router = Router();
const digest = (value: string) => createHash("sha256").update(value).digest();

// Called by an external scheduler; authenticated by a shared secret, not a user session.
router.post("/internal/reminders/run", async (req, res): Promise<void> => {
  const secret = process.env.REMINDER_TRIGGER_SECRET?.trim();
  if (!secret || secret.length < 32) {
    res.status(404).json(apiError("reminder_trigger_not_configured"));
    return;
  }
  if (!timingSafeEqual(digest(req.get("authorization") ?? ""), digest(`Bearer ${secret}`))) {
    res.status(401).json(apiError("unauthorized"));
    return;
  }
  try {
    const result = await runScheduledReminders();
    res.status(result.failed ? 502 : 200).json(result);
  } catch {
    req.log.warn("Deadline reminder run could not complete.");
    res.status(503).json(apiError("reminder_run_failed"));
  }
});

export default router;
