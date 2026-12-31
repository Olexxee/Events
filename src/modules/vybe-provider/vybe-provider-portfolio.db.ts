import type { VybeCategory } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";
import { assertActiveVerifiedAccount } from "../identity/identity.contracts.js";
import { assertProviderEntityAuthority } from "./vybe-provider-entity.authorization.js";

const PORTFOLIO_READABLE_ENTITY_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "ACTIVE",
  "SUSPENDED",
  "CLOSED"
] as const;

export async function listMyProviderPortfolio(input: {
  providerEntityId: string;
  actorUserId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: { subjectId: input.actorUserId, subjectType: "user" },
      allowedStatuses: PORTFOLIO_READABLE_ENTITY_STATUSES
    });
    return tx.vybeProviderPortfolioMedia.findMany({
      where: { providerEntityId: input.providerEntityId },
      include: {
        mediaAsset: {
          select: {
            id: true,
            status: true,
            resourceType: true,
            format: true,
            bytes: true,
            width: true,
            height: true,
            uploadedAt: true
          }
        }
      },
      orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }]
    });
  });
}

export async function withdrawMyProviderPortfolioMedia(input: {
  providerEntityId: string;
  portfolioMediaId: string;
  actorUserId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const entity = await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: { subjectId: input.actorUserId, subjectType: "user" },
      allowedStatuses: PORTFOLIO_READABLE_ENTITY_STATUSES
    });
    await tx.$queryRaw`SELECT id FROM vybe_provider_entities WHERE id = ${entity.id}::uuid FOR UPDATE`;
    const item = await tx.vybeProviderPortfolioMedia.findFirst({
      where: {
        id: input.portfolioMediaId,
        providerEntityId: input.providerEntityId
      }
    });
    if (!item) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_MEDIA_NOT_FOUND",
        "Provider portfolio media was not found",
        404
      );
    }
    if (item.moderationStatus === "WITHDRAWN") return item;
    const updatedCount = await tx.vybeProviderPortfolioMedia.updateMany({
      where: {
        id: item.id,
        moderationStatus: item.moderationStatus,
        publicationStatus: item.publicationStatus
      },
      data: {
        moderationStatus: "WITHDRAWN",
        isCover: false,
        publicationStatus:
          item.publicationStatus === "TAKEN_DOWN"
            ? "TAKEN_DOWN"
            : "UNPUBLISHED_BY_PROVIDER",
        unpublishedAt:
          item.publicationStatus === "PUBLISHED"
            ? new Date()
            : item.unpublishedAt
      }
    });
    if (updatedCount.count !== 1) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_WITHDRAWAL_CONFLICT",
        "This portfolio image changed while withdrawal was being saved",
        409
      );
    }
    const updated = await tx.vybeProviderPortfolioMedia.findUniqueOrThrow({
      where: { id: item.id }
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "user",
        action: "vybe.provider_portfolio_media.withdrawn",
        resourceType: "vybe_provider_portfolio_media",
        resourceId: item.id,
        metadata: { providerEntityId: input.providerEntityId }
      }
    });
    return updated;
  });
}

export async function setMyProviderPortfolioPublication(input: {
  providerEntityId: string;
  portfolioMediaId: string;
  actorUserId: string;
  action: "PUBLISH" | "UNPUBLISH";
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertActiveVerifiedAccount(tx, input.actorUserId);
    const entity = await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: { subjectId: input.actorUserId, subjectType: "user" },
      allowedStatuses:
        input.action === "PUBLISH"
          ? ["ACTIVE"]
          : ["DRAFT", "SUBMITTED", "ACTIVE", "SUSPENDED"]
    });
    await tx.$queryRaw`SELECT id FROM vybe_provider_entities WHERE id = ${entity.id}::uuid FOR UPDATE`;
    const item = await tx.vybeProviderPortfolioMedia.findFirst({
      where: {
        id: input.portfolioMediaId,
        providerEntityId: entity.id
      },
      include: { mediaAsset: true }
    });
    if (!item) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_MEDIA_NOT_FOUND",
        "Provider portfolio media was not found",
        404
      );
    }

    let publicationStatus: "PUBLISHED" | "UNPUBLISHED_BY_PROVIDER";
    if (input.action === "PUBLISH") {
      if (
        item.moderationStatus !== "APPROVED" ||
        item.publicationStatus === "TAKEN_DOWN" ||
        item.mediaAsset.status !== "ACTIVE" ||
        item.mediaAsset.scanStatus !== "CLEAN" ||
        item.mediaAsset.purpose !== "VYBE_PROVIDER_PORTFOLIO" ||
        item.mediaAsset.accessScope !== "PUBLIC_MEDIA"
      ) {
        throw new AppError(
          "PROVIDER_PORTFOLIO_MEDIA_NOT_PUBLISHABLE",
          "Only approved, active portfolio images that have not been taken down can be published",
          409
        );
      }
      const profile = await tx.vybeProviderProfile.findUnique({
        where: { providerEntityId: entity.id },
        include: {
          approvals: {
            where: {
              status: "ACTIVE",
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
            },
            select: { category: true }
          }
        }
      });
      const activeCategories =
        profile?.approvals.map((approval) => approval.category) ?? [];
      if (
        activeCategories.length === 0 ||
        (item.category !== null && !activeCategories.includes(item.category))
      ) {
        throw new AppError(
          "PROVIDER_PORTFOLIO_CATEGORY_NOT_APPROVED",
          "The Provider Entity must have an active approval for this portfolio category",
          409
        );
      }
      publicationStatus = "PUBLISHED";
    } else {
      if (item.publicationStatus === "TAKEN_DOWN") return item;
      publicationStatus = "UNPUBLISHED_BY_PROVIDER";
    }

    const updatedCount = await tx.vybeProviderPortfolioMedia.updateMany({
      where: {
        id: item.id,
        moderationStatus: item.moderationStatus,
        publicationStatus: item.publicationStatus
      },
      data: {
        publicationStatus,
        ...(input.action === "UNPUBLISH" ? { isCover: false } : {}),
        publishedAt: input.action === "PUBLISH" ? new Date() : item.publishedAt,
        unpublishedAt: input.action === "UNPUBLISH" ? new Date() : null
      }
    });
    if (updatedCount.count !== 1) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_PUBLICATION_CONFLICT",
        "This portfolio image changed while its publication state was being updated",
        409
      );
    }
    const updated = await tx.vybeProviderPortfolioMedia.findUniqueOrThrow({
      where: { id: item.id }
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "user",
        action:
          input.action === "PUBLISH"
            ? "vybe.provider_portfolio_media.published"
            : "vybe.provider_portfolio_media.unpublished",
        resourceType: "vybe_provider_portfolio_media",
        resourceId: item.id,
        metadata: {
          providerEntityId: entity.id,
          category: item.category
        }
      }
    });
    return updated;
  });
}

export async function listProviderPortfolioModerationQueue(input: {
  moderationStatus?: "PENDING_REVIEW" | "APPROVED" | "REJECTED";
  limit: number;
}) {
  return getPrismaClient().vybeProviderPortfolioMedia.findMany({
    where: {
      moderationStatus: input.moderationStatus ?? "PENDING_REVIEW"
    },
    include: {
      providerEntity: {
        select: {
          id: true,
          displayName: true,
          status: true
        }
      },
      rightsAttestedBy: {
        select: { id: true, profile: { select: { displayName: true } } }
      },
      mediaAsset: {
        select: {
          id: true,
          status: true,
          resourceType: true,
          format: true,
          bytes: true,
          width: true,
          height: true,
          uploadedAt: true
        }
      }
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: input.limit
  });
}

export async function moderateProviderPortfolioMedia(input: {
  portfolioMediaId: string;
  reviewerUserId: string;
  decision: "APPROVE" | "REJECT" | "TAKE_DOWN";
  reason?: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const item = await tx.vybeProviderPortfolioMedia.findUnique({
      where: { id: input.portfolioMediaId },
      include: {
        providerEntity: {
          select: {
            id: true,
            individualOwnerUserId: true,
            representativeUserId: true
          }
        },
        mediaAsset: {
          select: {
            id: true,
            status: true,
            purpose: true,
            accessScope: true,
            scanStatus: true
          }
        }
      }
    });
    if (!item) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_MEDIA_NOT_FOUND",
        "Provider portfolio media was not found",
        404
      );
    }
    await tx.$queryRaw`SELECT id FROM vybe_provider_entities WHERE id = ${item.providerEntityId}::uuid FOR UPDATE`;
    const lockedItem = await tx.vybeProviderPortfolioMedia.findUnique({
      where: { id: item.id },
      include: {
        providerEntity: {
          select: {
            id: true,
            individualOwnerUserId: true,
            representativeUserId: true
          }
        },
        mediaAsset: {
          select: {
            id: true,
            status: true,
            purpose: true,
            accessScope: true,
            scanStatus: true
          }
        }
      }
    });
    if (!lockedItem) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_MEDIA_NOT_FOUND",
        "Provider portfolio media was not found",
        404
      );
    }
    if (
      lockedItem.rightsAttestedByUserId === input.reviewerUserId ||
      lockedItem.providerEntity.individualOwnerUserId ===
        input.reviewerUserId ||
      lockedItem.providerEntity.representativeUserId === input.reviewerUserId
    ) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_REVIEW_CONFLICT",
        "A provider or portfolio submitter cannot review their own media",
        403
      );
    }

    let moderationStatus: "APPROVED" | "REJECTED" = "APPROVED";
    let publicationStatus = lockedItem.publicationStatus;
    if (input.decision === "TAKE_DOWN") {
      if (lockedItem.publicationStatus !== "PUBLISHED") {
        throw new AppError(
          "PROVIDER_PORTFOLIO_MEDIA_NOT_PUBLISHED",
          "Only published portfolio media can be taken down",
          409
        );
      }
      publicationStatus = "TAKEN_DOWN";
    } else {
      if (lockedItem.moderationStatus !== "PENDING_REVIEW") {
        throw new AppError(
          "PROVIDER_PORTFOLIO_MEDIA_ALREADY_REVIEWED",
          "This portfolio image has already been reviewed",
          409
        );
      }
      if (
        input.decision === "APPROVE" &&
        (lockedItem.mediaAsset.status !== "ACTIVE" ||
          lockedItem.mediaAsset.purpose !== "VYBE_PROVIDER_PORTFOLIO" ||
          lockedItem.mediaAsset.accessScope !== "PUBLIC_MEDIA" ||
          lockedItem.mediaAsset.scanStatus !== "CLEAN")
      ) {
        throw new AppError(
          "PROVIDER_PORTFOLIO_MEDIA_NOT_REVIEWABLE",
          "The portfolio image is not in a valid state for approval",
          409
        );
      }
      moderationStatus = input.decision === "APPROVE" ? "APPROVED" : "REJECTED";
      if (moderationStatus === "REJECTED") {
        publicationStatus = "UNPUBLISHED";
      }
    }

    const now = new Date();
    const updatedCount = await tx.vybeProviderPortfolioMedia.updateMany({
      where: {
        id: lockedItem.id,
        ...(input.decision === "TAKE_DOWN"
          ? {
              moderationStatus: "APPROVED",
              publicationStatus: "PUBLISHED"
            }
          : {
              moderationStatus: "PENDING_REVIEW",
              publicationStatus: lockedItem.publicationStatus
            })
      },
      data: {
        moderationStatus,
        publicationStatus,
        ...(input.decision === "REJECT" || input.decision === "TAKE_DOWN"
          ? { isCover: false }
          : {}),
        moderatedByUserId: input.reviewerUserId,
        moderatedAt: now,
        moderationReason: input.reason ?? null,
        ...(input.decision === "TAKE_DOWN" ? { unpublishedAt: now } : {})
      }
    });
    if (updatedCount.count !== 1) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_MEDIA_REVIEW_CONFLICT",
        "This portfolio image changed while the review decision was being saved",
        409
      );
    }
    const updated = await tx.vybeProviderPortfolioMedia.findUniqueOrThrow({
      where: { id: lockedItem.id }
    });
    await tx.auditLog.create({
      data: {
        actorId: input.reviewerUserId,
        actorType: "user",
        action:
          input.decision === "TAKE_DOWN"
            ? "vybe.provider_portfolio_media.taken_down"
            : input.decision === "APPROVE"
              ? "vybe.provider_portfolio_media.approved"
              : "vybe.provider_portfolio_media.rejected",
        resourceType: "vybe_provider_portfolio_media",
        resourceId: lockedItem.id,
        metadata: {
          providerEntityId: lockedItem.providerEntityId,
          category: lockedItem.category,
          reason: input.reason ?? null
        }
      }
    });
    return updated;
  });
}

export async function getProviderPortfolioMediaForReviewerDownload(input: {
  portfolioMediaId: string;
  reviewerUserId: string;
}) {
  return getPrismaClient().$transaction(async (tx) => {
    const item = await tx.vybeProviderPortfolioMedia.findUnique({
      where: { id: input.portfolioMediaId },
      include: {
        providerEntity: {
          select: {
            id: true,
            individualOwnerUserId: true,
            representativeUserId: true
          }
        },
        mediaAsset: {
          select: {
            id: true,
            publicId: true,
            resourceType: true,
            format: true,
            bytes: true,
            status: true,
            purpose: true,
            accessScope: true,
            scanStatus: true
          }
        }
      }
    });

    let deniedReason: string | null = null;
    if (!item) {
      deniedReason = "portfolio_media_not_found";
    } else if (
      item.rightsAttestedByUserId === input.reviewerUserId ||
      item.providerEntity.individualOwnerUserId === input.reviewerUserId ||
      item.providerEntity.representativeUserId === input.reviewerUserId
    ) {
      deniedReason = "self_review_forbidden";
    } else if (item.moderationStatus === "WITHDRAWN") {
      deniedReason = "portfolio_media_withdrawn";
    } else if (
      !item.mediaAsset ||
      item.mediaAsset.status !== "ACTIVE" ||
      item.mediaAsset.scanStatus !== "CLEAN" ||
      item.mediaAsset.purpose !== "VYBE_PROVIDER_PORTFOLIO" ||
      item.mediaAsset.accessScope !== "PUBLIC_MEDIA" ||
      item.mediaAsset.resourceType !== "IMAGE" ||
      item.mediaAsset.format === null ||
      !["jpg", "jpeg", "png", "webp", "avif"].includes(
        item.mediaAsset.format
      )
    ) {
      deniedReason = "portfolio_media_not_reviewable";
    }

    await tx.auditLog.create({
      data: {
        actorId: input.reviewerUserId,
        actorType: "user",
        action: "vybe.provider_portfolio_media.content",
        resourceType: "vybe_provider_portfolio_media",
        resourceId: input.portfolioMediaId,
        outcome: deniedReason ? "denied" : "authorized",
        metadata: {
          accessMode: "REVIEWER",
          ...(item ? { providerEntityId: item.providerEntityId } : {}),
          ...(deniedReason ? { reason: deniedReason } : {})
        }
      }
    });

    if (deniedReason || !item?.mediaAsset || !item.mediaAsset.format) return null;
    return {
      id: item.mediaAsset.id,
      publicId: item.mediaAsset.publicId,
      resourceType: "IMAGE" as const,
      format: item.mediaAsset.format,
      bytes: item.mediaAsset.bytes
    };
  });
}

export async function recordProviderPortfolioMediaReviewAccessOutcome(input: {
  portfolioMediaId: string;
  reviewerUserId: string;
  outcome: "denied" | "success" | "failed";
  reason?: string;
}) {
  await getPrismaClient().auditLog.create({
    data: {
      actorId: input.reviewerUserId,
      actorType: "user",
      action: "vybe.provider_portfolio_media.content",
      resourceType: "vybe_provider_portfolio_media",
      resourceId: input.portfolioMediaId,
      outcome: input.outcome,
      metadata: {
        accessMode: "REVIEWER",
        phase: input.outcome === "denied" ? "authorization" : "media_stream",
        ...(input.reason ? { reason: input.reason } : {})
      }
    }
  });
}

export async function listPublishedProviderPortfolio(input: {
  providerEntityId: string;
  category?: VybeCategory;
}) {
  const prisma = getPrismaClient();
  const entity = await prisma.vybeProviderEntity.findFirst({
    where: { id: input.providerEntityId, status: "ACTIVE" },
    include: {
      profile: {
        include: {
          approvals: {
            where: {
              status: "ACTIVE",
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
            },
            select: { category: true }
          }
        }
      }
    }
  });
  if (!entity?.profile || entity.profile.approvals.length === 0) return [];
  const activeCategories = entity.profile.approvals.map(
    (approval) => approval.category
  );
  const items = await prisma.vybeProviderPortfolioMedia.findMany({
    where: {
      providerEntityId: entity.id,
      moderationStatus: "APPROVED",
      publicationStatus: "PUBLISHED",
      ...(input.category ? { category: input.category } : {}),
      mediaAsset: {
        is: {
          status: "ACTIVE",
          purpose: "VYBE_PROVIDER_PORTFOLIO",
          accessScope: "PUBLIC_MEDIA",
          scanStatus: "CLEAN"
        }
      }
    },
    include: {
      mediaAsset: {
        select: {
          id: true,
          format: true,
          width: true,
          height: true
        }
      }
    },
    orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }]
  });
  return items
    .filter(
      (item) =>
        item.category === null || activeCategories.includes(item.category)
    )
    .map((item) => ({
      id: item.id,
      providerEntityId: item.providerEntityId,
      category: item.category,
      caption: item.caption,
      altText: item.altText,
      createdAt: item.createdAt,
      displayOrder: item.displayOrder,
      isCover: item.isCover,
      contentPath: `/media/provider-portfolio/${item.id}/content`,
      media: item.mediaAsset
    }));
}

export async function getPublishedProviderPortfolioMediaForDelivery(
  portfolioMediaId: string
) {
  const item = await getPrismaClient().vybeProviderPortfolioMedia.findFirst({
    where: {
      id: portfolioMediaId,
      moderationStatus: "APPROVED",
      publicationStatus: "PUBLISHED",
      providerEntity: {
        is: {
          status: "ACTIVE",
          profile: {
            is: {
              approvals: {
                some: {
                  status: "ACTIVE",
                  OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
                }
              }
            }
          }
        }
      },
      mediaAsset: {
        is: {
          status: "ACTIVE",
          purpose: "VYBE_PROVIDER_PORTFOLIO",
          accessScope: "PUBLIC_MEDIA",
          scanStatus: "CLEAN"
        }
      }
    },
    include: {
      mediaAsset: {
        select: {
          id: true,
          publicId: true,
          resourceType: true,
          format: true,
          bytes: true
        }
      },
      providerEntity: {
        include: {
          profile: {
            include: {
              approvals: {
                where: {
                  status: "ACTIVE",
                  OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
                },
                select: { category: true }
              }
            }
          }
        }
      }
    }
  });
  if (
    !item ||
    !item.providerEntity.profile ||
    item.mediaAsset.resourceType !== "IMAGE" ||
    !item.mediaAsset.format
  ) {
    return null;
  }
  const categories = item.providerEntity.profile.approvals.map(
    (approval) => approval.category
  );
  if (item.category !== null && !categories.includes(item.category))
    return null;
  if (item.category === null && categories.length === 0) return null;
  return {
    id: item.mediaAsset.id,
    publicId: item.mediaAsset.publicId,
    resourceType: "IMAGE" as const,
    format: item.mediaAsset.format,
    bytes: item.mediaAsset.bytes
  };
}

export async function reorderMyProviderPortfolio(input: {
  providerEntityId: string;
  actorUserId: string;
  orderedPortfolioMediaIds: string[];
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const entity = await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: { subjectId: input.actorUserId, subjectType: "user" },
      allowedStatuses: PORTFOLIO_READABLE_ENTITY_STATUSES
    });
    await tx.$queryRaw`SELECT id FROM vybe_provider_entities WHERE id = ${entity.id}::uuid FOR UPDATE`;
    const current = await tx.vybeProviderPortfolioMedia.findMany({
      where: {
        providerEntityId: input.providerEntityId,
        moderationStatus: { not: "WITHDRAWN" }
      },
      select: { id: true },
      orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }]
    });
    const requested = input.orderedPortfolioMediaIds;
    const currentIds = new Set(current.map((item) => item.id));
    if (
      requested.length !== current.length ||
      new Set(requested).size !== requested.length ||
      requested.some((id) => !currentIds.has(id))
    ) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_ORDER_CONFLICT",
        "The order must contain every current, non-withdrawn portfolio item exactly once",
        409
      );
    }
    for (const [displayOrder, id] of requested.entries()) {
      await tx.vybeProviderPortfolioMedia.update({
        where: { id },
        data: { displayOrder }
      });
    }
    return tx.vybeProviderPortfolioMedia.findMany({
      where: { providerEntityId: input.providerEntityId },
      include: {
        mediaAsset: {
          select: {
            id: true,
            status: true,
            resourceType: true,
            format: true,
            bytes: true,
            width: true,
            height: true,
            uploadedAt: true
          }
        }
      },
      orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }]
    });
  });
}

export async function setMyProviderPortfolioCover(input: {
  providerEntityId: string;
  portfolioMediaId: string;
  actorUserId: string;
  action: "SET" | "CLEAR";
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertActiveVerifiedAccount(tx, input.actorUserId);
    const entity = await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: { subjectId: input.actorUserId, subjectType: "user" },
      allowedStatuses: ["ACTIVE"]
    });
    await tx.$queryRaw`SELECT id FROM vybe_provider_entities WHERE id = ${entity.id}::uuid FOR UPDATE`;
    const item = await tx.vybeProviderPortfolioMedia.findFirst({
      where: { id: input.portfolioMediaId, providerEntityId: entity.id },
      include: { mediaAsset: true }
    });
    if (!item) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_MEDIA_NOT_FOUND",
        "Provider portfolio media was not found",
        404
      );
    }
    if (input.action === "CLEAR") {
      await tx.vybeProviderPortfolioMedia.updateMany({
        where: { id: item.id, providerEntityId: entity.id, isCover: true },
        data: { isCover: false }
      });
    } else {
      const profile = await tx.vybeProviderProfile.findUnique({
        where: { providerEntityId: entity.id },
        include: {
          approvals: {
            where: {
              status: "ACTIVE",
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
            },
            select: { category: true }
          }
        }
      });
      const activeCategories =
        profile?.approvals.map((approval) => approval.category) ?? [];
      if (
        item.moderationStatus !== "APPROVED" ||
        item.publicationStatus !== "PUBLISHED" ||
        item.mediaAsset.status !== "ACTIVE" ||
        item.mediaAsset.scanStatus !== "CLEAN" ||
        item.mediaAsset.purpose !== "VYBE_PROVIDER_PORTFOLIO" ||
        item.mediaAsset.accessScope !== "PUBLIC_MEDIA" ||
        activeCategories.length === 0 ||
        (item.category !== null && !activeCategories.includes(item.category))
      ) {
        throw new AppError(
          "PROVIDER_PORTFOLIO_COVER_NOT_ELIGIBLE",
          "A cover must be approved, published, clean, active and category-eligible",
          409
        );
      }
      await tx.vybeProviderPortfolioMedia.updateMany({
        where: { providerEntityId: entity.id, isCover: true },
        data: { isCover: false }
      });
      await tx.vybeProviderPortfolioMedia.update({
        where: { id: item.id },
        data: { isCover: true }
      });
    }
    const updated = await tx.vybeProviderPortfolioMedia.findUniqueOrThrow({
      where: { id: item.id }
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "user",
        action:
          input.action === "SET"
            ? "vybe.provider_portfolio_cover.set"
            : "vybe.provider_portfolio_cover.cleared",
        resourceType: "vybe_provider_portfolio_media",
        resourceId: item.id,
        metadata: { providerEntityId: entity.id }
      }
    });
    return updated;
  });
}
