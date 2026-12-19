import { randomUUID } from "node:crypto";
import type { Prisma, VybeCategory } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";
import { enqueueOutboxMessage } from "../../shared/outbox/outbox.repository.js";
import { assertProviderEntityAuthority } from "../vybe-provider/vybe-provider-entity.authorization.js";
import type { VybeOfferingContent } from "./vybe-catalogue.validators.js";

function fail(code: string, message: string, status = 409): never {
  throw new AppError(code, message, status);
}

async function assertEntityCategoryScope(
  tx: Prisma.TransactionClient,
  profileId: string,
  category: VybeCategory,
  location: VybeOfferingContent["location"]
) {
  const approval = await tx.vybeProviderApproval.findFirst({
    where: {
      providerProfileId: profileId,
      category,
      status: "ACTIVE",
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
    },
    select: { id: true, locations: true }
  });
  if (!approval) {
    fail(
      "VYBE_PROVIDER_APPROVAL_REQUIRED",
      "An active approval for this category is required",
      403
    );
  }

  const approvedLocations = Array.isArray(approval.locations)
    ? approval.locations
    : [];
  const locationApproved = approvedLocations.some((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return false;
    }
    const item = entry as Record<string, unknown>;
    return (
      String(item.city ?? "").toLowerCase() === location.city.toLowerCase() &&
      String(item.state ?? "").toLowerCase() === location.state.toLowerCase() &&
      String(item.country ?? "").toLowerCase() ===
        location.country.toLowerCase()
    );
  });
  if (!locationApproved) {
    fail(
      "VYBE_PROVIDER_LOCATION_NOT_APPROVED",
      "This offering location is outside the provider's approved locations",
      403
    );
  }
}

export async function createProviderEntityOfferingDraft(input: {
  providerEntityId: string;
  actorUserId: string;
  category: VybeCategory;
  content: VybeOfferingContent;
}) {
  if (
    input.content.eventAssociation !== "PROVIDER_WIDE" ||
    input.content.eventId
  ) {
    fail(
      "VYBE_ENTITY_EVENT_ENGAGEMENT_REQUIRED",
      "An independent Provider Entity cannot attach an offering to an event until a service engagement is established",
      409
    );
  }

  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const entity = await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: { subjectId: input.actorUserId, subjectType: "user" },
      allowedStatuses: ["ACTIVE"]
    });

    const profile = await tx.vybeProviderProfile.findUnique({
      where: { providerEntityId: entity.id },
      select: { id: true }
    });
    if (!profile) {
      fail(
        "VYBE_PROVIDER_PROFILE_NOT_FOUND",
        "The approved Provider Entity does not have an operational provider profile",
        409
      );
    }

    await assertEntityCategoryScope(
      tx,
      profile.id,
      input.category,
      input.content.location
    );

    const offering = await tx.vybeOffering.create({
      data: {
        providerProfileId: profile.id,
        category: input.category,
        createdByUserId: input.actorUserId,
        versions: {
          create: {
            version: 1,
            content: input.content as unknown as Prisma.InputJsonValue,
            createdByUserId: input.actorUserId
          }
        }
      },
      include: { versions: true }
    });

    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "user",
        action: "vybe.provider_entity_offering.draft_created",
        resourceType: "vybe_offering",
        resourceId: offering.id,
        metadata: {
          providerEntityId: entity.id,
          category: input.category,
          version: 1
        }
      }
    });
    await enqueueOutboxMessage(tx, {
      aggregateType: "vybe_offering",
      aggregateId: offering.id,
      eventType: "vybe.offering.draft_created.v1",
      deduplicationKey: `vybe.offering:${offering.id}:draft:1`,
      payload: { offeringId: offering.id, category: input.category, version: 1 }
    });
    return offering;
  });
}

export async function listProviderEntityOfferings(input: {
  providerEntityId: string;
  actorUserId: string;
  limit: number;
  cursor?: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const entity = await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: { subjectId: input.actorUserId, subjectType: "user" },
      allowedStatuses: ["ACTIVE", "SUSPENDED", "CLOSED"]
    });
    const profile = await tx.vybeProviderProfile.findUnique({
      where: { providerEntityId: entity.id },
      select: { id: true }
    });
    if (!profile) {
      return { offerings: [], nextCursor: null };
    }

    if (input.cursor) {
      const cursorOffering = await tx.vybeOffering.findFirst({
        where: { id: input.cursor, providerProfileId: profile.id },
        select: { id: true }
      });
      if (!cursorOffering) {
        fail(
          "VYBE_OFFERING_CURSOR_INVALID",
          "The offering cursor is invalid for this Provider Entity",
          400
        );
      }
    }

    const rows = await tx.vybeOffering.findMany({
      where: { providerProfileId: profile.id },
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.limit + 1,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        category: true,
        status: true,
        currentPublishedVersion: true,
        createdAt: true,
        updatedAt: true,
        versions: {
          orderBy: { version: "desc" },
          take: 2,
          select: {
            version: true,
            status: true,
            createdAt: true,
            publishedAt: true,
            content: true
          }
        }
      }
    });

    const hasMore = rows.length > input.limit;
    const page = rows.slice(0, input.limit);
    return {
      offerings: page.map((offering) => ({
        id: offering.id,
        category: offering.category,
        status: offering.status,
        currentPublishedVersion: offering.currentPublishedVersion,
        createdAt: offering.createdAt,
        updatedAt: offering.updatedAt,
        draftVersion:
          offering.versions.find((version) => version.status === "DRAFT") ??
          null,
        publishedVersion:
          offering.versions.find(
            (version) =>
              version.status === "PUBLISHED" &&
              version.version === offering.currentPublishedVersion
          ) ?? null
      })),
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null
    };
  });
}

export async function getProviderEntityOffering(input: {
  providerEntityId: string;
  actorUserId: string;
  offeringId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const entity = await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: { subjectId: input.actorUserId, subjectType: "user" },
      allowedStatuses: ["ACTIVE", "SUSPENDED", "CLOSED"]
    });
    const profile = await tx.vybeProviderProfile.findUnique({
      where: { providerEntityId: entity.id },
      select: { id: true }
    });
    if (!profile) return null;

    const offering = await tx.vybeOffering.findFirst({
      where: {
        id: input.offeringId,
        providerProfileId: profile.id
      },
      select: {
        id: true,
        category: true,
        status: true,
        currentPublishedVersion: true,
        createdAt: true,
        updatedAt: true,
        versions: {
          where: { status: { in: ["DRAFT", "PUBLISHED"] } },
          orderBy: { version: "desc" },
          take: 2,
          include: {
            mediaAttachments: {
              where: {
                mediaAsset: {
                  status: "ACTIVE",
                  providerEntityId: entity.id,
                  organizationId: null
                }
              },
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
              orderBy: [{ sortOrder: "asc" }, { id: "asc" }]
            }
          }
        }
      }
    });
    if (!offering) return null;

    return {
      offering: {
        id: offering.id,
        category: offering.category,
        status: offering.status,
        currentPublishedVersion: offering.currentPublishedVersion,
        createdAt: offering.createdAt,
        updatedAt: offering.updatedAt
      },
      draftVersion:
        offering.versions.find((version) => version.status === "DRAFT") ?? null,
      publishedVersion:
        offering.versions.find(
          (version) =>
            version.status === "PUBLISHED" &&
            version.version === offering.currentPublishedVersion
        ) ?? null
    };
  });
}

export async function updateProviderEntityOfferingDraft(input: {
  providerEntityId: string;
  offeringId: string;
  actorUserId: string;
  content: VybeOfferingContent;
}) {
  if (
    input.content.eventAssociation !== "PROVIDER_WIDE" ||
    input.content.eventId
  ) {
    fail(
      "VYBE_ENTITY_EVENT_ENGAGEMENT_REQUIRED",
      "An independent Provider Entity cannot attach an offering to an event until a service engagement is established",
      409
    );
  }

  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const entity = await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: { subjectId: input.actorUserId, subjectType: "user" },
      allowedStatuses: ["ACTIVE"]
    });
    const profile = await tx.vybeProviderProfile.findUnique({
      where: { providerEntityId: entity.id },
      select: { id: true }
    });
    if (!profile) {
      fail(
        "VYBE_PROVIDER_PROFILE_NOT_FOUND",
        "The Provider Entity does not have an operational provider profile",
        409
      );
    }

    const offering = await tx.vybeOffering.findFirst({
      where: {
        id: input.offeringId,
        providerProfileId: profile.id
      },
      include: { versions: { orderBy: { version: "desc" } } }
    });
    if (!offering) {
      fail("VYBE_OFFERING_NOT_FOUND", "Offering was not found", 404);
    }
    if (offering.status === "ARCHIVED") {
      fail("VYBE_OFFERING_ARCHIVED", "Archived offerings cannot be edited");
    }
    if (input.content.attributes.category !== offering.category) {
      fail(
        "VYBE_OFFERING_CATEGORY_MISMATCH",
        "Offering content must match its original category",
        400
      );
    }
    await assertEntityCategoryScope(
      tx,
      profile.id,
      offering.category,
      input.content.location
    );

    let draft = offering.versions.find((version) => version.status === "DRAFT");
    if (draft) {
      draft = await tx.vybeOfferingVersion.update({
        where: { id: draft.id },
        data: {
          content: input.content as unknown as Prisma.InputJsonValue,
          createdByUserId: input.actorUserId
        }
      });
    } else {
      const version = (offering.versions[0]?.version ?? 0) + 1;
      draft = await tx.vybeOfferingVersion.create({
        data: {
          offeringId: offering.id,
          version,
          content: input.content as unknown as Prisma.InputJsonValue,
          createdByUserId: input.actorUserId
        }
      });
    }

    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "user",
        action: "vybe.provider_entity_offering.draft_updated",
        resourceType: "vybe_offering",
        resourceId: offering.id,
        metadata: {
          providerEntityId: entity.id,
          category: offering.category,
          version: draft.version
        }
      }
    });
    await enqueueOutboxMessage(tx, {
      aggregateType: "vybe_offering",
      aggregateId: offering.id,
      eventType: "vybe.offering.draft_updated.v1",
      deduplicationKey: `vybe.offering:${offering.id}:draft-update:${randomUUID()}`,
      payload: {
        offeringId: offering.id,
        category: offering.category,
        version: draft.version
      }
    });
    return { offeringId: offering.id, version: draft };
  });
}
