import type {
  Prisma,
  VybeInventoryEvidencePurpose,
  VybeInventoryEvidenceResourceType
} from "@prisma/client";
import { assertPrivateEvidenceAssets } from "../media/media.db.js";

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
