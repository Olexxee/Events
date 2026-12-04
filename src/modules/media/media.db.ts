import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { assertOrganizationAuthority } from "../organizations/organizations.contracts.js";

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
    return tx.mediaAsset.create({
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
      organizationId: asset.organizationId,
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
      organizationId: current.organizationId,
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
    await tx.auditLog.create({
      data: {
        actorId: input.ownerUserId,
        actorType: "user",
        action: "media.asset.uploaded",
        resourceType: "media_asset",
        resourceId: input.id,
        metadata: {
          organizationId: current.organizationId,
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
  return getPrismaClient().mediaAsset.updateMany({
    where: { id, ownerUserId, status: "PENDING_UPLOAD" },
    data: { status: "REJECTED" }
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
  return getPrismaClient().mediaAsset.updateMany({
    where: {
      id,
      ownerUserId,
      accessScope: "PRIVATE_EVIDENCE",
      status: "PENDING_UPLOAD"
    },
    data: { scanStatus: "INFECTED", status: "REJECTED" }
  });
}
