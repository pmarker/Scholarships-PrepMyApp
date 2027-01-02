import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  collegePrepReminderClaims,
  collegePrepReminderEmails,
  collegePrepReminderPreferences,
  collegePrepWorkspaces,
  db,
  pool,
  type ReminderCadence,
  type ReminderItem,
} from "@workspace/db";
import { ResendHttpError, type ScholarshipsEmail } from "./resend-email";

/** Days before a deadline on which each cadence sends. */
export const CADENCE_MILESTONES: Record<ReminderCadence, readonly number[]> = {
  one_week: [7],
  two_stage: [14, 3],
  frequent: [30, 14, 7, 3, 1],
};

// Resend remembers an idempotency key for 24 hours; never retry an unsettled send past that.
const RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;
const RUN_LOCK = "college_prep_deadline_reminders";

export interface DueReminder extends ReminderItem {
  name: string;
  daysRemaining: number;
}

export interface ReminderDependencies {
  hasAccess(userId: string): Promise<boolean>;
  /** The account's verified primary email, or null if it has none. */
  getEmail(userId: string): Promise<string | null>;
  send(email: ScholarshipsEmail, idempotencyKey: string): Promise<unknown>;
  settingsUrl?: string;
}

export interface ReminderRunResult {
  alreadyRunning: boolean;
  sent: number;
  failed: number;
}

export function localDate(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object";
const records = (value: unknown) => Array.isArray(value) ? value.filter(isRecord) : [];

/**
 * Application-list awards that have reached a cadence milestone. A missed day is
 * caught up by using the closest milestone that has already been reached.
 */
export function findDueReminders(
  workspace: Record<string, unknown>,
  cadence: ReminderCadence,
  today: string,
): DueReminder[] {
  const childIds = new Set(records(workspace.children).map((child) => child.id));
  const due = new Map<string, DueReminder>();

  for (const { id, name, deadline, applicationNeededFor } of records(workspace.awards)) {
    if (typeof id !== "string" || typeof deadline !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) continue;
    if (!Array.isArray(applicationNeededFor) || !applicationNeededFor.some((child) => childIds.has(child))) continue;

    const daysRemaining = Math.round((Date.parse(deadline) - Date.parse(today)) / 86_400_000);
    if (!Number.isFinite(daysRemaining) || daysRemaining < 0) continue;
    const reached = CADENCE_MILESTONES[cadence].filter((days) => days >= daysRemaining);
    if (!reached.length) continue;

    due.set(`${id}\n${deadline}`, {
      awardId: id,
      deadline,
      milestone: Math.min(...reached),
      daysRemaining,
      name: (typeof name === "string" ? name : "").replace(/\s+/g, " ").trim().slice(0, 200) || "Unnamed scholarship",
    });
  }
  return [...due.values()].sort((a, b) => a.daysRemaining - b.daysRemaining || a.name.localeCompare(b.name));
}

export function composeReminderEmail(due: DueReminder[], settingsUrl?: string) {
  const lines = due.map((item) => {
    const when = item.daysRemaining === 0 ? "due today"
      : item.daysRemaining === 1 ? "due tomorrow"
      : `due in ${item.daysRemaining} days`;
    return `- ${item.name}: ${item.deadline} (${when})`;
  });
  return {
    subject: due.length === 1
      ? "Scholarship deadline reminder"
      : `${due.length} scholarship deadline reminders`,
    text: [
      "These scholarships on your application list have deadlines coming up:",
      "",
      ...lines,
      "",
      "Confirm each deadline on the sponsor's official page.",
      "",
      "You are receiving this because email reminders are turned on for your account.",
      `To change or stop them, sign in and open Settings${settingsUrl ? `: ${settingsUrl}` : "."}`,
    ].join("\n"),
  };
}

type Outbox = typeof collegePrepReminderEmails.$inferSelect;

/** An error status other than a timeout, conflict or server fault means nothing was sent. */
const wasRejected = (error: unknown) =>
  error instanceof ResendHttpError
  && error.status >= 400 && error.status < 500
  && error.status !== 408 && error.status !== 409;

async function deliver(email: Outbox, deps: ReminderDependencies, now: Date): Promise<void> {
  try {
    await deps.send(
      { to: email.recipient, subject: email.subject, text: email.body },
      `deadline-reminder/${email.id}`,
    );
  } catch (error) {
    // A rejected message is discarded with its claims, so a later run rebuilds it.
    // Otherwise it stays pending and is retried unchanged under the same key.
    if (wasRejected(error)) {
      await db.delete(collegePrepReminderEmails).where(eq(collegePrepReminderEmails.id, email.id));
    }
    throw error;
  }
  await db.update(collegePrepReminderEmails)
    .set({ status: "sent", sentAt: now, recipient: "", subject: "", body: "" })
    .where(eq(collegePrepReminderEmails.id, email.id));
}

async function remindAccount(userId: string, deps: ReminderDependencies, now: Date): Promise<number> {
  // Read at send time so that turning reminders off takes effect during a run.
  const [preference] = await db.select().from(collegePrepReminderPreferences)
    .where(eq(collegePrepReminderPreferences.userId, userId));
  if (!preference?.enabled) return 0;

  const [workspace] = await db.select({ data: collegePrepWorkspaces.data })
    .from(collegePrepWorkspaces)
    .where(eq(collegePrepWorkspaces.userId, userId));
  const due = workspace
    ? findDueReminders(workspace.data, preference.cadence, localDate(now, preference.timeZone))
    : [];

  const pending = await db.select().from(collegePrepReminderEmails).where(and(
    eq(collegePrepReminderEmails.userId, userId),
    eq(collegePrepReminderEmails.status, "pending"),
  ));
  const claims = await db.select().from(collegePrepReminderClaims)
    .where(eq(collegePrepReminderClaims.userId, userId));
  // A reminder at this milestone or a closer one already covers the award.
  const fresh = due.filter((item) => !claims.some((claim) =>
    claim.awardId === item.awardId && claim.deadline === item.deadline && claim.milestone <= item.milestone));

  if (!pending.length && !fresh.length) return 0;
  if (!(await deps.hasAccess(userId))) return 0;

  let sent = 0;
  for (const email of pending.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const stillCurrent = email.items.every((item) =>
      due.some((current) => current.awardId === item.awardId && current.deadline === item.deadline));
    if (!stillCurrent || now.getTime() - email.createdAt.getTime() >= RETRY_WINDOW_MS) {
      await db.update(collegePrepReminderEmails)
        .set({ status: "abandoned", recipient: "", subject: "", body: "" })
        .where(eq(collegePrepReminderEmails.id, email.id));
      continue;
    }
    await deliver(email, deps, now);
    sent += 1;
    // Keep one account to one message in a run. A pending message must retain
    // its exact contents and idempotency key; newly due items can be queued next run.
    return sent;
  }
  if (!fresh.length) return sent;

  const recipient = await deps.getEmail(userId);
  if (!recipient) return sent;
  const message = composeReminderEmail(fresh, deps.settingsUrl);
  const items = fresh.map(({ awardId, deadline, milestone }) => ({ awardId, deadline, milestone }));

  // The message and its claims are saved together before anything is sent.
  const email = await db.transaction(async (tx) => {
    const [created] = await tx.insert(collegePrepReminderEmails).values({
      id: randomUUID(), userId, items, recipient,
      subject: message.subject, body: message.text, createdAt: now,
    }).returning();
    await tx.insert(collegePrepReminderClaims)
      .values(items.map((item) => ({ ...item, userId, emailId: created.id })));
    return created;
  });
  await deliver(email, deps, now);
  return sent + 1;
}

/** Safe to call repeatedly and from several server instances. */
export async function runDeadlineReminders(
  deps: ReminderDependencies,
  options: { now?: Date; userIds?: string[]; onError?: (error: unknown) => void } = {},
): Promise<ReminderRunResult> {
  const result: ReminderRunResult = { alreadyRunning: false, sent: 0, failed: 0 };
  const lock = await pool.connect();
  try {
    const { rows } = await lock.query("select pg_try_advisory_lock(hashtext($1)) as locked", [RUN_LOCK]);
    if (!rows[0]?.locked) return { ...result, alreadyRunning: true };
    try {
      const accounts = options.userIds ?? (await db
        .select({ userId: collegePrepReminderPreferences.userId })
        .from(collegePrepReminderPreferences)
        .where(eq(collegePrepReminderPreferences.enabled, true))
      ).map((row) => row.userId);

      for (const userId of accounts) {
        try {
          result.sent += await remindAccount(userId, deps, options.now ?? new Date());
        } catch (error) {
          result.failed += 1;
          options.onError?.(error);
        }
      }
    } finally {
      await lock.query("select pg_advisory_unlock(hashtext($1))", [RUN_LOCK]);
    }
    return result;
  } finally {
    lock.release();
  }
}
