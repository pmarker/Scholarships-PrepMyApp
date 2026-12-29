import { createHash } from "node:crypto";
import { Router } from "express";
import {
  CreateBillingPortalSessionResponse,
  CreateCheckoutSessionResponse,
  GetBillingStatusResponse,
  RedeemTestingCodeBody,
  RedeemTestingCodeResponse,
} from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth";
import {
  ensureCollegePrepUser,
  getAccessStatus,
  getStripeCustomerId,
  hasActiveSubscription,
  redeemTestAccessCode,
  saveStripeCustomerId,
} from "../lib/college-prep-access";
import { getUncachableStripeClient } from "../lib/stripeClient";
import { findMonthlyPriceId, isMissingStripeResource } from "../lib/stripeResources";
import { apiError } from "../lib/responses";

const router = Router();

function appOrigin(requestOrigin?: string): string {
  const allowedDomains = new Set([
    ...(process.env.REPLIT_DOMAINS?.split(",") ?? []),
    process.env.REPLIT_DEV_DOMAIN ?? "",
  ].map((domain) => domain.trim().toLowerCase()).filter(Boolean));

  if (requestOrigin) {
    try {
      const parsed = new URL(requestOrigin);
      if (parsed.protocol === "https:" && allowedDomains.has(parsed.host.toLowerCase())) {
        return parsed.origin;
      }
    } catch {
      // Fall back to the known Replit domain; never redirect to an arbitrary Origin.
    }
  }

  const domain = process.env.REPLIT_DOMAINS?.split(",")[0]?.trim()
    || process.env.REPLIT_DEV_DOMAIN?.trim();
  if (!domain || !/^[a-z0-9.-]+(?::\d+)?$/i.test(domain)) {
    throw new Error("The app's public domain is not configured.");
  }
  return `https://${domain}`;
}

async function getOrCreateStripeCustomer(clerkUserId: string): Promise<string> {
  const existing = await getStripeCustomerId(clerkUserId);
  const stripe = await getUncachableStripeClient();
  if (existing) {
    try {
      const saved = await stripe.customers.retrieve(existing);
      if (!saved.deleted) return existing;
    } catch (error) {
      if (!isMissingStripeResource(error)) throw error;
    }
  }

  const customer = await stripe.customers.create(
    { metadata: { clerkUserId, application: "college-prep-app" } },
    { idempotencyKey: `college-prep-customer-${createHash("sha256").update(`${clerkUserId}:${existing ?? ""}`).digest("hex")}` },
  );
  await saveStripeCustomerId(clerkUserId, customer.id);
  return customer.id;
}

router.get("/billing/status", requireAuth, async (req, res): Promise<void> => {
  const userId = req.collegePrepUserId!;
  try {
    await ensureCollegePrepUser(userId);
    res.json(GetBillingStatusResponse.parse(await getAccessStatus(userId)));
  } catch {
    req.log.warn("Subscription access could not be confirmed.");
    res.status(503).json(apiError("billing_status_unavailable"));
  }
});

router.post("/billing/redeem-code", requireAuth, async (req, res): Promise<void> => {
  const userId = req.collegePrepUserId!;
  const parsed = RedeemTestingCodeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(apiError("enter_a_code"));
    return;
  }
  if (!parsed.data.code.trim()) {
    res.status(400).json(apiError("enter_a_code"));
    return;
  }

  try {
    await ensureCollegePrepUser(userId);
    const result = await redeemTestAccessCode(userId, parsed.data.code.trim());
    if (result === "granted") {
      res.json(RedeemTestingCodeResponse.parse({ granted: true }));
    } else if (result === "rate_limited") {
      res.status(429).json(apiError("too_many_attempts"));
    } else if (result === "not_configured") {
      res.status(503).json(apiError("testing_access_unavailable"));
    } else {
      res.status(400).json(apiError("invalid_code"));
    }
  } catch {
    req.log.warn("Testing access could not be granted.");
    res.status(503).json(apiError("testing_access_unavailable"));
  }
});

router.post("/billing/checkout", requireAuth, async (req, res): Promise<void> => {
  try {
    const userId = req.collegePrepUserId!;
    await ensureCollegePrepUser(userId);
    if (await hasActiveSubscription(userId)) {
      res.status(409).json(apiError("subscription_already_active"));
      return;
    }

    const stripe = await getUncachableStripeClient();
    const priceId = await findMonthlyPriceId(stripe);
    if (!priceId) {
      res.status(503).json(apiError("checkout_not_configured"));
      return;
    }
    const customerId = await getOrCreateStripeCustomer(userId);
    const origin = appOrigin(req.get("origin"));
    const openSessions = await stripe.checkout.sessions.list({
      customer: customerId,
      status: "open",
      limit: 100,
    });
    const pendingSession = openSessions.data.find((session) =>
      session.client_reference_id === userId
      && session.metadata?.application === "college-prep-app"
      && session.url,
    );
    if (pendingSession?.url) {
      res.json(CreateCheckoutSessionResponse.parse({ url: pendingSession.url }));
      return;
    }
    const session = await stripe.checkout.sessions.create(
      {
        customer: customerId,
        mode: "subscription",
        line_items: [{ price: priceId, quantity: 1 }],
        success_url: `${origin}/?checkout=success`,
        cancel_url: `${origin}/?checkout=cancel`,
        client_reference_id: userId,
        metadata: { clerkUserId: userId, application: "college-prep-app" },
        subscription_data: { metadata: { clerkUserId: userId, application: "college-prep-app" } },
      },
      {
        idempotencyKey: `college-prep-${customerId}-${priceId}-${Math.floor(Date.now() / 300_000)}`,
      },
    );
    res.json(CreateCheckoutSessionResponse.parse({ url: session.url }));
  } catch {
    req.log.warn("Checkout session could not be created.");
    res.status(503).json(apiError("checkout_unavailable"));
  }
});

router.post("/billing/portal", requireAuth, async (req, res): Promise<void> => {
  try {
    const customerId = await getStripeCustomerId(req.collegePrepUserId!);
    if (!customerId) {
      res.status(409).json(apiError("billing_customer_not_found"));
      return;
    }

    const stripe = await getUncachableStripeClient();
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${appOrigin(req.get("origin"))}/`,
    });
    res.json(CreateBillingPortalSessionResponse.parse({ url: session.url }));
  } catch {
    req.log.warn("Billing portal session could not be created.");
    res.status(503).json(apiError("billing_portal_unavailable"));
  }
});

export default router;
