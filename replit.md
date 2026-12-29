# College Prep App

A private, subscription-gated family workspace for finding scholarships, comparing eligibility, and organizing college application steps.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (managed service port 8080)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/scripts seed-college-prep` — create or repair the uniquely labeled $14.99 monthly Stripe plan in the connected environment; it stops if duplicates exist
- `pnpm --filter @workspace/scripts test:college-prep-billing` — run billing, webhook-route, price-lookup, and subscription-entitlement tests
- Required env: `DATABASE_URL` — Postgres connection string
- Required auth/payment configuration: Clerk provisioned keys and connected Stripe integration. Checkout requires exactly one active USD $14.99 monthly price on the active product named `College Prep App Monthly`, labeled with `application=college-prep-app`. Development checkout uses the Replit test connection; Publishing must use PREPMYAPPS's live Stripe account and its synced product.
- Optional test access: server-only `COLLEGE_PREP_FREE_ACCESS_CODE`; replacing or removing it invalidates existing test grants

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/college-prep-app/src/App.tsx` — family workspace, matching, checklists, digest, and explicit legacy-data import
- `artifacts/college-prep-app/src/components/account-access.tsx` — public landing, sign-in, subscription gate, and billing controls
- `artifacts/api-server/src/routes/` — authenticated billing, catalog, and workspace APIs
- `lib/db/src/schema/college-prep.ts` — account-owned workspace and test-access tables
- `artifacts/college-prep-app/src/data/college-prep-scholarships.csv` — starter catalog, served only through the authenticated API
- `scripts/src/seed-college-prep-product.ts` — idempotent Stripe product and monthly price setup

## Architecture decisions

- Clerk owns sign-in; every app workspace row is keyed to the verified Clerk user ID.
- Stripe verifies current active subscriptions server-side; the frontend gate is not an authorization boundary.
- The starter scholarship CSV is bundled into the API, not the public frontend, and the catalog endpoint requires paid access.
- Browser-only records are imported only after the signed-in user chooses to copy them.
- Test-code grants store a keyed fingerprint, never the code; rotating or removing the configured code invalidates old grants.

## Product

Families maintain a separate profile for each child, review scholarship records and sponsor links, see eligibility matches and unknowns, save requirements and reusable materials, organize checklists, and review an in-app weekly digest. The app stops before submitting applications.

## User preferences

- Do not request or store Social Security numbers.
- Do not bypass CAPTCHAs or logins, attest on a student's behalf, write application essays, or submit applications.

## Gotchas

- The API service must be running at `/api` alongside the static web artifact.
- Run the Drizzle push command only against the development database; Stripe's own sync migrations manage its separate `stripe` schema.
- Workspace and catalog requests require both sign-in and valid access; workspace deletion requires sign-in but not an active subscription.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
