import { createInsertSchema } from "drizzle-zod";
import { boolean, integer, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export const collegePrepUsers = pgTable("college_prep_users", {
  clerkUserId: text("clerk_user_id").primaryKey(),
  stripeCustomerId: text("stripe_customer_id").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const collegePrepWorkspaces = pgTable("college_prep_workspaces", {
  userId: text("user_id")
    .primaryKey()
    .references(() => collegePrepUsers.clerkUserId, { onDelete: "cascade" }),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const collegePrepTestAccessGrants = pgTable("college_prep_test_access_grants", {
  userId: text("user_id")
    .primaryKey()
    .references(() => collegePrepUsers.clerkUserId, { onDelete: "cascade" }),
  codeFingerprint: text("code_fingerprint").notNull(),
  grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
});

export const collegePrepCodeAttempts = pgTable("college_prep_code_attempts", {
  userId: text("user_id")
    .primaryKey()
    .references(() => collegePrepUsers.clerkUserId, { onDelete: "cascade" }),
  attemptCount: integer("attempt_count").notNull().default(0),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertCollegePrepUserSchema = createInsertSchema(collegePrepUsers).omit({
  createdAt: true,
  updatedAt: true,
});
export const insertCollegePrepWorkspaceSchema = createInsertSchema(collegePrepWorkspaces).omit({
  updatedAt: true,
});

export type CollegePrepUser = typeof collegePrepUsers.$inferSelect;
export type CollegePrepWorkspace = typeof collegePrepWorkspaces.$inferSelect;

export const collegePrepReminderPreferences = pgTable("college_prep_reminder_preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(() => collegePrepUsers.clerkUserId, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  cadence: text("cadence").$type<ReminderCadence>().notNull(),
  timeZone: text("time_zone").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ReminderCadence = "one_week" | "two_stage" | "frequent";

export interface ReminderItem {
  awardId: string;
  deadline: string;
  milestone: number;
}

// Outbox: the exact message is kept until delivery is settled, so a retry is identical.
export const collegePrepReminderEmails = pgTable("college_prep_reminder_emails", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => collegePrepUsers.clerkUserId, { onDelete: "cascade" }),
  status: text("status").$type<"pending" | "sent" | "abandoned">().notNull().default("pending"),
  items: jsonb("items").$type<ReminderItem[]>().notNull(),
  recipient: text("recipient").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
});

// One row per reminder ever queued; the primary key blocks duplicates.
export const collegePrepReminderClaims = pgTable("college_prep_reminder_claims", {
  userId: text("user_id")
    .notNull()
    .references(() => collegePrepUsers.clerkUserId, { onDelete: "cascade" }),
  awardId: text("award_id").notNull(),
  deadline: text("deadline").notNull(),
  milestone: integer("milestone").notNull(),
  emailId: text("email_id")
    .notNull()
    .references(() => collegePrepReminderEmails.id, { onDelete: "cascade" }),
}, (table) => [
  primaryKey({ columns: [table.userId, table.awardId, table.deadline, table.milestone] }),
]);
