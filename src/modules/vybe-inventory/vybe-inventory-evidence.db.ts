import {
  Prisma,
  type VybeInventoryEvidencePurpose,
  type VybeInventoryEvidenceResourceType
} from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import { assertActiveVerifiedAccount } from "../identity/identity.contracts.js";
import { assertPrivateEvidenceAssets } from "../media/media.db.js";
import { assertVybeProviderProfileAuthority } from "../vybe-provider/vybe-provider-principal.authorization.js";
import { resolveVybeInventoryEvidenceProviderProfile } from "./vybe-inventory-evidence-ownership.db.js";

const ALLOWED_ENTITY_STATUSES = ["ACTIVE"] as const;

type InventoryEvidenceOwner =
  | { organizationId: string; providerProfileId?: never }
  | { providerProfileId: string; organizationId?: never };

async function assertEntityInventoryEvidenceAsset(
  tx: Prisma.TransactionClient,
  input: {
    providerProfileId: string;
    actorUserId: string;
    mediaAssetId: string;
  }
) {
  const authority = await assertVybeProviderProfileAuthority(tx, {
    providerProfileId: input.providerProfileId,
    principal: { subjectId: input.actorUserId, subjectType: "user" },
    allowedEntityStatuses: ALLOWED_ENTITY_STATUSES
  });

  if (authority.kind !== "PROVIDER_ENTITY") {
    await assertPrivateEvidenceAssets(
      tx,
      authority.organizationId,
      [{ mediaAssetId: input.mediaAssetId }],
      "VYBE_INVENTORY_EVIDENCE"
    );
    return authority;
  }

  await assertActiveVerifiedAccount(tx, input.actorUserId);
  const asset = await tx.mediaAsset.findFirst({
    where: {
      id: input.mediaAssetId,
      organizationId: null,
      providerEntityId: authority.providerEntityId,
      ownerUserId: input.actorUserId,
      purpose: "VYBE_INVENTORY_EVIDENCE",
      accessScope: "PRIVATE_EVIDENCE",
      status: "ACTIVE",
      scanStatus: "CLEAN",
      cloudinaryAssetId: { not: null },
      uploadedAt: { not: null },
      resourceType: { in: ["IMAGE", "DOCUMENT"] },
      format: { in: ["jpg", "png", "pdf"] },
      owner: { status: "ACTIVE" }
    },
    select: { id: true }
  });
  if (!asset) {
    throw new AppError(
      "VYBE_INVENTORY_EVIDENCE_ASSET_INVALID",
      "The file must be an active, verified upload belonging to this provider",
      422
    );
  }

  const [providerAttachments, inventoryAttachments] = await Promise.all([
    tx.vybeProviderEvidence.findMany({
      where: { mediaAssetId: input.mediaAssetId },
      select: { mediaAssetId: true }
    }),
    tx.vybeInventoryEvidence.findMany({
      where: { mediaAssetId: input.mediaAssetId },
      select: { mediaAssetId: true }
    })
  ]);
  if (providerAttachments.length > 0 || inventoryAttachments.length > 0) {
    throw new AppError(
      "VYBE_INVENTORY_EVIDENCE_ASSET_ALREADY_ATTACHED",
      "A file cannot be reused across evidence records",
      409
    );
  }
  return authority;
}

export async function createVybeInventoryEvidence(
  tx: Prisma.TransactionClient,
  input: InventoryEvidenceOwner & {
    actorUserId: string;
    resourceType: VybeInventoryEvidenceResourceType;
    resourceId: string;
    evidencePurpose: VybeInventoryEvidencePurpose;
    mediaAssetId: string;
  }
) {
  let organizationId: string | null = null;
  let providerProfileId: string | null = null;

  if ("organizationId" in input) {
    if (!input.organizationId) {
      throw new AppError(
        "VYBE_INVENTORY_EVIDENCE_OWNER_INVALID",
        "A valid provider owner is required",
        400
      );
    }
    organizationId = input.organizationId;
    await assertPrivateEvidenceAssets(
      tx,
      organizationId,
      [{ mediaAssetId: input.mediaAssetId }],
      "VYBE_INVENTORY_EVIDENCE"
    );
  } else {
    if (!input.providerProfileId) {
      throw new AppError(
        "VYBE_INVENTORY_EVIDENCE_OWNER_INVALID",
        "A valid provider owner is required",
        400
      );
    }
    const authority = await assertEntityInventoryEvidenceAsset(tx, {
      providerProfileId: input.providerProfileId,
      actorUserId: input.actorUserId,
      mediaAssetId: input.mediaAssetId
    });
    if (authority.kind === "ORGANIZATION") {
      organizationId = authority.organizationId;
    } else {
      providerProfileId = authority.providerProfileId;
    }
  }

  const ownerProfile = providerProfileId
    ? { id: providerProfileId }
    : await tx.vybeProviderProfile.findUnique({
        where: { organizationId: organizationId! },
        select: { id: true }
      });
  if (!ownerProfile) {
    throw new AppError(
      "VYBE_INVENTORY_EVIDENCE_OWNER_INVALID",
      "The provider profile for this owner was not found",
      422
    );
  }

  const resourceProviderProfileId =
    await resolveVybeInventoryEvidenceProviderProfile(tx, {
      resourceType: input.resourceType,
      resourceId: input.resourceId
    });
  if (resourceProviderProfileId !== ownerProfile.id) {
    throw new AppError(
      "VYBE_INVENTORY_EVIDENCE_PROVIDER_MISMATCH",
      "The inventory resource does not belong to this provider",
      403
    );
  }

  const lockKey = [
    ownerProfile.id,
    input.resourceType,
    input.resourceId,
    input.evidencePurpose
  ].join(":");
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`
  );

  const now = new Date();
  await tx.vybeInventoryEvidence.updateMany({
    where: {
      ...(organizationId ? { organizationId } : { providerProfileId }),
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      evidencePurpose: input.evidencePurpose,
      status: "ACTIVE"
    },
    data: { status: "SUPERSEDED", supersededAt: now }
  });

  return tx.vybeInventoryEvidence.create({
    data: {
      organizationId,
      providerProfileId,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      evidencePurpose: input.evidencePurpose,
      mediaAssetId: input.mediaAssetId,
      status: "ACTIVE",
      createdByUserId: input.actorUserId
    }
  });
}
