import { and, eq, sql } from "drizzle-orm";
import {
  collegePrepCodeAttempts,
  collegePrepTestAccessGrants,
  collegePrepUsers,
  db,
} from "@workspace/db";
import { getUncachableStripeClient } from "./stripeClient";
import { isMissingStripeResource } from "./stripeResources";

import {
  fingerprintTestingCode,
  getScheduledAccessEndDate,
  hasActiveSubscriptionStatus,
  isCurrentTestingGrant,
} from "./billing-policy";

const FREE_CODE_WINDOW_MS = 15 * 60 * 1000;
const MAX_FREE_CODE_ATTEMPTS = 5;

function currentCodeFingerprint(code: string): string | null {
  return fingerprintTestingCode(
    code,
    process.env.COLLEGE_PREP_FREE_ACCESS_CODE,
    process.env.CLERK_SECRET_KEY,
    process.env.COLLEGE_PREP_FREE_ACCESS_ENABLED,
  );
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

  return isCurrentTestingGrant(grant?.codeFingerprint, activeFingerprint);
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
  if (!submittedFingerprint || !isCurrentTestingGrant(activeFingerprint, submittedFingerprint)) {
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

async function getActiveSubscriptionStatus(clerkUserId: string): Promise<{
  hasAccess: boolean;
  accessEndsAt: Date | null;
}> {
  const customerId = await getStripeCustomerId(clerkUserId);
  if (!customerId) return { hasAccess: false, accessEndsAt: null };

  const stripe = await getUncachableStripeClient();
  try {
    const subscriptions = await stripe.subscriptions.list({
      customer: customerId,
      status: "active",
      limit: 100,
    });
    const accessSubscriptions = subscriptions.data.map((subscription) => ({
      status: subscription.status,
      cancel_at_period_end: subscription.cancel_at_period_end,
      cancel_at: subscription.cancel_at,
      current_period_end: subscription.items.data.length
        ? Math.max(...subscription.items.data.map((item) => item.current_period_end))
        : null,
    }));
    return {
      hasAccess: hasActiveSubscriptionStatus(subscriptions.data.map((subscription) => subscription.status)),
      accessEndsAt: getScheduledAccessEndDate(accessSubscriptions),
    };
  } catch (error) {
    // A customer saved from another Stripe account or mode has no subscription here.
    if (isMissingStripeResource(error)) return { hasAccess: false, accessEndsAt: null };
    throw error;
  }
}

export async function getAccessStatus(clerkUserId: string): Promise<{
  hasAccess: boolean;
  reason: "test_access" | "subscription" | "payment_required";
  accessEndsAt: Date | null;
}> {
  if (await hasCurrentTestAccess(clerkUserId)) {
    return { hasAccess: true, reason: "test_access", accessEndsAt: null };
  }
  const subscriptionStatus = await getActiveSubscriptionStatus(clerkUserId);
  if (subscriptionStatus.hasAccess) {
    return { hasAccess: true, reason: "subscription", accessEndsAt: subscriptionStatus.accessEndsAt };
  }
  return { hasAccess: false, reason: "payment_required", accessEndsAt: null };
}

export async function requirePaidAccess(clerkUserId: string): Promise<boolean> {
  const testGrant = await hasCurrentTestAccess(clerkUserId);
  if (testGrant) return true;

  // Keep the workspace access check aligned with the billing-status check.
  return (await getActiveSubscriptionStatus(clerkUserId)).hasAccess;
}
