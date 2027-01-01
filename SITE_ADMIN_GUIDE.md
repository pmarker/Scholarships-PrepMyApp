# Scholarships - Prep My Apps: Site Admin Guide

**Last checked:** January 1, 2027  
**Live site:** [https://scholarships.prepmyapps.com](https://scholarships.prepmyapps.com)

This guide lists the known service connections, the email addresses used by the site, and the official pages for managing them. It does not contain passwords, API keys, recovery codes, or account IDs. Keep credentials in the platform's secure Secrets or password manager, not in this file.

## Current setup at a glance

- **Application hosting:** Replit Autoscale. The current production deployment is public and has a successful build.
- **DNS:** `prepmyapps.com` delegates to AWS Route 53 nameservers. This was verified with a public DNS lookup on January 1, 2027. Confirm the hosted zone and records in Route 53 before changing anything.
- **AWS application hosting:** No AWS application host or Amplify deployment is configured in this codebase. The app is hosted on Replit; AWS is currently relevant for DNS administration. An AWS integration connection by itself does not mean the app runs on AWS.
- **Email:** Resend sends using the Scholarships sender; Google Workspace/Gmail provides the monitored reply mailbox.
- **Payments:** Stripe handles the $14.99 monthly subscription, checkout, billing portal, and subscription events.
- **Authentication and data:** Replit-managed Clerk authentication and Replit PostgreSQL protect and store family workspaces.
- **Scholarship data:** The app uses a bundled starter CSV and family-provided CSV files or URLs. It does not currently use a live scholarship-data API.

## Email addresses the site should monitor

| Address | Use | Monitoring instructions |
| --- | --- | --- |
| **delivery@prepmyapps.com** | Google Workspace mailbox and configured Reply-To for Scholarships mail. | Monitor the Inbox and Spam folder for family replies and support messages. This is the only inbound mailbox identified in the app configuration. |
| **no-reply@prepmyapps.com** | Resend From address: `Scholarships <no-reply@prepmyapps.com>`. It is configured as send-only; inbound receiving is disabled. | Do not expect replies here. Replies should go to `delivery@prepmyapps.com`. Check delivery/bounce events in Resend instead of treating this as an inbox. |

No other `@prepmyapps.com` mailbox is configured in the application source. The admin notification email addresses for Tailor Brands, Stripe, AWS, Resend, Google Workspace, and Replit are account settings, not app settings; verify each in its service console rather than assuming they go to `delivery@prepmyapps.com`.

## Accounts and administration links

### 1. Tailor Brands

- **Sign in:** [Tailor Brands Studio](https://studio.tailorbrands.com/login)
- **What to manage:** The Tailor Brands account, brand assets, business services, and any domain registration or renewal services held there.
- **App connection:** No Tailor Brands API or runtime connection was found in this app.
- **Domain note:** The domain currently delegates DNS to AWS Route 53. Confirm whether Tailor Brands is the registrar or billing contact; do not assume it is the DNS host.
- **Monitor:** Account contact email, domain renewal notices if the domain is registered there, and billing/account notices.

### 2. Stripe

- **Sign in:** [Stripe Dashboard](https://dashboard.stripe.com/login)
- **What the app uses it for:** Subscription checkout, billing portal sessions, customer records, and subscription events. The API checks current subscription status before allowing access to paid workspace data.
- **Product and price:** The app looks for the active $14.99 USD monthly price associated with the College Prep product metadata `application=college-prep-app`. Check both the active product and price when troubleshooting checkout.
- **Webhook:** The API uses `/api/stripe/webhook`; Replit's Stripe synchronization creates or manages the webhook and synchronizes Stripe records to the app database.
- **Monitor:** Payment failures, disputes, subscription changes, customer support messages, and webhook delivery/errors.
- **Before changing:** Confirm whether the dashboard is in Test mode or Live mode. Product and price IDs differ between modes.

### 3. Google Workspace Admin and Gmail

- **Admin console:** [Google Workspace Admin](https://admin.google.com/)
- **Mailbox:** [Gmail](https://mail.google.com/)
- **Mailbox to monitor:** `delivery@prepmyapps.com`
- **What to manage:** Workspace users, mailbox access, security, group routing, spam controls, and the delivery mailbox.
- **App connection:** The connected Gmail account is used for mailbox access and human monitoring, not as the app's email-sending service. The app sends through Resend.
- **Monitor:** The delivery mailbox Inbox and Spam folder, Google Workspace security/admin alerts, and any account-level recovery or billing notices.
- **Access note:** Use an authorized Workspace admin account for the Admin console. The delivery mailbox may have separate sign-in or delegated access.

### 4. Resend

- **Sign in:** [Resend Dashboard](https://resend.com/login)
- **What the app uses it for:** Server-side email delivery through the connected Replit Resend integration. Configured sender: `Scholarships <no-reply@prepmyapps.com>`. Configured Reply-To: `delivery@prepmyapps.com`.
- **Current delivery scope:** The app has a sender helper and a one-time test-email script. The weekly digest and deadline reminders are in-app only; no scheduled digest or reminder emails are currently sent.
- **Monitor:** Email logs, delivery failures, bounces, suppressions, domain verification, and sending limits. Replies should arrive at `delivery@prepmyapps.com`, not the no-reply address.
- **Test commands from the workspace:**
  - `pnpm --filter @workspace/scripts test:college-prep-email` checks the configured From and Reply-To behavior.
  - `pnpm --filter @workspace/scripts send:college-prep-test-email` sends a real one-time test message to `delivery@prepmyapps.com`.
- **Credential note:** Resend is accessed through the Replit integration; do not add a Resend API key to frontend code or commit it to the repository.

### 5. AWS and DNS

- **AWS Console:** [AWS Console](https://console.aws.amazon.com/)
- **Route 53 hosted zones:** [Route 53 Hosted Zones](https://console.aws.amazon.com/route53/v2/hostedzones)
- **What is confirmed:** Public DNS for `prepmyapps.com` currently returns AWS Route 53 authoritative nameservers.
- **What AWS currently does for this app:** DNS administration is the confirmed AWS role. No AWS-hosted web service or AWS Amplify app configuration was found in this project.
- **Before editing DNS:** Open the `prepmyapps.com` hosted zone, confirm the `scholarships` record and current target, and compare the target with the current custom-domain instructions in Replit Publishing. Do not copy a record from an old note or modify the zone without confirming the intended change.
- **Monitor:** AWS billing, account/security alerts, Route 53 health and domain-related notices. The AWS account's notification recipients are not recorded in this project.

### 6. Replit hosting, authentication, and database

- **Sign in:** [Replit](https://replit.com/login)
- **What runs here:** The public production app is currently deployed on Replit Autoscale at [scholarships.prepmyapps.com](https://scholarships.prepmyapps.com). Publishing handles the app build, runtime, TLS, and custom-domain attachment.
- **Where to manage:** Open this project in Replit, then use **Publishing** for the deployment, domain status, build/runtime logs, visibility, and publishing settings.
- **Clerk:** Sign-in is provided by Replit-managed Clerk. Manage its project configuration through the Replit project/integration settings, not by placing Clerk keys in client code.
- **PostgreSQL:** Replit PostgreSQL stores account-owned workspaces and billing-related records. Use the database tools in this project for database administration; do not edit production records directly unless the task requires it.
- **Monitor:** Deployment health, failed builds, API logs, database status, Clerk sign-in issues, and Replit account notifications.
- **AWS distinction:** Moving the app from Replit to AWS would be a separate hosting migration. The current custom domain and Route 53 DNS do not mean the application is hosted on AWS.

## Routine monitoring checklist

- [ ] Check `delivery@prepmyapps.com` Inbox and Spam for replies and support messages.
- [ ] Review Resend delivery failures, bounces, suppressions, and domain status.
- [ ] Review Stripe failed payments, subscription changes, disputes, and webhook delivery.
- [ ] Review Replit deployment/API health and database status.
- [ ] Review Google Workspace, AWS, Tailor Brands, Stripe, Resend, and Replit account notifications at the contact email configured in each account.
- [ ] Check domain renewal and Route 53 records before a planned DNS or hosting change.

## DNS and hosting change safety

The live site currently resolves at `scholarships.prepmyapps.com`; DNS records were not changed while preparing this guide. Route 53 is authoritative for the domain based on the current nameserver lookup, and Replit is the current application host. If the host changes later, first confirm the replacement host's required DNS records, update the Route 53 hosted zone deliberately, then verify the site and TLS certificate before removing any old records.
