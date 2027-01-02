# Scholarships - Prep My Apps

## What the app does

The app gives a family one private place to organize scholarship opportunities and each student's next steps. It compares saved student profiles with the eligibility facts recorded for an award, keeps official links and requirements together, and stops before interacting with an application site or submitting anything.

## Main services

| Part | Responsibility |
| --- | --- |
| React + Vite web app | Public landing page, Clerk sign-in, subscription gate, family workspace, profile matching, award shelf, saved materials, per-student application to-do list, checklists, and in-app deadline reminders and digest. The web artifact is served as static files at `/`. |
| Express API | Same-origin `/api` endpoints for Clerk proxying, billing, the private starter catalog, family workspace reads/writes, health checks, and Stripe webhooks. |
| PostgreSQL + Drizzle | Stores account billing references, coupon grants and rate-limit attempts, and one JSON workspace per Clerk account. Stripe synchronization uses its own `stripe` schema. |
| OpenAPI, Zod, and generated client | Defines the API boundary, validates requests and responses, and provides the generated frontend API client. |

The web and API are separate artifacts in the same pnpm workspace. The API service must be running alongside the web artifact. The web app uses its configured artifact base path for static assets and same-origin API calls.

## Integrations and access flow

1. **Clerk** identifies the signed-in parent account. Development and production use separate Clerk environments and user stores. The browser uses Clerk session cookies; the API verifies the session before account-scoped routes run.
2. **Stripe** provides subscription checkout and the billing portal. The server checks active subscription status before returning protected workspace or catalog data. Stripe's managed synchronization and webhook handler keep Stripe records available in PostgreSQL. The monthly price is selected from an active USD monthly price on the College Prep product by its application metadata.
3. **Coupon access** provides an owner-controlled testing path. The configured code remains server-side; the database stores a keyed fingerprint grant, not the submitted code. Attempts are rate-limited. The UI calls this a coupon, while the server contract retains its existing testing-code names.
4. **Resend** is connected through the Replit integration. Development and production configuration set the Scholarships sender and Reply-To addresses. The server has a reusable send helper and a one-time sender test script. The app does not yet send deadline reminders or the weekly digest by email.
5. **Scholarship discovery** currently starts with the private, bundled CSV and user-provided CSV files or URLs. Directory pages such as CareerOneStop and BigFuture are links for families to search; the app does not scrape those sites or consume a live scholarship feed.

The app does not request Social Security numbers, write students' essays, bypass CAPTCHAs or logins, attest for a student, or submit applications.

## Data and user flow

- A parent signs in, then receives access through an active subscription or a current coupon grant.
- The app loads the account's saved workspace and a protected starter catalog. The workspace contains student profiles, award records, each student's selected application-list items, checklist tasks, reusable text materials, and a catalog version.
- Profile matching compares structured facts such as location, grade, GPA, major, and eligibility traits. Conflicts are reported as disqualifying; incomplete facts or free-text criteria remain unknown and need review. Interest matches are discovery hints, not proof of eligibility.
- Families add opportunities through the starter list, CSV import, pasted URLs, or manual entry. Imported and newly entered records are unverified until a family opens the sponsor page and records a review.
- An award can hold its amount, sponsor, deadline, eligibility summary, requirements, checklist template, official application link, source link, review date, and safety flags.
- Reusable materials are text saved to a specific student's profile, such as transcript notes, an activities list, or a past essay. Checklist steps can refer to a material for that same student; material text is not uploaded to scholarship sites.
- Workspace edits are sent to the API after a short debounce and saved as one account-owned JSONB document. Deleting a profile removes its profile-specific tasks and materials and removes that profile from awards' application lists.
- Checking a student's application-list box adds that award to the account's saved Apply list. Families can remove it, mark checklist steps, add steps, and remove steps from the list page.
- The overview, Apply list, and weekly digest show in-app deadline countdowns. They highlight deadlines within 14 days and overdue selected awards. The digest is not a scheduled email or push notification.

## Current checklist behavior

Checklist templates are plain text items split on new lines, semicolons, or bullets. When a family adds an award with a checklist template, the current flow creates tasks for every saved student profile. In an award detail, the family can also create a checklist for the selected student; duplicate steps are skipped by award, student, and normalized task text. Families can add or remove steps, mark them complete, and attach a saved material.

This gives families basic tracking, but checklist rows are still stored inside the workspace document and award details can contain tasks for multiple students at once. The automatic task creation on award entry can also create work for students who do not qualify.

## Recommendations

### Make checklist creation match the student's status

1. **Create on request, not when an award is first saved.** After a family chooses an award, offer a short “Create checklist” action for each qualified student. Allow an unknown match only after explaining what still needs confirmation. Do not create tasks for disqualified students by default.
2. **Show one student's checklist at a time.** Put the student's name, match status, award deadline, and progress count in the checklist header. This avoids mixing siblings' work and makes material choices clearer.
3. **Preview suggested steps before adding them.** Present parsed requirements as editable actions, grouped into “Confirm eligibility,” “Gather materials,” “Prepare application,” and “Review before applying.” Let the family uncheck steps they do not need, then create the list. Keep sponsor instructions authoritative and label suggestions as reminders.
4. **Start from reusable materials.** For transcript, activity list, and essay-related steps, show whether that student's material exists and offer a direct link to add or attach it. Never copy a student's material into another student's profile automatically.
5. **Make progress visible in both places.** Show each student's open checklist count on the overview and link directly to the related award and official application page. Keep the final human review and submission outside the app.

### Add useful deadline warnings

Current behavior uses in-app warnings on the overview, Apply list, and weekly digest:

- Highlight selected awards due within 14 days and awards whose listed deadline has passed. Show a countdown and the official deadline date.
- Keep the list organized per student and allow families to mark awards with unknown details, while keeping eligibility review visible.
- A next improvement is to show the nearest deadline, student, sponsor, and next incomplete checklist step together, then add a snooze or dismiss option without changing the official award deadline.
- Calculate relative dates in the family's chosen timezone and keep undated opportunities out of the urgent list.

If families later request email reminders, make them opt-in and store each reminder's schedule and sent state in the database. Send through the connected Resend integration, avoid repeating a reminder after retries, and keep private student details out of subject lines. Use a scheduled job or another durable scheduler rather than an in-memory timer in the autoscaled API process. Keep the weekly digest in-app unless the family separately enables email delivery.

### Streamline the code as these features grow

- `artifacts/college-prep-app/src/App.tsx` currently contains routing, workspace state, matching, award operations, checklist actions, and several page views. Split the major pages and editors into focused components while keeping shared workspace operations in one module.
- The JSONB workspace is straightforward for one small family account, but whole-document saves make partial updates, cross-device conflict handling, deadline queries, and scheduled reminder delivery harder. If those needs become real, migrate incrementally to account-owned child, award, checklist-task, material, and reminder records rather than adding reminder state to the same large blob.
- Keep eligibility decisions explainable and rule-based. Use unknown when evidence is missing; do not turn a keyword or interest match into an eligibility guarantee.

## Useful checks

- `pnpm run typecheck` — typecheck workspace packages.
- `pnpm test` — run the College Prep app and API unit suites, including the Resend email tests, before merging task changes. The command exits nonzero if either suite fails and does not require live accounts or external services.
- `pnpm --filter @workspace/college-prep-app run test:browser` — run the separate Chromium browser suite. It requires Chromium (or `CHROME_BIN` pointing to a Chromium executable) and is not part of the fast unit-test gate.
- `pnpm --filter @workspace/college-prep-app run test` and `pnpm --filter @workspace/api-server run test` — run each artifact's recursively discovered unit tests on its own.
- `pnpm --filter @workspace/api-server run build` — build the API service.
