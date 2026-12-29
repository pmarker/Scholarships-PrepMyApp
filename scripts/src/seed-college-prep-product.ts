import { getUncachableStripeClient } from "./stripeClient";

const PRODUCT_NAME = "College Prep App Monthly";
const MONTHLY_AMOUNT = 1499;

async function seedSubscriptionPrice(): Promise<void> {
  const stripe = await getUncachableStripeClient();
  const matchingProducts = [];
  for await (const candidate of stripe.products.list({ active: true, limit: 100 })) {
    if (
      candidate.metadata.application === "college-prep-app"
      || candidate.name === PRODUCT_NAME
    ) {
      matchingProducts.push(candidate);
    }
  }
  if (matchingProducts.length > 1) {
    throw new Error(
      "Multiple active College Prep products are already labeled for this app. Resolve the duplicate before seeding.",
    );
  }

  const existingProduct = matchingProducts[0];
  const product = existingProduct
    ? existingProduct.name === PRODUCT_NAME
      && existingProduct.metadata.application === "college-prep-app"
      ? existingProduct
      : await stripe.products.update(existingProduct.id, {
          name: PRODUCT_NAME,
          description: "Monthly access to the College Prep App family scholarship workspace.",
          metadata: { ...existingProduct.metadata, application: "college-prep-app" },
        })
    : await stripe.products.create({
      name: PRODUCT_NAME,
      description: "Monthly access to the College Prep App family scholarship workspace.",
      metadata: { application: "college-prep-app" },
    }, { idempotencyKey: "college-prep-app-monthly-product-v1" });

  const matchingPrices = [];
  for await (const candidate of stripe.prices.list({ product: product.id, active: true, limit: 100 })) {
    if (
      candidate.currency === "usd"
      && candidate.unit_amount === MONTHLY_AMOUNT
      && candidate.recurring?.interval === "month"
      && candidate.recurring.interval_count === 1
    ) {
      matchingPrices.push(candidate);
    }
  }
  if (matchingPrices.length > 1) {
    throw new Error(
      "Multiple active $14.99 monthly prices already exist for this product. Resolve the duplicate before seeding.",
    );
  }
  const existingPrice = matchingPrices[0];
  const price = existingPrice
    ? existingPrice.metadata.application === "college-prep-app"
      ? existingPrice
      : await stripe.prices.update(existingPrice.id, {
          metadata: { ...existingPrice.metadata, application: "college-prep-app" },
        })
    : await stripe.prices.create({
    product: product.id,
    unit_amount: MONTHLY_AMOUNT,
    currency: "usd",
    recurring: { interval: "month" },
    metadata: { application: "college-prep-app" },
  }, { idempotencyKey: "college-prep-app-monthly-price-1499-v1" });

  console.log(`College Prep product ready: ${product.name}.`);
  console.log(`Exactly one active $14.99 USD monthly price is configured: ${price.id}.`);
}

seedSubscriptionPrice().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Stripe product setup failed.");
  process.exitCode = 1;
});
