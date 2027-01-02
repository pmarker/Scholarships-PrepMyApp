import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AccountApiError,
  createAccountApi,
  type AccountApiClient,
} from "./account-api";

function createMockClient() {
  const calls: Array<{ operation: string; args: unknown[] }> = [];
  const operations = [
    "getBillingStatus",
    "createCheckoutSession",
    "redeemTestingCode",
    "createBillingPortalSession",
    "getWorkspace",
    "saveWorkspace",
    "deleteWorkspace",
    "getStarterCatalog",
    "getReminderPreferences",
    "saveReminderPreferences",
  ] as const;
  const client = Object.fromEntries(
    operations.map(operation => [
      operation,
      (...args: unknown[]) => {
        calls.push({ operation, args });
        return Promise.resolve({ operation });
      },
    ]),
  ) as unknown as AccountApiClient;

  return { client, calls };
}

const validWorkspace = {
  workspace: {
    children: [],
    awards: [],
    tasks: [],
    materials: [],
  },
};

test("account API routes every supported path and method to its client operation", async () => {
  const routes = [
    { path: "/billing/status", method: "GET", operation: "getBillingStatus" },
    { path: "/billing/checkout", method: "POST", operation: "createCheckoutSession" },
    { path: "/billing/redeem-code", method: "POST", operation: "redeemTestingCode" },
    { path: "/billing/portal", method: "POST", operation: "createBillingPortalSession" },
    { path: "/workspace", method: "GET", operation: "getWorkspace" },
    { path: "/workspace", method: "PUT", operation: "saveWorkspace", body: validWorkspace },
    { path: "/workspace", method: "DELETE", operation: "deleteWorkspace" },
    { path: "/catalog/starter", method: "GET", operation: "getStarterCatalog" },
    { path: "/reminders/preferences", method: "GET", operation: "getReminderPreferences" },
    { path: "/reminders/preferences", method: "PUT", operation: "saveReminderPreferences", body: { enabled: true, cadence: "one_week", timeZone: "America/Chicago" } },
  ];
  const { client, calls } = createMockClient();
  const api = createAccountApi(client);

  for (const route of routes) {
    const result = await api<{ operation: string }>(route.path, {
      method: route.method,
      ...(route.body ? { body: JSON.stringify(route.body) } : {}),
    });
    assert.deepEqual(result, { operation: route.operation });
  }

  assert.deepEqual(calls.map(({ operation }) => operation), routes.map(({ operation }) => operation));
  assert.ok(calls.every(({ args }) => args.at(-1) && (
    args.at(-1) as { credentials?: string }
  ).credentials === "same-origin"));
  assert.deepEqual(calls[2].args[0], { code: "" });
  assert.deepEqual(calls[5].args[0], validWorkspace);
});

test("account API normalizes redeemed code input to a string", async () => {
  const { client, calls } = createMockClient();
  const api = createAccountApi(client);

  await api("/billing/redeem-code", {
    method: "POST",
    body: JSON.stringify({ code: 123 }),
  });

  assert.deepEqual(calls[0].args[0], { code: "123" });
});

test("account API rejects malformed JSON and invalid workspace schemas before calling the client", async () => {
  const { client, calls } = createMockClient();
  const api = createAccountApi(client);

  await assert.rejects(
    api("/workspace", { method: "PUT", body: "{" }),
    (error: unknown) => error instanceof AccountApiError
      && error.status === 400
      && error.code === "invalid_request",
  );
  await assert.rejects(
    api("/workspace", { method: "PUT", body: JSON.stringify({ workspace: {} }) }),
    (error: unknown) => error instanceof AccountApiError
      && error.status === 400
      && error.code === "invalid_request",
  );
  assert.equal(calls.length, 0);
});

test("account API rejects unsupported paths and path-method combinations", async () => {
  const { client, calls } = createMockClient();
  const api = createAccountApi(client);

  for (const [path, method] of [
    ["/missing", "GET"],
    ["/workspace", "PATCH"],
    ["/billing/status", "POST"],
  ]) {
    await assert.rejects(
      api(path, { method }),
      (error: unknown) => error instanceof AccountApiError
        && error.status === 404
        && error.code === "unknown_api_operation",
    );
  }
  assert.equal(calls.length, 0);
});

test("account API preserves structured server status and error codes", async () => {
  const { client } = createMockClient();
  client.getBillingStatus = async () => {
    throw { status: 402, data: { error: "subscription_required" } };
  };
  const api = createAccountApi(client);

  await assert.rejects(
    api("/billing/status"),
    (error: unknown) => error instanceof AccountApiError
      && error.status === 402
      && error.code === "subscription_required",
  );
});

test("account API normalizes network failures", async () => {
  const { client } = createMockClient();
  client.getBillingStatus = async () => {
    throw new TypeError("fetch failed");
  };
  const api = createAccountApi(client);

  await assert.rejects(
    api("/billing/status"),
    (error: unknown) => error instanceof AccountApiError
      && error.status === 0
      && error.code === "network_error",
  );
});
