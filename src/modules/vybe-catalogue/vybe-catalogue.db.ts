import { randomUUID } from "node:crypto";
import { requireOrganizationScope } from "../vybe-provider/vybe-provider-ownership.js";
import { requireOrganizationScope } from "../vybe-provider/vybe-provider-ownership.js";
import type { Prisma, VybeCategory } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";
import { enqueueOutboxMessage } from "../../shared/outbox/outbox.repository.js";
import { assertOrganizationAuthority } from "../organizations/organizations.contracts.js";
import type { VybeOfferingContent } from "./vybe-catalogue.validators.js";
import { getVybeOfferingSupplyReadiness } from "./vybe-readiness.db.js";

const requiredChecks: Record<VybeCategory, string[]> = {
  ACCOMMODATION: [
    "provider_and_supply_authority",
    "secured_room_category_allocation",
    "nightly_capacity_and_concurrency",
    "occupancy_checkin_checkout",
    "overbooking_reaccommodation",
    "customer_terms_and_pricing",
    "support_operations",
    "safety_licensing_privacy_review"
  ],
  DINING: [
    "provider_and_supply_authority",
    "secured_table_or_prepared_quantity",
    "service_period_capacity_controls",
    "party_size_and_turnaround",
    "customer_terms_and_pricing",
    "support_operations",
    "food_safety_and_privacy_review"
  ],
  DRINKS: [
    "provider_and_supply_authority",
    "secured_quantity_allocation",
    "service_window_capacity_controls",
    "responsible_service_procedures",
    "customer_terms_and_pricing",
    "support_operations",
    "age_licensing_and_safety_review"
  ],
  TABLES_LOUNGES: [
    "provider_and_supply_authority",
    "secured_resource_or_capacity_pool",
    "occupancy_limits",
    "time_window_overlap_prevention",
    "customer_terms_and_pricing",
    "support_operations",
    "safety_privacy_review"
  ],
  VIP_EXPERIENCES: [
    "provider_and_supply_authority",
    "secured_capacity_or_slots",
    "inclusions_and_exclusions",
    "eligibility_controls",
    "ticketing_admission_separation",
    "customer_terms_and_pricing",
    "support_operations",
    "safety_privacy_review"
  ],
  OTHER_SERVICES: [
    "provider_and_supply_authority",
    "documented_scarce_resource",
    "booking_constraint_and_capacity",
    "fulfilment_proof",
    "exception_process",
    "customer_terms_and_pricing",
    "support_operations",
    "category_safety_compliance_review"
  ]
};

function fail(code: string, message: string, status = 409): never {
  throw new AppError(code, message, status);
}

async function assertProviderScope(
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
  if (!approval)
    fail(
      "VYBE_PROVIDER_APPROVAL_REQUIRED",
      "An active approval for this category is required before managing a live offering",
      403
    );
  const approvedLocations = Array.isArray(approval.locations)
    ? approval.locations
    : [];
  const matches = approvedLocations.some((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry))
      return false;
    const item = entry as Record<string, unknown>;
    return (
      String(item.city ?? "").toLowerCase() === location.city.toLowerCase() &&
      String(item.state ?? "").toLowerCase() === location.state.toLowerCase() &&
      String(item.country ?? "").toLowerCase() ===
        location.country.toLowerCase()
    );
  });
  if (!matches)
    fail(
      "VYBE_PROVIDER_LOCATION_NOT_APPROVED",
      "This offering location is outside the provider's approved locations",
      403
    );
}

async function assertEventAssociationScope(
  tx: Prisma.TransactionClient,
  organizationId: string,
  content: VybeOfferingContent
) {
  if (content.eventAssociation === "PROVIDER_WIDE") {
    return;
  }
  if (!content.eventId) {
    fail(
      "VYBE_EVENT_ASSOCIATION_INVALID",
      "An event ID is required for event-associated offerings",
      404
    );
  }

  const event = await tx.event.findFirst({
    where: {
      id: content.eventId,
      organizationId
    },
    select: { id: true }
  });
  if (!event) {
    fail(
      "VYBE_EVENT_ASSOCIATION_INVALID",
      "The associated event was not found in this provider organization",
      404
    );
  }
}

export async function createOfferingDraft(input: {
  organizationId: string;
  actorUserId: string;
  category: VybeCategory;
  content: VybeOfferingContent;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertOrganizationAuthority(tx, {
      organizationId: input.organizationId,
      userId: input.actorUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });
    const profile = await tx.vybeProviderProfile.findUnique({
      where: { organizationId: input.organizationId },
      select: { id: true }
    });
    if (!profile)
      fail(
        "VYBE_PROVIDER_PROFILE_NOT_FOUND",
        "The organization has no Vybe provider profile",
        404
      );
    await assertProviderScope(
      tx,
      profile.id,
      input.category,
      input.content.location
    );
    await assertEventAssociationScope(tx, input.organizationId, input.content);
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
        action: "vybe.offering.draft_created",
        resourceType: "vybe_offering",
        resourceId: offering.id,
        metadata: { category: input.category, version: 1 }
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

export async function updateOfferingDraft(input: {
  offeringId: string;
  actorUserId: string;
  content: VybeOfferingContent;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const offering = await tx.vybeOffering.findUnique({
      where: { id: input.offeringId },
      include: {
        providerProfile: true,
        versions: { orderBy: { version: "desc" } }
      }
    });
    if (!offering)
      fail("VYBE_OFFERING_NOT_FOUND", "Offering was not found", 404);
    if (offering.status === "ARCHIVED")
      fail("VYBE_OFFERING_ARCHIVED", "Archived offerings cannot be edited");
    await assertOrganizationAuthority(tx, {
      organizationId: requireOrganizationScope(requireOrganizationScope(offering.providerProfile.organizationId)),
      userId: input.actorUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });
    if (input.content.attributes.category !== offering.category)
      fail(
        "VYBE_OFFERING_CATEGORY_MISMATCH",
        "Offering content must match its original category",
        400
      );
    await assertProviderScope(
      tx,
      offering.providerProfileId,
      offering.category,
      input.content.location
    );
    await assertEventAssociationScope(
      tx,
      requireOrganizationScope(requireOrganizationScope(offering.providerProfile.organizationId)),
      input.content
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
      const newDraft = await tx.vybeOfferingVersion.create({
        data: {
          offeringId: offering.id,
          version,
          content: input.content as unknown as Prisma.InputJsonValue,
          createdByUserId: input.actorUserId
        }
      });
      draft = newDraft;

      const publishedVersion = offering.versions.find(
        (item) =>
          item.status === "PUBLISHED" &&
          item.version === offering.currentPublishedVersion
      );
      if (publishedVersion) {
        const publishedAttachments = await tx.mediaAttachment.findMany({
          where: {
            offeringVersionId: publishedVersion.id,
            mediaAsset: { status: "ACTIVE" }
          },
          select: { mediaAssetId: true, role: true, sortOrder: true }
        });
        if (publishedAttachments.length) {
          await tx.mediaAttachment.createMany({
            data: publishedAttachments.map((attachment) => ({
              mediaAssetId: attachment.mediaAssetId,
              offeringVersionId: newDraft.id,
              role: attachment.role,
              sortOrder: attachment.sortOrder
            }))
          });
        }
      }
    }
    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "user",
        action: "vybe.offering.draft_updated",
        resourceType: "vybe_offering",
        resourceId: offering.id,
        metadata: { category: offering.category, version: draft.version }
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

export async function publishOffering(input: {
  offeringId: string;
  actorUserId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const offering = await tx.vybeOffering.findUnique({
      where: { id: input.offeringId },
      include: {
        providerProfile: true,
        versions: {
          where: { status: "DRAFT" },
          orderBy: { version: "desc" },
          take: 1
        }
      }
    });
    if (!offering)
      fail("VYBE_OFFERING_NOT_FOUND", "Offering was not found", 404);
    await assertOrganizationAuthority(tx, {
      organizationId: requireOrganizationScope(requireOrganizationScope(offering.providerProfile.organizationId)),
      userId: input.actorUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });
    const draft = offering.versions[0];
    if (!draft)
      fail(
        "VYBE_OFFERING_DRAFT_REQUIRED",
        "Create or update a draft before publishing"
      );
    const content = draft.content as unknown as VybeOfferingContent;
    await assertProviderScope(
      tx,
      offering.providerProfileId,
      offering.category,
      content.location
    );
    const activation = await tx.vybeCategoryActivation.findUnique({
      where: { category: offering.category },
      select: { isActive: true }
    });
    if (!activation?.isActive)
      fail(
        "VYBE_CATEGORY_NOT_ACTIVE",
        "This Vybe category has not passed its staged launch gates"
      );
    const readiness = await getVybeOfferingSupplyReadiness(tx, offering.id);
    if (!readiness.ready) {
      fail(
        "VYBE_OFFERING_NOT_READY",
        `Offering supply is not ready for publication: ${readiness.blockers.join(", ")}`
      );
    }
    await tx.vybeOfferingVersion.update({
      where: { id: draft.id },
      data: { status: "PUBLISHED", publishedAt: new Date() }
    });
    const updated = await tx.vybeOffering.update({
      where: { id: offering.id },
      data: { status: "PUBLISHED", currentPublishedVersion: draft.version }
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "user",
        action: "vybe.offering.published",
        resourceType: "vybe_offering",
        resourceId: offering.id,
        metadata: { category: offering.category, version: draft.version }
      }
    });
    await enqueueOutboxMessage(tx, {
      aggregateType: "vybe_offering",
      aggregateId: offering.id,
      eventType: "vybe.offering.published.v1",
      deduplicationKey: `vybe.offering:${offering.id}:published:${draft.version}`,
      payload: {
        offeringId: offering.id,
        category: offering.category,
        version: draft.version
      }
    });
    return updated;
  });
}

export async function activateCategory(input: {
  category: VybeCategory;
  actorUserId: string;
  active: boolean;
  reason: string;
  checks: {
    key: string;
    completed: true;
    evidenceReference: string;
    notes: string;
  }[];
}) {
  const missing = requiredChecks[input.category].filter(
    (key) =>
      !input.checks.some(
        (check) => check.key === key && check.completed === true
      )
  );
  const unexpected = input.checks.filter(
    (check) => !requiredChecks[input.category].includes(check.key)
  );
  if (
    input.active &&
    (missing.length ||
      unexpected.length ||
      input.checks.length !== requiredChecks[input.category].length)
  ) {
    fail(
      "VYBE_CATEGORY_LAUNCH_GATES_INCOMPLETE",
      `Launch checklist must contain exactly the required checks. Missing: ${missing.join(", ") || "none"}; unexpected: ${unexpected.map((item) => item.key).join(", ") || "none"}`,
      400
    );
  }
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const previous = await tx.vybeCategoryActivation.findUnique({
      where: { category: input.category }
    });
    const activation = await tx.vybeCategoryActivation.upsert({
      where: { category: input.category },
      create: {
        category: input.category,
        isActive: input.active,
        checklist: input.checks as unknown as Prisma.InputJsonValue,
        reason: input.reason,
        activatedByUserId: input.active ? input.actorUserId : null,
        activatedAt: input.active ? new Date() : null
      },
      update: {
        isActive: input.active,
        checklist: input.checks as unknown as Prisma.InputJsonValue,
        reason: input.reason,
        activatedByUserId: input.active ? input.actorUserId : null,
        activatedAt: input.active ? new Date() : null
      }
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "user",
        action: input.active
          ? "vybe.category.activated"
          : "vybe.category.deactivated",
        resourceType: "vybe_category",
        resourceId: input.category,
        metadata: {
          reason: input.reason,
          previousActive: previous?.isActive ?? false,
          checks: input.checks.map((check) => check.key)
        }
      }
    });
    await enqueueOutboxMessage(tx, {
      aggregateType: "vybe_category",
      aggregateId: input.category,
      eventType: input.active
        ? "vybe.category.activated.v1"
        : "vybe.category.deactivated.v1",
      deduplicationKey: `vybe.category:${input.category}:activation:${randomUUID()}`,
      payload: {
        category: input.category,
        active: input.active,
        reason: input.reason
      }
    });
    return activation;
  });
}

export function isPublicOfferingVisibleForEventAssociation(
  content: Record<string, unknown>,
  eventId?: string
) {
  const association = content.eventAssociation;
  const linkedEventId =
    typeof content.eventId === "string" ? content.eventId : undefined;

  if (eventId) {
    return (
      (association === "EVENT_SPECIFIC" ||
        association === "EVENT_ASSOCIATED") &&
      linkedEventId === eventId
    );
  }

  return association === "PROVIDER_WIDE" || association === "EVENT_ASSOCIATED";
}

function localCalendarDate(date: Date, timezone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export async function listPublicOfferings(input: {
  id?: string;
  category?: VybeCategory;
  city?: string;
  state?: string;
  eventId?: string;
}) {
  const prisma = getPrismaClient();
  const active = await prisma.vybeCategoryActivation.findMany({
    where: { isActive: true },
    select: { category: true }
  });
  const activeCategories = active
    .map((item) => item.category)
    .filter((category) => !input.category || category === input.category);
  if (activeCategories.length === 0) return [];
  if (input.eventId) {
    const event = await prisma.event.findFirst({
      where: {
        id: input.eventId,
        status: "PUBLISHED",
        visibility: "PUBLIC",
        moderationStatus: "CLEAR"
      },
      select: { id: true }
    });
    if (!event) return [];
  }
  const now = new Date();
  const earliestRelevantNight = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)
  );
  const offerings = await prisma.vybeOffering.findMany({
    where: {
      ...(input.id ? { id: input.id } : {}),
      status: "PUBLISHED",
      category: { in: activeCategories }
    },
    include: {
      versions: {
        include: {
          mediaAttachments: {
            where: { mediaAsset: { status: "ACTIVE" } },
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
            orderBy: [{ sortOrder: "asc" }]
          }
        }
      },
      accommodationRoomCategory: {
        include: {
          property: { select: { status: true, timezone: true } },
          allocations: {
            where: {
              status: "ACTIVE",
              releaseCutoffAt: { gt: now },
              nights: {
                some: {
                  stayDate: { gte: earliestRelevantNight },
                  allocatedQuantity: { gt: 0 }
                }
              }
            },
            include: {
              nights: {
                where: {
                  stayDate: { gte: earliestRelevantNight },
                  allocatedQuantity: { gt: 0 }
                }
              }
            },
            orderBy: { releaseCutoffAt: "desc" },
            take: 100
          }
        }
      },
      providerProfile: {
        select: {
          organization: { select: { name: true, status: true } },
          approvals: {
            where: {
              status: "ACTIVE",
              OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
            },
            select: { category: true }
          }
        }
      }
    },
    orderBy: { updatedAt: "desc" },
    take: 100
  });
  return offerings.flatMap((offering) => {
    const version = offering.versions.find(
      (item) =>
        item.version === offering.currentPublishedVersion &&
        item.status === "PUBLISHED"
    );
    if (!version || !offering.providerProfile.organization || offering.providerProfile.organization.status !== "ACTIVE")
      return [];
    if (
      !offering.providerProfile.approvals.some(
        (approval) => approval.category === offering.category
      )
    )
      return [];
    if (offering.category === "ACCOMMODATION") {
      const accommodation = offering.accommodationRoomCategory;
      if (
        !accommodation ||
        accommodation.status !== "ACTIVE" ||
        accommodation.property.status !== "ACTIVE"
      )
        return [];
      const localToday = localCalendarDate(
        now,
        accommodation.property.timezone
      );
      const hasFutureSupply = accommodation.allocations.some((allocation) =>
        allocation.nights.some(
          (night) =>
            night.allocatedQuantity > 0 &&
            night.stayDate.toISOString().slice(0, 10) >= localToday
        )
      );
      if (!hasFutureSupply) return [];
    }
    const content = version.content as Record<string, unknown>;
    if (!isPublicOfferingVisibleForEventAssociation(content, input.eventId))
      return [];
    const publicContent = Object.fromEntries(
      Object.entries(content).filter(([key]) => key !== "mediaRefs")
    );
    const loc = content.location as Record<string, unknown> | undefined;
    if (
      input.city &&
      String(loc?.city ?? "").toLowerCase() !== input.city.toLowerCase()
    )
      return [];
    if (
      input.state &&
      String(loc?.state ?? "").toLowerCase() !== input.state.toLowerCase()
    )
      return [];
    return [
      {
        id: offering.id,
        category: offering.category,
        providerName: offering.providerProfile.organization.name,
        version: version.version,
        content: publicContent,
        media: version.mediaAttachments.map((attachment) => ({
          id: attachment.mediaAsset.id,
          role: attachment.role,
          sortOrder: attachment.sortOrder,
          resourceType: attachment.mediaAsset.resourceType,
          url: attachment.mediaAsset.secureUrl,
          format: attachment.mediaAsset.format,
          width: attachment.mediaAsset.width,
          height: attachment.mediaAsset.height,
          durationSeconds: attachment.mediaAsset.durationSeconds
        })),
        publishedAt: version.publishedAt
      }
    ];
  });
}

export async function listOrganizationVybeOfferings(input: {
  organizationId: string;
  actorUserId: string;
  limit: number;
  cursor?: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertOrganizationAuthority(tx, {
      organizationId: input.organizationId,
      userId: input.actorUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });

    if (input.cursor) {
      const cursorOffering = await tx.vybeOffering.findFirst({
        where: {
          id: input.cursor,
          providerProfile: { is: { organizationId: input.organizationId } }
        },
        select: { id: true }
      });
      if (!cursorOffering) {
        fail(
          "VYBE_OFFERING_CURSOR_INVALID",
          "The offering cursor is invalid for this organization",
          400
        );
      }
    }

    const rows = await tx.vybeOffering.findMany({
      where: {
        providerProfile: { is: { organizationId: input.organizationId } }
      },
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

export async function getOrganizationVybeOffering(input: {
  organizationId: string;
  actorUserId: string;
  offeringId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertOrganizationAuthority(tx, {
      organizationId: input.organizationId,
      userId: input.actorUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });

    const offering = await tx.vybeOffering.findFirst({
      where: {
        id: input.offeringId,
        providerProfile: { is: { organizationId: input.organizationId } }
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
              where: { mediaAsset: { status: "ACTIVE" } },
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

export type VybeCategoryActivationSnapshot = {
  category: VybeCategory;
  isActive: boolean;
  activatedAt: Date | null;
};

export function buildVybeCategoryActivationSnapshot(
  activations: VybeCategoryActivationSnapshot[]
) {
  const byCategory = new Map(
    activations.map((activation) => [activation.category, activation])
  );
  return (Object.keys(requiredChecks) as VybeCategory[]).map((category) => {
    const activation = byCategory.get(category);
    return {
      category,
      isActive: activation?.isActive ?? false,
      activatedAt: activation?.activatedAt ?? null
    };
  });
}

export async function listVybeCategoryActivations() {
  const prisma = getPrismaClient();
  const activations = await prisma.vybeCategoryActivation.findMany({
    select: { category: true, isActive: true, activatedAt: true }
  });
  return buildVybeCategoryActivationSnapshot(activations);
}
