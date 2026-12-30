---
name: Subscription cancellation policy
description: Product rule for access after a customer cancels a paid subscription.
---

Keep a customer's workspace access through the paid subscription period after cancellation is scheduled. Revoke access when the paid period ends and Stripe reports the subscription is no longer active.

**Why:** the user specified this cancellation behavior.

**How to apply:** Do not revoke access merely because `cancel_at_period_end` is set. Verify the app preserves access until the effective end date, then removes access while retaining billing-management access.
