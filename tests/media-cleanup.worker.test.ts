import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, destroyCloudinaryAsset } = vi.hoisted(() => ({
  prisma: {
    $transaction: vi.fn(),
    mediaAsset: {
      findUnique: vi.fn(),
      updateMany: vi.fn()
    },
    outboxMessage: {
      update: vi.fn()
    }
  },
  destroyCloudinaryAsset: vi.fn()
}));

vi.mock("../src/infrastructure/database/prisma.js", () => ({
  getPrismaClient: () => prisma
}));
vi.mock("../src/modules/media/media.cloudinary.js", () => ({
  destroyCloudinaryAsset
}));

import { processMediaCleanupBatch } from "../src/modules/media/media-cleanup.worker.js";

const logger = {
  info: vi.fn(),
  error: vi.fn()
};

function queueMessage(attempts = 1) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    aggregateId: "00000000-0000-4000-8000-000000000002",
    payload: { mediaAssetId: "00000000-0000-4000-8000-000000000002" },
    attempts
  };
}

describe("media cleanup outbox worker", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(async (callback) =>
      callback({
        $queryRaw: vi.fn().mockResolvedValue([queueMessage()]),
        mediaAsset: { updateMany: prisma.mediaAsset.updateMany },
        outboxMessage: { update: prisma.outboxMessage.update }
      })
    );
    prisma.mediaAsset.findUnique.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000002",
      publicId: "events/test/asset",
      resourceType: "IMAGE",
      status: "REJECTED",
      expiresAt: new Date(Date.now() - 60_000)
    });
    prisma.mediaAsset.updateMany.mockResolvedValue({ count: 1 });
    prisma.outboxMessage.update.mockResolvedValue({});
    destroyCloudinaryAsset.mockResolvedValue({ result: "ok" });
  });

  it("deletes rejected assets and marks cleanup processed", async () => {
    const result = await processMediaCleanupBatch({ logger: logger as never });

    expect(destroyCloudinaryAsset).toHaveBeenCalledWith(
      "events/test/asset",
      "image"
    );
    expect(prisma.mediaAsset.updateMany).toHaveBeenCalledWith({
      where: {
        id: "00000000-0000-4000-8000-000000000002",
        status: "PENDING_UPLOAD"
      },
      data: { status: "EXPIRED" }
    });
    expect(prisma.outboxMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          processedAt: expect.any(Date),
          lastError: null
        })
      })
    );
    expect(result).toMatchObject({ claimed: 1, cleaned: 1, failed: 0 });
  });

  it("does not delete active assets", async () => {
    prisma.mediaAsset.findUnique.mockResolvedValueOnce({
      id: "00000000-0000-4000-8000-000000000002",
      publicId: "events/test/asset",
      resourceType: "IMAGE",
      status: "ACTIVE",
      expiresAt: new Date(Date.now() - 60_000)
    });

    const result = await processMediaCleanupBatch({ logger: logger as never });

    expect(destroyCloudinaryAsset).not.toHaveBeenCalled();
    expect(result.skipped).toBe(1);
  });

  it("defers pending assets until their expiry", async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    prisma.mediaAsset.findUnique.mockResolvedValueOnce({
      id: "00000000-0000-4000-8000-000000000002",
      publicId: "events/test/asset",
      resourceType: "IMAGE",
      status: "PENDING_UPLOAD",
      expiresAt
    });

    await processMediaCleanupBatch({ logger: logger as never });

    expect(destroyCloudinaryAsset).not.toHaveBeenCalled();
    expect(prisma.outboxMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ availableAt: expiresAt })
      })
    );
  });

  it("schedules retry when Cloudinary cleanup fails", async () => {
    destroyCloudinaryAsset.mockRejectedValueOnce(
      new Error("Cloudinary unavailable")
    );

    const result = await processMediaCleanupBatch({ logger: logger as never });

    expect(result.retried).toBe(1);
    expect(prisma.outboxMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastError: "MEDIA_CLEANUP_FAILED" })
      })
    );
  });
});
