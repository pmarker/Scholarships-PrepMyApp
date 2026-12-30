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
