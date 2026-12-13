import { randomUUID } from "node:crypto";
import { requireOrganizationScope } from "../vybe-provider/vybe-provider-ownership.js";
import { Prisma } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";
import { enqueueOutboxMessage } from "../../shared/outbox/outbox.repository.js";
import { assertOrganizationAuthority } from "../organizations/organizations.contracts.js";
import { createVybeInventoryEvidence } from "../vybe-inventory/vybe-inventory-evidence.db.js";

function fail(code: string, message: string, status = 409): never {
  throw new AppError(code, message, status);
}

function parseInstant(value: string, timezone: string): Date {
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) {
    fail(
      "VYBE_TIME_SLOT_INVALID_INSTANT",
      "A valid service timestamp is required",
      400
    );
  }
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23"
    }).formatToParts(instant);
  } catch {
    fail(
      "VYBE_TIME_SLOT_INVALID_TIMEZONE",
      "A valid IANA timezone is required",
      400
    );
  }
  const local = Object.fromEntries(
    parts.map((part) => [part.type, part.value])
  );
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(value);
  if (
    !match ||
    local.year !== match[1] ||
    local.month !== match[2] ||
    local.day !== match[3] ||
    local.hour !== match[4] ||
    local.minute !== match[5] ||
    local.second !== match[6]
  ) {
    fail(
      "VYBE_TIME_SLOT_TIMEZONE_OFFSET_MISMATCH",
      "The timestamp's explicit UTC offset does not match the supplied IANA timezone at that instant",
      400
    );
  }
  return instant;
}

function parseValidityInstant(value: string): Date {
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) {
    fail(
      "VYBE_TIME_SLOT_INVALID_VALIDITY_WINDOW",
      "A valid ISO-8601 validity timestamp is required",
      400
    );
  }
  return instant;
}

function validateWindow(validFrom?: Date, validUntil?: Date) {
  if (validFrom && validUntil && validFrom >= validUntil) {
    fail(
      "VYBE_TIME_SLOT_INVALID_VALIDITY_WINDOW",
      "validFrom must be earlier than validUntil",
      400
    );
  }
}

async function assertOfferingSetupAccess(
  tx: Prisma.TransactionClient,
  offeringId: string,
  actorUserId: string
) {
  const initialOffering = await tx.vybeOffering.findUnique({
    where: { id: offeringId },
    include: { providerProfile: true }
  });
  if (!initialOffering) {
    fail(
      "VYBE_OFFERING_NOT_PUBLISHED",
      "Time-slot setup requires a published offering",
      404
    );
  }
  const organizationId = requireOrganizationScope(
    initialOffering.providerProfile.organizationId
  );
  await assertOrganizationAuthority(tx, {
    organizationId,
    userId: actorUserId,
    allowedRoles: ["OWNER", "ADMIN"]
  });
  const offeringLock = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM vybe_offerings WHERE id = ${offeringId}::uuid FOR SHARE`
  );
  if (offeringLock.length === 0) {
    fail("VYBE_OFFERING_NOT_PUBLISHED", "Offering was not found", 404);
  }
  const offering = await tx.vybeOffering.findUnique({
    where: { id: offeringId },
    include: {
      providerProfile: {
        include: {
          organization: { select: { id: true, status: true } },
          approvals: {
            where: {
              status: "ACTIVE",
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
            }
          }
        }
      },
      versions: {
        where: { status: "PUBLISHED" },
        orderBy: { version: "desc" }
      }
    }
  });
  if (
    !offering ||
    offering.status !== "PUBLISHED" ||
    !offering.currentPublishedVersion
  ) {
    fail(
      "VYBE_OFFERING_NOT_PUBLISHED",
      "Time-slot setup requires a published offering",
      404
    );
  }
  if (
    !offering.providerProfile.organization ||
    offering.providerProfile.organization.status !== "ACTIVE"
  ) {
    fail(
      "VYBE_PROVIDER_INACTIVE",
      "The provider organization is not active",
      403
    );
  }
  const approval = offering.providerProfile.approvals.find(
    (item) => item.category === offering.category
  );
  if (!approval) {
    fail(
      "VYBE_PROVIDER_APPROVAL_REQUIRED",
      "An active category-scoped provider approval is required",
      403
    );
  }
  const approvalLock = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM vybe_provider_approvals WHERE id = ${approval.id}::uuid AND status = 'ACTIVE' AND (expires_at IS NULL OR expires_at > now()) FOR SHARE`
  );
  if (approvalLock.length === 0) {
    fail(
      "VYBE_PROVIDER_APPROVAL_REQUIRED",
      "Provider approval is no longer active",
      403
    );
  }
  const organizationLock = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM organizations WHERE id = ${organizationId}::uuid AND status = 'ACTIVE' FOR SHARE`
  );
  if (organizationLock.length === 0) {
    fail(
      "VYBE_PROVIDER_INACTIVE",
      "The provider organization is no longer active",
      403
    );
  }
  const activationLock = await tx.$queryRaw<Array<{ category: string }>>(
    Prisma.sql`SELECT category FROM vybe_category_activations WHERE category = ${offering.category}::vybe_category AND is_active = true FOR SHARE`
  );
  if (activationLock.length === 0) {
    fail(
      "VYBE_CATEGORY_NOT_ACTIVE",
      "This Vybe category has not passed its launch gates"
    );
  }
  const version = offering.versions.find(
    (item) => item.version === offering.currentPublishedVersion
  );
  const content = version?.content as Record<string, unknown> | undefined;
  const location = content?.location as Record<string, unknown> | undefined;
  const locations = Array.isArray(approval.locations) ? approval.locations : [];
  const approved = locations.some((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry))
      return false;
    const item = entry as Record<string, unknown>;
    return (
      String(item.city ?? "").toLowerCase() ===
        String(location?.city ?? "").toLowerCase() &&
      String(item.state ?? "").toLowerCase() ===
        String(location?.state ?? "").toLowerCase() &&
      String(item.country ?? "").toLowerCase() ===
        String(location?.country ?? "").toLowerCase()
    );
  });
  if (!approved) {
    fail(
      "VYBE_PROVIDER_LOCATION_NOT_APPROVED",
      "The offering location is outside the provider's approved locations",
      403
    );
  }
  return offering;
}

async function recordSetupEvent(
  tx: Prisma.TransactionClient,
  input: {
    actorUserId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    aggregateType: string;
    eventType: string;
    payload: Prisma.InputJsonObject;
  }
) {
  await tx.auditLog.create({
    data: {
      actorId: input.actorUserId,
      actorType: "user",
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      metadata: input.payload
    }
  });
  await enqueueOutboxMessage(tx, {
    aggregateType: input.aggregateType,
    aggregateId: input.resourceId,
    eventType: input.eventType,
    deduplicationKey: `vybe.time_slot:${input.resourceId}:${randomUUID()}`,
    payload: input.payload
  });
}

export async function createTimeSlotOccurrence(input: {
  offeringId: string;
  actorUserId: string;
  inventoryMode: "CAPACITY" | "EXCLUSIVE";
  timezone: string;
  serviceStartsAt: string;
  serviceEndsAt: string;
  preBufferSeconds: number;
  postBufferSeconds: number;
  capacity?: number;
  resourceGroupId?: string;
  mediaAssetId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const offering = await assertOfferingSetupAccess(
      tx,
      input.offeringId,
      input.actorUserId
    );
    const offeringVersion =
      offering.currentPublishedVersion ??
      fail(
        "VYBE_OFFERING_NOT_PUBLISHED",
        "A published offering version is required",
        409
      );
    const serviceStartsAt = parseInstant(input.serviceStartsAt, input.timezone);
    const serviceEndsAt = parseInstant(input.serviceEndsAt, input.timezone);
    if (serviceStartsAt >= serviceEndsAt) {
      fail(
        "VYBE_TIME_SLOT_INVALID_INTERVAL",
        "Service end must be after service start",
        400
      );
    }
    const blockedStartsAt = new Date(
      serviceStartsAt.getTime() - input.preBufferSeconds * 1000
    );
    const blockedEndsAt = new Date(
      serviceEndsAt.getTime() + input.postBufferSeconds * 1000
    );
    let resourceGroupId: string | undefined;
    if (input.inventoryMode === "EXCLUSIVE") {
      if (!input.resourceGroupId) {
        fail(
          "VYBE_TIME_SLOT_RESOURCE_GROUP_REQUIRED",
          "An exclusive occurrence requires a resource group",
          400
        );
      }
      const group = await tx.vybeTimeSlotResourceGroup.findFirst({
        where: {
          id: input.resourceGroupId,
          offeringId: offering.id,
          providerProfileId: offering.providerProfileId,
          isActive: true,
          AND: [
            {
              OR: [{ validFrom: null }, { validFrom: { lte: blockedStartsAt } }]
            },
            {
              OR: [{ validUntil: null }, { validUntil: { gte: blockedEndsAt } }]
            }
          ]
        },
        select: { id: true }
      });
      if (!group) {
        fail(
          "VYBE_TIME_SLOT_RESOURCE_GROUP_INVALID",
          "The resource group must be active, belong to this offering, and cover the full blocked interval",
          400
        );
      }
      resourceGroupId = group.id;
    }
    const occurrence = await tx.vybeTimeSlotOccurrence.create({
      data: {
        offeringId: offering.id,
        offeringVersion,
        inventoryMode: input.inventoryMode,
        timezone: input.timezone,
        serviceStartsAt,
        serviceEndsAt,
        preBufferSeconds: input.preBufferSeconds,
        postBufferSeconds: input.postBufferSeconds,
        blockedStartsAt,
        blockedEndsAt,
        ...(resourceGroupId ? { resourceGroupId } : {}),
        ...(input.inventoryMode === "CAPACITY"
          ? { capacity: { create: { capacity: input.capacity as number } } }
          : {})
      },
      include: { capacity: true, resourceGroup: true }
    });
    const evidence = await createVybeInventoryEvidence(tx, {
      organizationId: requireOrganizationScope(
        offering.providerProfile.organizationId
      ),
      actorUserId: input.actorUserId,
      resourceType: "TIME_SLOT_OCCURRENCE",
      resourceId: occurrence.id,
      evidencePurpose: "TIME_SLOT_SUPPLY",
      mediaAssetId: input.mediaAssetId
    });
    await recordSetupEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.time_slot_occurrence.created",
      resourceType: "vybe_time_slot_occurrence",
      resourceId: occurrence.id,
      aggregateType: "vybe_time_slot_occurrence",
      eventType: "vybe.time_slot_occurrence.created.v1",
      payload: {
        offeringId: offering.id,
        offeringVersion,
        inventoryMode: input.inventoryMode,
        timezone: input.timezone,
        serviceStartsAt: serviceStartsAt.toISOString(),
        serviceEndsAt: serviceEndsAt.toISOString(),
        blockedStartsAt: blockedStartsAt.toISOString(),
        blockedEndsAt: blockedEndsAt.toISOString(),
        inventoryEvidenceId: evidence.id
      }
    });
    return occurrence;
  });
}

export async function updateProviderTimeSlotOccurrence(input: {
  occurrenceId: string;
  organizationId: string;
  actorUserId: string;
  expectedVersion: number;
  reason: string;
  status?: "ACTIVE" | "PAUSED";
  timezone?: string;
  serviceStartsAt?: string;
  serviceEndsAt?: string;
  preBufferSeconds?: number;
  postBufferSeconds?: number;
  capacity?: number;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const initial = await tx.vybeTimeSlotOccurrence.findUnique({
      where: { id: input.occurrenceId },
      include: { offering: { include: { providerProfile: true } } }
    });
    if (!initial) {
      fail("VYBE_TIME_SLOT_NOT_FOUND", "Time slot was not found", 404);
    }
    if (
      requireOrganizationScope(
        initial.offering.providerProfile.organizationId
      ) !== input.organizationId
    ) {
      fail("VYBE_TIME_SLOT_NOT_FOUND", "Time slot was not found", 404);
    }
    await assertOrganizationAuthority(tx, {
      organizationId: input.organizationId,
      userId: input.actorUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });
    const locked = await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM vybe_time_slot_occurrences WHERE id = ${input.occurrenceId}::uuid FOR UPDATE`
    );
    if (!locked.length) {
      fail("VYBE_TIME_SLOT_NOT_FOUND", "Time slot was not found", 404);
    }
    const current = await tx.vybeTimeSlotOccurrence.findUnique({
      where: { id: input.occurrenceId },
      include: { capacity: true, resourceGroup: true }
    });
    if (!current) {
      fail("VYBE_TIME_SLOT_NOT_FOUND", "Time slot was not found", 404);
    }
    if (current.version !== input.expectedVersion) {
      fail(
        "VYBE_TIME_SLOT_VERSION_CONFLICT",
        "The time slot changed since it was loaded; refresh before retrying"
      );
    }
    if (current.status !== "ACTIVE" && current.status !== "PAUSED") {
      fail("VYBE_TIME_SLOT_STATE_INVALID", "The time slot cannot be changed");
    }

    const now = new Date();
    const [activeHolds, confirmedBookings, committedOccupancies] =
      await Promise.all([
        tx.vybeTimeSlotHold.count({
          where: {
            occurrenceId: current.id,
            status: "ACTIVE",
            expiresAt: { gt: now }
          }
        }),
        tx.vybeBooking.count({
          where: {
            status: "CONFIRMED",
            timeSlotHold: { is: { occurrenceId: current.id } }
          }
        }),
        tx.vybeTimeSlotResourceOccupancy.count({
          where: { occurrenceId: current.id, status: "COMMITTED" }
        })
      ]);
    if (activeHolds > 0) {
      fail(
        "VYBE_TIME_SLOT_ACTIVE_HOLDS",
        "Release or allow active customer holds to expire before changing this time slot"
      );
    }
    if (confirmedBookings > 0 || committedOccupancies > 0) {
      fail(
        "VYBE_TIME_SLOT_COMMITTED_OCCUPANCY",
        "This time slot has confirmed bookings or committed resource occupancy; use the provider-cancellation workflow instead"
      );
    }

    const nextTimezone = input.timezone ?? current.timezone;
    const hasIntervalChange =
      input.serviceStartsAt !== undefined ||
      input.serviceEndsAt !== undefined ||
      input.timezone !== undefined;
    if (
      hasIntervalChange &&
      (input.serviceStartsAt === undefined ||
        input.serviceEndsAt === undefined ||
        input.timezone === undefined)
    ) {
      fail(
        "VYBE_TIME_SLOT_INTERVAL_UPDATE_INCOMPLETE",
        "Changing the service interval requires timezone, serviceStartsAt and serviceEndsAt together",
        400
      );
    }
    const serviceStartsAt = hasIntervalChange
      ? parseInstant(input.serviceStartsAt as string, nextTimezone)
      : current.serviceStartsAt;
    const serviceEndsAt = hasIntervalChange
      ? parseInstant(input.serviceEndsAt as string, nextTimezone)
      : current.serviceEndsAt;
    if (serviceStartsAt >= serviceEndsAt) {
      fail(
        "VYBE_TIME_SLOT_INVALID_INTERVAL",
        "Service end must be after service start",
        400
      );
    }
    const preBufferSeconds = input.preBufferSeconds ?? current.preBufferSeconds;
    const postBufferSeconds =
      input.postBufferSeconds ?? current.postBufferSeconds;
    const blockedStartsAt = new Date(
      serviceStartsAt.getTime() - preBufferSeconds * 1000
    );
    const blockedEndsAt = new Date(
      serviceEndsAt.getTime() + postBufferSeconds * 1000
    );
    if (current.inventoryMode === "EXCLUSIVE") {
      if (!current.resourceGroupId || !current.resourceGroup?.isActive) {
        fail(
          "VYBE_TIME_SLOT_RESOURCE_GROUP_INVALID",
          "An active resource group is required for exclusive inventory"
        );
      }
      const group = await tx.vybeTimeSlotResourceGroup.findFirst({
        where: {
          id: current.resourceGroupId,
          offeringId: current.offeringId,
          isActive: true,
          AND: [
            {
              OR: [{ validFrom: null }, { validFrom: { lte: blockedStartsAt } }]
            },
            {
              OR: [{ validUntil: null }, { validUntil: { gte: blockedEndsAt } }]
            }
          ]
        },
        select: { id: true }
      });
      if (!group) {
        fail(
          "VYBE_TIME_SLOT_RESOURCE_GROUP_INVALID",
          "The active resource group must cover the full blocked interval"
        );
      }
    }
    if (input.capacity !== undefined) {
      if (current.inventoryMode !== "CAPACITY" || !current.capacity) {
        fail(
          "VYBE_TIME_SLOT_CAPACITY_NOT_APPLICABLE",
          "Capacity can only be changed for CAPACITY occurrences",
          400
        );
      }
      if (input.capacity < current.capacity.committedQuantity) {
        fail(
          "VYBE_TIME_SLOT_CAPACITY_BELOW_COMMITTED",
          "Capacity cannot be reduced below committed quantity"
        );
      }
    }
    const updated = await tx.vybeTimeSlotOccurrence.update({
      where: { id: current.id },
      data: {
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(hasIntervalChange
          ? { timezone: nextTimezone, serviceStartsAt, serviceEndsAt }
          : {}),
        preBufferSeconds,
        postBufferSeconds,
        blockedStartsAt,
        blockedEndsAt,
        version: { increment: 1 },
        ...(input.capacity !== undefined && current.capacity
          ? { capacity: { update: { capacity: input.capacity } } }
          : {})
      },
      include: { capacity: true, resourceGroup: true }
    });
    await recordSetupEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.time_slot_occurrence.updated",
      resourceType: "vybe_time_slot_occurrence",
      resourceId: current.id,
      aggregateType: "vybe_time_slot_occurrence",
      eventType: "vybe.time_slot_occurrence.updated.v1",
      payload: {
        occurrenceId: current.id,
        offeringId: current.offeringId,
        reason: input.reason,
        beforeVersion: current.version,
        afterVersion: updated.version,
        before: {
          status: current.status,
          timezone: current.timezone,
          serviceStartsAt: current.serviceStartsAt.toISOString(),
          serviceEndsAt: current.serviceEndsAt.toISOString(),
          preBufferSeconds: current.preBufferSeconds,
          postBufferSeconds: current.postBufferSeconds,
          capacity: current.capacity?.capacity ?? null
        },
        after: {
          status: updated.status,
          timezone: updated.timezone,
          serviceStartsAt: updated.serviceStartsAt.toISOString(),
          serviceEndsAt: updated.serviceEndsAt.toISOString(),
          preBufferSeconds: updated.preBufferSeconds,
          postBufferSeconds: updated.postBufferSeconds,
          capacity: updated.capacity?.capacity ?? null
        }
      }
    });
    return updated;
  });
}

export async function createTimeSlotResourceGroup(input: {
  offeringId: string;
  actorUserId: string;
  name: string;
  validFrom?: string;
  validUntil?: string;
  mediaAssetId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const offering = await assertOfferingSetupAccess(
      tx,
      input.offeringId,
      input.actorUserId
    );
    const validFrom = input.validFrom
      ? parseValidityInstant(input.validFrom)
      : undefined;
    const validUntil = input.validUntil
      ? parseValidityInstant(input.validUntil)
      : undefined;
    validateWindow(validFrom, validUntil);
    const group = await tx.vybeTimeSlotResourceGroup.create({
      data: {
        providerProfileId: offering.providerProfileId,
        offeringId: offering.id,
        name: input.name,
        ...(validFrom ? { validFrom } : {}),
        ...(validUntil ? { validUntil } : {})
      }
    });
    const evidence = await createVybeInventoryEvidence(tx, {
      organizationId: requireOrganizationScope(
        offering.providerProfile.organizationId
      ),
      actorUserId: input.actorUserId,
      resourceType: "TIME_SLOT_RESOURCE_GROUP",
      resourceId: group.id,
      evidencePurpose: "TIME_SLOT_SUPPLY",
      mediaAssetId: input.mediaAssetId
    });
    await recordSetupEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.time_slot_resource_group.created",
      resourceType: "vybe_time_slot_resource_group",
      resourceId: group.id,
      aggregateType: "vybe_time_slot_resource_group",
      eventType: "vybe.time_slot_resource_group.created.v1",
      payload: {
        offeringId: offering.id,
        providerProfileId: offering.providerProfileId,
        name: group.name,
        inventoryEvidenceId: evidence.id
      }
    });
    return group;
  });
}

export async function createTimeSlotResource(input: {
  offeringId: string;
  actorUserId: string;
  providerResourceKey: string;
  name: string;
  mediaAssetId: string;
}) {
  const prisma = getPrismaClient();
  try {
    return await prisma.$transaction(async (tx) => {
      const offering = await assertOfferingSetupAccess(
        tx,
        input.offeringId,
        input.actorUserId
      );
      const resource = await tx.vybeTimeSlotResource.create({
        data: {
          providerProfileId: offering.providerProfileId,
          providerResourceKey: input.providerResourceKey,
          name: input.name
        }
      });
      const evidence = await createVybeInventoryEvidence(tx, {
        organizationId: requireOrganizationScope(
          offering.providerProfile.organizationId
        ),
        actorUserId: input.actorUserId,
        resourceType: "TIME_SLOT_RESOURCE",
        resourceId: resource.id,
        evidencePurpose: "TIME_SLOT_SUPPLY",
        mediaAssetId: input.mediaAssetId
      });
      await recordSetupEvent(tx, {
        actorUserId: input.actorUserId,
        action: "vybe.time_slot_resource.created",
        resourceType: "vybe_time_slot_resource",
        resourceId: resource.id,
        aggregateType: "vybe_time_slot_resource",
        eventType: "vybe.time_slot_resource.created.v1",
        payload: {
          providerProfileId: offering.providerProfileId,
          offeringId: offering.id,
          providerResourceKey: resource.providerResourceKey,
          inventoryEvidenceId: evidence.id
        }
      });
      return resource;
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new AppError(
        "VYBE_TIME_SLOT_RESOURCE_KEY_EXISTS",
        "This provider resource key is already in use",
        409
      );
    }
    throw error;
  }
}

export async function addTimeSlotResourceGroupMember(input: {
  groupId: string;
  resourceId: string;
  actorUserId: string;
  validFrom?: string;
  validUntil?: string;
  mediaAssetId: string;
}) {
  const prisma = getPrismaClient();
  try {
    return await prisma.$transaction(async (tx) => {
      const group = await tx.vybeTimeSlotResourceGroup.findUnique({
        where: { id: input.groupId },
        include: { offering: { include: { providerProfile: true } } }
      });
      if (!group)
        fail(
          "VYBE_TIME_SLOT_RESOURCE_GROUP_NOT_FOUND",
          "Resource group was not found",
          404
        );
      await assertOrganizationAuthority(tx, {
        organizationId: requireOrganizationScope(
          group.offering.providerProfile.organizationId
        ),
        userId: input.actorUserId,
        allowedRoles: ["OWNER", "ADMIN"]
      });
      await assertOfferingSetupAccess(tx, group.offeringId, input.actorUserId);
      const resource = await tx.vybeTimeSlotResource.findUnique({
        where: { id: input.resourceId }
      });
      if (
        !resource ||
        resource.providerProfileId !== group.providerProfileId ||
        !resource.isActive ||
        !group.isActive
      ) {
        fail(
          "VYBE_TIME_SLOT_RESOURCE_SCOPE_INVALID",
          "The resource and active group must belong to the same provider",
          400
        );
      }
      const validFrom = input.validFrom
        ? parseInstant(input.validFrom, "UTC")
        : undefined;
      const validUntil = input.validUntil
        ? parseInstant(input.validUntil, "UTC")
        : undefined;
      validateWindow(validFrom, validUntil);
      if (
        (group.validFrom && (!validFrom || validFrom < group.validFrom)) ||
        (group.validUntil && (!validUntil || validUntil > group.validUntil))
      ) {
        fail(
          "VYBE_TIME_SLOT_MEMBERSHIP_OUTSIDE_GROUP",
          "Membership validity must be contained within the resource group's validity window",
          400
        );
      }
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM vybe_time_slot_resources WHERE id = ${resource.id}::uuid FOR UPDATE`
      );
      const memberships = await tx.vybeTimeSlotResourceGroupMember.findMany({
        where: { resourceId: resource.id, resourceGroupId: { not: group.id } }
      });
      const overlaps = memberships.some((membership) => {
        const startA = validFrom?.getTime() ?? Number.NEGATIVE_INFINITY;
        const endA = validUntil?.getTime() ?? Number.POSITIVE_INFINITY;
        const startB =
          membership.validFrom?.getTime() ?? Number.NEGATIVE_INFINITY;
        const endB =
          membership.validUntil?.getTime() ?? Number.POSITIVE_INFINITY;
        return startA < endB && startB < endA;
      });
      if (overlaps) {
        fail(
          "VYBE_TIME_SLOT_RESOURCE_MEMBERSHIP_OVERLAP",
          "A concrete resource cannot be allocated to overlapping resource-group validity windows",
          409
        );
      }
      const member = await tx.vybeTimeSlotResourceGroupMember.create({
        data: {
          resourceGroupId: group.id,
          resourceId: resource.id,
          ...(validFrom ? { validFrom } : {}),
          ...(validUntil ? { validUntil } : {})
        }
      });
      const evidence = await createVybeInventoryEvidence(tx, {
        organizationId: requireOrganizationScope(
          group.offering.providerProfile.organizationId
        ),
        actorUserId: input.actorUserId,
        resourceType: "TIME_SLOT_RESOURCE_GROUP_MEMBER",
        resourceId: member.id,
        evidencePurpose: "TIME_SLOT_SUPPLY",
        mediaAssetId: input.mediaAssetId
      });
      await recordSetupEvent(tx, {
        actorUserId: input.actorUserId,
        action: "vybe.time_slot_resource_group.member_added",
        resourceType: "vybe_time_slot_resource_group_member",
        resourceId: member.id,
        aggregateType: "vybe_time_slot_resource_group",
        eventType: "vybe.time_slot_resource_group.member_added.v1",
        payload: {
          groupId: group.id,
          resourceId: resource.id,
          validFrom: validFrom?.toISOString() ?? null,
          validUntil: validUntil?.toISOString() ?? null,
          inventoryEvidenceId: evidence.id
        }
      });
      return member;
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new AppError(
        "VYBE_TIME_SLOT_MEMBERSHIP_EXISTS",
        "This resource is already a member of the group",
        409
      );
    }
    throw error;
  }
}

async function recordTimeSlotHoldEvent(
  tx: Prisma.TransactionClient,
  input: {
    actorUserId: string | null;
    actorType?: string;
    action: string;
    holdId: string;
    occurrenceId: string;
    eventType: string;
    payload: Prisma.InputJsonObject;
  }
) {
  await tx.auditLog.create({
    data: {
      actorId: input.actorUserId,
      actorType: input.actorType ?? "user",
      action: input.action,
      resourceType: "vybe_time_slot_hold",
      resourceId: input.holdId,
      metadata: input.payload
    }
  });
  await enqueueOutboxMessage(tx, {
    aggregateType: "vybe_time_slot_occurrence",
    aggregateId: input.occurrenceId,
    eventType: input.eventType,
    deduplicationKey: `vybe.time_slot.hold:${input.holdId}:${input.action
      .split(".")
      .at(-1)}`,
    payload: input.payload
  });
}

async function expireOccurrenceHolds(
  tx: Prisma.TransactionClient,
  occurrenceId: string,
  now: Date
) {
  const expired = await tx.vybeTimeSlotHold.findMany({
    where: {
      occurrenceId,
      status: "ACTIVE",
      expiresAt: { lte: now },
      capacityQuantity: { not: null },
      resourceId: null
    },
    select: { id: true, capacityQuantity: true }
  });
  if (expired.length === 0) return;
  await tx.vybeTimeSlotHold.updateMany({
    where: { id: { in: expired.map((hold) => hold.id) }, status: "ACTIVE" },
    data: { status: "EXPIRED" }
  });
  await tx.vybeTimeSlotResourceOccupancy.updateMany({
    where: {
      sourceHoldId: { in: expired.map((hold) => hold.id) },
      status: "HELD"
    },
    data: { status: "EXPIRED" }
  });
  for (const hold of expired) {
    await recordTimeSlotHoldEvent(tx, {
      actorUserId: null,
      actorType: "system",
      action: "vybe.time_slot_hold.expired",
      holdId: hold.id,
      occurrenceId,
      eventType: "vybe.time_slot_hold.expired.v1",
      payload: {
        holdId: hold.id,
        occurrenceId,
        capacityQuantity: hold.capacityQuantity
      }
    });
  }
}

export async function assertOfferingAvailabilityAccess(
  tx: Prisma.TransactionClient,
  offeringId: string
) {
  const offeringLock = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM vybe_offerings WHERE id = ${offeringId}::uuid AND status = 'PUBLISHED' FOR SHARE`
  );
  if (offeringLock.length === 0) {
    fail(
      "VYBE_OFFERING_NOT_PUBLISHED",
      "Offering is not publicly available",
      404
    );
  }
  const offering = await tx.vybeOffering.findUnique({
    where: { id: offeringId },
    include: {
      providerProfile: {
        include: {
          organization: { select: { id: true, status: true } },
          approvals: {
            where: {
              status: "ACTIVE",
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
            }
          }
        }
      },
      versions: {
        where: { status: "PUBLISHED" },
        orderBy: { version: "desc" }
      }
    }
  });
  if (
    !offering ||
    offering.status !== "PUBLISHED" ||
    !offering.currentPublishedVersion
  ) {
    fail(
      "VYBE_OFFERING_NOT_PUBLISHED",
      "Offering is not publicly available",
      404
    );
  }
  if (
    !offering.providerProfile.organization ||
    offering.providerProfile.organization.status !== "ACTIVE"
  ) {
    fail("VYBE_PROVIDER_INACTIVE", "Provider is not active", 404);
  }
  const approval = offering.providerProfile.approvals.find(
    (item) => item.category === offering.category
  );
  if (!approval) {
    fail(
      "VYBE_PROVIDER_APPROVAL_REQUIRED",
      "Provider approval is not active",
      404
    );
  }
  const version = offering.versions.find(
    (item) => item.version === offering.currentPublishedVersion
  );
  const content = version?.content as Record<string, unknown> | undefined;
  const location = content?.location as Record<string, unknown> | undefined;
  const locations = Array.isArray(approval.locations) ? approval.locations : [];
  const approved = locations.some((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return false;
    }
    const item = entry as Record<string, unknown>;
    return (
      String(item.city ?? "").toLowerCase() ===
        String(location?.city ?? "").toLowerCase() &&
      String(item.state ?? "").toLowerCase() ===
        String(location?.state ?? "").toLowerCase() &&
      String(item.country ?? "").toLowerCase() ===
        String(location?.country ?? "").toLowerCase()
    );
  });
  if (!approved) {
    fail(
      "VYBE_PROVIDER_LOCATION_NOT_APPROVED",
      "Offering location is not approved",
      404
    );
  }
  const approvalLock = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM vybe_provider_approvals WHERE id = ${approval.id}::uuid AND status = 'ACTIVE' AND (expires_at IS NULL OR expires_at > now()) FOR SHARE`
  );
  const organizationLock = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM organizations WHERE id = ${requireOrganizationScope(offering.providerProfile.organizationId)}::uuid AND status = 'ACTIVE' FOR SHARE`
  );
  const activationLock = await tx.$queryRaw<Array<{ category: string }>>(
    Prisma.sql`SELECT category FROM vybe_category_activations WHERE category = ${offering.category}::vybe_category AND is_active = true FOR SHARE`
  );
  if (
    !approvalLock.length ||
    !organizationLock.length ||
    !activationLock.length
  ) {
    fail(
      "VYBE_TIME_SLOT_UNAVAILABLE",
      "This time slot is not currently available",
      404
    );
  }
  return offering;
}

export async function discoverPublicTimeSlotOccurrences(input: {
  offeringId: string;
  from: string;
  to: string;
  limit: number;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertOfferingAvailabilityAccess(tx, input.offeringId);
    const from = new Date(input.from);
    const to = new Date(input.to);
    const occurrences = await tx.vybeTimeSlotOccurrence.findMany({
      where: {
        offeringId: input.offeringId,
        status: "ACTIVE",
        serviceStartsAt: { gte: from, lt: to }
      },
      orderBy: { serviceStartsAt: "asc" },
      take: input.limit,
      select: {
        id: true,
        inventoryMode: true,
        timezone: true,
        serviceStartsAt: true,
        serviceEndsAt: true
      }
    });
    return {
      occurrences: occurrences.map((occurrence) => ({
        id: occurrence.id,
        inventoryMode: occurrence.inventoryMode,
        timezone: occurrence.timezone,
        serviceStartsAt: occurrence.serviceStartsAt.toISOString(),
        serviceEndsAt: occurrence.serviceEndsAt.toISOString()
      })),
      window: { from: from.toISOString(), to: to.toISOString() },
      limit: input.limit
    };
  });
}

export async function getTimeSlotCapacityAvailability(occurrenceId: string) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const occurrence = await tx.vybeTimeSlotOccurrence.findUnique({
      where: { id: occurrenceId },
      include: { capacity: true }
    });
    if (!occurrence) {
      fail("VYBE_TIME_SLOT_NOT_FOUND", "Time slot was not found", 404);
    }
    await assertOfferingAvailabilityAccess(tx, occurrence.offeringId);
    if (
      occurrence.inventoryMode !== "CAPACITY" ||
      !occurrence.capacity ||
      occurrence.status !== "ACTIVE"
    ) {
      fail(
        "VYBE_TIME_SLOT_CAPACITY_UNAVAILABLE",
        "This time slot does not offer active capacity inventory"
      );
    }
    const now = new Date();
    const held = await tx.vybeTimeSlotHold.aggregate({
      where: {
        occurrenceId,
        status: "ACTIVE",
        expiresAt: { gt: now },
        capacityQuantity: { not: null },
        resourceId: null
      },
      _sum: { capacityQuantity: true }
    });
    const heldQuantity = held._sum.capacityQuantity ?? 0;
    return {
      occurrenceId,
      inventoryMode: "CAPACITY" as const,
      capacity: occurrence.capacity.capacity,
      committedQuantity: occurrence.capacity.committedQuantity,
      heldQuantity,
      availableQuantity: Math.max(
        0,
        occurrence.capacity.capacity -
          occurrence.capacity.committedQuantity -
          heldQuantity
      ),
      asOf: now.toISOString()
    };
  });
}

export async function createTimeSlotCapacityHold(input: {
  occurrenceId: string;
  userId: string;
  quantity: number;
  idempotencyKey: string;
}) {
  const prisma = getPrismaClient();
  try {
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: input.userId },
        select: { status: true }
      });
      if (!user || user.status !== "ACTIVE") {
        fail("ACCOUNT_INACTIVE", "An active account is required", 403);
      }
      const initial = await tx.vybeTimeSlotOccurrence.findUnique({
        where: { id: input.occurrenceId },
        select: { offeringId: true }
      });
      if (!initial) {
        fail("VYBE_TIME_SLOT_NOT_FOUND", "Time slot was not found", 404);
      }
      const offering = await assertOfferingAvailabilityAccess(
        tx,
        initial.offeringId
      );
      const locked = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id FROM vybe_time_slot_occurrences WHERE id = ${input.occurrenceId}::uuid FOR UPDATE`
      );
      if (locked.length === 0) {
        fail("VYBE_TIME_SLOT_NOT_FOUND", "Time slot was not found", 404);
      }
      const occurrence = await tx.vybeTimeSlotOccurrence.findUnique({
        where: { id: input.occurrenceId },
        include: { capacity: true }
      });
      if (
        !occurrence ||
        occurrence.offeringId !== initial.offeringId ||
        occurrence.status !== "ACTIVE" ||
        occurrence.inventoryMode !== "CAPACITY" ||
        !occurrence.capacity
      ) {
        fail(
          "VYBE_TIME_SLOT_CAPACITY_UNAVAILABLE",
          "This time slot does not offer active capacity inventory"
        );
      }
      const now = new Date();
      await expireOccurrenceHolds(tx, occurrence.id, now);
      const existing = await tx.vybeTimeSlotHold.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: input.userId,
            idempotencyKey: input.idempotencyKey
          }
        }
      });
      if (existing) {
        if (
          existing.occurrenceId !== occurrence.id ||
          existing.capacityQuantity !== input.quantity ||
          existing.resourceId !== null
        ) {
          fail(
            "IDEMPOTENCY_KEY_REUSED",
            "This idempotency key was already used for a different time-slot hold"
          );
        }
        if (existing.status === "ACTIVE" && existing.expiresAt > now) {
          return existing;
        }
        fail(
          "VYBE_HOLD_NO_LONGER_ACTIVE",
          "This idempotent hold has expired or been released"
        );
      }
      const active = await tx.vybeTimeSlotHold.aggregate({
        where: {
          occurrenceId: occurrence.id,
          status: "ACTIVE",
          expiresAt: { gt: now },
          capacityQuantity: { not: null },
          resourceId: null
        },
        _sum: { capacityQuantity: true }
      });
      const heldQuantity = active._sum.capacityQuantity ?? 0;
      const available =
        occurrence.capacity.capacity -
        occurrence.capacity.committedQuantity -
        heldQuantity;
      if (input.quantity > available) {
        fail(
          "VYBE_INSUFFICIENT_TIME_SLOT_CAPACITY",
          "The requested capacity is no longer available"
        );
      }
      const policy = await tx.vybeInventoryPolicy.findUnique({
        where: { category: offering.category },
        select: { holdDurationSeconds: true }
      });
      const holdDurationSeconds = policy?.holdDurationSeconds ?? 600;
      const hold = await tx.vybeTimeSlotHold.create({
        data: {
          occurrenceId: occurrence.id,
          userId: input.userId,
          idempotencyKey: input.idempotencyKey,
          capacityQuantity: input.quantity,
          expiresAt: new Date(now.getTime() + holdDurationSeconds * 1000),
          serviceStartsAt: occurrence.serviceStartsAt,
          serviceEndsAt: occurrence.serviceEndsAt,
          blockedStartsAt: occurrence.blockedStartsAt,
          blockedEndsAt: occurrence.blockedEndsAt
        }
      });
      await recordTimeSlotHoldEvent(tx, {
        actorUserId: input.userId,
        action: "vybe.time_slot_hold.created",
        holdId: hold.id,
        occurrenceId: occurrence.id,
        eventType: "vybe.time_slot_hold.created.v1",
        payload: {
          holdId: hold.id,
          occurrenceId: occurrence.id,
          offeringId: occurrence.offeringId,
          quantity: input.quantity,
          expiresAt: hold.expiresAt.toISOString()
        }
      });
      return hold;
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new AppError(
        "IDEMPOTENCY_KEY_REUSED",
        "This idempotency key has already been used",
        409
      );
    }
    throw error;
  }
}

export async function releaseTimeSlotCapacityHold(input: {
  holdId: string;
  userId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const initial = await tx.vybeTimeSlotHold.findUnique({
      where: { id: input.holdId }
    });
    if (!initial) {
      fail(
        "VYBE_TIME_SLOT_HOLD_NOT_FOUND",
        "Time-slot hold was not found",
        404
      );
    }
    if (initial.userId !== input.userId) {
      fail(
        "VYBE_TIME_SLOT_HOLD_FORBIDDEN",
        "Only the hold owner may release it",
        403
      );
    }
    if (initial.capacityQuantity === null || initial.resourceId !== null) {
      fail(
        "VYBE_TIME_SLOT_HOLD_TYPE_INVALID",
        "This endpoint only releases capacity-session holds"
      );
    }
    const locked = await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM vybe_time_slot_occurrences WHERE id = ${initial.occurrenceId}::uuid FOR UPDATE`
    );
    if (locked.length === 0) {
      fail("VYBE_TIME_SLOT_NOT_FOUND", "Time slot was not found", 404);
    }
    const current = await tx.vybeTimeSlotHold.findUniqueOrThrow({
      where: { id: initial.id }
    });
    if (current.userId !== input.userId) {
      fail(
        "VYBE_TIME_SLOT_HOLD_FORBIDDEN",
        "Only the hold owner may release it",
        403
      );
    }
    if (current.status !== "ACTIVE") return current;
    const status = current.expiresAt <= new Date() ? "EXPIRED" : "RELEASED";
    const updated = await tx.vybeTimeSlotHold.update({
      where: { id: current.id },
      data: { status }
    });
    await tx.vybeTimeSlotResourceOccupancy.updateMany({
      where: { sourceHoldId: updated.id, status: "HELD" },
      data: { status: status === "EXPIRED" ? "EXPIRED" : "RELEASED" }
    });
    await recordTimeSlotHoldEvent(tx, {
      actorUserId: status === "EXPIRED" ? null : input.userId,
      actorType: status === "EXPIRED" ? "system" : "user",
      action:
        status === "EXPIRED"
          ? "vybe.time_slot_hold.expired"
          : "vybe.time_slot_hold.released",
      holdId: updated.id,
      occurrenceId: updated.occurrenceId,
      eventType:
        status === "EXPIRED"
          ? "vybe.time_slot_hold.expired.v1"
          : "vybe.time_slot_hold.released.v1",
      payload: {
        holdId: updated.id,
        occurrenceId: updated.occurrenceId,
        capacityQuantity: updated.capacityQuantity
      }
    });
    return updated;
  });
}

function isExclusiveOverlapConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as {
    code?: string;
    message?: string;
    meta?: { code?: string; database_error?: string; message?: string };
  };
  const details = [
    value.code,
    value.message,
    value.meta?.code,
    value.meta?.database_error,
    value.meta?.message
  ]
    .filter(Boolean)
    .join(" ");
  return (
    details.includes("23P01") ||
    details.includes("vybe_time_slot_holds_exclusive_resource_no_overlap")
  );
}

async function findOccupiedResourceIds(
  tx: Prisma.TransactionClient,
  resourceIds: string[],
  blockedStartsAt: Date,
  blockedEndsAt: Date,
  now: Date
): Promise<Set<string>> {
  if (!resourceIds.length) return new Set();
  const ids = Prisma.join(resourceIds.map((id) => Prisma.sql`${id}::uuid`));
  const rows = await tx.$queryRaw<Array<{ resource_id: string }>>(Prisma.sql`
    SELECT occupancy.resource_id
      FROM vybe_time_slot_resource_occupancies occupancy
     WHERE occupancy.resource_id IN (${ids})
       AND occupancy.blocked_starts_at < ${blockedEndsAt}
       AND occupancy.blocked_ends_at > ${blockedStartsAt}
       AND (
         occupancy.status = 'COMMITTED'
         OR (
           occupancy.status = 'HELD'
           AND EXISTS (
             SELECT 1
               FROM vybe_time_slot_holds source_hold
              WHERE source_hold.id = occupancy.source_hold_id
                AND source_hold.status = 'ACTIVE'
                AND source_hold.expires_at > ${now}
           )
         )
       )
    UNION
    SELECT source_hold.resource_id
      FROM vybe_time_slot_holds source_hold
     WHERE source_hold.resource_id IN (${ids})
       AND source_hold.status = 'ACTIVE'
       AND source_hold.expires_at > ${now}
       AND source_hold.blocked_starts_at < ${blockedEndsAt}
       AND source_hold.blocked_ends_at > ${blockedStartsAt}
       AND NOT EXISTS (
         SELECT 1
           FROM vybe_time_slot_resource_occupancies occupancy
          WHERE occupancy.source_hold_id = source_hold.id
       )
  `);
  return new Set(rows.map((row) => row.resource_id));
}

async function expireResourceHolds(
  tx: Prisma.TransactionClient,
  resourceIds: string[],
  now: Date
) {
  if (!resourceIds.length) return;
  const resourceList = Prisma.join(
    resourceIds.map((id) => Prisma.sql`${id}::uuid`)
  );
  // Reconcile occupancy rows left HELD by a prior application version that
  // released or expired the source hold without knowing about this relation.
  await tx.$executeRaw(Prisma.sql`
    UPDATE vybe_time_slot_resource_occupancies occupancy
       SET status = CASE source_hold.status::text
         WHEN 'RELEASED' THEN 'RELEASED'::vybe_time_slot_resource_occupancy_status
         ELSE 'EXPIRED'::vybe_time_slot_resource_occupancy_status
       END,
           updated_at = CURRENT_TIMESTAMP
      FROM vybe_time_slot_holds source_hold
     WHERE occupancy.source_hold_id = source_hold.id
       AND occupancy.resource_id IN (${resourceList})
       AND occupancy.status = 'HELD'
       AND source_hold.status IN ('RELEASED', 'EXPIRED')
  `);
  const expired = await tx.vybeTimeSlotHold.findMany({
    where: {
      resourceId: { in: resourceIds },
      status: "ACTIVE",
      expiresAt: { lte: now }
    },
    select: { id: true, occurrenceId: true, resourceId: true }
  });
  if (!expired.length) return;
  await tx.vybeTimeSlotHold.updateMany({
    where: { id: { in: expired.map((hold) => hold.id) }, status: "ACTIVE" },
    data: { status: "EXPIRED" }
  });
  await tx.vybeTimeSlotResourceOccupancy.updateMany({
    where: {
      sourceHoldId: { in: expired.map((hold) => hold.id) },
      status: "HELD"
    },
    data: { status: "EXPIRED" }
  });
  for (const hold of expired) {
    await recordTimeSlotHoldEvent(tx, {
      actorUserId: null,
      actorType: "system",
      action: "vybe.time_slot_hold.expired",
      holdId: hold.id,
      occurrenceId: hold.occurrenceId,
      eventType: "vybe.time_slot_hold.expired.v1",
      payload: {
        holdId: hold.id,
        occurrenceId: hold.occurrenceId,
        resourceId: hold.resourceId
      }
    });
  }
}

export async function getTimeSlotResourceAvailability(occurrenceId: string) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const occurrence = await tx.vybeTimeSlotOccurrence.findUnique({
      where: { id: occurrenceId },
      select: {
        id: true,
        offeringId: true,
        inventoryMode: true,
        status: true,
        resourceGroupId: true,
        blockedStartsAt: true,
        blockedEndsAt: true
      }
    });
    if (!occurrence)
      fail("VYBE_TIME_SLOT_NOT_FOUND", "Time slot was not found", 404);
    const offering = await assertOfferingAvailabilityAccess(
      tx,
      occurrence.offeringId
    );
    if (
      occurrence.inventoryMode !== "EXCLUSIVE" ||
      !occurrence.resourceGroupId ||
      occurrence.status !== "ACTIVE"
    ) {
      fail(
        "VYBE_TIME_SLOT_RESOURCE_UNAVAILABLE",
        "This time slot does not offer active exclusive-resource inventory"
      );
    }
    const group = await tx.vybeTimeSlotResourceGroup.findFirst({
      where: {
        id: occurrence.resourceGroupId,
        offeringId: offering.id,
        providerProfileId: offering.providerProfileId,
        isActive: true
      },
      select: { id: true }
    });
    if (!group)
      fail(
        "VYBE_TIME_SLOT_RESOURCE_UNAVAILABLE",
        "The resource group is not active"
      );
    const now = new Date();
    const members = await tx.vybeTimeSlotResourceGroupMember.findMany({
      where: {
        resourceGroupId: occurrence.resourceGroupId,
        AND: [
          {
            OR: [
              { validFrom: null },
              { validFrom: { lte: occurrence.blockedStartsAt } }
            ]
          },
          {
            OR: [
              { validUntil: null },
              { validUntil: { gte: occurrence.blockedEndsAt } }
            ]
          }
        ],
        resource: { isActive: true }
      },
      select: { resourceId: true }
    });
    const resourceIds = [
      ...new Set(members.map((member) => member.resourceId))
    ];
    const occupied = await findOccupiedResourceIds(
      tx,
      resourceIds,
      occurrence.blockedStartsAt,
      occurrence.blockedEndsAt,
      now
    );
    return {
      occurrenceId,
      inventoryMode: "EXCLUSIVE" as const,
      eligibleResourceCount: resourceIds.length,
      availableResourceCount: Math.max(0, resourceIds.length - occupied.size),
      asOf: now.toISOString()
    };
  });
}

export async function createTimeSlotResourceHold(input: {
  occurrenceId: string;
  userId: string;
  idempotencyKey: string;
}) {
  const prisma = getPrismaClient();
  const excludedResourceIds = new Set<string>();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const user = await tx.user.findUnique({
          where: { id: input.userId },
          select: { status: true }
        });
        if (!user || user.status !== "ACTIVE")
          fail("ACCOUNT_INACTIVE", "An active account is required", 403);
        const initial = await tx.vybeTimeSlotOccurrence.findUnique({
          where: { id: input.occurrenceId },
          select: { offeringId: true }
        });
        if (!initial)
          fail("VYBE_TIME_SLOT_NOT_FOUND", "Time slot was not found", 404);
        const offering = await assertOfferingAvailabilityAccess(
          tx,
          initial.offeringId
        );
        const occurrenceLock = await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT id FROM vybe_time_slot_occurrences WHERE id = ${input.occurrenceId}::uuid FOR UPDATE`
        );
        if (!occurrenceLock.length)
          fail("VYBE_TIME_SLOT_NOT_FOUND", "Time slot was not found", 404);
        const occurrence = await tx.vybeTimeSlotOccurrence.findUnique({
          where: { id: input.occurrenceId }
        });
        if (
          !occurrence ||
          occurrence.offeringId !== initial.offeringId ||
          occurrence.status !== "ACTIVE" ||
          occurrence.inventoryMode !== "EXCLUSIVE" ||
          !occurrence.resourceGroupId
        ) {
          fail(
            "VYBE_TIME_SLOT_RESOURCE_UNAVAILABLE",
            "This time slot does not offer active exclusive-resource inventory"
          );
        }
        const now = new Date();
        const existing = await tx.vybeTimeSlotHold.findUnique({
          where: {
            userId_idempotencyKey: {
              userId: input.userId,
              idempotencyKey: input.idempotencyKey
            }
          }
        });
        if (existing) {
          if (
            existing.occurrenceId !== occurrence.id ||
            existing.capacityQuantity !== null ||
            existing.resourceId === null
          ) {
            fail(
              "IDEMPOTENCY_KEY_REUSED",
              "This idempotency key was already used for a different time-slot hold"
            );
          }
          if (existing.status === "ACTIVE" && existing.expiresAt > now)
            return existing;
          fail(
            "VYBE_HOLD_NO_LONGER_ACTIVE",
            "This idempotent hold has expired or been released"
          );
        }
        const groupLock = await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT id FROM vybe_time_slot_resource_groups WHERE id = ${occurrence.resourceGroupId}::uuid AND is_active = true FOR SHARE`
        );
        if (!groupLock.length)
          fail(
            "VYBE_TIME_SLOT_RESOURCE_UNAVAILABLE",
            "The resource group is not active"
          );
        const group = await tx.vybeTimeSlotResourceGroup.findUnique({
          where: { id: occurrence.resourceGroupId },
          select: { offeringId: true, providerProfileId: true, isActive: true }
        });
        if (
          !group ||
          !group.isActive ||
          group.offeringId !== offering.id ||
          group.providerProfileId !== offering.providerProfileId
        ) {
          fail(
            "VYBE_TIME_SLOT_RESOURCE_UNAVAILABLE",
            "The resource group is not eligible for this offering"
          );
        }
        const candidates = await tx.vybeTimeSlotResourceGroupMember.findMany({
          where: {
            resourceGroupId: occurrence.resourceGroupId,
            resourceId: { notIn: [...excludedResourceIds] },
            AND: [
              {
                OR: [
                  { validFrom: null },
                  { validFrom: { lte: occurrence.blockedStartsAt } }
                ]
              },
              {
                OR: [
                  { validUntil: null },
                  { validUntil: { gte: occurrence.blockedEndsAt } }
                ]
              }
            ],
            resource: {
              isActive: true,
              providerProfileId: offering.providerProfileId
            }
          },
          orderBy: { resourceId: "asc" },
          select: { resourceId: true }
        });
        const candidateIds = [
          ...new Set(candidates.map((item) => item.resourceId))
        ];
        if (!candidateIds.length)
          fail(
            "VYBE_TIME_SLOT_RESOURCE_UNAVAILABLE",
            "No eligible resource is available for this time slot"
          );
        const locked = await tx.$queryRaw<
          Array<{ id: string; is_active: boolean }>
        >(
          Prisma.sql`SELECT id, is_active FROM vybe_time_slot_resources WHERE id IN (${Prisma.join(candidateIds.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE`
        );
        const lockedIds = locked
          .filter((item) => item.is_active)
          .map((item) => item.id);
        await expireResourceHolds(tx, lockedIds, now);
        const busy = await findOccupiedResourceIds(
          tx,
          lockedIds,
          occurrence.blockedStartsAt,
          occurrence.blockedEndsAt,
          now
        );
        const resourceId = lockedIds.find((id) => !busy.has(id));
        if (!resourceId)
          fail(
            "VYBE_TIME_SLOT_RESOURCE_UNAVAILABLE",
            "No eligible resource is available for this time slot"
          );
        const policy = await tx.vybeInventoryPolicy.findUnique({
          where: { category: offering.category },
          select: { holdDurationSeconds: true }
        });
        const hold = await tx.vybeTimeSlotHold
          .create({
            data: {
              occurrenceId: occurrence.id,
              userId: input.userId,
              idempotencyKey: input.idempotencyKey,
              resourceId,
              expiresAt: new Date(
                now.getTime() + (policy?.holdDurationSeconds ?? 600) * 1000
              ),
              serviceStartsAt: occurrence.serviceStartsAt,
              serviceEndsAt: occurrence.serviceEndsAt,
              blockedStartsAt: occurrence.blockedStartsAt,
              blockedEndsAt: occurrence.blockedEndsAt
            }
          })
          .catch((error: unknown) => {
            if (isExclusiveOverlapConflict(error)) {
              const conflict = new AppError(
                "VYBE_TIME_SLOT_RESOURCE_CONFLICT",
                "The selected resource was claimed concurrently",
                409
              );
              Object.assign(conflict, { resourceId });
              throw conflict;
            }
            throw error;
          });
        await tx.vybeTimeSlotResourceOccupancy.create({
          data: {
            resourceId,
            occurrenceId: occurrence.id,
            sourceHoldId: hold.id,
            blockedStartsAt: hold.blockedStartsAt,
            blockedEndsAt: hold.blockedEndsAt
          }
        });
        await recordTimeSlotHoldEvent(tx, {
          actorUserId: input.userId,
          action: "vybe.time_slot_hold.created",
          holdId: hold.id,
          occurrenceId: occurrence.id,
          eventType: "vybe.time_slot_hold.created.v1",
          payload: {
            holdId: hold.id,
            occurrenceId: occurrence.id,
            offeringId: occurrence.offeringId,
            resourceId,
            expiresAt: hold.expiresAt.toISOString()
          }
        });
        return hold;
      });
    } catch (error) {
      const conflictingResourceId = (error as { resourceId?: string })
        .resourceId;
      if (conflictingResourceId && attempt < 4) {
        excludedResourceIds.add(conflictingResourceId);
        continue;
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new AppError(
          "IDEMPOTENCY_KEY_REUSED",
          "This idempotency key has already been used",
          409
        );
      }
      if (conflictingResourceId) {
        throw new AppError(
          "VYBE_TIME_SLOT_RESOURCE_RACE",
          "Resources were claimed concurrently; retry the request",
          409
        );
      }
      if (isExclusiveOverlapConflict(error)) {
        throw new AppError(
          "VYBE_TIME_SLOT_RESOURCE_RACE",
          "A resource was claimed concurrently; retry the request",
          409
        );
      }
      throw error;
    }
  }
  throw new AppError(
    "VYBE_TIME_SLOT_RESOURCE_RACE",
    "Resources were claimed concurrently; retry the request",
    409
  );
}
export async function releaseTimeSlotResourceHold(input: {
  holdId: string;
  userId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const initial = await tx.vybeTimeSlotHold.findUnique({
      where: { id: input.holdId }
    });
    if (!initial)
      fail(
        "VYBE_TIME_SLOT_HOLD_NOT_FOUND",
        "Time-slot hold was not found",
        404
      );
    if (initial.userId !== input.userId)
      fail(
        "VYBE_TIME_SLOT_HOLD_FORBIDDEN",
        "Only the hold owner may release it",
        403
      );
    if (initial.resourceId === null || initial.capacityQuantity !== null) {
      fail(
        "VYBE_TIME_SLOT_HOLD_TYPE_INVALID",
        "This endpoint only releases exclusive-resource holds"
      );
    }
    const lock = await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM vybe_time_slot_resources WHERE id = ${initial.resourceId}::uuid FOR UPDATE`
    );
    if (!lock.length)
      fail(
        "VYBE_TIME_SLOT_RESOURCE_UNAVAILABLE",
        "The held resource was not found"
      );
    const current = await tx.vybeTimeSlotHold.findUniqueOrThrow({
      where: { id: initial.id }
    });
    if (current.userId !== input.userId)
      fail(
        "VYBE_TIME_SLOT_HOLD_FORBIDDEN",
        "Only the hold owner may release it",
        403
      );
    if (current.status !== "ACTIVE") return current;
    const status = current.expiresAt <= new Date() ? "EXPIRED" : "RELEASED";
    const updated = await tx.vybeTimeSlotHold.update({
      where: { id: current.id },
      data: { status }
    });
    await tx.vybeTimeSlotResourceOccupancy.updateMany({
      where: { sourceHoldId: updated.id, status: "HELD" },
      data: { status: status === "EXPIRED" ? "EXPIRED" : "RELEASED" }
    });
    await recordTimeSlotHoldEvent(tx, {
      actorUserId: status === "EXPIRED" ? null : input.userId,
      actorType: status === "EXPIRED" ? "system" : "user",
      action:
        status === "EXPIRED"
          ? "vybe.time_slot_hold.expired"
          : "vybe.time_slot_hold.released",
      holdId: updated.id,
      occurrenceId: updated.occurrenceId,
      eventType:
        status === "EXPIRED"
          ? "vybe.time_slot_hold.expired.v1"
          : "vybe.time_slot_hold.released.v1",
      payload: {
        holdId: updated.id,
        occurrenceId: updated.occurrenceId,
        resourceId: updated.resourceId
      }
    });
    return updated;
  });
}

export async function releaseTimeSlotHold(input: {
  holdId: string;
  userId: string;
}) {
  const prisma = getPrismaClient();
  const hold = await prisma.vybeTimeSlotHold.findUnique({
    where: { id: input.holdId },
    select: { resourceId: true }
  });
  if (!hold)
    fail("VYBE_TIME_SLOT_HOLD_NOT_FOUND", "Time-slot hold was not found", 404);
  return hold.resourceId
    ? releaseTimeSlotResourceHold(input)
    : releaseTimeSlotCapacityHold(input);
}

async function assertTimeSlotProviderProfile(
  tx: Prisma.TransactionClient,
  organizationId: string,
  actorUserId: string
) {
  await assertOrganizationAuthority(tx, {
    organizationId,
    userId: actorUserId,
    allowedRoles: ["OWNER", "ADMIN"]
  });
  const profile = await tx.vybeProviderProfile.findUnique({
    where: { organizationId },
    select: { id: true }
  });
  if (!profile)
    fail(
      "VYBE_PROVIDER_PROFILE_REQUIRED",
      "A Vybe provider profile is required for this organization",
      403
    );
  return profile;
}

async function getTimeSlotEvidence(
  tx: Prisma.TransactionClient,
  organizationId: string,
  resourceType: string,
  resourceIds: string[]
) {
  if (resourceIds.length === 0) return new Map();
  const records = await tx.vybeInventoryEvidence.findMany({
    where: {
      organizationId,
      resourceType: resourceType as never,
      resourceId: { in: resourceIds },
      evidencePurpose: "TIME_SLOT_SUPPLY",
      status: "ACTIVE"
    },
    select: {
      id: true,
      resourceId: true,
      evidencePurpose: true,
      status: true,
      createdAt: true,
      createdByUserId: true
    }
  });
  return new Map(
    records.map(
      (item) =>
        [
          item.resourceId,
          {
            id: item.id,
            purpose: item.evidencePurpose,
            status: item.status,
            createdAt: item.createdAt,
            uploadedByUserId: item.createdByUserId
          }
        ] as const
    )
  );
}

export async function listProviderTimeSlotOccurrences(input: {
  organizationId: string;
  actorUserId: string;
  cursor?: string;
  limit: number;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const profile = await assertTimeSlotProviderProfile(
      tx,
      input.organizationId,
      input.actorUserId
    );
    const where = { offering: { providerProfileId: profile.id } };
    if (
      input.cursor &&
      !(await tx.vybeTimeSlotOccurrence.findFirst({
        where: { id: input.cursor, ...where },
        select: { id: true }
      }))
    )
      fail(
        "INVALID_CURSOR",
        "The occurrence cursor is not valid for this organization",
        400
      );
    const records = await tx.vybeTimeSlotOccurrence.findMany({
      where,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.limit + 1,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        offeringId: true,
        offeringVersion: true,
        inventoryMode: true,
        timezone: true,
        serviceStartsAt: true,
        serviceEndsAt: true,
        preBufferSeconds: true,
        postBufferSeconds: true,
        blockedStartsAt: true,
        blockedEndsAt: true,
        status: true,
        version: true,
        resourceGroupId: true,
        createdAt: true,
        updatedAt: true,
        capacity: { select: { capacity: true, committedQuantity: true } },
        resourceGroup: { select: { id: true, name: true, isActive: true } },
        offering: {
          select: {
            id: true,
            category: true,
            status: true,
            currentPublishedVersion: true
          }
        }
      }
    });
    const hasMore = records.length > input.limit;
    const items = hasMore ? records.slice(0, input.limit) : records;
    const ids = items.map((item) => item.id),
      now = new Date();
    const held = ids.length
      ? await tx.vybeTimeSlotHold.groupBy({
          by: ["occurrenceId"],
          where: {
            occurrenceId: { in: ids },
            status: "ACTIVE",
            expiresAt: { gt: now }
          },
          _sum: { capacityQuantity: true },
          _count: { _all: true }
        })
      : [];
    const heldById = new Map(
      held.map(
        (item) =>
          [
            item.occurrenceId,
            {
              quantity: item._sum.capacityQuantity ?? 0,
              count: item._count._all
            }
          ] as const
      )
    );
    const evidence = await getTimeSlotEvidence(
      tx,
      input.organizationId,
      "TIME_SLOT_OCCURRENCE",
      ids
    );
    return {
      items: items.map((item) => {
        const active = heldById.get(item.id) ?? { quantity: 0, count: 0 };
        const capacity = item.capacity?.capacity ?? null;
        return {
          ...item,
          heldQuantity: active.quantity,
          activeHoldCount: active.count,
          availableQuantity:
            capacity === null
              ? null
              : Math.max(
                  0,
                  capacity - item.capacity!.committedQuantity - active.quantity
                ),
          evidence: evidence.get(item.id) ?? null
        };
      }),
      nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
      hasMore
    };
  });
}

export async function listProviderTimeSlotResourceGroups(input: {
  organizationId: string;
  actorUserId: string;
  cursor?: string;
  limit: number;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const profile = await assertTimeSlotProviderProfile(
      tx,
      input.organizationId,
      input.actorUserId
    );
    const where = { providerProfileId: profile.id };
    if (
      input.cursor &&
      !(await tx.vybeTimeSlotResourceGroup.findFirst({
        where: { id: input.cursor, ...where },
        select: { id: true }
      }))
    )
      fail(
        "INVALID_CURSOR",
        "The resource-group cursor is not valid for this organization",
        400
      );
    const records = await tx.vybeTimeSlotResourceGroup.findMany({
      where,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.limit + 1,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        offeringId: true,
        name: true,
        isActive: true,
        validFrom: true,
        validUntil: true,
        createdAt: true,
        updatedAt: true,
        offering: {
          select: {
            id: true,
            category: true,
            status: true,
            currentPublishedVersion: true
          }
        },
        _count: { select: { members: true, occurrences: true } }
      }
    });
    const hasMore = records.length > input.limit,
      items = hasMore ? records.slice(0, input.limit) : records;
    const evidence = await getTimeSlotEvidence(
      tx,
      input.organizationId,
      "TIME_SLOT_RESOURCE_GROUP",
      items.map((item) => item.id)
    );
    return {
      items: items.map((item) => ({
        ...item,
        evidence: evidence.get(item.id) ?? null
      })),
      nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
      hasMore
    };
  });
}

export async function listProviderTimeSlotResources(input: {
  organizationId: string;
  actorUserId: string;
  cursor?: string;
  limit: number;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const profile = await assertTimeSlotProviderProfile(
      tx,
      input.organizationId,
      input.actorUserId
    );
    const where = { providerProfileId: profile.id };
    if (
      input.cursor &&
      !(await tx.vybeTimeSlotResource.findFirst({
        where: { id: input.cursor, ...where },
        select: { id: true }
      }))
    )
      fail(
        "INVALID_CURSOR",
        "The resource cursor is not valid for this organization",
        400
      );
    const records = await tx.vybeTimeSlotResource.findMany({
      where,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.limit + 1,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        providerResourceKey: true,
        name: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        groups: {
          select: {
            id: true,
            validFrom: true,
            validUntil: true,
            resourceGroup: {
              select: { id: true, name: true, isActive: true, offeringId: true }
            }
          }
        }
      }
    });
    const hasMore = records.length > input.limit,
      items = hasMore ? records.slice(0, input.limit) : records;
    const evidence = await getTimeSlotEvidence(
      tx,
      input.organizationId,
      "TIME_SLOT_RESOURCE",
      items.map((item) => item.id)
    );
    return {
      items: items.map((item) => ({
        ...item,
        evidence: evidence.get(item.id) ?? null
      })),
      nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
      hasMore
    };
  });
}

export async function listProviderTimeSlotResourceGroupMembers(input: {
  organizationId: string;
  actorUserId: string;
  groupId: string;
  cursor?: string;
  limit: number;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const profile = await assertTimeSlotProviderProfile(
      tx,
      input.organizationId,
      input.actorUserId
    );
    const group = await tx.vybeTimeSlotResourceGroup.findFirst({
      where: { id: input.groupId, providerProfileId: profile.id },
      select: { id: true }
    });
    if (!group)
      fail(
        "VYBE_TIME_SLOT_RESOURCE_GROUP_NOT_FOUND",
        "Resource group was not found",
        404
      );
    const where = { resourceGroupId: group.id };
    if (
      input.cursor &&
      !(await tx.vybeTimeSlotResourceGroupMember.findFirst({
        where: { id: input.cursor, ...where },
        select: { id: true }
      }))
    )
      fail(
        "INVALID_CURSOR",
        "The membership cursor is not valid for this resource group",
        400
      );
    const records = await tx.vybeTimeSlotResourceGroupMember.findMany({
      where,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.limit + 1,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        resourceGroupId: true,
        resourceId: true,
        validFrom: true,
        validUntil: true,
        createdAt: true,
        resource: {
          select: {
            id: true,
            providerResourceKey: true,
            name: true,
            isActive: true
          }
        },
        resourceGroup: {
          select: { id: true, name: true, offeringId: true, isActive: true }
        }
      }
    });
    const hasMore = records.length > input.limit,
      items = hasMore ? records.slice(0, input.limit) : records;
    const evidence = await getTimeSlotEvidence(
      tx,
      input.organizationId,
      "TIME_SLOT_RESOURCE_GROUP_MEMBER",
      items.map((item) => item.id)
    );
    return {
      items: items.map((item) => ({
        ...item,
        evidence: evidence.get(item.id) ?? null
      })),
      nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
      hasMore
    };
  });
}
