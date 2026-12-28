import { z } from "zod";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { createLogger } from "../../infrastructure/logging/logger.js";
import {
  destroyCloudinaryAsset,
  type CloudinaryResourceType
} from "./media.cloudinary.js";

const prisma = getPrismaClient();
const EVENT_TYPE = "MediaAssetCleanupRequested";
const MAX_ATTEMPTS = 8;
const RETRY_DELAYS_MS = [
  60_000,
  5 * 60_000,
  15 * 60_000,
  60 * 60_000,
  6 * 60 * 60_000,
  12 * 60 * 60_000,
  24 * 60 * 60_000
];
const payloadSchema = z.object({ mediaAssetId: z.string().uuid() });

type ClaimedCleanup = {
  id: string;
  aggregateId: string;
  payload: unknown;
  attempts: number;
};

type WorkerLogger = ReturnType<typeof createLogger>;

async function claimCleanupMessages(
  batchSize: number
): Promise<ClaimedCleanup[]> {
  return prisma.$transaction(
    (tx) =>
      tx.$queryRaw<ClaimedCleanup[]>`
      WITH candidates AS (
        SELECT id
        FROM outbox_messages
        WHERE event_type = ${EVENT_TYPE}
          AND processed_at IS NULL
          AND failed_at IS NULL
          AND available_at <= CURRENT_TIMESTAMP
        ORDER BY occurred_at ASC, id ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE outbox_messages AS message
      SET
        attempts = message.attempts + 1,
        available_at = CURRENT_TIMESTAMP + INTERVAL '5 minutes'
      FROM candidates
      WHERE message.id = candidates.id
      RETURNING
        message.id,
        message.aggregate_id AS "aggregateId",
        message.payload,
        message.attempts
    `
  );
}

async function processCleanupMessage(
  message: ClaimedCleanup,
  logger: WorkerLogger
): Promise<"cleaned" | "skipped" | "retried" | "failed"> {
  try {
    const payload = payloadSchema.parse(message.payload);
    if (payload.mediaAssetId !== message.aggregateId) {
      throw new Error("INVALID_MEDIA_CLEANUP_PAYLOAD");
    }

    const asset = await prisma.mediaAsset.findUnique({
      where: { id: payload.mediaAssetId },
      select: {
        id: true,
        publicId: true,
        resourceType: true,
        status: true,
        expiresAt: true
      }
    });

    if (!asset || asset.status === "ACTIVE") {
      await prisma.outboxMessage.update({
        where: { id: message.id },
        data: { processedAt: new Date(), lastError: null }
      });
      return "skipped";
    }

    if (asset.status === "PENDING_UPLOAD") {
      if (asset.expiresAt > new Date()) {
        await prisma.outboxMessage.update({
          where: { id: message.id },
          data: { availableAt: asset.expiresAt, lastError: null }
        });
        return "skipped";
      }

      const expired = await prisma.mediaAsset.updateMany({
        where: {
          id: asset.id,
          status: "PENDING_UPLOAD",
          expiresAt: { lte: new Date() }
        },
        data: { status: "EXPIRED" }
      });
      if (expired.count !== 1) {
        const current = await prisma.mediaAsset.findUnique({
          where: { id: asset.id },
          select: { status: true }
        });
        if (!current || current.status === "ACTIVE") {
          await prisma.outboxMessage.update({
            where: { id: message.id },
            data: { processedAt: new Date(), lastError: null }
          });
          return "skipped";
        }
        if (current.status === "PENDING_UPLOAD") {
          await prisma.outboxMessage.update({
            where: { id: message.id },
            data: { availableAt: new Date(Date.now() + 60_000) }
          });
          return "skipped";
        }
      }
    }

    const resourceType: CloudinaryResourceType =
      asset.resourceType === "DOCUMENT"
        ? "raw"
        : asset.resourceType === "VIDEO"
          ? "video"
          : "image";
    const result = await destroyCloudinaryAsset(asset.publicId, resourceType);
    if (result.result !== "ok" && result.result !== "not found") {
      throw new Error("CLOUDINARY_CLEANUP_NOT_CONFIRMED");
    }

    await prisma.$transaction(async (tx) => {
      await tx.mediaAsset.updateMany({
        where: { id: asset.id, status: "PENDING_UPLOAD" },
        data: { status: "EXPIRED" }
      });
      await tx.outboxMessage.update({
        where: { id: message.id },
        data: { processedAt: new Date(), lastError: null }
      });
    });
    return "cleaned";
  } catch (error) {
    const invalidPayload =
      error instanceof Error &&
      error.message === "INVALID_MEDIA_CLEANUP_PAYLOAD";
    const errorCode = invalidPayload
      ? "INVALID_MEDIA_CLEANUP_PAYLOAD"
      : "MEDIA_CLEANUP_FAILED";

    if (message.attempts >= MAX_ATTEMPTS || invalidPayload) {
      await prisma.outboxMessage.update({
        where: { id: message.id },
        data: { failedAt: new Date(), lastError: errorCode }
      });
      logger.error(
        {
          outboxMessageId: message.id,
          attempts: message.attempts,
          errorCode
        },
        "Media cleanup permanently failed"
      );
      return "failed";
    }

    const delay =
      RETRY_DELAYS_MS[
        Math.min(message.attempts - 1, RETRY_DELAYS_MS.length - 1)
      ] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]!;
    await prisma.outboxMessage.update({
      where: { id: message.id },
      data: { availableAt: new Date(Date.now() + delay), lastError: errorCode }
    });
    logger.error(
      {
        outboxMessageId: message.id,
        attempts: message.attempts,
        errorCode
      },
      "Media cleanup will be retried"
    );
    return "retried";
  }
}

export async function processMediaCleanupBatch(
  options: {
    batchSize?: number;
    logger?: WorkerLogger;
  } = {}
) {
  const batchSize = Math.min(Math.max(options.batchSize ?? 10, 1), 100);
  const logger = options.logger ?? createLogger("info");
  const messages = await claimCleanupMessages(batchSize);
  const result = {
    claimed: messages.length,
    cleaned: 0,
    skipped: 0,
    retried: 0,
    failed: 0
  };

  for (const message of messages) {
    const outcome = await processCleanupMessage(message, logger);
    if (outcome === "cleaned") result.cleaned += 1;
    if (outcome === "skipped") result.skipped += 1;
    if (outcome === "retried") result.retried += 1;
    if (outcome === "failed") result.failed += 1;
  }
  return result;
}

export function startMediaCleanupWorker(options: {
  logger: WorkerLogger;
  pollIntervalMs: number;
}): () => Promise<void> {
  let activeRun: Promise<void> | undefined;

  const run = () => {
    if (activeRun) return activeRun;
    activeRun = processMediaCleanupBatch({ logger: options.logger })
      .then((result) => {
        if (result.claimed > 0) {
          options.logger.info(result, "Media cleanup batch completed");
        }
      })
      .catch(() => {
        options.logger.error(
          { errorCode: "MEDIA_CLEANUP_BATCH_FAILED" },
          "Media cleanup batch could not be processed"
        );
      })
      .finally(() => {
        activeRun = undefined;
      });
    return activeRun;
  };

  void run();
  const timer = setInterval(() => void run(), options.pollIntervalMs);
  timer.unref();

  return async () => {
    clearInterval(timer);
    if (activeRun) await activeRun;
  };
}
