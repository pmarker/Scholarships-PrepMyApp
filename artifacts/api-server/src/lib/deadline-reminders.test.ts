import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";
import type { ReminderDependencies } from "./deadline-reminders.js";
import { ResendHttpError, type ScholarshipsEmail } from "./resend-email.js";

// Uses the development database with a fake mail sender; no real email is sent.
describe("deadline reminder delivery", { skip: !process.env.DATABASE_URL }, async () => {
  if (!process.env.DATABASE_URL) return;
  const { eq } = await import("drizzle-orm");
  const schema = await import("@workspace/db");
  const { runDeadlineReminders, findDueReminders } = await import("./deadline-reminders.js");
  const { db, pool } = schema;
  const users: string[] = [];
  const now = new Date("2030-03-01T15:00:00Z");

  after(async () => {
    for (const id of users) {
      await db.delete(schema.collegePrepUsers).where(eq(schema.collegePrepUsers.clerkUserId, id));
    }
    await pool.end();
  });

  const workspace = (deadline: string, additionalAwards: Array<Record<string, unknown>> = []) => ({
    children: [{ id: "child" }],
    awards: [
      { id: "award", name: "Test Award", deadline, applicationNeededFor: ["child"] },
      ...additionalAwards,
    ],
  });

  async function account(enabled: boolean | null, deadline = "2030-03-08") {
    const userId = `reminder-test-${randomUUID()}`;
    users.push(userId);
    await db.insert(schema.collegePrepUsers).values({ clerkUserId: userId });
    await db.insert(schema.collegePrepWorkspaces).values({ userId, data: workspace(deadline) });
    if (enabled !== null) {
      await db.insert(schema.collegePrepReminderPreferences)
        .values({ userId, enabled, cadence: "two_stage", timeZone: "America/New_York" });
    }
    return userId;
  }

  function mailer(failures: Error[] = []) {
    const attempts: Array<{ email: ScholarshipsEmail; key: string }> = [];
    const deps: ReminderDependencies = {
      hasAccess: async () => true,
      getEmail: async () => "family@example.com",
      send: async (email, key) => {
        attempts.push({ email, key });
        const failure = failures.shift();
        if (failure) throw failure;
      },
    };
    const run = (userId: string, at = now) =>
      runDeadlineReminders(deps, { now: at, userIds: [userId] });
    return { attempts, run, deps };
  }

  test("repeat and overlapping runs send one email per milestone", async () => {
    const userId = await account(true);
    const { attempts, run } = mailer();
    await Promise.all([run(userId), run(userId)]);
    await run(userId);
    await run(userId, new Date("2030-03-02T15:00:00Z"));
    assert.equal(attempts.length, 1);
    // Three days out is the next milestone.
    await run(userId, new Date("2030-03-05T15:00:00Z"));
    await run(userId, new Date("2030-03-05T16:00:00Z"));
    assert.equal(attempts.length, 2);
  });

  test("groups every newly due scholarship into one email", async () => {
    const userId = await account(true);
    await db.update(schema.collegePrepWorkspaces)
      .set({
        data: workspace("2030-03-08", [
          { id: "second-award", name: "Second Test Award", deadline: "2030-03-15", applicationNeededFor: ["child"] },
        ]),
      })
      .where(eq(schema.collegePrepWorkspaces.userId, userId));
    const { attempts, run } = mailer();

    await run(userId);

    assert.equal(attempts.length, 1);
    assert.match(attempts[0].email.text, /Test Award/);
    assert.match(attempts[0].email.text, /Second Test Award/);
  });

  test("sends only one message in a run when a pending retry and new reminder coexist", async () => {
    const userId = await account(true);
    const { attempts, run } = mailer([new Error("timeout")]);
    await run(userId);
    await db.update(schema.collegePrepWorkspaces)
      .set({
        data: workspace("2030-03-08", [
          { id: "second-award", name: "Second Test Award", deadline: "2030-03-15", applicationNeededFor: ["child"] },
        ]),
      })
      .where(eq(schema.collegePrepWorkspaces.userId, userId));

    await run(userId, new Date("2030-03-01T16:00:00Z"));

    assert.equal(attempts.length, 2);
    assert.match(attempts[1].email.text, /Test Award/);
    assert.doesNotMatch(attempts[1].email.text, /Second Test Award/);
    await run(userId, new Date("2030-03-01T17:00:00Z"));
    assert.equal(attempts.length, 3);
    assert.match(attempts[2].email.text, /Second Test Award/);
  });

  test("disabled accounts and accounts that never opted in get nothing", async () => {
    const { attempts, run, deps } = mailer();
    for (const userId of [await account(false), await account(null)]) await run(userId);
    // The unrestricted run only selects enabled accounts.
    const disabled = await account(false);
    let lookedUp: string[] = [];
    await runDeadlineReminders(
      { ...deps, hasAccess: async (id) => { lookedUp.push(id); return false; } },
      { now },
    );
    assert.equal(lookedUp.includes(disabled), false);
    assert.equal(attempts.length, 0);
  });

  test("turning reminders off stops a pending retry", async () => {
    const userId = await account(true);
    const { attempts, run } = mailer([new Error("timeout")]);
    assert.equal((await run(userId)).failed, 1);
    await db.update(schema.collegePrepReminderPreferences).set({ enabled: false })
      .where(eq(schema.collegePrepReminderPreferences.userId, userId));
    await run(userId);
    assert.equal(attempts.length, 1);
  });

  test("an uncertain send is retried unchanged with the same idempotency key", async () => {
    const userId = await account(true);
    const { attempts, run } = mailer([new Error("timeout")]);
    await run(userId);
    await run(userId, new Date("2030-03-01T16:00:00Z"));
    await run(userId, new Date("2030-03-01T17:00:00Z"));
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts[1], attempts[0]);
  });

  test("an uncertain send is not repeated after Resend forgets the key", async () => {
    const userId = await account(true);
    const { attempts, run } = mailer([new ResendHttpError(500)]);
    await run(userId);
    await run(userId, new Date("2030-03-02T15:00:00Z"));
    assert.equal(attempts.length, 1);
  });

  test("a rejected send is rebuilt on the next run", async () => {
    const userId = await account(true);
    const { attempts, run } = mailer([new ResendHttpError(429)]);
    await run(userId);
    assert.equal((await run(userId)).sent, 1);
    assert.notEqual(attempts[1].key, attempts[0].key);
  });

  test("only upcoming application-list awards are due", () => {
    const due = (deadline: string) => findDueReminders(workspace(deadline), "two_stage", "2030-03-01");
    assert.equal(due("2030-02-28").length, 0);
    assert.equal(due("2030-03-16").length, 0);
    assert.equal(due("2030-03-15")[0].milestone, 14);
    assert.equal(due("2030-03-01")[0].milestone, 3);
    assert.equal(findDueReminders(
      { children: [], awards: workspace("2030-03-02").awards }, "two_stage", "2030-03-01",
    ).length, 0);
  });
});
