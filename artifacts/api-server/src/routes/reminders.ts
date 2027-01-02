import { eq } from "drizzle-orm";
import { Router } from "express";
import { collegePrepReminderPreferences, db } from "@workspace/db";
import {
  GetReminderPreferencesResponse,
  SaveReminderPreferencesBody,
  SaveReminderPreferencesResponse,
} from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import { ensureCollegePrepUser, requirePaidAccess } from "../lib/college-prep-access";
import { localDate } from "../lib/deadline-reminders";
import { apiError } from "../lib/responses";

const router = Router();

const isTimeZone = (timeZone: string) => {
  try {
    localDate(new Date(), timeZone);
    return true;
  } catch {
    return false;
  }
};

router.get("/reminders/preferences", requireAuth, async (req, res): Promise<void> => {
  try {
    const [saved] = await db.select().from(collegePrepReminderPreferences)
      .where(eq(collegePrepReminderPreferences.userId, req.collegePrepUserId!));
    // Email is opt-in: an account with no saved choice is off.
    res.json(GetReminderPreferencesResponse.parse({
      enabled: saved?.enabled ?? false,
      cadence: saved?.cadence ?? "two_stage",
      timeZone: saved?.timeZone ?? "America/New_York",
    }));
  } catch {
    req.log.warn("Reminder preferences could not be loaded.");
    res.status(503).json(apiError("reminders_unavailable"));
  }
});

router.put("/reminders/preferences", requireAuth, async (req, res): Promise<void> => {
  const userId = req.collegePrepUserId!;
  const parsed = SaveReminderPreferencesBody.safeParse(req.body);
  if (!parsed.success || !isTimeZone(parsed.data.timeZone)) {
    res.status(400).json(apiError("invalid_reminder_preferences"));
    return;
  }

  try {
    await ensureCollegePrepUser(userId);
    // Anyone signed in may turn email off; turning it on needs current access.
    if (parsed.data.enabled && !(await requirePaidAccess(userId))) {
      res.status(402).json(apiError("subscription_required"));
      return;
    }
    await db.insert(collegePrepReminderPreferences)
      .values({ userId, ...parsed.data })
      .onConflictDoUpdate({
        target: collegePrepReminderPreferences.userId,
        set: { ...parsed.data, updatedAt: new Date() },
      });
    res.json(SaveReminderPreferencesResponse.parse(parsed.data));
  } catch {
    req.log.warn("Reminder preferences could not be saved.");
    res.status(503).json(apiError("reminders_save_failed"));
  }
});

export default router;
