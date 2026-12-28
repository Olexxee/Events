import type { Prisma } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { assertActiveVerifiedAccount } from "../identity/identity.contracts.js";
import { assertVybeProviderProfileAuthority } from "../vybe-provider/vybe-provider-principal.authorization.js";

const ALLOWED_ENTITY_STATUSES = ["DRAFT", "SUBMITTED", "ACTIVE"] as const;

async function assertVerificationMaterialsAuthority(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string | null;
    providerEntityId: string | null;
    userId: string;
    purpose?: "VYBE_PROVIDER_EVIDENCE" | "VYBE_INVENTORY_EVIDENCE";
  }
) {
  if (Boolean(input.organizationId) === Boolean(input.providerEntityId)) {
    throw new AppError(
      "VERIFICATION_MATERIAL_OWNER_INVALID",
      "The Verification Materials owner could not be resolved",
      409
    );
  }

  const profile = await tx.vybeProviderProfile.findFirst({
    where: input.organizationId
      ? { organizationId: input.organizationId }
      : { providerEntityId: input.providerEntityId },
    select: { id: true }
  });
  if (!profile) {
    throw new AppError(
      "VYBE_PROVIDER_PROFILE_NOT_FOUND",
      "The provider profile was not found",
      404
    );
  }

  await assertActiveVerifiedAccount(tx, input.userId);
  await assertVybeProviderProfileAuthority(tx, {
    providerProfileId: profile.id,
    principal: { subjectId: input.userId, subjectType: "user" },
    allowedEntityStatuses:
      input.purpose === "VYBE_INVENTORY_EVIDENCE"
        ? ["ACTIVE"]
        : ALLOWED_ENTITY_STATUSES
  });
  return profile.id;
}

export async function createPendingVerificationMaterialAsset(input: {
  id: string;
  providerProfileId: string;
  ownerUserId: string;
  resourceType: "IMAGE" | "DOCUMENT";
  purpose?: "VYBE_PROVIDER_EVIDENCE" | "VYBE_INVENTORY_EVIDENCE";
  publicId: string;
  expiresAt: Date;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const authority = await assertVybeProviderProfileAuthority(tx, {
      providerProfileId: input.providerProfileId,
      principal: { subjectId: input.ownerUserId, subjectType: "user" },
      allowedEntityStatuses:
        input.purpose === "VYBE_INVENTORY_EVIDENCE"
          ? ["ACTIVE"]
          : ALLOWED_ENTITY_STATUSES
    });
    await assertActiveVerifiedAccount(tx, input.ownerUserId);

    const asset = await tx.mediaAsset.create({
      data: {
        id: input.id,
        organizationId:
          authority.kind === "ORGANIZATION" ? authority.organizationId : null,
        providerEntityId:
          authority.kind === "PROVIDER_ENTITY"
            ? authority.providerEntityId
            : null,
        ownerUserId: input.ownerUserId,
        resourceType: input.resourceType,
        purpose: input.purpose ?? "VYBE_PROVIDER_EVIDENCE",
        accessScope: "PRIVATE_EVIDENCE",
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

export async function markVerificationMaterialScannedClean(
  id: string,
  ownerUserId: string,
  purpose:
    | "VYBE_PROVIDER_EVIDENCE"
    | "VYBE_INVENTORY_EVIDENCE" = "VYBE_PROVIDER_EVIDENCE"
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const current = await tx.mediaAsset.findFirst({
      where: {
        id,
        ownerUserId,
        purpose,
        accessScope: "PRIVATE_EVIDENCE",
        status: "PENDING_UPLOAD",
        scanStatus: "PENDING"
      },
      select: { id: true, organizationId: true, providerEntityId: true }
    });
    if (!current) return { count: 0 };

    await assertVerificationMaterialsAuthority(tx, {
      organizationId: current.organizationId,
      providerEntityId: current.providerEntityId,
      userId: ownerUserId,
      purpose
    });
    return tx.mediaAsset.updateMany({
      where: {
        id,
        ownerUserId,
        purpose,
        accessScope: "PRIVATE_EVIDENCE",
        status: "PENDING_UPLOAD",
        scanStatus: "PENDING"
      },
      data: { scanStatus: "CLEAN" }
    });
  });
}

export async function activateVerificationMaterialAsset(input: {
  id: string;
  ownerUserId: string;
  cloudinaryAssetId: string;
  format: string;
  bytes: number;
  width: number | null;
  height: number | null;
  purpose?: "VYBE_PROVIDER_EVIDENCE" | "VYBE_INVENTORY_EVIDENCE";
}) {
  const purpose = input.purpose ?? "VYBE_PROVIDER_EVIDENCE";
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const current = await tx.mediaAsset.findFirst({
      where: {
        id: input.id,
        ownerUserId: input.ownerUserId,
        purpose,
        accessScope: "PRIVATE_EVIDENCE"
      },
      select: {
        id: true,
        organizationId: true,
        providerEntityId: true,
        status: true,
        scanStatus: true,
        purpose: true
      }
    });
    if (!current) return null;

    await assertVerificationMaterialsAuthority(tx, {
      organizationId: current.organizationId,
      providerEntityId: current.providerEntityId,
      userId: input.ownerUserId,
      purpose
    });
    if (current.status !== "PENDING_UPLOAD" || current.scanStatus !== "CLEAN") {
      return null;
    }

    const updated = await tx.mediaAsset.updateMany({
      where: {
        id: input.id,
        ownerUserId: input.ownerUserId,
        purpose,
        accessScope: "PRIVATE_EVIDENCE",
        status: "PENDING_UPLOAD",
        scanStatus: "CLEAN"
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
        durationSeconds: null,
        uploadedAt: new Date()
      }
    });
    if (updated.count !== 1) return null;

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
        action:
          purpose === "VYBE_INVENTORY_EVIDENCE"
            ? "vybe.inventory_evidence.uploaded"
            : "vybe.verification_material.uploaded",
        resourceType: "media_asset",
        resourceId: input.id,
        metadata: {
          organizationId: current.organizationId,
          providerEntityId: current.providerEntityId,
          cloudinaryAssetId: input.cloudinaryAssetId,
          bytes: input.bytes,
          format: input.format
        }
      }
    });
    return tx.mediaAsset.findUnique({ where: { id: input.id } });
  });
}

export async function rejectPendingVerificationMaterial(
  id: string,
  ownerUserId: string,
  purpose:
    | "VYBE_PROVIDER_EVIDENCE"
    | "VYBE_INVENTORY_EVIDENCE" = "VYBE_PROVIDER_EVIDENCE"
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const updated = await tx.mediaAsset.updateMany({
      where: {
        id,
        ownerUserId,
        purpose,
        accessScope: "PRIVATE_EVIDENCE",
        status: "PENDING_UPLOAD"
      },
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

export async function markVerificationMaterialScanInfected(
  id: string,
  ownerUserId: string,
  purpose:
    | "VYBE_PROVIDER_EVIDENCE"
    | "VYBE_INVENTORY_EVIDENCE" = "VYBE_PROVIDER_EVIDENCE"
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const updated = await tx.mediaAsset.updateMany({
      where: {
        id,
        ownerUserId,
        purpose,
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

export async function findAuthorizedVerificationMaterial(
  id: string,
  userId: string
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const asset = await tx.mediaAsset.findFirst({
      where: {
        id,
        purpose: { in: ["VYBE_PROVIDER_EVIDENCE", "VYBE_INVENTORY_EVIDENCE"] },
        accessScope: "PRIVATE_EVIDENCE",
        status: "ACTIVE",
        scanStatus: "CLEAN",
        secureUrl: null,
        cloudinaryAssetId: { not: null },
        uploadedAt: { not: null },
        resourceType: { in: ["IMAGE", "DOCUMENT"] },
        format: { in: ["jpg", "png", "pdf"] }
      },
      select: {
        id: true,
        organizationId: true,
        providerEntityId: true,
        publicId: true,
        resourceType: true,
        format: true,
        bytes: true,
        purpose: true
      }
    });
    if (!asset || !asset.format) return null;
    if (asset.resourceType !== "IMAGE" && asset.resourceType !== "DOCUMENT") {
      return null;
    }
    if (
      asset.purpose !== "VYBE_PROVIDER_EVIDENCE" &&
      asset.purpose !== "VYBE_INVENTORY_EVIDENCE"
    ) {
      return null;
    }

    const providerProfileId = await assertVerificationMaterialsAuthority(tx, {
      organizationId: asset.organizationId,
      providerEntityId: asset.providerEntityId,
      userId,
      purpose: asset.purpose
    });
    await tx.auditLog.create({
      data: {
        actorId: userId,
        actorType: "user",
        action:
          asset.purpose === "VYBE_INVENTORY_EVIDENCE"
            ? "vybe.inventory_evidence.download_authorized"
            : "vybe.verification_material.download_authorized",
        resourceType: "media_asset",
        resourceId: asset.id,
        metadata: { providerProfileId }
      }
    });
    return {
      id: asset.id,
      publicId: asset.publicId,
      resourceType: asset.resourceType,
      format: asset.format,
      bytes: asset.bytes
    };
  });
}
