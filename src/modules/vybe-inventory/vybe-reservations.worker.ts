import type { createLogger } from "../../infrastructure/logging/logger.js";
import { expireVybeStockReservations } from "./vybe-reservations.db.js";

type WorkerLogger = ReturnType<typeof createLogger>;

const DEFAULT_POLL_INTERVAL_MS = 60_000;

export function startVybeStockReservationExpiryWorker(options: {
  logger: WorkerLogger;
  pollIntervalMs?: number;
}): () => Promise<void> {
  let activeRun: Promise<void> | undefined;
  const run = () => {
    if (activeRun) return activeRun;
    activeRun = (async () => {
      const result = await expireVybeStockReservations();
      if (result.expired > 0) {
        options.logger.info(result, "Expired Vybe stock reservations");
      }
    })()
      .catch(() => {
        options.logger.error(
          { errorCode: "VYBE_STOCK_RESERVATION_EXPIRY_FAILED" },
          "Vybe stock reservation expiry sweep failed"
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
