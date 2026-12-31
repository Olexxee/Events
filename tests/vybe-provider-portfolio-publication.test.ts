import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma } = vi.hoisted(() => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    user: { findUnique: vi.fn() },
    vybeProviderEntity: { findFirst: vi.fn() },
    vybeProviderPortfolioMedia: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn()
    },
    vybeProviderProfile: { findUnique: vi.fn() },
    auditLog: { create: vi.fn() }
  }
}));

vi.mock("../src/infrastructure/database/prisma.js", () => ({
  getPrismaClient: () => prisma
}));

import {
  setMyProviderPortfolioPublication,
  withdrawMyProviderPortfolioMedia,
  reorderMyProviderPortfolio,
  setMyProviderPortfolioCover,
  getProviderPortfolioMediaForReviewerDownload,
  recordProviderPortfolioMediaReviewAccessOutcome
} from "../src/modules/vybe-provider/vybe-provider-portfolio.db.js";

const ownerUserId = "00000000-0000-4000-8000-000000000001";
const providerEntityId = "00000000-0000-4000-8000-000000000002";
const portfolioMediaId = "00000000-0000-4000-8000-000000000003";

function portfolioItem(publicationStatus: string) {
  return {
    id: portfolioMediaId,
    providerEntityId,
    moderationStatus: "APPROVED",
    publicationStatus,
    publishedAt: null,
    unpublishedAt: null,
    category: "DINING",
    mediaAsset: {
      status: "ACTIVE",
      scanStatus: "CLEAN",
      purpose: "VYBE_PROVIDER_PORTFOLIO",
      accessScope: "PUBLIC_MEDIA"
    }
  };
}

function publish() {
  return setMyProviderPortfolioPublication({
    providerEntityId,
    portfolioMediaId,
    actorUserId: ownerUserId,
    action: "PUBLISH"
  });
}

function withdraw() {
  return withdrawMyProviderPortfolioMedia({
    providerEntityId,
    portfolioMediaId,
    actorUserId: ownerUserId
  });
}

describe("provider portfolio publication concurrency", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(async (callback) =>
      callback(prisma)
    );
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.vybeProviderPortfolioMedia.findMany.mockResolvedValue([
      { id: portfolioMediaId },
      { id: "00000000-0000-4000-8000-000000000004" }
    ]);
    prisma.user.findUnique.mockResolvedValue({
      status: "ACTIVE",
      emailVerifiedAt: new Date()
    });
    prisma.vybeProviderEntity.findFirst.mockResolvedValue({
      id: providerEntityId,
      ownershipType: "INDIVIDUAL",
      individualOwnerUserId: ownerUserId,
      status: "ACTIVE"
    });
    prisma.vybeProviderProfile.findUnique.mockResolvedValue({
      approvals: [{ category: "DINING" }]
    });
    prisma.vybeProviderPortfolioMedia.findFirst.mockResolvedValue(
      portfolioItem("UNPUBLISHED")
    );
    prisma.vybeProviderPortfolioMedia.updateMany.mockResolvedValue({
      count: 1
    });
    prisma.vybeProviderPortfolioMedia.findUniqueOrThrow.mockResolvedValue(
      portfolioItem("PUBLISHED")
    );
    prisma.vybeProviderPortfolioMedia.update.mockResolvedValue(
      portfolioItem("UNPUBLISHED_BY_PROVIDER")
    );
    prisma.auditLog.create.mockResolvedValue({});
  });

  it("blocks republishing reviewer-taken-down media", async () => {
    prisma.vybeProviderPortfolioMedia.findFirst.mockResolvedValueOnce(
      portfolioItem("TAKEN_DOWN")
    );

    await expect(publish()).rejects.toMatchObject({
      code: "PROVIDER_PORTFOLIO_MEDIA_NOT_PUBLISHABLE"
    });

    expect(prisma.vybeProviderPortfolioMedia.updateMany).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it("detects a concurrent publish or takedown", async () => {
    prisma.vybeProviderPortfolioMedia.updateMany.mockResolvedValueOnce({
      count: 0
    });

    await expect(publish()).rejects.toMatchObject({
      code: "PROVIDER_PORTFOLIO_PUBLICATION_CONFLICT"
    });

    expect(prisma.vybeProviderPortfolioMedia.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: portfolioMediaId,
          moderationStatus: "APPROVED",
          publicationStatus: "UNPUBLISHED"
        }
      })
    );
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it("publishes only when expected states still match", async () => {
    await publish();

    expect(prisma.vybeProviderPortfolioMedia.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: portfolioMediaId,
          moderationStatus: "APPROVED",
          publicationStatus: "UNPUBLISHED"
        },
        data: expect.objectContaining({
          publicationStatus: "PUBLISHED"
        })
      })
    );
    expect(prisma.auditLog.create).toHaveBeenCalledOnce();
  });

  it("detects a concurrent withdrawal or publication change", async () => {
    prisma.vybeProviderPortfolioMedia.updateMany.mockResolvedValueOnce({
      count: 0
    });

    await expect(withdraw()).rejects.toMatchObject({
      code: "PROVIDER_PORTFOLIO_WITHDRAWAL_CONFLICT"
    });

    expect(prisma.vybeProviderPortfolioMedia.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: portfolioMediaId,
          moderationStatus: "APPROVED",
          publicationStatus: "UNPUBLISHED"
        },
        data: expect.objectContaining({
          moderationStatus: "WITHDRAWN",
          publicationStatus: "UNPUBLISHED_BY_PROVIDER"
        })
      })
    );
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it("records withdrawal only after the atomic state change", async () => {
    await withdraw();

    expect(prisma.vybeProviderPortfolioMedia.updateMany).toHaveBeenCalledOnce();
    expect(
      prisma.vybeProviderPortfolioMedia.findUniqueOrThrow
    ).toHaveBeenCalledWith({
      where: { id: portfolioMediaId }
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "vybe.provider_portfolio_media.withdrawn"
        })
      })
    );
  });
});

describe("provider portfolio curation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(async (callback) =>
      callback(prisma)
    );
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.user.findUnique.mockResolvedValue({
      status: "ACTIVE",
      emailVerifiedAt: new Date()
    });
    prisma.vybeProviderEntity.findFirst.mockResolvedValue({
      id: providerEntityId,
      ownershipType: "INDIVIDUAL",
      individualOwnerUserId: ownerUserId,
      status: "ACTIVE"
    });
    prisma.vybeProviderProfile.findUnique.mockResolvedValue({
      approvals: [{ category: "DINING" }]
    });
    prisma.vybeProviderPortfolioMedia.findMany.mockResolvedValue([
      { id: portfolioMediaId },
      { id: "00000000-0000-4000-8000-000000000004" }
    ]);
    prisma.vybeProviderPortfolioMedia.findFirst.mockResolvedValue({
      ...portfolioItem("PUBLISHED"),
      mediaAsset: {
        status: "ACTIVE",
        scanStatus: "CLEAN",
        purpose: "VYBE_PROVIDER_PORTFOLIO",
        accessScope: "PUBLIC_MEDIA"
      }
    });
    prisma.vybeProviderPortfolioMedia.updateMany.mockResolvedValue({
      count: 1
    });
    prisma.vybeProviderPortfolioMedia.update.mockResolvedValue({
      ...portfolioItem("PUBLISHED"),
      isCover: true
    });
    prisma.vybeProviderPortfolioMedia.findUniqueOrThrow.mockResolvedValue({
      ...portfolioItem("PUBLISHED"),
      isCover: true
    });
    prisma.auditLog.create.mockResolvedValue({});
  });

  it("rejects duplicate or incomplete reorder payloads", async () => {
    await expect(
      reorderMyProviderPortfolio({
        providerEntityId,
        actorUserId: ownerUserId,
        orderedPortfolioMediaIds: [portfolioMediaId, portfolioMediaId]
      })
    ).rejects.toMatchObject({ code: "PROVIDER_PORTFOLIO_ORDER_CONFLICT" });
    expect(prisma.vybeProviderPortfolioMedia.update).not.toHaveBeenCalled();
  });

  it("persists a complete portfolio order after locking the entity", async () => {
    const secondId = "00000000-0000-4000-8000-000000000004";
    await reorderMyProviderPortfolio({
      providerEntityId,
      actorUserId: ownerUserId,
      orderedPortfolioMediaIds: [secondId, portfolioMediaId]
    });
    expect(prisma.$queryRaw).toHaveBeenCalledOnce();
    expect(prisma.vybeProviderPortfolioMedia.update).toHaveBeenNthCalledWith(
      1,
      { where: { id: secondId }, data: { displayOrder: 0 } }
    );
    expect(prisma.vybeProviderPortfolioMedia.update).toHaveBeenNthCalledWith(
      2,
      { where: { id: portfolioMediaId }, data: { displayOrder: 1 } }
    );
  });

  it("sets a cover only on eligible published media and clears the prior cover", async () => {
    await setMyProviderPortfolioCover({
      providerEntityId,
      portfolioMediaId,
      actorUserId: ownerUserId,
      action: "SET"
    });
    expect(prisma.$queryRaw).toHaveBeenCalledOnce();
    expect(prisma.vybeProviderPortfolioMedia.updateMany).toHaveBeenCalledWith({
      where: { providerEntityId, isCover: true },
      data: { isCover: false }
    });
    expect(prisma.vybeProviderPortfolioMedia.update).toHaveBeenCalledWith({
      where: { id: portfolioMediaId },
      data: { isCover: true }
    });
  });

  it("rejects a cover candidate that is not published", async () => {
    prisma.vybeProviderPortfolioMedia.findFirst.mockResolvedValueOnce({
      ...portfolioItem("UNPUBLISHED"),
      mediaAsset: {
        status: "ACTIVE",
        scanStatus: "CLEAN",
        purpose: "VYBE_PROVIDER_PORTFOLIO",
        accessScope: "PUBLIC_MEDIA"
      }
    });
    await expect(
      setMyProviderPortfolioCover({
        providerEntityId,
        portfolioMediaId,
        actorUserId: ownerUserId,
        action: "SET"
      })
    ).rejects.toMatchObject({ code: "PROVIDER_PORTFOLIO_COVER_NOT_ELIGIBLE" });
    expect(prisma.vybeProviderPortfolioMedia.updateMany).not.toHaveBeenCalled();
  });
});

describe("provider portfolio reviewer media access", () => {
  const reviewerUserId = "00000000-0000-4000-8000-000000000009";

  beforeEach(() => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(async (callback) =>
      callback(prisma)
    );
    prisma.auditLog.create.mockResolvedValue({});
  });

  it("authorizes clean showcase media for a reviewer and records access", async () => {
    prisma.vybeProviderPortfolioMedia.findUnique.mockResolvedValue({
      id: portfolioMediaId,
      providerEntityId,
      rightsAttestedByUserId: ownerUserId,
      moderationStatus: "PENDING_REVIEW",
      providerEntity: {
        id: providerEntityId,
        individualOwnerUserId: ownerUserId,
        representativeUserId: null
      },
      mediaAsset: {
        id: "00000000-0000-4000-8000-000000000010",
        publicId: "vybe/provider-showcase/item",
        resourceType: "IMAGE",
        format: "webp",
        bytes: 1200,
        status: "ACTIVE",
        purpose: "VYBE_PROVIDER_PORTFOLIO",
        accessScope: "PUBLIC_MEDIA",
        scanStatus: "CLEAN"
      }
    });

    await expect(
      getProviderPortfolioMediaForReviewerDownload({
        portfolioMediaId,
        reviewerUserId
      })
    ).resolves.toMatchObject({
      publicId: "vybe/provider-showcase/item",
      resourceType: "IMAGE",
      format: "webp"
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "vybe.provider_portfolio_media.content",
          outcome: "authorized",
          metadata: expect.objectContaining({ accessMode: "REVIEWER" })
        })
      })
    );
  });

  it("denies self-review and records the denial", async () => {
    prisma.vybeProviderPortfolioMedia.findUnique.mockResolvedValue({
      id: portfolioMediaId,
      providerEntityId,
      rightsAttestedByUserId: reviewerUserId,
      moderationStatus: "PENDING_REVIEW",
      providerEntity: {
        id: providerEntityId,
        individualOwnerUserId: ownerUserId,
        representativeUserId: null
      },
      mediaAsset: {
        id: "00000000-0000-4000-8000-000000000010",
        publicId: "vybe/provider-showcase/item",
        resourceType: "IMAGE",
        format: "webp",
        bytes: 1200,
        status: "ACTIVE",
        purpose: "VYBE_PROVIDER_PORTFOLIO",
        accessScope: "PUBLIC_MEDIA",
        scanStatus: "CLEAN"
      }
    });

    await expect(
      getProviderPortfolioMediaForReviewerDownload({
        portfolioMediaId,
        reviewerUserId
      })
    ).resolves.toBeNull();
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          outcome: "denied",
          metadata: expect.objectContaining({
            reason: "self_review_forbidden"
          })
        })
      })
    );
  });

  it("records the completed media stream outcome", async () => {
    await recordProviderPortfolioMediaReviewAccessOutcome({
      portfolioMediaId,
      reviewerUserId,
      outcome: "success"
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "vybe.provider_portfolio_media.content",
          outcome: "success",
          metadata: expect.objectContaining({ phase: "media_stream" })
        })
      })
    );
  });
});
