import app from "./app";
import { logger } from "./lib/logger";
import { runMigrations } from "stripe-replit-sync";
import { getStripeSync } from "./lib/stripeClient";
import { startReminderScheduler } from "./lib/reminder-scheduler";

async function initializeStripe(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required for Stripe.");

  await runMigrations({ databaseUrl });
  const stripeSync = await getStripeSync();
  const domain = process.env.REPLIT_DOMAINS?.split(",")[0]?.trim()
    || process.env.REPLIT_DEV_DOMAIN?.trim();

  if (domain) {
    await stripeSync.findOrCreateManagedWebhook(`https://${domain}/api/stripe/webhook`);
  } else {
    logger.warn("No Replit domain is available; Stripe webhook setup was skipped.");
  }

  void stripeSync.syncBackfill({ object: "all" }).catch(() => {
    logger.warn("Stripe backfill did not finish; webhook sync will continue.");
  });
}

async function start(): Promise<void> {
  const rawPort = process.env.PORT;
  if (!rawPort) throw new Error("PORT environment variable is required.");
  const port = Number(rawPort);
  if (!Number.isFinite(port) || port <= 0) throw new Error(`Invalid PORT value: "${rawPort}"`);

  await initializeStripe();
  app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }
    logger.info({ port }, "Server listening");
    startReminderScheduler();
  });
}

start().catch((error: unknown) => {
  logger.error(
    { errorType: error instanceof Error ? error.name : "unknown" },
    "API startup could not complete",
  );
  process.exit(1);
});
