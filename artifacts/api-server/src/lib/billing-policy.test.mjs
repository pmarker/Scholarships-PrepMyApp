import assert from "node:assert/strict";
import test from "node:test";
import {
  fingerprintTestingCode,
  hasActiveSubscriptionStatus,
  isCurrentTestingGrant,
} from "./billing-policy.ts";

const pepper = "test-only-pepper";

test("only an active Stripe subscription grants paid access", () => {
  assert.equal(hasActiveSubscriptionStatus(["canceled", "incomplete", "past_due"]), false);
  assert.equal(hasActiveSubscriptionStatus(["trialing"]), false);
  assert.equal(hasActiveSubscriptionStatus(["active"]), true);
});

test("rotating the configured testing code invalidates an existing grant", () => {
  const originalGrant = fingerprintTestingCode("first-code", "first-code", pepper, "true");
  const rotatedCode = fingerprintTestingCode("second-code", "second-code", pepper, "true");

  assert.ok(originalGrant);
  assert.ok(rotatedCode);
  assert.equal(isCurrentTestingGrant(originalGrant, originalGrant), true);
  assert.equal(isCurrentTestingGrant(originalGrant, rotatedCode), false);
});

test("testing access fails closed when disabled or unconfigured", () => {
  assert.equal(fingerprintTestingCode("a-code", undefined, pepper, "true"), null);
  assert.equal(fingerprintTestingCode("a-code", "a-code", pepper, "false"), null);
  assert.equal(isCurrentTestingGrant("some-old-fingerprint", null), false);
});
