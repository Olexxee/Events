import type { Prisma } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";

export type ProviderEntityApplicationEvidenceInput = {
  evidenceType: string;
  requirementReason: string;
  mediaAssetId: string;
};

export async function assertProviderEntityApplicationEvidenceAssets(
  tx: Prisma.TransactionClient,
  input: {
    providerEntityId: string;
    applicantUserId: string;
    evidence: ProviderEntityApplicationEvidenceInput[];
  }
) {
  if (!input.evidence.length) return;

  const ids = input.evidence.map((item) => item.mediaAssetId);
  if (new Set(ids).size !== ids.length) {
    throw new AppError(
      "VYBE_PROVIDER_EVIDENCE_ASSET_REUSED",
      "Each Verification Material can only be attached once",
      409
    );
  }

  const assets = await tx.mediaAsset.findMany({
    where: {
      id: { in: ids },
      organizationId: null,
      providerEntityId: input.providerEntityId,
      ownerUserId: input.applicantUserId,
      purpose: "VYBE_PROVIDER_EVIDENCE",
      accessScope: "PRIVATE_EVIDENCE",
      status: "ACTIVE",
      scanStatus: "CLEAN",
      secureUrl: null,
      cloudinaryAssetId: { not: null },
      uploadedAt: { not: null },
      resourceType: { in: ["IMAGE", "DOCUMENT"] },
      format: { in: ["jpg", "png", "pdf"] }
    },
    select: { id: true }
  });

  if (assets.length !== ids.length) {
    throw new AppError(
      "VYBE_PROVIDER_EVIDENCE_ASSET_INVALID",
      "One or more Verification Materials are unavailable, unscanned, or not owned by this Provider Entity",
      409
    );
  }

  const attached = await tx.vybeProviderEvidence.findFirst({
    where: { mediaAssetId: { in: ids } },
    select: { id: true }
  });
  if (attached) {
    throw new AppError(
      "VYBE_PROVIDER_EVIDENCE_ASSET_REUSED",
      "A Verification Material cannot be reused across applications",
      409
    );
  }
}

export async function getProviderEntityEvidenceForReviewerDownload(input: {
  applicationId: string;
  evidenceId: string;
  actorUserId: string;
}) {
  return getPrismaClient().$transaction(async (tx) => {
    const evidence = await tx.vybeProviderEvidence.findUnique({
      where: { id: input.evidenceId },
      include: {
        application: {
          include: {
            providerEntity: {
              select: {
                id: true,
                individualOwnerUserId: true,
                representativeUserId: true
              }
            }
          }
        }
      }
    });

    let deniedReason: string | null = null;
    if (
      !evidence ||
      evidence.applicationId !== input.applicationId ||
      !evidence.application.providerEntityId ||
      !evidence.application.providerEntity
    ) {
      deniedReason = "entity_application_evidence_not_found";
    } else if (
      !["PENDING", "ACCEPTED", "REJECTED", "REUPLOAD_REQUIRED"].includes(
        evidence.status
      )
    ) {
      deniedReason = "evidence_not_available";
    } else if (
      evidence.application.applicantUserId === input.actorUserId ||
      evidence.application.providerEntity.individualOwnerUserId ===
        input.actorUserId ||
      evidence.application.providerEntity.representativeUserId ===
        input.actorUserId
    ) {
      deniedReason = "self_review_forbidden";
    }

    const asset =
      !deniedReason && evidence?.mediaAssetId
        ? await tx.mediaAsset.findFirst({
            where: {
              id: evidence.mediaAssetId,
              organizationId: null,
              providerEntityId: evidence.application.providerEntityId,
              ownerUserId: evidence.application.applicantUserId,
              purpose: "VYBE_PROVIDER_EVIDENCE",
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
              publicId: true,
              cloudinaryAssetId: true,
              uploadedAt: true,
              resourceType: true,
              format: true,
              bytes: true
            }
          })
        : null;

    if (!deniedReason && (!asset?.cloudinaryAssetId || !asset.uploadedAt)) {
      deniedReason = "verified_entity_material_missing";
    }

    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "user",
        action: "vybe.provider_entity_evidence.download",
        resourceType: "vybe_provider_evidence",
        resourceId: input.evidenceId,
        outcome: deniedReason ? "denied" : "authorized",
        metadata: {
          applicationId: input.applicationId,
          accessMode: "REVIEWER",
          ...(deniedReason ? { reason: deniedReason } : {})
        }
      }
    });

    if (
      deniedReason ||
      !asset ||
      !asset.format ||
      !asset.cloudinaryAssetId ||
      !asset.uploadedAt ||
      (asset.resourceType !== "IMAGE" && asset.resourceType !== "DOCUMENT")
    ) {
      return null;
    }

    return {
      id: asset.id,
      publicId: asset.publicId,
      cloudinaryAssetId: asset.cloudinaryAssetId,
      uploadedAt: asset.uploadedAt,
      resourceType: asset.resourceType,
      format: asset.format,
      bytes: asset.bytes
    };
  });
}

export async function recordProviderEntityEvidenceAccessDenied(input: {
  applicationId: string;
  evidenceId: string;
  actorUserId: string;
  reason: string;
}) {
  await getPrismaClient().auditLog.create({
    data: {
      actorId: input.actorUserId,
      actorType: "user",
      action: "vybe.provider_entity_evidence.download",
      resourceType: "vybe_provider_evidence",
      resourceId: input.evidenceId,
      outcome: "denied",
      metadata: {
        applicationId: input.applicationId,
        accessMode: "REVIEWER",
        reason: input.reason
      }
    }
  });
}


export async function recordProviderEntityEvidenceDownloadOutcome(input: {
  applicationId: string;
  evidenceId: string;
  actorUserId: string;
  outcome: "success" | "failed";
}) {
  await getPrismaClient().auditLog.create({
    data: {
      actorId: input.actorUserId,
      actorType: "user",
      action: "vybe.provider_entity_evidence.download",
      resourceType: "vybe_provider_evidence",
      resourceId: input.evidenceId,
      outcome: input.outcome,
      metadata: {
        applicationId: input.applicationId,
        accessMode: "REVIEWER",
        phase: "private_media_stream"
      }
    }
  });
}
