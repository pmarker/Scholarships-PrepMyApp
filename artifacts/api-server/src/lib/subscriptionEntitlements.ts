import type Stripe from "stripe";

const APPLICATION = "college-prep-app";
const PRODUCT_NAME = "College Prep App Monthly";
const MONTHLY_AMOUNT = 1499;

export function isCollegePrepSubscription(
  subscription: Stripe.Subscription,
  clerkUserId: string,
): boolean {
  if (
    subscription.status !== "active"
    || subscription.metadata.application !== APPLICATION
    || subscription.metadata.clerkUserId !== clerkUserId
  ) {
    return false;
  }

  return subscription.items.data.some((item) => {
    const price = item.price;
    if (typeof price === "string") return false;
    const product = price.product;
    return price.active
      && price.type === "recurring"
      && price.unit_amount === MONTHLY_AMOUNT
      && price.currency === "usd"
      && price.recurring?.interval === "month"
      && price.recurring.interval_count === 1
      && typeof product !== "string"
      && !product.deleted
      && product.active
      && product.name === PRODUCT_NAME
      && product.metadata.application === APPLICATION;
  });
}
