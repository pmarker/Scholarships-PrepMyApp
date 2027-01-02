import {
  createBillingPortalSession,
  createCheckoutSession,
  deleteWorkspace,
  getBillingStatus,
  getReminderPreferences,
  getStarterCatalog,
  getWorkspace,
  redeemTestingCode,
  saveReminderPreferences,
  saveWorkspace,
  setBaseUrl,
} from "@workspace/api-client-react";
import { SaveReminderPreferencesBody, SaveWorkspaceBody } from "@workspace/api-zod";

const artifactBasePath = import.meta.env?.BASE_URL?.replace(/\/$/, "") ?? "";
setBaseUrl(artifactBasePath || null);

type RequestOptions = { credentials: "same-origin" };
type SaveWorkspaceInput = ReturnType<typeof SaveWorkspaceBody.parse>;
export type ReminderPreferences = ReturnType<typeof SaveReminderPreferencesBody.parse>;

export interface AccountApiClient {
  getBillingStatus(options: RequestOptions): Promise<unknown>;
  createCheckoutSession(options: RequestOptions): Promise<unknown>;
  redeemTestingCode(body: { code: string }, options: RequestOptions): Promise<unknown>;
  createBillingPortalSession(options: RequestOptions): Promise<unknown>;
  getWorkspace(options: RequestOptions): Promise<unknown>;
  saveWorkspace(body: SaveWorkspaceInput, options: RequestOptions): Promise<unknown>;
  deleteWorkspace(options: RequestOptions): Promise<unknown>;
  getStarterCatalog(options: RequestOptions): Promise<unknown>;
  getReminderPreferences(options: RequestOptions): Promise<unknown>;
  saveReminderPreferences(body: ReminderPreferences, options: RequestOptions): Promise<unknown>;
}

export class AccountApiError extends Error {
  constructor(public readonly status: number, public readonly code: string) {
    super(code);
    this.name = "AccountApiError";
  }
}

function parseBody(options: RequestInit): Record<string, unknown> {
  if (typeof options.body !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(options.body);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    throw new AccountApiError(400, "invalid_request");
  }
}

function convertError(cause: unknown): AccountApiError {
  if (cause && typeof cause === "object") {
    const error = cause as {
      status?: unknown;
      data?: unknown;
    };
    const data = error.data && typeof error.data === "object"
      ? error.data as { error?: unknown }
      : {};
    if (typeof error.status !== "number" && typeof data.error !== "string") {
      return new AccountApiError(0, "network_error");
    }
    return new AccountApiError(
      typeof error.status === "number" ? error.status : 0,
      typeof data.error === "string" ? data.error : "request_failed",
    );
  }
  return new AccountApiError(0, "network_error");
}

export async function accountApi<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  return generatedAccountApi<T>(path, options);
}

export function createAccountApi(client: AccountApiClient) {
  return async function accountApiWithClient<T>(
    path: string,
    options: RequestInit = {},
  ): Promise<T> {
    const method = (options.method ?? "GET").toUpperCase();
    const requestOptions: RequestOptions = { credentials: "same-origin" };
    const body = parseBody(options);

    try {
      let result: unknown;
      if (path === "/billing/status" && method === "GET") {
        result = await client.getBillingStatus(requestOptions);
      } else if (path === "/billing/checkout" && method === "POST") {
        result = await client.createCheckoutSession(requestOptions);
      } else if (path === "/billing/redeem-code" && method === "POST") {
        result = await client.redeemTestingCode(
          { code: String(body.code ?? "") },
          requestOptions,
        );
      } else if (path === "/billing/portal" && method === "POST") {
        result = await client.createBillingPortalSession(requestOptions);
      } else if (path === "/workspace" && method === "GET") {
        result = await client.getWorkspace(requestOptions);
      } else if (path === "/workspace" && method === "PUT") {
        let validatedBody: SaveWorkspaceInput;
        try {
          validatedBody = SaveWorkspaceBody.parse(body);
        } catch {
          throw new AccountApiError(400, "invalid_request");
        }
        result = await client.saveWorkspace(validatedBody, requestOptions);
      } else if (path === "/workspace" && method === "DELETE") {
        result = await client.deleteWorkspace(requestOptions);
      } else if (path === "/catalog/starter" && method === "GET") {
        result = await client.getStarterCatalog(requestOptions);
      } else if (path === "/reminders/preferences" && method === "GET") {
        result = await client.getReminderPreferences(requestOptions);
      } else if (path === "/reminders/preferences" && method === "PUT") {
        const parsed = SaveReminderPreferencesBody.safeParse(body);
        if (!parsed.success) throw new AccountApiError(400, "invalid_request");
        result = await client.saveReminderPreferences(parsed.data, requestOptions);
      } else {
        throw new AccountApiError(404, "unknown_api_operation");
      }
      return result as T;
    } catch (cause) {
      if (cause instanceof AccountApiError) throw cause;
      throw convertError(cause);
    }
  };
}

const generatedAccountApi = createAccountApi({
  getBillingStatus,
  createCheckoutSession,
  redeemTestingCode,
  createBillingPortalSession,
  getWorkspace,
  saveWorkspace,
  deleteWorkspace,
  getStarterCatalog,
  getReminderPreferences,
  saveReminderPreferences,
});

export async function fetchStarterCatalog(): Promise<string> {
  const result = await accountApi<{ csv: string }>("/catalog/starter");
  return result.csv;
}
