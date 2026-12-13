import type { Prisma } from "@prisma/client";
import { requireOrganizationScope } from "../vybe-provider/vybe-provider-ownership.js";
import { requireOrganizationScope } from "../vybe-provider/vybe-provider-ownership.js";
import { AppError } from "../../shared/errors/app-error.js";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { assertOrganizationAuthority } from "../organizations/organizations.contracts.js";

type TargetType = "EVENT" | "VYBE_OFFERING" | "ORGANIZATION";
type AttachmentRole = "COVER" | "GALLERY" | "BRAND_LOGO" | "BRAND_COVER";

const allowedRoles: Record<TargetType, AttachmentRole[]> = {
  EVENT: ["COVER", "GALLERY"],
  VYBE_OFFERING: ["GALLERY"],
  ORGANIZATION: ["BRAND_LOGO", "BRAND_COVER"]
};

const allowedPurposes: Record<AttachmentRole, string> = {
  COVER: "EVENT_COVER",
  GALLERY: "EVENT_GALLERY",
  BRAND_LOGO: "ORGANIZATION_BRANDING",
  BRAND_COVER: "ORGANIZATION_BRANDING"
};

export async function replaceMediaAttachments(input: {
  targetType: TargetType;
  targetId: string;
  actorUserId: string;
  attachments: { mediaAssetId: string; role: AttachmentRole }[];
}) {
  const prisma = getPrismaClient();

  return prisma.$transaction(async (tx) => {
    const seen = new Set<string>();

    for (const item of input.attachments) {
      if (seen.has(item.mediaAssetId)) {
        throw new AppError(
          "MEDIA_ATTACHMENT_DUPLICATE",
          "A media asset may only appear once in an attachment set",
          400
        );
      }
      seen.add(item.mediaAssetId);

      if (!allowedRoles[input.targetType].includes(item.role)) {
        throw new AppError(
          "MEDIA_ATTACHMENT_ROLE_INVALID",
          "The attachment role is not valid for this resource",
          400
        );
      }
    }

    const covers = input.attachments.filter((item) => item.role === "COVER");
    const logos = input.attachments.filter(
      (item) => item.role === "BRAND_LOGO"
    );
    const brandCovers = input.attachments.filter(
      (item) => item.role === "BRAND_COVER"
    );

    if (covers.length > 1 || logos.length > 1 || brandCovers.length > 1) {
      throw new AppError(
        "MEDIA_ATTACHMENT_CARDINALITY_INVALID",
        "Only one cover and one brand logo may be attached",
        400
      );
    }

    if (
      input.targetType === "EVENT" &&
      input.attachments.filter((item) => item.role === "GALLERY").length > 10
    ) {
      throw new AppError(
        "MEDIA_ATTACHMENT_LIMIT_EXCEEDED",
        "An event may have at most 10 gallery assets",
        400
      );
    }

    if (input.targetType === "VYBE_OFFERING" && input.attachments.length > 12) {
      throw new AppError(
        "MEDIA_ATTACHMENT_LIMIT_EXCEEDED",
        "A Vybe offering may have at most 12 media assets",
        400
      );
    }

    if (input.targetType === "ORGANIZATION" && input.attachments.length > 2) {
      throw new AppError(
        "MEDIA_ATTACHMENT_LIMIT_EXCEEDED",
        "An organization may have one logo and one cover",
        400
      );
    }

    let organizationId: string;
    let eventId: string | null = null;
    let offeringVersionId: string | null = null;
    let targetOrganizationId: string | null = null;

    if (input.targetType === "EVENT") {
      const event = await tx.event.findUnique({
        where: { id: input.targetId },
        select: { id: true, organizationId: true, status: true }
      });

      if (!event) {
        throw new AppError("EVENT_NOT_FOUND", "Event was not found", 404);
      }
      if (event.status !== "DRAFT") {
        throw new AppError(
          "EVENT_NOT_EDITABLE",
          "Only draft events can change media attachments",
          409
        );
      }

      organizationId = event.organizationId;
      eventId = event.id;
    } else if (input.targetType === "VYBE_OFFERING") {
      const offering = await tx.vybeOffering.findUnique({
        where: { id: input.targetId },
        include: {
          providerProfile: { select: { organizationId: true } },
          versions: {
            where: { status: "DRAFT" },
            orderBy: { version: "desc" },
            take: 1,
            select: { id: true }
          }
        }
      });

      if (!offering) {
        throw new AppError(
          "VYBE_OFFERING_NOT_FOUND",
          "Offering was not found",
          404
        );
      }
      if (offering.status === "ARCHIVED") {
        throw new AppError(
          "VYBE_OFFERING_ARCHIVED",
          "Archived offerings cannot be edited",
          409
        );
      }
      if (!offering.versions[0]) {
        throw new AppError(
          "VYBE_DRAFT_VERSION_REQUIRED",
          "Create or update an offering draft before attaching media",
          409
        );
      }

      organizationId = requireOrganizationScope(offering.providerProfile.organizationId);
      offeringVersionId = offering.versions[0].id;
    } else {
      const organization = await tx.organization.findUnique({
        where: { id: input.targetId },
        select: { id: true }
      });

      if (!organization) {
        throw new AppError(
          "ORGANIZATION_NOT_FOUND",
          "Organization was not found",
          404
        );
      }

      organizationId = organization.id;
      targetOrganizationId = organization.id;
    }

    await assertOrganizationAuthority(tx, {
      organizationId,
      userId: input.actorUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });

    if (input.attachments.length) {
      const assets = await tx.mediaAsset.findMany({
        where: {
          id: { in: input.attachments.map((item) => item.mediaAssetId) },
          organizationId,
          status: "ACTIVE"
        },
        select: {
          id: true,
          purpose: true,
          resourceType: true
        }
      });

      if (assets.length !== input.attachments.length) {
        throw new AppError(
          "MEDIA_ASSET_NOT_ATTACHABLE",
          "One or more media assets are unavailable, inactive, or owned by another organization",
          403
        );
      }

      const assetById = new Map(assets.map((asset) => [asset.id, asset]));

      for (const item of input.attachments) {
        const asset = assetById.get(item.mediaAssetId);
        const expectedPurpose =
          input.targetType === "VYBE_OFFERING"
            ? "VYBE_OFFERING"
            : allowedPurposes[item.role];

        if (!asset || asset.purpose !== expectedPurpose) {
          throw new AppError(
            "MEDIA_ASSET_PURPOSE_MISMATCH",
            "The uploaded media purpose does not match this attachment role",
            400
          );
        }

        if (
          ["COVER", "BRAND_LOGO", "BRAND_COVER"].includes(item.role) &&
          asset.resourceType !== "IMAGE"
        ) {
          throw new AppError(
            "MEDIA_ASSET_TYPE_MISMATCH",
            "Cover and branding assets must be images",
            400
          );
        }
      }
    }

    const where: Prisma.MediaAttachmentWhereInput = eventId
      ? { eventId }
      : offeringVersionId
        ? { offeringVersionId }
        : { organizationId: targetOrganizationId! };

    await tx.mediaAttachment.deleteMany({ where });

    if (input.attachments.length) {
      await tx.mediaAttachment.createMany({
        data: input.attachments.map((item, sortOrder) => ({
          mediaAssetId: item.mediaAssetId,
          eventId,
          offeringVersionId,
          organizationId: targetOrganizationId,
          role: item.role,
          sortOrder
        }))
      });
    }

    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "user",
        action: "media.attachments.replaced",
        resourceType: input.targetType.toLowerCase(),
        resourceId: input.targetId,
        metadata: {
          organizationId,
          attachmentCount: input.attachments.length
        }
      }
    });

    return tx.mediaAttachment.findMany({
      where,
      include: {
        mediaAsset: {
          select: {
            id: true,
            resourceType: true,
            secureUrl: true,
            format: true,
            width: true,
            height: true,
            durationSeconds: true
          }
        }
      },
      orderBy: [{ role: "asc" }, { sortOrder: "asc" }]
    });
  });
}

export async function getOrganizationBrandingMedia(organizationId: string) {
  return getPrismaClient().mediaAttachment.findMany({
    where: {
      organizationId,
      role: { in: ["BRAND_LOGO", "BRAND_COVER"] },
      mediaAsset: { status: "ACTIVE" },
      organization: { is: { status: "ACTIVE" } }
    },
    include: {
      mediaAsset: {
        select: {
          id: true,
          resourceType: true,
          secureUrl: true,
          format: true,
          width: true,
          height: true
        }
      }
    },
    orderBy: [{ role: "asc" }, { sortOrder: "asc" }]
  });
}
