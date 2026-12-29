import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma } = vi.hoisted(() => ({
  prisma: {
    $transaction: vi.fn(),
    user: { findUnique: vi.fn() },
    vybeProviderEntity: { findFirst: vi.fn() },
    vybeProviderPortfolioMedia: {
      findFirst: vi.fn(),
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
  withdrawMyProviderPortfolioMedia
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

describe("provider portfolio publication concurrency", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation(async (callback) =>
      callback(prisma)
    );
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

  it(
    "does not allow a reviewer-taken-down image to be republished",
    async () => {
      prisma.vybeProviderPortfolioMedia.findFirst.mockResolvedValueOnce(
        portfolioItem("TAKEN_DOWN")
      );

      await expect(
        setMyProviderPortfolioPublication({
          providerEntityId,
          portfolioMediaId,
          actorUserId: ownerUserId,
          action: "PUBLISH"
        })
      ).rejects.toMatchObject({
        code: "PROVIDER_PORTFOLIO_MEDIA_NOT_PUBLISHABLE"
      });

      expect(prisma.vybeProviderPortfolioMedia.updateMany).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    }
  );

  it(
    "uses a compare-and-set update so a concurrent takedown or withdrawal wins",
    async () => {
      prisma.vybeProviderPortfolioMedia.updateMany.mockResolvedValueOnce({
        count: 0
      });

      await expect(
        setMyProviderPortfolioPublication({
          providerEntityId,
          portfolioMediaId,
          actorUserId: ownerUserId,
          action: "PUBLISH"
        })
      ).rejects.toMatchObject({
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
    }
  );

  it(
    "publishes only when the expected moderation and publication states still match",
    async () => {
      await setMyProviderPortfolioPublication({
        providerEntityId,
        portfolioMediaId,
        actorUserId: ownerUserId,
        action: "PUBLISH"
      });

      expect(prisma.vybeProviderPortfolioMedia.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: portfolioMediaId,
            moderationStatus: "APPROVED",
            publicationStatus: "UNPUBLISHED"
          },
          data: expect.objectContaining({ publicationStatus: "PUBLISHED" })
        })
      );
      expect(prisma.auditLog.create).toHaveBeenCalledOnce();
    }
  );

  it(
    "uses compare-and-set when withdrawing so a concurrent takedown or publication change wins",
    async () => {
      prisma.vybeProviderPortfolioMedia.updateMany.mockResolvedValueOnce({
        count: 0
      });

      await expect(
        withdrawMyProviderPortfolioMedia({
          providerEntityId,
          portfolioMediaId,
          actorUserId: ownerUserId
        })
      ).rejects.toMatchObject({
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
    }
  );

  it(
    "records withdrawal only after the expected state is atomically changed",
    async () => {
      await withdrawMyProviderPortfolioMedia({
        providerEntityId,
        portfolioMediaId,
        actorUserId: ownerUserId
      });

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
    }
  );
});
