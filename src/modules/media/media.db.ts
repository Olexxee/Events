import type { Prisma, VybeCategory } from "@prisma/client";
import { requireOrganizationScope } from "../vybe-provider/vybe-provider-ownership.js";
import { AppError } from "../../shared/errors/app-error.js";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { assertOrganizationAuthority } from "../organizations/organizations.contracts.js";
import { assertProviderEntityAuthority } from "../vybe-provider/vybe-provider-entity.authorization.js";
import { assertActiveVerifiedAccount } from "../identity/identity.contracts.js";

export async function assertPrivateEvidenceAssets(
  tx: Prisma.TransactionClient,
  organizationId: string,
  evidence: { mediaAssetId: string }[],
  purpose: "VYBE_PROVIDER_EVIDENCE" | "VYBE_INVENTORY_EVIDENCE"
) {
  if (evidence.length === 0) return;
  const prefix =
    purpose === "VYBE_PROVIDER_EVIDENCE"
      ? "VYBE_PROVIDER_EVIDENCE"
      : "VYBE_INVENTORY_EVIDENCE";
  const assetIds = evidence.map((item) => item.mediaAssetId);
  if (new Set(assetIds).size !== assetIds.length) {
    throw new AppError(
      `${prefix}_ASSET_DUPLICATE`,
      "Each evidence file must be attached only once",
      409
    );
  }
  const assets = await tx.mediaAsset.findMany({
    where: { id: { in: assetIds } },
    select: {
      id: true,
      organizationId: true,
      ownerUserId: true,
      owner: { select: { status: true } },
      cloudinaryAssetId: true,
      uploadedAt: true,
      accessScope: true,
      purpose: true,
      status: true,
      scanStatus: true,
      resourceType: true,
      format: true
    }
  });
  if (assets.length !== assetIds.length) {
    throw new AppError(
      `${prefix}_ASSET_INVALID`,
      "One or more evidence files are unavailable",
      422
    );
  }
  for (const asset of assets) {
    if (
      asset.organizationId !== organizationId ||
      asset.owner.status !== "ACTIVE" ||
      !asset.cloudinaryAssetId ||
      !asset.uploadedAt ||
      asset.accessScope !== "PRIVATE_EVIDENCE" ||
      asset.purpose !== purpose ||
      asset.status !== "ACTIVE" ||
      asset.scanStatus !== "CLEAN" ||
      !["IMAGE", "DOCUMENT"].includes(asset.resourceType) ||
      !["jpg", "png", "pdf"].includes(asset.format ?? "")
    ) {
      throw new AppError(
        `${prefix}_ASSET_INVALID`,
        "Evidence files must be clean, active private assets belonging to this organization",
        422
      );
    }
  }
  const uploaderMemberships = await tx.organizationMembership.findMany({
    where: {
      organizationId,
      userId: { in: assets.map((asset) => asset.ownerUserId) },
      status: "ACTIVE",
      role: { in: ["OWNER", "ADMIN"] }
    },
    select: { userId: true }
  });
  const activeUploaderIds = new Set(
    uploaderMemberships.map((membership) => membership.userId)
  );
  if (assets.some((asset) => !activeUploaderIds.has(asset.ownerUserId))) {
    throw new AppError(
      `${prefix}_UPLOADER_INVALID`,
      "Evidence must be uploaded by an active organization owner or admin",
      403
    );
  }
  const providerAttachments = await tx.vybeProviderEvidence.findMany({
    where: { mediaAssetId: { in: assetIds } },
    select: { mediaAssetId: true }
  });
  const inventoryAttachments = await tx.vybeInventoryEvidence.findMany({
    where: { mediaAssetId: { in: assetIds } },
    select: { mediaAssetId: true }
  });
  if (providerAttachments.length > 0 || inventoryAttachments.length > 0) {
    throw new AppError(
      `${prefix}_ASSET_ALREADY_ATTACHED`,
      "An evidence file cannot be reused across evidence records",
      409
    );
  }
}

export async function createPendingMediaAsset(input: {
  id: string;
  organizationId: string;
  ownerUserId: string;
  resourceType: "IMAGE" | "VIDEO" | "DOCUMENT";
  purpose: string;
  accessScope?: "PUBLIC_MEDIA" | "PRIVATE_EVIDENCE";
  scanStatus?: "NOT_REQUIRED" | "PENDING" | "CLEAN";
  publicId: string;
  expiresAt: Date;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertOrganizationAuthority(tx, {
      organizationId: input.organizationId,
      userId: input.ownerUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });
    const asset = await tx.mediaAsset.create({
      data: {
        id: input.id,
        organizationId: input.organizationId,
        ownerUserId: input.ownerUserId,
        resourceType: input.resourceType,
        purpose: input.purpose,
        accessScope: input.accessScope ?? "PUBLIC_MEDIA",
        scanStatus: input.scanStatus ?? "NOT_REQUIRED",
        publicId: input.publicId,
        expiresAt: input.expiresAt
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "media_asset",
        aggregateId: input.id,
        eventType: "MediaAssetCleanupRequested",
        deduplicationKey: `media-asset-cleanup:${input.id}`,
        payload: { mediaAssetId: input.id },
        availableAt: input.expiresAt
      }
    });
    return asset;
  });
}

export async function findOwnedMediaAsset(id: string, ownerUserId: string) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const asset = await tx.mediaAsset.findFirst({
      where: { id, ownerUserId }
    });
    if (!asset) return null;
    await assertOrganizationAuthority(tx, {
      organizationId: requireOrganizationScope(asset.organizationId),
      userId: ownerUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });
    return asset;
  });
}

export async function activateMediaAsset(input: {
  id: string;
  ownerUserId: string;
  cloudinaryAssetId: string;
  secureUrl: string | null;
  format: string;
  scanStatus?: "NOT_REQUIRED" | "CLEAN";
  bytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const current = await tx.mediaAsset.findFirst({
      where: { id: input.id, ownerUserId: input.ownerUserId },
      select: { id: true, organizationId: true, status: true }
    });
    if (!current) return null;
    await assertOrganizationAuthority(tx, {
      organizationId: requireOrganizationScope(current.organizationId),
      userId: input.ownerUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });
    if (current.status === "ACTIVE") {
      return tx.mediaAsset.findUnique({ where: { id: input.id } });
    }
    const updated = await tx.mediaAsset.updateMany({
      where: {
        id: input.id,
        ownerUserId: input.ownerUserId,
        status: "PENDING_UPLOAD"
      },
      data: {
        status: "ACTIVE",
        cloudinaryAssetId: input.cloudinaryAssetId,
        secureUrl: input.secureUrl,
        scanStatus: input.scanStatus ?? "NOT_REQUIRED",
        format: input.format,
        bytes: input.bytes,
        width: input.width,
        height: input.height,
        durationSeconds: input.durationSeconds,
        uploadedAt: new Date()
      }
    });
    if (updated.count !== 1) {
      return tx.mediaAsset.findUnique({ where: { id: input.id } });
    }
    await tx.outboxMessage.updateMany({
      where: {
        aggregateType: "media_asset",
        aggregateId: input.id,
        eventType: "MediaAssetCleanupRequested",
        processedAt: null,
        failedAt: null
      },
      data: { processedAt: new Date(), lastError: null }
    });
    await tx.auditLog.create({
      data: {
        actorId: input.ownerUserId,
        actorType: "user",
        action: "media.asset.uploaded",
        resourceType: "media_asset",
        resourceId: input.id,
        metadata: {
          organizationId: requireOrganizationScope(current.organizationId),
          cloudinaryAssetId: input.cloudinaryAssetId,
          bytes: input.bytes,
          format: input.format
        }
      }
    });
    return tx.mediaAsset.findUnique({ where: { id: input.id } });
  });
}

export async function expirePendingMediaAsset(id: string, ownerUserId: string) {
  return getPrismaClient().mediaAsset.updateMany({
    where: { id, ownerUserId, status: "PENDING_UPLOAD" },
    data: { status: "EXPIRED" }
  });
}

export async function rejectPendingMediaAsset(id: string, ownerUserId: string) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const updated = await tx.mediaAsset.updateMany({
      where: { id, ownerUserId, status: "PENDING_UPLOAD" },
      data: { status: "REJECTED" }
    });
    if (updated.count === 1) {
      await tx.outboxMessage.updateMany({
        where: {
          aggregateType: "media_asset",
          aggregateId: id,
          eventType: "MediaAssetCleanupRequested",
          processedAt: null,
          failedAt: null
        },
        data: { availableAt: new Date() }
      });
    }
    return updated;
  });
}

export async function markMediaAssetScannedClean(
  id: string,
  ownerUserId: string
) {
  return getPrismaClient().mediaAsset.updateMany({
    where: {
      id,
      ownerUserId,
      accessScope: "PRIVATE_EVIDENCE",
      status: "PENDING_UPLOAD",
      scanStatus: "PENDING"
    },
    data: { scanStatus: "CLEAN" }
  });
}

export async function markMediaAssetScanInfected(
  id: string,
  ownerUserId: string
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const updated = await tx.mediaAsset.updateMany({
      where: {
        id,
        ownerUserId,
        accessScope: "PRIVATE_EVIDENCE",
        status: "PENDING_UPLOAD"
      },
      data: { scanStatus: "INFECTED", status: "REJECTED" }
    });
    if (updated.count === 1) {
      await tx.outboxMessage.updateMany({
        where: {
          aggregateType: "media_asset",
          aggregateId: id,
          eventType: "MediaAssetCleanupRequested",
          processedAt: null,
          failedAt: null
        },
        data: { availableAt: new Date() }
      });
    }
    return updated;
  });
}

export async function createPendingProviderPortfolioAsset(input: {
  id: string;
  providerEntityId: string;
  ownerUserId: string;
  publicId: string;
  expiresAt: Date;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertActiveVerifiedAccount(tx, input.ownerUserId);
    await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: { subjectId: input.ownerUserId, subjectType: "user" },
      allowedStatuses: ["DRAFT", "SUBMITTED", "ACTIVE"]
    });
    const asset = await tx.mediaAsset.create({
      data: {
        id: input.id,
        organizationId: null,
        providerEntityId: input.providerEntityId,
        ownerUserId: input.ownerUserId,
        resourceType: "IMAGE",
        purpose: "VYBE_PROVIDER_PORTFOLIO",
        accessScope: "PUBLIC_MEDIA",
        scanStatus: "PENDING",
        status: "PENDING_UPLOAD",
        publicId: input.publicId,
        expiresAt: input.expiresAt
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "media_asset",
        aggregateId: input.id,
        eventType: "MediaAssetCleanupRequested",
        deduplicationKey: `media-asset-cleanup:${input.id}`,
        payload: { mediaAssetId: input.id },
        availableAt: input.expiresAt
      }
    });
    return asset;
  });
}

export async function activateProviderPortfolioMediaAsset(input: {
  id: string;
  providerEntityId: string;
  ownerUserId: string;
  cloudinaryAssetId: string;
  format: string;
  bytes: number;
  width: number;
  height: number;
  category?: VybeCategory;
  caption?: string;
  altText?: string;
  rightsAttestationVersion: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertActiveVerifiedAccount(tx, input.ownerUserId);
    await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: { subjectId: input.ownerUserId, subjectType: "user" },
      allowedStatuses: ["DRAFT", "SUBMITTED", "ACTIVE"]
    });

    const updated = await tx.mediaAsset.updateMany({
      where: {
        id: input.id,
        providerEntityId: input.providerEntityId,
        ownerUserId: input.ownerUserId,
        organizationId: null,
        purpose: "VYBE_PROVIDER_PORTFOLIO",
        resourceType: "IMAGE",
        accessScope: "PUBLIC_MEDIA",
        status: "PENDING_UPLOAD",
        scanStatus: "PENDING"
      },
      data: {
        status: "ACTIVE",
        scanStatus: "CLEAN",
        cloudinaryAssetId: input.cloudinaryAssetId,
        secureUrl: null,
        format: input.format,
        bytes: input.bytes,
        width: input.width,
        height: input.height,
        uploadedAt: new Date()
      }
    });

    if (updated.count !== 1) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_ASSET_STATE_INVALID",
        "The portfolio image is no longer eligible for activation",
        409
      );
    }

    await tx.outboxMessage.updateMany({
      where: {
        aggregateType: "media_asset",
        aggregateId: input.id,
        eventType: "MediaAssetCleanupRequested",
        processedAt: null,
        failedAt: null
      },
      data: { processedAt: new Date(), lastError: null }
    });

    const portfolioMedia = await tx.vybeProviderPortfolioMedia.create({
      data: {
        providerEntityId: input.providerEntityId,
        mediaAssetId: input.id,
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.caption !== undefined ? { caption: input.caption } : {}),
        ...(input.altText !== undefined ? { altText: input.altText } : {}),
        rightsAttestationVersion: input.rightsAttestationVersion,
        rightsAttestedByUserId: input.ownerUserId,
        rightsAttestedAt: new Date()
      },
      include: {
        mediaAsset: {
          select: {
            id: true,
            resourceType: true,
            format: true,
            bytes: true,
            width: true,
            height: true,
            uploadedAt: true
          }
        }
      }
    });

    await tx.auditLog.create({
      data: {
        actorId: input.ownerUserId,
        actorType: "user",
        action: "vybe.provider_portfolio_media.uploaded",
        resourceType: "vybe_provider_portfolio_media",
        resourceId: portfolioMedia.id,
        metadata: {
          providerEntityId: input.providerEntityId,
          mediaAssetId: input.id,
          category: input.category ?? null,
          rightsAttestationVersion: input.rightsAttestationVersion
        }
      }
    });

    return portfolioMedia;
  });
}
