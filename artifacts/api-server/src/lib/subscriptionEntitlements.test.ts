import assert from "node:assert/strict";
import { test } from "node:test";
import type Stripe from "stripe";
import { isCollegePrepSubscription } from "./subscriptionEntitlements";

const userId = "clerk-user-test";
const subscription = (overrides: Record<string, unknown> = {}) => ({
  status: "active",
  metadata: { application: "college-prep-app", clerkUserId: userId },
  cancel_at_period_end: false,
  items: {
    data: [{
      price: {
        active: true,
        type: "recurring",
        unit_amount: 1499,
        currency: "usd",
        recurring: { interval: "month", interval_count: 1 },
        product: {
          active: true,
          deleted: false,
          name: "College Prep App Monthly",
          metadata: { application: "college-prep-app" },
        },
      },
    }],
  },
  ...overrides,
}) as unknown as Stripe.Subscription;

test("only an active College Prep monthly subscription grants paid access", () => {
  assert.equal(isCollegePrepSubscription(subscription(), userId), true);
  assert.equal(
    isCollegePrepSubscription(subscription({ status: "canceled" }), userId),
    false,
  );
});

test("a scheduled end-of-period cancellation remains active until Stripe ends it", () => {
  assert.equal(
    isCollegePrepSubscription(subscription({ cancel_at_period_end: true }), userId),
    true,
  );
});

test("a Sorcery subscription or another user's subscription grants no College Prep access", () => {
  assert.equal(
    isCollegePrepSubscription(
      subscription({ metadata: { application: "sorcery-tcg-app", clerkUserId: userId } }),
      userId,
    ),
    false,
  );
  assert.equal(
    isCollegePrepSubscription(subscription(), "another-clerk-user"),
    false,
  );
});

test("a wrong price, interval, or product label grants no College Prep access", () => {
  const wrongPrice = subscription();
  wrongPrice.items.data[0]!.price.unit_amount = 500;
  assert.equal(isCollegePrepSubscription(wrongPrice, userId), false);

  const wrongLabel = subscription();
  const price = wrongLabel.items.data[0]!.price;
  if (
    typeof price !== "string"
    && typeof price.product !== "string"
    && "name" in price.product
  ) {
    price.product.name = "Other Monthly Plan";
  }
  assert.equal(isCollegePrepSubscription(wrongLabel, userId), false);
});
