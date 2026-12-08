import type { createLogger } from "../../infrastructure/logging/logger.js";
import { expireTicketHolds } from "./ticketing.db.js";

type WorkerLogger = ReturnType<typeof createLogger>;

const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_POLL_INTERVAL_MS = 30_000;

export function startTicketHoldExpiryWorker(options: {
  logger: WorkerLogger;
  pollIntervalMs?: number;
  batchSize?: number;
}): () => Promise<void> {
  let activeRun: Promise<void> | undefined;
  const run = () => {
    if (activeRun) return activeRun;
    activeRun = (async () => {
      const result = await expireTicketHolds(
        options.batchSize ?? DEFAULT_BATCH_SIZE
      );
      if (result.expired > 0) {
        options.logger.info(result, "Expired Ticketing holds");
      }
    })()
      .catch(() => {
        options.logger.error(
          { errorCode: "TICKETING_HOLD_EXPIRY_FAILED" },
          "Ticketing hold expiry sweep failed"
        );
      })
      .finally(() => {
        activeRun = undefined;
      });
    return activeRun;
  };

  void run();
  const timer = setInterval(
    () => void run(),
    options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  );
  timer.unref();

  return async () => {
    clearInterval(timer);
    if (activeRun) await activeRun;
  };
}
