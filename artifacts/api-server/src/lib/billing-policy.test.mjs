import assert from "node:assert/strict";
import test from "node:test";
import {
  fingerprintTestingCode,
  getScheduledAccessEndDate,
  hasActiveSubscriptionStatus,
  isCurrentTestingGrant,
} from "./billing-policy.ts";

const pepper = "test-only-pepper";

test("only an active Stripe subscription grants paid access", () => {
  assert.equal(hasActiveSubscriptionStatus(["canceled", "incomplete", "past_due"]), false);
  assert.equal(hasActiveSubscriptionStatus(["trialing"]), false);
  assert.equal(hasActiveSubscriptionStatus(["active"]), true);
});

test("scheduled cancellation reports its effective end while the subscription is active", () => {
  const endDate = getScheduledAccessEndDate([{
    status: "active",
    cancel_at_period_end: true,
    cancel_at: null,
    current_period_end: 1_800_000_000,
  }]);

  assert.equal(endDate?.toISOString(), new Date(1_800_000_000 * 1000).toISOString());
});

test("cancellation end is hidden when access remains active or the subscription ended", () => {
  assert.equal(getScheduledAccessEndDate([{
    status: "active",
    cancel_at_period_end: false,
    cancel_at: null,
    current_period_end: 1_800_000_000,
  }]), null);
  assert.equal(getScheduledAccessEndDate([{
    status: "canceled",
    cancel_at_period_end: true,
    cancel_at: null,
    current_period_end: 1_800_000_000,
  }]), null);
});

test("rotating the configured testing code invalidates an existing grant", () => {
  const originalGrant = fingerprintTestingCode("first-code", "first-code", pepper, "true");
  const rotatedCode = fingerprintTestingCode("second-code", "second-code", pepper, "true");

  assert.ok(originalGrant);
  assert.ok(rotatedCode);
  assert.equal(isCurrentTestingGrant(originalGrant, originalGrant), true);
  assert.equal(isCurrentTestingGrant(originalGrant, rotatedCode), false);
});

test("FreeCollege matches the configured code for a current free-access grant", () => {
  const activeFingerprint = fingerprintTestingCode("FreeCollege", "FreeCollege", pepper, "true");
  const submittedFingerprint = fingerprintTestingCode("FreeCollege", "FreeCollege", pepper, "true");
  const wrongCodeFingerprint = fingerprintTestingCode("freecollege", "FreeCollege", pepper, "true");

  assert.ok(activeFingerprint);
  assert.equal(isCurrentTestingGrant(submittedFingerprint, activeFingerprint), true);
  assert.equal(isCurrentTestingGrant(wrongCodeFingerprint, activeFingerprint), false);
});

test("testing access fails closed when disabled or unconfigured", () => {
  assert.equal(fingerprintTestingCode("a-code", undefined, pepper, "true"), null);
  assert.equal(fingerprintTestingCode("a-code", "a-code", pepper, "false"), null);
  assert.equal(isCurrentTestingGrant("some-old-fingerprint", null), false);
});
