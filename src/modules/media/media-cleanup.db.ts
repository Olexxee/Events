import type { MediaAssetStatus, MediaScanStatus, Prisma } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { createLogger } from "../../infrastructure/logging/logger.js";

const logger = createLogger("error");

const CLEANUP_EVENT = "MediaAssetCleanupRequested";

/**
 * Atomically records the terminal upload state and schedules physical cleanup.
 * ACTIVE assets are deliberately excluded: this path is compensation for an
 * upload that never became usable.
 */
export async function rejectAndScheduleMediaCleanup(input: {
  mediaAssetId: string;
  ownerUserId: string;
  status: Extract<MediaAssetStatus, "REJECTED">;
  scanStatus?: Extract<MediaScanStatus, "INFECTED">;
}): Promise<void> {
  const prisma = getPrismaClient();
  try {
    await prisma.$transaction(async (tx) => {
    const changed = await tx.mediaAsset.updateMany({
      where: {
        id: input.mediaAssetId,
        ownerUserId: input.ownerUserId,
        status: "PENDING_UPLOAD"
      },
      data: {
        status: input.status,
        ...(input.scanStatus ? { scanStatus: input.scanStatus } : {})
      }
    });

    const asset = await tx.mediaAsset.findUnique({
      where: { id: input.mediaAssetId },
      select: { id: true, ownerUserId: true, status: true }
    });
    if (!asset || asset.ownerUserId !== input.ownerUserId || !["REJECTED", "EXPIRED"].includes(asset.status)) return;

    // An update count of zero is acceptable when a previous attempt already
    // transitioned the row. The unique key makes scheduling idempotent.
    const payload: Prisma.InputJsonObject = { mediaAssetId: asset.id };
    await tx.outboxMessage.upsert({
      where: { deduplicationKey: `media-cleanup:${asset.id}` },
      create: {
        aggregateType: "MediaAsset",
        aggregateId: asset.id,
        eventType: CLEANUP_EVENT,
        deduplicationKey: `media-cleanup:${asset.id}`,
        payload
      },
      update: {}
    });
    void changed;
    });
  } catch {
    // The pending asset remains the recovery anchor; the expiry reconciler
    // will enqueue cleanup when the database is available again.
    logger.error({ mediaAssetId: input.mediaAssetId, errorCode: "MEDIA_CLEANUP_SCHEDULING_FAILED" }, "Media cleanup scheduling failed");
  }
}
