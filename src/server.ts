import { createApp } from "./app.js";
import { loadEnvironment } from "./config/env.js";
import {
  connectDatabase,
  disconnectDatabase
} from "./infrastructure/database/prisma.js";
import { createLogger } from "./infrastructure/logging/logger.js";
import { parseCorsOrigins } from "./shared/middleware/cors.js";
import { closeEmailTransport } from "./shared/email/email.service.js";
import { startOutboxWorker } from "./shared/outbox/outbox.worker.js";
import { startMediaCleanupWorker } from "./modules/media/media-cleanup.worker.js";
import { startVybeStockReservationExpiryWorker } from "./modules/vybe-inventory/vybe-reservations.worker.js";
import { startCommerceReservationWorker } from "./modules/commerce/commerce.reservations.worker.js";
import { startTicketHoldExpiryWorker } from "./modules/ticketing/ticketing.holds.worker.js";
import { startTicketHoldExpiryReconciliationWorker } from "./modules/commerce/commerce.hold-expiry.worker.js";

const environment = loadEnvironment();
const logger = createLogger(environment.LOG_LEVEL);
const app = createApp({
  apiPrefix: environment.API_PREFIX,
  corsOrigins: parseCorsOrigins(environment.CORS_ORIGINS)
});

await connectDatabase();

const stopVybeStockReservationExpiryWorker =
  startVybeStockReservationExpiryWorker({ logger });

const stopTicketHoldExpiryWorker = startTicketHoldExpiryWorker({ logger });

const stopOutboxWorker = environment.OUTBOX_WORKER_ENABLED
  ? startOutboxWorker({
      logger,
      pollIntervalMs: environment.OUTBOX_POLL_INTERVAL_MS
    })
  : async () => {};

const stopMediaCleanupWorker = environment.OUTBOX_WORKER_ENABLED
  ? startMediaCleanupWorker({
      logger,
      pollIntervalMs: environment.OUTBOX_POLL_INTERVAL_MS
    })
  : async () => {};

const stopCommerceReservationWorker =
  environment.COMMERCE_RESERVATION_WORKER_ENABLED
    ? startCommerceReservationWorker({
        logger,
        pollIntervalMs: environment.COMMERCE_RESERVATION_POLL_INTERVAL_MS,
        batchSize: environment.COMMERCE_RESERVATION_BATCH_SIZE,
        leaseDurationSeconds: environment.COMMERCE_RESERVATION_LEASE_SECONDS
      })
    : async () => {};

const stopTicketHoldExpiryReconciliationWorker =
  environment.COMMERCE_RESERVATION_WORKER_ENABLED
    ? startTicketHoldExpiryReconciliationWorker({
        logger,
        pollIntervalMs: environment.COMMERCE_RESERVATION_POLL_INTERVAL_MS,
        batchSize: environment.COMMERCE_RESERVATION_BATCH_SIZE
      })
    : async () => {};

const server = app.listen(environment.PORT, () => {
  logger.info(
    { port: environment.PORT, environment: environment.NODE_ENV },
    "API server started"
  );
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Graceful shutdown started");

  await stopTicketHoldExpiryReconciliationWorker();
  await stopCommerceReservationWorker();
  await stopMediaCleanupWorker();
  await stopOutboxWorker();
  await stopTicketHoldExpiryWorker();
  await stopVybeStockReservationExpiryWorker();
  server.close(async (error) => {
    if (error) {
      logger.error({ error }, "HTTP server shutdown failed");
      process.exitCode = 1;
    }
    closeEmailTransport();
    await disconnectDatabase();
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
