import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectDatabase, disconnectDatabase, getPrismaClient } from "../src/infrastructure/database/prisma.js";
import { rejectAndScheduleMediaCleanup } from "../src/modules/media/media-cleanup.db.js";
import { processMediaCleanupBatch } from "../src/modules/media/media-cleanup.worker.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)("durable media cleanup outbox", () => {
  let ownerUserId: string;
  beforeAll(async () => {
    await connectDatabase();
    const user = await prisma.user.create({ data: { email: `media-cleanup-${randomUUID()}@events.test` } });
    ownerUserId = user.id;
  });
  afterAll(async () => { await disconnectDatabase(); });

  async function createPendingAsset() {
    return prisma.mediaAsset.create({
      data: {
        ownerUserId,
        resourceType: "IMAGE",
        purpose: "EVENT_COVER",
        status: "PENDING_UPLOAD",
        publicId: `events/test/${randomUUID()}`,
        expiresAt: new Date(Date.now() + 60_000)
      }
    });
  }

  it("atomically schedules cleanup and marks the failed asset rejected", async () => {
    const asset = await createPendingAsset();
    await rejectAndScheduleMediaCleanup({ mediaAssetId: asset.id, ownerUserId, status: "REJECTED" });
    await rejectAndScheduleMediaCleanup({ mediaAssetId: asset.id, ownerUserId, status: "REJECTED" });
    expect(await prisma.mediaAsset.findUniqueOrThrow({ where: { id: asset.id } })).toMatchObject({ status: "REJECTED" });
    expect(await prisma.outboxMessage.count({ where: { deduplicationKey: `media-cleanup:${asset.id}` } })).toBe(1);
  });

  it("deletes a rejected asset idempotently and marks its event processed", async () => {
    const asset = await createPendingAsset();
    await rejectAndScheduleMediaCleanup({ mediaAssetId: asset.id, ownerUserId, status: "REJECTED" });
    const result = await processMediaCleanupBatch({ destroy: async () => ({ result: "ok" }) });
    expect(result.deleted).toBeGreaterThanOrEqual(1);
    expect(await prisma.outboxMessage.findUniqueOrThrow({ where: { deduplicationKey: `media-cleanup:${asset.id}` } })).toMatchObject({ processedAt: expect.any(Date), lastError: null });
  });

  it("retains failed cleanup as retryable outbox work", async () => {
    const asset = await createPendingAsset();
    await rejectAndScheduleMediaCleanup({ mediaAssetId: asset.id, ownerUserId, status: "REJECTED" });
    await processMediaCleanupBatch({ destroy: async () => { throw new Error("provider unavailable"); } });
    expect(await prisma.outboxMessage.findUniqueOrThrow({ where: { deduplicationKey: `media-cleanup:${asset.id}` } })).toMatchObject({ attempts: 1, lastError: "CLOUDINARY_MEDIA_CLEANUP_FAILED", failedAt: null });
  });

  it("never calls Cloudinary for an asset that has become active", async () => {
    const asset = await createPendingAsset();
    await rejectAndScheduleMediaCleanup({ mediaAssetId: asset.id, ownerUserId, status: "REJECTED" });
    await prisma.mediaAsset.update({ where: { id: asset.id }, data: { status: "ACTIVE" } });
    let called = false;
    await processMediaCleanupBatch({ destroy: async () => { called = true; return { result: "ok" }; } });
    expect(called).toBe(false);
  });
});
