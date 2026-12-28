import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { createLogger } from "../../infrastructure/logging/logger.js";
import { destroyCloudinaryAsset, type CloudinaryResourceType } from "./media.cloudinary.js";

const EVENT_TYPE = "MediaAssetCleanupRequested";
const MAX_ATTEMPTS = 8;
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000, 12 * 60 * 60_000, 24 * 60 * 60_000];
const payloadSchema = z.object({ mediaAssetId: z.string().uuid() }).strict();
type ClaimedCleanup = { id: string; aggregateId: string; payload: Prisma.JsonValue; attempts: number };
type DestroyAsset = (publicId: string, resourceType: CloudinaryResourceType) => Promise<{ result?: string }>;

async function claimCleanupMessages(batchSize: number): Promise<ClaimedCleanup[]> {
  const prisma = getPrismaClient();
  return prisma.$transaction((tx) => tx.$queryRaw<ClaimedCleanup[]>`
    WITH candidates AS (
      SELECT id FROM outbox_messages
      WHERE event_type = ${EVENT_TYPE} AND processed_at IS NULL AND failed_at IS NULL
        AND available_at <= CURRENT_TIMESTAMP
      ORDER BY occurred_at ASC, id ASC LIMIT ${batchSize} FOR UPDATE SKIP LOCKED
    )
    UPDATE outbox_messages AS message
    SET attempts = message.attempts + 1, available_at = CURRENT_TIMESTAMP + INTERVAL '5 minutes'
    FROM candidates WHERE message.id = candidates.id
    RETURNING message.id, message.aggregate_id AS "aggregateId", message.payload, message.attempts
  `);
}

function toCloudinaryResourceType(value: string): CloudinaryResourceType {
  if (value === "IMAGE") return "image";
  if (value === "VIDEO") return "video";
  if (value === "DOCUMENT") return "raw";
  throw new Error("INVALID_MEDIA_RESOURCE_TYPE");
}

async function markProcessed(id: string): Promise<void> {
  await getPrismaClient().outboxMessage.update({ where: { id }, data: { processedAt: new Date(), lastError: null } });
}

async function recordFailure(message: ClaimedCleanup, errorCode: string): Promise<"retried" | "failed"> {
  const prisma = getPrismaClient();
  if (message.attempts >= MAX_ATTEMPTS) {
    await prisma.outboxMessage.update({ where: { id: message.id }, data: { failedAt: new Date(), lastError: errorCode } });
    return "failed";
  }
  const delay = RETRY_DELAYS_MS[Math.min(message.attempts - 1, RETRY_DELAYS_MS.length - 1)] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]!;
  await prisma.outboxMessage.update({ where: { id: message.id }, data: { availableAt: new Date(Date.now() + delay), lastError: errorCode } });
  return "retried";
}

async function processCleanupMessage(message: ClaimedCleanup, destroy: DestroyAsset): Promise<"deleted" | "skipped" | "retried" | "failed"> {
  try {
    const payload = payloadSchema.parse(message.payload);
    if (payload.mediaAssetId !== message.aggregateId) throw new Error("INVALID_MEDIA_CLEANUP_PAYLOAD");
    const asset = await getPrismaClient().mediaAsset.findUnique({
      where: { id: payload.mediaAssetId },
      select: { id: true, publicId: true, resourceType: true, status: true }
    });
    if (!asset || asset.status === "ACTIVE") { await markProcessed(message.id); return "skipped"; }
    const response = await destroy(asset.publicId, toCloudinaryResourceType(asset.resourceType));
    if (response.result !== "ok" && response.result !== "not found") throw new Error("CLOUDINARY_DELETE_NOT_CONFIRMED");
    await markProcessed(message.id);
    return "deleted";
  } catch (error) {
    const code = error instanceof z.ZodError ? "INVALID_MEDIA_CLEANUP_PAYLOAD" :
      error instanceof Error && ["INVALID_MEDIA_RESOURCE_TYPE", "INVALID_MEDIA_CLEANUP_PAYLOAD"].includes(error.message) ? error.message : "CLOUDINARY_MEDIA_CLEANUP_FAILED";
    return recordFailure(message, code);
  }
}

async function reconcileExpiredPendingAssets(batchSize = 100): Promise<number> {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const expired = await tx.$queryRaw<Array<{ id: string }>>`
      WITH candidates AS (
        SELECT id FROM media_assets
        WHERE status = 'PENDING_UPLOAD' AND expires_at <= CURRENT_TIMESTAMP
        ORDER BY expires_at ASC, id ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE media_assets AS asset SET status = 'EXPIRED', updated_at = CURRENT_TIMESTAMP
      FROM candidates WHERE asset.id = candidates.id
      RETURNING asset.id
    `;
    if (expired.length === 0) return 0;
    await tx.outboxMessage.createMany({
      data: expired.map(({ id }) => ({
        aggregateType: 'MediaAsset',
        aggregateId: id,
        eventType: EVENT_TYPE,
        deduplicationKey: `media-cleanup:${id}`,
        payload: { mediaAssetId: id }
      })),
      skipDuplicates: true
    });
    return expired.length;
  });
}
export async function processMediaCleanupBatch(options: { batchSize?: number; destroy?: DestroyAsset } = {}): Promise<{ claimed: number; deleted: number; skipped: number; retried: number; failed: number }> {
  const batchSize = Math.min(Math.max(options.batchSize ?? 10, 1), 100);
  const messages = await claimCleanupMessages(batchSize);
  const destroy = options.destroy ?? destroyCloudinaryAsset;
  const result = { claimed: messages.length, deleted: 0, skipped: 0, retried: 0, failed: 0 };
  for (const message of messages) {
    const outcome = await processCleanupMessage(message, destroy);
    if (outcome === "deleted") result.deleted += 1;
    if (outcome === "skipped") result.skipped += 1;
    if (outcome === "retried") result.retried += 1;
    if (outcome === "failed") result.failed += 1;
  }
  return result;
}

export function startMediaCleanupWorker(options: { logger?: ReturnType<typeof createLogger>; pollIntervalMs: number }): () => Promise<void> {
  const logger = options.logger ?? createLogger("info");
  let activeRun: Promise<void> | undefined;
  const run = () => {
    if (activeRun) return activeRun;
    activeRun = reconcileExpiredPendingAssets().then(async (reconciled) => {
      if (reconciled > 0) logger.info({ reconciled }, 'Expired media uploads queued for cleanup');
      return processMediaCleanupBatch();
    }).then((result) => {
      if (result.claimed > 0) logger.info(result, "Media cleanup batch completed");
    }).catch(() => { logger.error({ errorCode: "MEDIA_CLEANUP_BATCH_FAILED" }, "Media cleanup batch failed"); }).finally(() => { activeRun = undefined; });
    return activeRun;
  };
  void run();
  const timer = setInterval(() => void run(), options.pollIntervalMs);
  timer.unref();
  return async () => { clearInterval(timer); if (activeRun) await activeRun; };
}