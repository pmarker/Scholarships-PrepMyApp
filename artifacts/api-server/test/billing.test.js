process.env.REPLIT_DEV_DOMAIN = "example.test";
delete process.env.REPLIT_DOMAINS;
import assert from "node:assert/strict";
import { createServer } from "node:http";
import express from "express";
import { after, mock, test } from "node:test";

const stripeCalls = {
  checkout: [],
  portal: [],
  webhooks: [],
};
let accessActive = false;
let customerExists = true;
let rejectWebhook = false;
let pendingSession = null;

mock.module(new URL("../src/middlewares/requireAuth.ts", import.meta.url), {
  exports: {
    requireAuth: (request, _response, next) => {
      request.collegePrepUserId = "clerk-user-test";
      next();
    },
  },
});

mock.module(new URL("../src/lib/college-prep-access.ts", import.meta.url), {
  exports: {
    ensureCollegePrepUser: async () => {},
    getAccessStatus: async () => ({
      hasAccess: accessActive,
      reason: accessActive ? "subscription" : "payment_required",
    }),
    hasActiveSubscription: async () => accessActive,
    getStripeCustomerId: async () => customerExists ? "cus_test" : null,
    redeemTestAccessCode: async () => "invalid",
    saveStripeCustomerId: async () => {},
  },
});

mock.module(new URL("../src/lib/stripeClient.ts", import.meta.url), {
  exports: {
    getStripeSync: async () => ({
      syncSingleEntity: async (id) => { stripeCalls.webhooks.push(id); },
    }),
    getUncachableStripeClient: async () => ({
      prices: {
        list: () => ({
          async *[Symbol.asyncIterator]() {
            yield {
              id: "price_college_prep_test",
              active: true,
              unit_amount: 1499,
              currency: "usd",
              type: "recurring",
              recurring: { interval: "month", interval_count: 1 },
              product: {
                id: "prod_college_prep_test",
                name: "College Prep App Monthly",
                active: true,
                deleted: false,
                metadata: { application: "college-prep-app" },
              },
            };
          },
        }),
      },
      customers: {
        retrieve: async (id) => ({ id, deleted: false }),
        create: async () => ({ id: "cus_created" }),
      },
      checkout: {
        sessions: {
          list: async () => ({ data: pendingSession ? [pendingSession] : [] }),
          create: async (input, options) => {
            stripeCalls.checkout.push({ input, options });
            return { id: "cs_test", url: "https://checkout.stripe.com/c/test" };
          },
        },
      },
      billingPortal: {
        sessions: {
          create: async (input) => {
            stripeCalls.portal.push(input);
            return { url: "https://billing.stripe.com/p/session/test" };
          },
        },
      },
    }),
  },
});

mock.module(new URL("../src/lib/webhookHandlers.ts", import.meta.url), {
  exports: {
    WebhookHandlers: {
      processWebhook: async (payload, signature) => {
        if (rejectWebhook) throw new Error("Signature verification failed.");
        stripeCalls.webhooks.push({ payload: Buffer.from(payload), signature });
      },
    },
  },
});

const billingRouter = (await import("../src/routes/billing.ts")).default;
const stripeWebhookRouter = (await import("../src/routes/stripe-webhook.ts")).default;
const app = express();
app.use((request, _response, next) => {
  request.log = { warn() {} };
  next();
});
app.use("/api", stripeWebhookRouter);
app.use(express.json());
app.use("/api", billingRouter);
const server = createServer(app);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const endpoint = `http://127.0.0.1:${address.port}/api`;

after(() => new Promise((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));

function reset() {
  accessActive = false;
  customerExists = true;
  rejectWebhook = false;
  pendingSession = null;
  stripeCalls.checkout.splice(0);
  stripeCalls.portal.splice(0);
  stripeCalls.webhooks.splice(0);
}

test("checkout creates only the labeled $14.99 monthly subscription", async () => {
  reset();
  const response = await fetch(`${endpoint}/billing/checkout`, { method: "POST" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { url: "https://checkout.stripe.com/c/test" });
  assert.equal(stripeCalls.checkout.length, 1);
  const { input: checkout, options } = stripeCalls.checkout[0];
  assert.equal(checkout.mode, "subscription");
  assert.equal(checkout.line_items[0].price, "price_college_prep_test");
  assert.equal(checkout.line_items[0].quantity, 1);
  assert.equal(checkout.metadata.application, "college-prep-app");
  assert.equal(checkout.subscription_data.metadata.application, "college-prep-app");
  assert.equal(checkout.subscription_data.metadata.clerkUserId, "clerk-user-test");
  assert.match(options.idempotencyKey, /^college-prep-cus_test-price_college_prep_test-\d+$/);
});

test("billing status reflects subscription access and the portal is scoped to the saved customer", async () => {
  reset();
  let response = await fetch(`${endpoint}/billing/status`);
  assert.equal((await response.json()).hasAccess, false);

  accessActive = true;
  response = await fetch(`${endpoint}/billing/status`);
  assert.deepEqual(await response.json(), { hasAccess: true, reason: "subscription" });

  response = await fetch(`${endpoint}/billing/portal`, { method: "POST" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).url, "https://billing.stripe.com/p/session/test");
  assert.equal(stripeCalls.portal[0].customer, "cus_test");
  assert.match(stripeCalls.portal[0].return_url, /^https:\/\/[^/]+\/$/);

  // Stripe applies portal cancellations; a later status check must stop granting access
  // when the provider no longer reports an active subscription.
  accessActive = false;
  response = await fetch(`${endpoint}/billing/status`);
  assert.equal((await response.json()).hasAccess, false);
});

test("checkout refuses to create another subscription for an already active account", async () => {
  reset();
  accessActive = true;
  const response = await fetch(`${endpoint}/billing/checkout`, { method: "POST" });
  assert.equal(response.status, 409);
  assert.equal(stripeCalls.checkout.length, 0);
});

test("checkout reuses an open session for the same signed-in user", async () => {
  reset();
  pendingSession = {
    id: "cs_open",
    url: "https://checkout.stripe.com/c/open",
    client_reference_id: "clerk-user-test",
    metadata: { application: "college-prep-app" },
  };
  const response = await fetch(`${endpoint}/billing/checkout`, { method: "POST" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { url: "https://checkout.stripe.com/c/open" });
  assert.equal(stripeCalls.checkout.length, 0);
});

test("webhook route passes the raw body and signature to Stripe sync", async () => {
  reset();
  const body = JSON.stringify({ id: "evt_test", type: "customer.subscription.updated" });
  const response = await fetch(`${endpoint}/stripe/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=test" },
    body,
  });
  assert.equal(response.status, 200);
  assert.equal(stripeCalls.webhooks.length, 1);
  assert.equal(stripeCalls.webhooks[0].payload.toString("utf8"), body);
  assert.equal(stripeCalls.webhooks[0].signature, "t=1,v1=test");
});

test("webhook route rejects a missing signature", async () => {
  reset();
  const response = await fetch(`${endpoint}/stripe/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(response.status, 400);
  assert.equal(stripeCalls.webhooks.length, 0);
});

test("webhook route reports signature verification failures", async () => {
  reset();
  rejectWebhook = true;
  const response = await fetch(`${endpoint}/stripe/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": "invalid" },
    body: "{}",
  });
  assert.equal(response.status, 400);
  assert.equal(stripeCalls.webhooks.length, 0);
});
