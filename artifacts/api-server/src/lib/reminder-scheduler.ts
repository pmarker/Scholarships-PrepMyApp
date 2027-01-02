import { setTimeout as sleep } from "node:timers/promises";
import { clerkClient } from "@clerk/express";
import { requirePaidAccess } from "./college-prep-access";
import { runDeadlineReminders, type ReminderRunResult } from "./deadline-reminders";
import { logger } from "./logger";
import { sendScholarshipsEmail } from "./resend-email";

const CHECK_INTERVAL_MS = 60 * 60 * 1000;

export async function runScheduledReminders(): Promise<ReminderRunResult> {
  const domain = process.env.REPLIT_DOMAINS?.split(",")[0]?.trim();
  const result = await runDeadlineReminders({
    settingsUrl: domain ? `https://${domain}/settings` : undefined,
    hasAccess: requirePaidAccess,
    async getEmail(userId) {
      const user = await clerkClient.users.getUser(userId);
      const primary = user.emailAddresses.find((address) => address.id === user.primaryEmailAddressId);
      return primary?.verification?.status === "verified" ? primary.emailAddress : null;
    },
    async send(email, idempotencyKey) {
      // Stay under Resend's per-second request limit.
      await sleep(600);
      return sendScholarshipsEmail(email, undefined, idempotencyKey);
    },
  }, {
    onError: (error) => logger.warn(
      { errorType: error instanceof Error ? error.name : "unknown" },
      "A deadline reminder could not be sent",
    ),
  });
  logger.info({ ...result }, "Deadline reminder run finished");
  return result;
}

/**
 * Checks while this server is awake. An idle autoscale server does not run timers,
 * so reliable delivery also needs the external trigger route.
 */
export function startReminderScheduler(): void {
  // Development data must not send real email on its own.
  if (process.env.NODE_ENV !== "production") return;
  const check = () => {
    runScheduledReminders().catch(() => logger.warn("Deadline reminder run could not complete"));
  };
  check();
  setInterval(check, CHECK_INTERVAL_MS).unref();
}
