import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  collegePrepCodeAttempts,
  collegePrepTestAccessGrants,
  collegePrepUsers,
  db,
} from "@workspace/db";
import { getUncachableStripeClient } from "./stripeClient";
import { isMissingStripeResource } from "./stripeResources";
import { isCollegePrepSubscription } from "./subscriptionEntitlements";

const FREE_CODE_WINDOW_MS = 15 * 60 * 1000;
const MAX_FREE_CODE_ATTEMPTS = 5;

function currentCodeFingerprint(code: string): string | null {
  const accessCode = process.env.COLLEGE_PREP_FREE_ACCESS_CODE;
  const pepper = process.env.CLERK_SECRET_KEY;
  if (!accessCode || !pepper || process.env.COLLEGE_PREP_FREE_ACCESS_ENABLED === "false") return null;
  return createHmac("sha256", pepper).update(code).digest("hex");
}

function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

export async function ensureCollegePrepUser(clerkUserId: string): Promise<void> {
  await db.insert(collegePrepUsers)
    .values({ clerkUserId })
    .onConflictDoNothing({ target: collegePrepUsers.clerkUserId });
}

export async function getStripeCustomerId(clerkUserId: string): Promise<string | null> {
  const [user] = await db.select({ stripeCustomerId: collegePrepUsers.stripeCustomerId })
    .from(collegePrepUsers)
    .where(eq(collegePrepUsers.clerkUserId, clerkUserId))
    .limit(1);
  return user?.stripeCustomerId ?? null;
}

export async function saveStripeCustomerId(clerkUserId: string, stripeCustomerId: string): Promise<void> {
  await db.insert(collegePrepUsers)
    .values({ clerkUserId, stripeCustomerId })
    .onConflictDoUpdate({
      target: collegePrepUsers.clerkUserId,
      set: { stripeCustomerId, updatedAt: new Date() },
    });
}

export async function hasCurrentTestAccess(clerkUserId: string): Promise<boolean> {
  const activeFingerprint = currentCodeFingerprint(
    process.env.COLLEGE_PREP_FREE_ACCESS_CODE ?? "",
  );
  if (!activeFingerprint) return false;

  const [grant] = await db.select({ codeFingerprint: collegePrepTestAccessGrants.codeFingerprint })
    .from(collegePrepTestAccessGrants)
    .where(eq(collegePrepTestAccessGrants.userId, clerkUserId))
    .limit(1);

  return Boolean(grant && safeEqual(grant.codeFingerprint, activeFingerprint));
}

export async function redeemTestAccessCode(clerkUserId: string, submittedCode: string): Promise<
  "granted" | "invalid" | "rate_limited" | "not_configured"
> {
  const activeFingerprint = currentCodeFingerprint(
    process.env.COLLEGE_PREP_FREE_ACCESS_CODE ?? "",
  );
  if (!activeFingerprint) return "not_configured";

  const now = new Date();
  const resetBefore = new Date(now.getTime() - FREE_CODE_WINDOW_MS);
  const [attempt] = await db.insert(collegePrepCodeAttempts)
    .values({ userId: clerkUserId, attemptCount: 1, windowStartedAt: now })
    .onConflictDoUpdate({
      target: collegePrepCodeAttempts.userId,
      set: {
        attemptCount: sql`CASE WHEN ${collegePrepCodeAttempts.windowStartedAt} < ${resetBefore}
          THEN 1 ELSE ${collegePrepCodeAttempts.attemptCount} + 1 END`,
        windowStartedAt: sql`CASE WHEN ${collegePrepCodeAttempts.windowStartedAt} < ${resetBefore}
          THEN ${now} ELSE ${collegePrepCodeAttempts.windowStartedAt} END`,
      },
    })
    .returning({ attemptCount: collegePrepCodeAttempts.attemptCount });

  if ((attempt?.attemptCount ?? MAX_FREE_CODE_ATTEMPTS + 1) > MAX_FREE_CODE_ATTEMPTS) {
    return "rate_limited";
  }

  const submittedFingerprint = currentCodeFingerprint(submittedCode);
  if (!submittedFingerprint || !safeEqual(activeFingerprint, submittedFingerprint)) {
    return "invalid";
  }

  await db.insert(collegePrepTestAccessGrants)
    .values({ userId: clerkUserId, codeFingerprint: activeFingerprint })
    .onConflictDoUpdate({
      target: collegePrepTestAccessGrants.userId,
      set: { codeFingerprint: activeFingerprint, grantedAt: new Date() },
    });
  await db.delete(collegePrepCodeAttempts)
    .where(eq(collegePrepCodeAttempts.userId, clerkUserId));

  return "granted";
}

export async function hasActiveSubscription(clerkUserId: string): Promise<boolean> {
  const customerId = await getStripeCustomerId(clerkUserId);
  if (!customerId) return false;

  const stripe = await getUncachableStripeClient();
  try {
    const subscriptions = stripe.subscriptions.list({
      customer: customerId,
      status: "active",
      limit: 100,
      expand: ["data.items.data.price.product"],
    });
    for await (const subscription of subscriptions) {
      if (isCollegePrepSubscription(subscription, clerkUserId)) return true;
    }
    return false;
  } catch (error) {
    // A customer saved from another Stripe account or mode has no subscription here.
    if (isMissingStripeResource(error)) return false;
    throw error;
  }
}

export async function getAccessStatus(clerkUserId: string): Promise<{
  hasAccess: boolean;
  reason: "test_access" | "subscription" | "payment_required";
}> {
  if (await hasCurrentTestAccess(clerkUserId)) {
    return { hasAccess: true, reason: "test_access" };
  }
  if (await hasActiveSubscription(clerkUserId)) {
    return { hasAccess: true, reason: "subscription" };
  }
  return { hasAccess: false, reason: "payment_required" };
}

export async function requirePaidAccess(clerkUserId: string): Promise<boolean> {
  const testGrant = await hasCurrentTestAccess(clerkUserId);
  if (testGrant) return true;

  return hasActiveSubscription(clerkUserId);
}
