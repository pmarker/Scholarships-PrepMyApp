import { createHmac, timingSafeEqual } from "node:crypto";

export function fingerprintTestingCode(
  code: string,
  configuredCode: string | undefined,
  pepper: string | undefined,
  enabled: string | undefined,
): string | null {
  if (!configuredCode || !pepper || enabled === "false") return null;
  return createHmac("sha256", pepper).update(code).digest("hex");
}

export function isCurrentTestingGrant(
  grantFingerprint: string | undefined,
  activeFingerprint: string | null,
): boolean {
  if (!grantFingerprint || !activeFingerprint) return false;
  const grantBytes = Buffer.from(grantFingerprint);
  const activeBytes = Buffer.from(activeFingerprint);
  return grantBytes.length === activeBytes.length && timingSafeEqual(grantBytes, activeBytes);
}

export function hasActiveSubscriptionStatus(statuses: readonly string[]): boolean {
  return statuses.some((status) => status === "active");
}

export function getScheduledAccessEndDate(
  subscriptions: readonly {
    status: string;
    cancel_at_period_end: boolean;
    cancel_at: number | null;
    current_period_end: number | null;
  }[],
): Date | null {
  const activeSubscriptions = subscriptions.filter((subscription) => subscription.status === "active");
  if (
    activeSubscriptions.length === 0
    || activeSubscriptions.some((subscription) => !subscription.cancel_at_period_end && subscription.cancel_at == null)
  ) {
    return null;
  }

  const endTimestamps = activeSubscriptions.map(
    (subscription) => subscription.cancel_at ?? subscription.current_period_end,
  );
  if (endTimestamps.some((timestamp) => timestamp == null)) return null;
  return new Date(Math.max(...endTimestamps.filter((timestamp): timestamp is number => timestamp !== null)) * 1000);
}
