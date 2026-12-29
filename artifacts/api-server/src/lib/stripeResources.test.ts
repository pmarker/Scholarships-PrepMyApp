import assert from "node:assert/strict";
import { test } from "node:test";
import type Stripe from "stripe";
import { findMonthlyPriceId } from "./stripeResources";

const product = {
  id: "prod_college_prep",
  name: "College Prep App Monthly",
  active: true,
  metadata: { application: "college-prep-app" },
  deleted: false,
};

function monthlyPrice(overrides: Record<string, unknown> = {}) {
  return {
    id: "price_college_prep",
    active: true,
    unit_amount: 1499,
    currency: "usd",
    type: "recurring",
    recurring: { interval: "month", interval_count: 1 },
    product,
    ...overrides,
  } as unknown as Stripe.Price;
}

function stripeWithPrices(prices: Stripe.Price[]): Stripe {
  return {
    prices: {
      list: () => ({
        async *[Symbol.asyncIterator]() {
          yield* prices;
        },
      }),
    },
  } as unknown as Stripe;
}

test("monthly price lookup returns the unique active College Prep $14.99 plan", async () => {
  assert.equal(await findMonthlyPriceId(stripeWithPrices([monthlyPrice()])), "price_college_prep");
});

test("monthly price lookup ignores other products and amounts", async () => {
  const otherProduct = monthlyPrice({
    id: "price_other_product",
    product: { ...product, metadata: { application: "sorcery-tcg-app" } },
  });
  const otherAmount = monthlyPrice({ id: "price_wrong_amount", unit_amount: 500 });
  assert.equal(await findMonthlyPriceId(stripeWithPrices([otherProduct, otherAmount])), null);
});

test("monthly price lookup fails closed if matching active prices are duplicated", async () => {
  assert.equal(
    await findMonthlyPriceId(stripeWithPrices([
      monthlyPrice(),
      monthlyPrice({ id: "price_duplicate" }),
    ])),
    null,
  );
});

test("monthly price lookup ignores an inactive matching price", async () => {
  assert.equal(
    await findMonthlyPriceId(stripeWithPrices([monthlyPrice({ active: false })])),
    null,
  );
});
