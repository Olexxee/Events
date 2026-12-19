import type {
  Prisma,
  VybeInventoryEvidencePurpose,
  VybeInventoryEvidenceResourceType
} from "@prisma/client";
import { assertPrivateEvidenceAssets } from "../media/media.db.js";
import type { AuthPrincipal } from "../../shared/security/auth.types.js";
import { AppError } from "../../shared/errors/app-error.js";
import { assertActiveVerifiedAccount } from "../identity/identity.contracts.js";
import {
  assertProviderEntityAuthority
} from "../vybe-provider/vybe-provider-entity.authorization.js";
import {
  assertVybeProviderProfileAuthority
} from "../vybe-provider/vybe-provider-principal.authorization.js";
import {
  resolveVybeInventoryEvidenceProviderProfile
} from "./vybe-inventory-evidence-ownership.db.js";

export async function createVybeInventoryEvidence(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    actorUserId: string;
    resourceType: VybeInventoryEvidenceResourceType;
    resourceId: string;
    evidencePurpose: VybeInventoryEvidencePurpose;
    mediaAssetId: string;
  }
) {
  await assertPrivateEvidenceAssets(
    tx,
    input.organizationId,
    [{ mediaAssetId: input.mediaAssetId }],
    "VYBE_INVENTORY_EVIDENCE"
  );

  const now = new Date();
  await tx.vybeInventoryEvidence.updateMany({
    where: {
      organizationId: input.organizationId,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      evidencePurpose: input.evidencePurpose,
      status: "ACTIVE"
    },
    data: { status: "SUPERSEDED", supersededAt: now }
  });

  return tx.vybeInventoryEvidence.create({
    data: {
      organizationId: input.organizationId,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      evidencePurpose: input.evidencePurpose,
      mediaAssetId: input.mediaAssetId,
      status: "ACTIVE",
      createdByUserId: input.actorUserId
    }
  });
}

/**
 * Creates a new canonical Provider Profile-owned evidence record. Existing
 * Organization-owned rows are not rewritten; this path writes new rows with
 * organizationId null for both Organization and Provider Entity profiles.
 */
export async function createProviderProfileVybeInventoryEvidence(
  tx: Prisma.TransactionClient,
  input: {
    providerProfileId: string;
    principal: Pick<AuthPrincipal, "subjectId" | "subjectType">;
    resourceType: VybeInventoryEvidenceResourceType;
    resourceId: string;
    evidencePurpose: VybeInventoryEvidencePurpose;
    mediaAssetId: string;
  }
) {
  if (input.evidencePurpose === undefined) {
    throw new AppError(
      "VYBE_INVENTORY_EVIDENCE_PURPOSE_REQUIRED",
      "An evidence purpose is required",
      422
    );
  }

  const authority = await assertVybeProviderProfileAuthority(tx, {
    providerProfileId: input.providerProfileId,
    principal: input.principal,
    allowedEntityStatuses: ["ACTIVE"]
  });
  await assertActiveVerifiedAccount(tx, input.principal.subjectId);

  const resourceProviderProfileId =
    await resolveVybeInventoryEvidenceProviderProfile(tx, {
      resourceType: input.resourceType,
      resourceId: input.resourceId
    });
  if (resourceProviderProfileId !== input.providerProfileId) {
    throw new AppError(
      "VYBE_INVENTORY_EVIDENCE_PROVIDER_MISMATCH",
      "The inventory resource does not belong to this provider",
      403
    );
  }

  const asset = await tx.mediaAsset.findUnique({
    where: { id: input.mediaAssetId },
    select: {
      id: true,
      organizationId: true,
      providerEntityId: true,
      ownerUserId: true,
      owner: { select: { status: true, emailVerifiedAt: true } },
      cloudinaryAssetId: true,
      secureUrl: true,
      uploadedAt: true,
      accessScope: true,
      purpose: true,
      status: true,
      scanStatus: true,
      resourceType: true,
      format: true
    }
  });

  if (
    !asset ||
    asset.owner.status !== "ACTIVE" ||
    !asset.owner.emailVerifiedAt ||
    !asset.cloudinaryAssetId ||
    !asset.uploadedAt ||
    asset.secureUrl !== null ||
    asset.accessScope !== "PRIVATE_EVIDENCE" ||
    asset.purpose !== "VYBE_INVENTORY_EVIDENCE" ||
    asset.status !== "ACTIVE" ||
    asset.scanStatus !== "CLEAN" ||
    !["IMAGE", "DOCUMENT"].includes(asset.resourceType) ||
    !["jpg", "png", "pdf"].includes(asset.format ?? "")
  ) {
    throw new AppError(
      "VYBE_INVENTORY_EVIDENCE_ASSET_INVALID",
      "The file must be an active, clean Verification Material for inventory",
      422
    );
  }

  if (authority.kind === "ORGANIZATION") {
    if (
      asset.organizationId !== authority.organizationId ||
      asset.providerEntityId !== null
    ) {
      throw new AppError(
        "VYBE_INVENTORY_EVIDENCE_ASSET_INVALID",
        "The file does not belong to this provider",
        422
      );
    }
    const membership = await tx.organizationMembership.findFirst({
      where: {
        organizationId: authority.organizationId,
        userId: asset.ownerUserId,
        status: "ACTIVE",
        role: { in: ["OWNER", "ADMIN"] }
      },
      select: { userId: true }
    });
    if (!membership) {
      throw new AppError(
        "VYBE_INVENTORY_EVIDENCE_UPLOADER_INVALID",
        "The file must have been uploaded by an active provider administrator",
        403
      );
    }
  } else {
    if (
      asset.providerEntityId !== authority.providerEntityId ||
      asset.organizationId !== null
    ) {
      throw new AppError(
        "VYBE_INVENTORY_EVIDENCE_ASSET_INVALID",
        "The file does not belong to this Provider Entity",
        422
      );
    }
    await assertProviderEntityAuthority(tx, {
      providerEntityId: authority.providerEntityId,
      principal: {
        subjectId: asset.ownerUserId,
        subjectType: "user"
      },
      allowedStatuses: ["ACTIVE"]
    });
    await assertActiveVerifiedAccount(tx, asset.ownerUserId);
  }

  const [providerAttachment, inventoryAttachment] = await Promise.all([
    tx.vybeProviderEvidence.findUnique({
      where: { mediaAssetId: asset.id },
      select: { id: true }
    }),
    tx.vybeInventoryEvidence.findUnique({
      where: { mediaAssetId: asset.id },
      select: { id: true }
    })
  ]);
  if (providerAttachment || inventoryAttachment) {
    throw new AppError(
      "VYBE_INVENTORY_EVIDENCE_ASSET_ALREADY_ATTACHED",
      "A Verification Material cannot be reused across evidence records",
      409
    );
  }

  const lockKey = [
    input.providerProfileId,
    input.resourceType,
    input.resourceId,
    input.evidencePurpose
  ].join(":");
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`
  );

  const now = new Date();
  await tx.vybeInventoryEvidence.updateMany({
    where: {
      providerProfileId: input.providerProfileId,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      evidencePurpose: input.evidencePurpose,
      status: "ACTIVE"
    },
    data: { status: "SUPERSEDED", supersededAt: now }
  });

  return tx.vybeInventoryEvidence.create({
    data: {
      organizationId: null,
      providerProfileId: input.providerProfileId,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      evidencePurpose: input.evidencePurpose,
      mediaAssetId: asset.id,
      status: "ACTIVE",
      createdByUserId: input.principal.subjectId
    }
  });
}
