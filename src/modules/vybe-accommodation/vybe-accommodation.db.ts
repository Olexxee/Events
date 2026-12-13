import { randomUUID } from "node:crypto";
import { requireOrganizationScope } from "../vybe-provider/vybe-provider-ownership.js";
import { requireOrganizationScope } from "../vybe-provider/vybe-provider-ownership.js";
import { Prisma } from "@prisma/client";
import type { Prisma as PrismaClientTypes } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";
import { enqueueOutboxMessage } from "../../shared/outbox/outbox.repository.js";
import { assertActiveVerifiedAccount } from "../identity/identity.contracts.js";
import { assertOrganizationAuthority } from "../organizations/organizations.contracts.js";
import { expireAccommodationHoldsInTransaction } from "./vybe-accommodation.holds.db.js";
import { createVybeInventoryEvidence } from "../vybe-inventory/vybe-inventory-evidence.db.js";

const PROVIDER_TERMS_VERSION = "vybe-provider-v1";

type Location = { city: string; state: string; country: string };

function fail(code: string, message: string, status = 409): never {
  throw new AppError(code, message, status);
}

function sameLocation(left: Location, right: Location) {
  return (
    left.city.trim().toLowerCase() === right.city.trim().toLowerCase() &&
    left.state.trim().toLowerCase() === right.state.trim().toLowerCase() &&
    left.country.trim().toLowerCase() === right.country.trim().toLowerCase()
  );
}

function jsonLocations(value: Prisma.JsonValue): Location[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const item = entry as Record<string, Prisma.JsonValue>;
    if (
      typeof item.city !== "string" ||
      typeof item.state !== "string" ||
      typeof item.country !== "string"
    ) {
      return [];
    }
    return [{ city: item.city, state: item.state, country: item.country }];
  });
}

async function assertProviderAuthority(
  tx: PrismaClientTypes.TransactionClient,
  input: {
    organizationId: string;
    actorUserId: string;
    location?: Location;
    requireActiveAccommodationApproval: boolean;
  }
) {
  await assertActiveVerifiedAccount(tx, input.actorUserId);
  await assertOrganizationAuthority(tx, {
    organizationId: input.organizationId,
    userId: input.actorUserId,
    allowedRoles: ["OWNER", "ADMIN"]
  });

  const organizationLock = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM organizations
      WHERE id = ${input.organizationId}::uuid AND status = 'ACTIVE'
      FOR SHARE`
  );
  if (organizationLock.length === 0) {
    fail(
      "VYBE_PROVIDER_INACTIVE",
      "The provider organization is not active",
      403
    );
  }

  const profile = await tx.vybeProviderProfile.findUnique({
    where: { organizationId: input.organizationId },
    select: { id: true }
  });
  if (!profile) {
    fail(
      "VYBE_PROVIDER_PROFILE_NOT_FOUND",
      "The organization has no Vybe provider profile",
      404
    );
  }

  if (!input.requireActiveAccommodationApproval) return profile.id;
  if (!input.location) {
    fail(
      "VYBE_PROVIDER_LOCATION_REQUIRED",
      "An approved property location is required",
      400
    );
  }

  const now = new Date();
  const approval = await tx.vybeProviderApproval.findFirst({
    where: {
      providerProfileId: profile.id,
      category: "ACCOMMODATION",
      status: "ACTIVE",
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
    },
    select: { id: true, locations: true }
  });
  if (!approval) {
    fail(
      "VYBE_PROVIDER_APPROVAL_REQUIRED",
      "An active accommodation provider approval is required",
      403
    );
  }

  if (
    !jsonLocations(approval.locations).some((location) =>
      sameLocation(location, input.location as Location)
    )
  ) {
    fail(
      "VYBE_PROVIDER_LOCATION_NOT_APPROVED",
      "The property is outside the provider's approved accommodation locations",
      403
    );
  }

  const approvalLock = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM vybe_provider_approvals
      WHERE id = ${approval.id}::uuid
        AND status = 'ACTIVE'
        AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
      FOR SHARE`
  );
  if (approvalLock.length === 0) {
    fail(
      "VYBE_PROVIDER_APPROVAL_REQUIRED",
      "The accommodation approval is no longer active",
      403
    );
  }

  return profile.id;
}

function assertTimezone(timezone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date());
  } catch {
    fail(
      "VYBE_ACCOMMODATION_TIMEZONE_INVALID",
      "A valid IANA timezone is required",
      400
    );
  }
}

function parseAgreedCutoff(value: string, timezone: string): Date {
  const match =
    /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(Z|[+-](?:0\d|1\d|2[0-3]):[0-5]\d)$/.exec(
      value
    );
  if (!match) {
    fail(
      "VYBE_ACCOMMODATION_CUTOFF_INVALID",
      "The agreed cutoff must include a local date-time and explicit UTC offset",
      400
    );
  }

  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) {
    fail(
      "VYBE_ACCOMMODATION_CUTOFF_INVALID",
      "The agreed cutoff is not a valid date-time",
      400
    );
  }

  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset"
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(instant).map((part) => [part.type, part.value])
  );
  const localDateTime = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  const suppliedLocalDateTime = `${match[1]}T${match[2]}:${match[3]}:${match[4] ?? "00"}`;
  const actualOffset =
    parts.timeZoneName === "GMT"
      ? "+00:00"
      : parts.timeZoneName?.replace(/^GMT/, "");
  const suppliedOffset = match[5] === "Z" ? "+00:00" : match[5];

  if (
    localDateTime !== suppliedLocalDateTime ||
    actualOffset !== suppliedOffset
  ) {
    fail(
      "VYBE_ACCOMMODATION_CUTOFF_TIMEZONE_MISMATCH",
      "The supplied UTC offset does not resolve to the supplied local time in the property's IANA timezone",
      400
    );
  }

  if (instant.getTime() <= Date.now()) {
    fail(
      "VYBE_ACCOMMODATION_CUTOFF_NOT_FUTURE",
      "A new accommodation allocation requires a future provider-agreed release cutoff",
      400
    );
  }
  return instant;
}

function parseDateOnly(value: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    fail(
      "VYBE_ACCOMMODATION_DATE_INVALID",
      "Dates must be valid YYYY-MM-DD calendar dates",
      400
    );
  }
  return date;
}

function enumerateNights(startDate: string, endDate: string): string[] {
  const start = parseDateOnly(startDate);
  const end = parseDateOnly(endDate);
  if (start.getTime() >= end.getTime()) {
    fail(
      "VYBE_ACCOMMODATION_DATE_RANGE_INVALID",
      "Check-in/start date must be before the exclusive end date",
      400
    );
  }
  const result: string[] = [];
  const cursor = new Date(start);
  while (cursor < end) {
    result.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (result.length > 366) {
      fail(
        "VYBE_ACCOMMODATION_ALLOCATION_TOO_LONG",
        "One allocation may cover at most 366 consecutive room nights",
        400
      );
    }
  }
  return result;
}

async function lockPropertyAndCategory(
  tx: PrismaClientTypes.TransactionClient,
  propertyId: string,
  categoryId: string
) {
  const property = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM vybe_accommodation_properties
      WHERE id = ${propertyId}::uuid
      FOR SHARE`
  );
  if (property.length === 0) {
    fail(
      "VYBE_ACCOMMODATION_PROPERTY_NOT_FOUND",
      "Accommodation property was not found",
      404
    );
  }
  const category = await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM vybe_accommodation_room_categories
      WHERE id = ${categoryId}::uuid
      FOR UPDATE`
  );
  if (category.length === 0) {
    fail(
      "VYBE_ACCOMMODATION_ROOM_CATEGORY_NOT_FOUND",
      "Room category was not found",
      404
    );
  }
}

async function lockNightAnchors(
  tx: PrismaClientTypes.TransactionClient,
  roomCategoryId: string,
  startDate: Date,
  endDate: Date
) {
  await tx.vybeAccommodationNightLock.createMany({
    data: enumerateNights(
      startDate.toISOString().slice(0, 10),
      endDate.toISOString().slice(0, 10)
    ).map((stayDate) => ({
      roomCategoryId,
      stayDate: parseDateOnly(stayDate)
    })),
    skipDuplicates: true
  });
  await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM vybe_accommodation_night_locks
      WHERE room_category_id = ${roomCategoryId}::uuid
        AND stay_date >= ${startDate.toISOString().slice(0, 10)}::date
        AND stay_date < ${endDate.toISOString().slice(0, 10)}::date
      ORDER BY stay_date
      FOR UPDATE`
  );
}

async function recordSupplyEvent(
  tx: PrismaClientTypes.TransactionClient,
  input: {
    actorUserId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    aggregateType: string;
    aggregateId?: string;
    eventType: string;
    deduplicationKey: string;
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
    aggregateId: input.aggregateId ?? input.resourceId,
    eventType: input.eventType,
    deduplicationKey: input.deduplicationKey,
    payload: input.payload
  });
}

export async function createAccommodationProperty(input: {
  organizationId: string;
  actorUserId: string;
  providerPropertyKey: string;
  name: string;
  addressLine?: string | undefined;
  city: string;
  state: string;
  country: string;
  postalCode?: string | undefined;
  timezone: string;
}) {
  assertTimezone(input.timezone);
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const providerProfileId = await assertProviderAuthority(tx, {
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      location: input,
      requireActiveAccommodationApproval: true
    });
    const property = await tx.vybeAccommodationProperty.create({
      data: {
        providerProfileId,
        providerPropertyKey: input.providerPropertyKey,
        name: input.name,
        ...(input.addressLine ? { addressLine: input.addressLine } : {}),
        city: input.city,
        state: input.state,
        country: input.country,
        ...(input.postalCode ? { postalCode: input.postalCode } : {}),
        timezone: input.timezone
      }
    });
    await recordSupplyEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.accommodation.property_created",
      resourceType: "vybe_accommodation_property",
      resourceId: property.id,
      aggregateType: "vybe_accommodation_property",
      eventType: "vybe.accommodation.property_created.v1",
      deduplicationKey: `vybe.accommodation.property:${property.id}:created`,
      payload: {
        propertyId: property.id,
        providerProfileId,
        providerPropertyKey: property.providerPropertyKey,
        city: property.city,
        state: property.state,
        country: property.country,
        timezone: property.timezone
      }
    });
    return property;
  });
}

export async function listMyAccommodationProperties(actorUserId: string) {
  const prisma = getPrismaClient();
  const profiles = await prisma.vybeProviderProfile.findMany({
    where: {
      organization: {
        status: "ACTIVE",
        memberships: {
          some: {
            userId: actorUserId,
            status: "ACTIVE",
            role: { in: ["OWNER", "ADMIN"] }
          }
        }
      }
    },
    select: { id: true }
  });
  if (profiles.length === 0) return [];
  return prisma.vybeAccommodationProperty.findMany({
    where: { providerProfileId: { in: profiles.map((profile) => profile.id) } },
    include: {
      roomCategories: {
        include: {
          offering: {
            select: { id: true, status: true, currentPublishedVersion: true }
          },
          allocations: {
            include: { nights: { orderBy: { stayDate: "asc" } } },
            orderBy: { createdAt: "desc" }
          }
        },
        orderBy: { createdAt: "asc" }
      }
    },
    orderBy: { createdAt: "desc" },
    take: 100
  });
}

export async function createAccommodationRoomCategory(input: {
  propertyId: string;
  actorUserId: string;
  providerCategoryKey: string;
  name: string;
  description?: string | undefined;
  maxOccupancy: number;
  physicalUnitCount: number;
  mediaAssetId: string;
  specifications: Prisma.InputJsonObject;
  offeringId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const property = await tx.vybeAccommodationProperty.findUnique({
      where: { id: input.propertyId },
      include: {
        providerProfile: { select: { organizationId: true, id: true } }
      }
    });
    if (!property) {
      fail(
        "VYBE_ACCOMMODATION_PROPERTY_NOT_FOUND",
        "Accommodation property was not found",
        404
      );
    }
    const providerProfileId = await assertProviderAuthority(tx, {
      organizationId: requireOrganizationScope(requireOrganizationScope(property.providerProfile.organizationId)),
      actorUserId: input.actorUserId,
      location: property,
      requireActiveAccommodationApproval: true
    });
    if (providerProfileId !== property.providerProfileId) {
      fail(
        "VYBE_ACCOMMODATION_FORBIDDEN",
        "The property is outside the provider's scope",
        403
      );
    }
    if (property.status !== "ACTIVE") {
      fail(
        "VYBE_ACCOMMODATION_PROPERTY_INACTIVE",
        "Room categories cannot be added to an inactive property",
        409
      );
    }

    const offering = await tx.vybeOffering.findUnique({
      where: { id: input.offeringId },
      include: {
        versions: {
          where: { status: "PUBLISHED" },
          orderBy: { version: "desc" },
          take: 10
        }
      }
    });
    if (
      !offering ||
      offering.providerProfileId !== providerProfileId ||
      offering.category !== "ACCOMMODATION" ||
      offering.status !== "PUBLISHED" ||
      !offering.currentPublishedVersion
    ) {
      fail(
        "VYBE_ACCOMMODATION_OFFERING_INVALID",
        "A published accommodation offering owned by this provider is required",
        400
      );
    }
    const publishedVersion = offering.versions.find(
      (version) => version.version === offering.currentPublishedVersion
    );
    const content = publishedVersion?.content as
      Record<string, unknown> | undefined;
    const offeringLocation = content?.location as
      Record<string, unknown> | undefined;
    const attributes = content?.attributes as
      Record<string, unknown> | undefined;
    if (
      !offeringLocation ||
      !attributes ||
      attributes.category !== "ACCOMMODATION" ||
      String(attributes.roomCategory ?? "")
        .trim()
        .toLowerCase() !== input.name.trim().toLowerCase() ||
      !Number.isInteger(Number(attributes.maxOccupancy)) ||
      Number(attributes.maxOccupancy) < 1 ||
      Number(attributes.maxOccupancy) > input.maxOccupancy ||
      !sameLocation(
        {
          city: String(offeringLocation.city ?? ""),
          state: String(offeringLocation.state ?? ""),
          country: String(offeringLocation.country ?? "")
        },
        property
      )
    ) {
      fail(
        "VYBE_ACCOMMODATION_OFFERING_MISMATCH",
        "The published offering's location, room category, or occupancy promise does not match this room category",
        400
      );
    }

    const category = await tx.vybeAccommodationRoomCategory.create({
      data: {
        providerProfileId,
        propertyId: property.id,
        providerCategoryKey: input.providerCategoryKey,
        name: input.name,
        ...(input.description ? { description: input.description } : {}),
        maxOccupancy: input.maxOccupancy,
        physicalUnitCount: input.physicalUnitCount,

        specifications: input.specifications,
        offeringId: offering.id
      }
    });
    const evidence = await createVybeInventoryEvidence(tx, {
      organizationId: requireOrganizationScope(requireOrganizationScope(property.providerProfile.organizationId)),
      actorUserId: input.actorUserId,
      resourceType: "ACCOMMODATION_ROOM_CATEGORY",
      resourceId: category.id,
      evidencePurpose: "ACCOMMODATION_ROOM_CAPACITY",
      mediaAssetId: input.mediaAssetId
    });
    await recordSupplyEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.accommodation.room_category_created",
      resourceType: "vybe_accommodation_room_category",
      resourceId: category.id,
      aggregateType: "vybe_accommodation_room_category",
      eventType: "vybe.accommodation.room_category_created.v1",
      deduplicationKey: `vybe.accommodation.room_category:${category.id}:created`,
      payload: {
        propertyId: property.id,
        roomCategoryId: category.id,
        offeringId: offering.id,
        physicalUnitCount: input.physicalUnitCount,
        evidenceId: evidence.id,
        maxOccupancy: input.maxOccupancy
      }
    });
    return category;
  });
}

export async function updateAccommodationPhysicalCapacity(input: {
  roomCategoryId: string;
  actorUserId: string;
  physicalUnitCount: number;
  mediaAssetId: string;
  reason: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const category = await tx.vybeAccommodationRoomCategory.findUnique({
      where: { id: input.roomCategoryId },
      include: {
        property: true,
        providerProfile: { select: { organizationId: true } }
      }
    });
    if (!category) {
      fail(
        "VYBE_ACCOMMODATION_ROOM_CATEGORY_NOT_FOUND",
        "Room category was not found",
        404
      );
    }
    await assertProviderAuthority(tx, {
      organizationId: requireOrganizationScope(requireOrganizationScope(category.providerProfile.organizationId)),
      actorUserId: input.actorUserId,
      location: category.property,
      requireActiveAccommodationApproval:
        input.physicalUnitCount > (category.physicalUnitCount ?? 0)
    });
    await lockPropertyAndCategory(tx, category.propertyId, category.id);
    const updated = await tx.vybeAccommodationRoomCategory.update({
      where: { id: category.id },
      data: {
        physicalUnitCount: input.physicalUnitCount,
        version: { increment: 1 }
      }
    });
    const evidence = await createVybeInventoryEvidence(tx, {
      organizationId: requireOrganizationScope(requireOrganizationScope(category.providerProfile.organizationId)),
      actorUserId: input.actorUserId,
      resourceType: "ACCOMMODATION_ROOM_CATEGORY",
      resourceId: category.id,
      evidencePurpose: "ACCOMMODATION_ROOM_CAPACITY",
      mediaAssetId: input.mediaAssetId
    });
    await recordSupplyEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.accommodation.physical_capacity_updated",
      resourceType: "vybe_accommodation_room_category",
      resourceId: category.id,
      aggregateType: "vybe_accommodation_room_category",
      eventType: "vybe.accommodation.physical_capacity_updated.v1",
      deduplicationKey: `vybe.accommodation.room_category:${category.id}:capacity:${randomUUID()}`,
      payload: {
        roomCategoryId: category.id,
        previousPhysicalUnitCount: category.physicalUnitCount,
        physicalUnitCount: updated.physicalUnitCount,
        evidenceId: evidence.id,
        reason: input.reason
      }
    });
    return updated;
  });
}

export async function createAccommodationAllocation(input: {
  roomCategoryId: string;
  actorUserId: string;
  startDate: string;
  endDate: string;
  releaseCutoffLocal: string;
  agreementReference: string;
  mediaAssetId: string;
  nights: { stayDate: string; allocatedQuantity: number }[];
}) {
  const prisma = getPrismaClient();
  const expectedNights = enumerateNights(input.startDate, input.endDate);
  const quantities = new Map(
    input.nights.map((night) => [night.stayDate, night.allocatedQuantity])
  );
  if (
    quantities.size !== expectedNights.length ||
    expectedNights.some((date) => !quantities.has(date)) ||
    input.nights.length !== expectedNights.length
  ) {
    fail(
      "VYBE_ACCOMMODATION_NIGHTS_INCOMPLETE",
      "An allocation must contain exactly one quantity for every local stay date in its half-open date range",
      400
    );
  }

  return prisma.$transaction(async (tx) => {
    const category = await tx.vybeAccommodationRoomCategory.findUnique({
      where: { id: input.roomCategoryId },
      include: {
        property: true,
        providerProfile: { select: { organizationId: true } }
      }
    });
    if (!category) {
      fail(
        "VYBE_ACCOMMODATION_ROOM_CATEGORY_NOT_FOUND",
        "Room category was not found",
        404
      );
    }
    await assertProviderAuthority(tx, {
      organizationId: requireOrganizationScope(requireOrganizationScope(category.providerProfile.organizationId)),
      actorUserId: input.actorUserId,
      location: category.property,
      requireActiveAccommodationApproval: true
    });
    if (category.status !== "ACTIVE" || category.property.status !== "ACTIVE") {
      fail(
        "VYBE_ACCOMMODATION_INACTIVE",
        "Only active properties and room categories can receive new allocations",
        409
      );
    }
    if (
      category.physicalUnitCount === null ||
      !(await tx.vybeInventoryEvidence.findFirst({
        where: {
          organizationId: requireOrganizationScope(requireOrganizationScope(category.providerProfile.organizationId)),
          resourceType: "ACCOMMODATION_ROOM_CATEGORY",
          resourceId: category.id,
          evidencePurpose: "ACCOMMODATION_ROOM_CAPACITY",
          status: "ACTIVE",
          mediaAssetId: { not: null }
        },
        select: { id: true }
      }))
    ) {
      fail(
        "VYBE_ACCOMMODATION_CAPACITY_EVIDENCE_REQUIRED",
        "A positive physical room count and its provider evidence must be recorded before allocating inventory",
        409
      );
    }

    const releaseCutoffAt = parseAgreedCutoff(
      input.releaseCutoffLocal,
      category.property.timezone
    );
    const startDate = parseDateOnly(input.startDate);
    const endDate = parseDateOnly(input.endDate);
    await lockPropertyAndCategory(tx, category.propertyId, category.id);
    await lockNightAnchors(tx, category.id, startDate, endDate);

    const allocation = await tx.vybeAccommodationAllocation.create({
      data: {
        roomCategoryId: category.id,
        startDate,
        endDate,
        releaseCutoffAt,
        releaseCutoffLocal: input.releaseCutoffLocal,
        releaseCutoffTimezone: category.property.timezone,
        agreementReference: input.agreementReference,
        termsVersion: PROVIDER_TERMS_VERSION,
        createdByUserId: input.actorUserId
      }
    });

    const evidence = await createVybeInventoryEvidence(tx, {
      organizationId: requireOrganizationScope(requireOrganizationScope(category.providerProfile.organizationId)),
      actorUserId: input.actorUserId,
      resourceType: "ACCOMMODATION_ALLOCATION",
      resourceId: allocation.id,
      evidencePurpose: "ACCOMMODATION_ALLOCATION",
      mediaAssetId: input.mediaAssetId
    });

    await tx.vybeAccommodationAllocationNight.createMany({
      data: expectedNights.map((stayDate) => ({
        allocationId: allocation.id,
        roomCategoryId: category.id,
        stayDate: parseDateOnly(stayDate),
        allocatedQuantity: quantities.get(stayDate) as number
      }))
    });
    const allocationNights = await tx.vybeAccommodationAllocationNight.findMany(
      {
        where: { allocationId: allocation.id },
        orderBy: { stayDate: "asc" }
      }
    );
    await tx.vybeAccommodationAllocationAdjustment.createMany({
      data: allocationNights.map((night) => ({
        allocationNightId: night.id,
        actorUserId: input.actorUserId,
        quantityDelta: night.allocatedQuantity,
        reason: "Initial provider-evidenced allocation"
      }))
    });

    const totalAllocated = allocationNights.reduce(
      (total, night) => total + night.allocatedQuantity,
      0
    );
    await recordSupplyEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.accommodation.allocation_created",
      resourceType: "vybe_accommodation_allocation",
      resourceId: allocation.id,
      aggregateType: "vybe_accommodation_allocation",
      eventType: "vybe.accommodation.allocation_created.v1",
      deduplicationKey: `vybe.accommodation.allocation:${allocation.id}:created`,
      payload: {
        allocationId: allocation.id,
        roomCategoryId: category.id,
        startDate: input.startDate,
        endDate: input.endDate,
        nightCount: allocationNights.length,
        totalAllocated,
        releaseCutoffAt: releaseCutoffAt.toISOString(),
        releaseCutoffLocal: input.releaseCutoffLocal,
        releaseCutoffTimezone: category.property.timezone,
        agreementReference: input.agreementReference,
        evidenceId: evidence.id
      }
    });

    return tx.vybeAccommodationAllocation.findUniqueOrThrow({
      where: { id: allocation.id },
      include: { nights: { orderBy: { stayDate: "asc" } } }
    });
  });
}

export async function adjustAccommodationAllocationNight(input: {
  allocationNightId: string;
  actorUserId: string;
  quantityDelta: number;
  reason: string;
  mediaAssetId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const initial = await tx.vybeAccommodationAllocationNight.findUnique({
      where: { id: input.allocationNightId },
      include: {
        allocation: {
          include: {
            roomCategory: {
              include: {
                property: true,
                providerProfile: { select: { organizationId: true } }
              }
            }
          }
        }
      }
    });
    if (!initial) {
      fail(
        "VYBE_ACCOMMODATION_ALLOCATION_NIGHT_NOT_FOUND",
        "Allocation night was not found",
        404
      );
    }
    await assertProviderAuthority(tx, {
      organizationId:
        requireOrganizationScope(initial.requireOrganizationScope(requireOrganizationScope(allocation.roomCategory.providerProfile.organizationId))),
      actorUserId: input.actorUserId,
      location: initial.allocation.roomCategory.property,
      requireActiveAccommodationApproval: input.quantityDelta > 0
    });
    if (
      initial.allocation.status !== "ACTIVE" &&
      initial.allocation.status !== "PAUSED"
    ) {
      fail(
        "VYBE_ACCOMMODATION_ALLOCATION_NOT_ADJUSTABLE",
        "Released allocations cannot be adjusted",
        409
      );
    }

    await lockPropertyAndCategory(
      tx,
      initial.allocation.roomCategory.propertyId,
      initial.roomCategoryId
    );
    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM vybe_accommodation_night_locks
        WHERE room_category_id = ${initial.roomCategoryId}::uuid
          AND stay_date = ${initial.stayDate}::date
        FOR UPDATE`
    );
    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM vybe_accommodation_allocation_nights
        WHERE id = ${initial.id}::uuid
        FOR UPDATE`
    );
    await expireAccommodationHoldsInTransaction(tx, initial.roomCategoryId);
    const current = await tx.vybeAccommodationAllocationNight.findUniqueOrThrow(
      {
        where: { id: initial.id }
      }
    );
    if (
      input.quantityDelta > 0 &&
      initial.allocation.releaseCutoffAt.getTime() <= Date.now()
    ) {
      fail(
        "VYBE_ACCOMMODATION_ALLOCATION_CUTOFF_PASSED",
        "Inventory cannot be added after the provider-agreed release cutoff",
        409
      );
    }
    const nextQuantity = current.allocatedQuantity + input.quantityDelta;
    if (nextQuantity <= 0) {
      fail(
        "VYBE_ACCOMMODATION_ZERO_ALLOCATION",
        "Use the allocation release operation to reclaim the final allocated room",
        400
      );
    }

    const updated = await tx.vybeAccommodationAllocationNight.update({
      where: { id: current.id },
      data: { allocatedQuantity: nextQuantity }
    });
    await tx.vybeAccommodationAllocation.update({
      where: { id: current.allocationId },
      data: { version: { increment: 1 } }
    });
    const adjustment = await tx.vybeAccommodationAllocationAdjustment.create({
      data: {
        allocationNightId: current.id,
        actorUserId: input.actorUserId,
        quantityDelta: input.quantityDelta,
        reason: input.reason
      }
    });
    const evidence = await createVybeInventoryEvidence(tx, {
      organizationId:
        requireOrganizationScope(initial.requireOrganizationScope(requireOrganizationScope(allocation.roomCategory.providerProfile.organizationId))),
      actorUserId: input.actorUserId,
      resourceType: "ACCOMMODATION_ADJUSTMENT",
      resourceId: adjustment.id,
      evidencePurpose: "ACCOMMODATION_ADJUSTMENT",
      mediaAssetId: input.mediaAssetId
    });
    await recordSupplyEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.accommodation.allocation_adjusted",
      resourceType: "vybe_accommodation_allocation_night",
      resourceId: current.id,
      aggregateType: "vybe_accommodation_allocation",
      aggregateId: current.allocationId,
      eventType: "vybe.accommodation.allocation_adjusted.v1",
      deduplicationKey: `vybe.accommodation.allocation_adjustment:${adjustment.id}`,
      payload: {
        allocationId: current.allocationId,
        allocationNightId: current.id,
        stayDate: current.stayDate.toISOString().slice(0, 10),
        previousAllocatedQuantity: current.allocatedQuantity,
        allocatedQuantity: updated.allocatedQuantity,
        quantityDelta: input.quantityDelta,
        reason: input.reason,
        evidenceId: evidence.id
      }
    });
    return { allocationNight: updated, adjustment };
  });
}

export async function releaseAccommodationAllocation(input: {
  allocationId: string;
  actorUserId: string;
  reason: string;
  mediaAssetId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const allocation = await tx.vybeAccommodationAllocation.findUnique({
      where: { id: input.allocationId },
      include: {
        roomCategory: {
          include: {
            property: true,
            providerProfile: { select: { organizationId: true } }
          }
        },
        nights: { orderBy: { stayDate: "asc" } }
      }
    });
    if (!allocation) {
      fail(
        "VYBE_ACCOMMODATION_ALLOCATION_NOT_FOUND",
        "Accommodation allocation was not found",
        404
      );
    }
    await assertProviderAuthority(tx, {
      organizationId: requireOrganizationScope(requireOrganizationScope(allocation.roomCategory.providerProfile.organizationId)),
      actorUserId: input.actorUserId,
      location: allocation.roomCategory.property,
      requireActiveAccommodationApproval: false
    });
    if (allocation.status === "RELEASED") {
      fail(
        "VYBE_ACCOMMODATION_ALLOCATION_ALREADY_RELEASED",
        "This allocation has already been released",
        409
      );
    }

    await lockPropertyAndCategory(
      tx,
      allocation.roomCategory.propertyId,
      allocation.roomCategoryId
    );
    if (allocation.nights.length > 0) {
      const first = allocation.nights[0]?.stayDate;
      const last = allocation.nights[allocation.nights.length - 1]?.stayDate;
      if (first && last) {
        const endExclusive = new Date(last);
        endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
        await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT id FROM vybe_accommodation_night_locks
            WHERE room_category_id = ${allocation.roomCategoryId}::uuid
              AND stay_date >= ${first.toISOString().slice(0, 10)}::date
              AND stay_date < ${endExclusive.toISOString().slice(0, 10)}::date
            ORDER BY stay_date
            FOR UPDATE`
        );
      }
    }
    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM vybe_accommodation_allocations
        WHERE id = ${allocation.id}::uuid
        FOR UPDATE`
    );
    await expireAccommodationHoldsInTransaction(tx, allocation.roomCategoryId);
    const updated = await tx.vybeAccommodationAllocation.update({
      where: { id: allocation.id },
      data: { status: "RELEASED", version: { increment: 1 } }
    });
    const evidence = await createVybeInventoryEvidence(tx, {
      organizationId: requireOrganizationScope(requireOrganizationScope(allocation.roomCategory.providerProfile.organizationId)),
      actorUserId: input.actorUserId,
      resourceType: "ACCOMMODATION_ALLOCATION",
      resourceId: allocation.id,
      evidencePurpose: "ACCOMMODATION_ADJUSTMENT",
      mediaAssetId: input.mediaAssetId
    });
    await recordSupplyEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.accommodation.allocation_released",
      resourceType: "vybe_accommodation_allocation",
      resourceId: allocation.id,
      aggregateType: "vybe_accommodation_allocation",
      eventType: "vybe.accommodation.allocation_released.v1",
      deduplicationKey: `vybe.accommodation.allocation:${allocation.id}:released`,
      payload: {
        allocationId: allocation.id,
        roomCategoryId: allocation.roomCategoryId,
        reason: input.reason,
        evidenceId: evidence.id
      }
    });
    return updated;
  });
}

type AccommodationProviderReadInput = {
  organizationId: string;
  actorUserId: string;
  cursor?: string | undefined;
  limit: number;
};

async function assertAccommodationProviderReadAccess(
  tx: PrismaClientTypes.TransactionClient,
  input: Pick<AccommodationProviderReadInput, "organizationId" | "actorUserId">
) {
  return assertProviderAuthority(tx, {
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    requireActiveAccommodationApproval: false
  });
}

async function getAccommodationEvidenceByResource(
  tx: PrismaClientTypes.TransactionClient,
  input: {
    organizationId: string;
    resourceType:
      | "ACCOMMODATION_ROOM_CATEGORY"
      | "ACCOMMODATION_ALLOCATION"
      | "ACCOMMODATION_ADJUSTMENT";
    resourceIds: string[];
    evidencePurpose:
      | "ACCOMMODATION_ROOM_CAPACITY"
      | "ACCOMMODATION_ALLOCATION"
      | "ACCOMMODATION_ADJUSTMENT";
  }
) {
  if (input.resourceIds.length === 0)
    return new Map<
      string,
      {
        id: string;
        purpose: string;
        status: string;
        createdAt: Date;
        createdByUserId: string | null;
      }
    >();
  const rows = await tx.vybeInventoryEvidence.findMany({
    where: {
      organizationId: input.organizationId,
      resourceType: input.resourceType,
      resourceId: { in: input.resourceIds },
      evidencePurpose: input.evidencePurpose
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      resourceId: true,
      evidencePurpose: true,
      status: true,
      createdAt: true,
      createdByUserId: true
    }
  });
  const evidence = new Map<
    string,
    {
      id: string;
      purpose: string;
      status: string;
      createdAt: Date;
      createdByUserId: string | null;
    }
  >();
  for (const row of rows) {
    if (!evidence.has(row.resourceId)) {
      evidence.set(row.resourceId, {
        id: row.id,
        purpose: row.evidencePurpose,
        status: row.status,
        createdAt: row.createdAt,
        createdByUserId: row.createdByUserId
      });
    }
  }
  return evidence;
}

function providerPage<T extends { id: string }>(rows: T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return {
    items,
    nextCursor: hasMore ? (items[items.length - 1]?.id ?? null) : null
  };
}

export async function listProviderAccommodationProperties(
  input: AccommodationProviderReadInput
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const providerProfileId = await assertAccommodationProviderReadAccess(
      tx,
      input
    );
    if (input.cursor) {
      const cursor = await tx.vybeAccommodationProperty.findFirst({
        where: { id: input.cursor, providerProfileId },
        select: { id: true }
      });
      if (!cursor)
        fail(
          "INVALID_CURSOR",
          "The property cursor is outside this organization",
          400
        );
    }
    const rows = await tx.vybeAccommodationProperty.findMany({
      where: { providerProfileId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.limit + 1,
      select: {
        id: true,
        providerPropertyKey: true,
        name: true,
        addressLine: true,
        city: true,
        state: true,
        country: true,
        postalCode: true,
        timezone: true,
        status: true,
        version: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { roomCategories: true } }
      }
    });
    return providerPage(rows, input.limit);
  });
}

export async function listProviderAccommodationRoomCategories(
  input: AccommodationProviderReadInput & { propertyId: string }
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const providerProfileId = await assertAccommodationProviderReadAccess(
      tx,
      input
    );
    const property = await tx.vybeAccommodationProperty.findFirst({
      where: { id: input.propertyId, providerProfileId },
      select: { id: true }
    });
    if (!property) {
      fail(
        "VYBE_ACCOMMODATION_PROPERTY_NOT_FOUND",
        "Accommodation property was not found",
        404
      );
    }
    if (input.cursor) {
      const cursor = await tx.vybeAccommodationRoomCategory.findFirst({
        where: { id: input.cursor, propertyId: property.id, providerProfileId },
        select: { id: true }
      });
      if (!cursor)
        fail(
          "INVALID_CURSOR",
          "The room-category cursor is outside this property",
          400
        );
    }
    const rows = await tx.vybeAccommodationRoomCategory.findMany({
      where: { propertyId: property.id, providerProfileId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.limit + 1,
      select: {
        id: true,
        providerCategoryKey: true,
        name: true,
        description: true,
        maxOccupancy: true,
        physicalUnitCount: true,
        specifications: true,
        status: true,
        version: true,
        createdAt: true,
        updatedAt: true,
        offering: {
          select: { id: true, status: true, currentPublishedVersion: true }
        }
      }
    });
    const evidence = await getAccommodationEvidenceByResource(tx, {
      organizationId: input.organizationId,
      resourceType: "ACCOMMODATION_ROOM_CATEGORY",
      resourceIds: rows.map((row) => row.id),
      evidencePurpose: "ACCOMMODATION_ROOM_CAPACITY"
    });
    const items = rows.map((row) => ({
      ...row,
      evidence: evidence.get(row.id) ?? null
    }));
    return providerPage(items, input.limit);
  });
}

export async function listProviderAccommodationAllocations(
  input: AccommodationProviderReadInput & { roomCategoryId: string }
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const providerProfileId = await assertAccommodationProviderReadAccess(
      tx,
      input
    );
    const category = await tx.vybeAccommodationRoomCategory.findFirst({
      where: { id: input.roomCategoryId, providerProfileId },
      select: { id: true }
    });
    if (!category) {
      fail(
        "VYBE_ACCOMMODATION_ROOM_CATEGORY_NOT_FOUND",
        "Room category was not found",
        404
      );
    }
    if (input.cursor) {
      const cursor = await tx.vybeAccommodationAllocation.findFirst({
        where: { id: input.cursor, roomCategoryId: category.id },
        select: { id: true }
      });
      if (!cursor)
        fail(
          "INVALID_CURSOR",
          "The allocation cursor is outside this room category",
          400
        );
    }
    const rows = await tx.vybeAccommodationAllocation.findMany({
      where: { roomCategoryId: category.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.limit + 1,
      select: {
        id: true,
        startDate: true,
        endDate: true,
        releaseCutoffAt: true,
        releaseCutoffLocal: true,
        releaseCutoffTimezone: true,
        agreementReference: true,
        termsVersion: true,
        status: true,
        version: true,
        createdByUserId: true,
        createdAt: true,
        updatedAt: true,
        nights: {
          orderBy: [{ stayDate: "asc" }, { id: "asc" }],
          select: {
            id: true,
            stayDate: true,
            allocatedQuantity: true,
            committedQuantity: true,
            createdAt: true,
            updatedAt: true
          }
        }
      }
    });
    const evidence = await getAccommodationEvidenceByResource(tx, {
      organizationId: input.organizationId,
      resourceType: "ACCOMMODATION_ALLOCATION",
      resourceIds: rows.map((row) => row.id),
      evidencePurpose: "ACCOMMODATION_ALLOCATION"
    });
    const allocationNightIds = rows.flatMap((row) =>
      row.nights.map((night) => night.id)
    );
    const activeHoldNights = await tx.vybeAccommodationHoldNight.findMany({
      where: {
        allocationNightId: { in: allocationNightIds },
        hold: {
          is: {
            status: "ACTIVE",
            expiresAt: { gt: new Date() }
          }
        }
      },
      select: { allocationNightId: true, quantity: true }
    });
    const heldByNight = new Map<string, number>();
    for (const holdNight of activeHoldNights) {
      heldByNight.set(
        holdNight.allocationNightId,
        (heldByNight.get(holdNight.allocationNightId) ?? 0) + holdNight.quantity
      );
    }
    const items = rows.map((row) => ({
      ...row,
      evidence: evidence.get(row.id) ?? null,
      nights: row.nights.map((night) => {
        const heldQuantity = heldByNight.get(night.id) ?? 0;
        return {
          ...night,
          heldQuantity,
          remainingQuantity: Math.max(
            0,
            night.allocatedQuantity - night.committedQuantity - heldQuantity
          )
        };
      })
    }));
    return providerPage(items, input.limit);
  });
}

export async function listProviderAccommodationAllocationAdjustments(
  input: AccommodationProviderReadInput & { allocationId: string }
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const providerProfileId = await assertAccommodationProviderReadAccess(
      tx,
      input
    );
    const allocation = await tx.vybeAccommodationAllocation.findFirst({
      where: {
        id: input.allocationId,
        roomCategory: { providerProfileId }
      },
      select: { id: true }
    });
    if (!allocation) {
      fail(
        "VYBE_ACCOMMODATION_ALLOCATION_NOT_FOUND",
        "Accommodation allocation was not found",
        404
      );
    }
    if (input.cursor) {
      const cursor = await tx.vybeAccommodationAllocationAdjustment.findFirst({
        where: {
          id: input.cursor,
          allocationNight: { allocationId: allocation.id }
        },
        select: { id: true }
      });
      if (!cursor)
        fail(
          "INVALID_CURSOR",
          "The adjustment cursor is outside this allocation",
          400
        );
    }
    const rows = await tx.vybeAccommodationAllocationAdjustment.findMany({
      where: { allocationNight: { allocationId: allocation.id } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.limit + 1,
      select: {
        id: true,
        actorUserId: true,
        quantityDelta: true,
        reason: true,
        createdAt: true,
        allocationNight: {
          select: {
            id: true,
            stayDate: true,
            allocationId: true,
            roomCategoryId: true
          }
        }
      }
    });
    const evidence = await getAccommodationEvidenceByResource(tx, {
      organizationId: input.organizationId,
      resourceType: "ACCOMMODATION_ADJUSTMENT",
      resourceIds: rows.map((row) => row.id),
      evidencePurpose: "ACCOMMODATION_ADJUSTMENT"
    });
    const items = rows.map((row) => ({
      ...row,
      evidence: evidence.get(row.id) ?? null
    }));
    return providerPage(items, input.limit);
  });
}

type AccommodationLifecycleStatus = "ACTIVE" | "PAUSED";

export async function updateAccommodationPropertyStatus(input: {
  organizationId: string;
  propertyId: string;
  actorUserId: string;
  status: AccommodationLifecycleStatus;
  expectedVersion: number;
  reason: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const property = await tx.vybeAccommodationProperty.findFirst({
      where: {
        id: input.propertyId,
        providerProfile: { organizationId: input.organizationId }
      },
      include: { providerProfile: { select: { organizationId: true } } }
    });
    if (!property)
      fail(
        "VYBE_ACCOMMODATION_PROPERTY_NOT_FOUND",
        "Accommodation property was not found",
        404
      );
    await assertProviderAuthority(tx, {
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      location: property,
      requireActiveAccommodationApproval: input.status === "ACTIVE"
    });
    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM vybe_accommodation_properties WHERE id = ${property.id}::uuid FOR UPDATE`
    );
    const current = await tx.vybeAccommodationProperty.findUniqueOrThrow({
      where: { id: property.id }
    });
    if (current.version !== input.expectedVersion)
      fail(
        "VYBE_ACCOMMODATION_VERSION_CONFLICT",
        "Property version is stale; reload before retrying",
        409
      );
    if (current.status === input.status) return current;
    const updated = await tx.vybeAccommodationProperty.update({
      where: { id: current.id },
      data: { status: input.status, version: { increment: 1 } }
    });
    await recordSupplyEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.accommodation.property_status_changed",
      resourceType: "vybe_accommodation_property",
      resourceId: current.id,
      aggregateType: "vybe_accommodation_property",
      eventType: "vybe.accommodation.property_status_changed.v1",
      deduplicationKey: `vybe.accommodation.property:${current.id}:status:${updated.version}`,
      payload: {
        propertyId: current.id,
        previousStatus: current.status,
        status: updated.status,
        previousVersion: current.version,
        version: updated.version,
        reason: input.reason
      }
    });
    return updated;
  });
}

export async function updateAccommodationRoomCategoryStatus(input: {
  organizationId: string;
  roomCategoryId: string;
  actorUserId: string;
  status: AccommodationLifecycleStatus;
  expectedVersion: number;
  reason: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const category = await tx.vybeAccommodationRoomCategory.findFirst({
      where: {
        id: input.roomCategoryId,
        providerProfile: { organizationId: input.organizationId }
      },
      include: {
        property: true,
        providerProfile: { select: { organizationId: true } }
      }
    });
    if (!category)
      fail(
        "VYBE_ACCOMMODATION_ROOM_CATEGORY_NOT_FOUND",
        "Room category was not found",
        404
      );
    await assertProviderAuthority(tx, {
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      location: category.property,
      requireActiveAccommodationApproval: input.status === "ACTIVE"
    });
    await lockPropertyAndCategory(tx, category.propertyId, category.id);
    const current = await tx.vybeAccommodationRoomCategory.findUniqueOrThrow({
      where: { id: category.id },
      include: { property: true }
    });
    if (current.version !== input.expectedVersion)
      fail(
        "VYBE_ACCOMMODATION_VERSION_CONFLICT",
        "Room-category version is stale; reload before retrying",
        409
      );
    if (current.status === input.status) return current;
    if (input.status === "ACTIVE" && current.property.status !== "ACTIVE") {
      fail(
        "VYBE_ACCOMMODATION_PROPERTY_INACTIVE",
        "A room category cannot be resumed while its property is paused",
        409
      );
    }
    const updated = await tx.vybeAccommodationRoomCategory.update({
      where: { id: current.id },
      data: { status: input.status, version: { increment: 1 } }
    });
    await recordSupplyEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.accommodation.room_category_status_changed",
      resourceType: "vybe_accommodation_room_category",
      resourceId: current.id,
      aggregateType: "vybe_accommodation_room_category",
      eventType: "vybe.accommodation.room_category_status_changed.v1",
      deduplicationKey: `vybe.accommodation.room_category:${current.id}:status:${updated.version}`,
      payload: {
        propertyId: current.propertyId,
        roomCategoryId: current.id,
        previousStatus: current.status,
        status: updated.status,
        previousVersion: current.version,
        version: updated.version,
        reason: input.reason
      }
    });
    return updated;
  });
}

export async function updateAccommodationAllocationStatus(input: {
  organizationId: string;
  allocationId: string;
  actorUserId: string;
  status: AccommodationLifecycleStatus;
  expectedVersion: number;
  reason: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const allocation = await tx.vybeAccommodationAllocation.findFirst({
      where: {
        id: input.allocationId,
        roomCategory: {
          providerProfile: { organizationId: input.organizationId }
        }
      },
      include: {
        roomCategory: {
          include: {
            property: true,
            providerProfile: { select: { organizationId: true } }
          }
        },
        nights: { orderBy: { stayDate: "asc" } }
      }
    });
    if (!allocation)
      fail(
        "VYBE_ACCOMMODATION_ALLOCATION_NOT_FOUND",
        "Accommodation allocation was not found",
        404
      );
    await assertProviderAuthority(tx, {
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      location: allocation.roomCategory.property,
      requireActiveAccommodationApproval: input.status === "ACTIVE"
    });
    await lockPropertyAndCategory(
      tx,
      allocation.roomCategory.propertyId,
      allocation.roomCategoryId
    );
    if (allocation.nights.length) {
      const first = allocation.nights[0]!.stayDate;
      const last = allocation.nights[allocation.nights.length - 1]!.stayDate;
      const endExclusive = new Date(last);
      endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
      await tx.$queryRaw<
        Array<{ id: string }>
      >(Prisma.sql`SELECT id FROM vybe_accommodation_night_locks
        WHERE room_category_id = ${allocation.roomCategoryId}::uuid
          AND stay_date >= ${first.toISOString().slice(0, 10)}::date
          AND stay_date < ${endExclusive.toISOString().slice(0, 10)}::date
        ORDER BY stay_date FOR UPDATE`);
    }
    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM vybe_accommodation_allocations WHERE id = ${allocation.id}::uuid FOR UPDATE`
    );
    await expireAccommodationHoldsInTransaction(tx, allocation.roomCategoryId);
    const current = await tx.vybeAccommodationAllocation.findUniqueOrThrow({
      where: { id: allocation.id },
      include: { roomCategory: { include: { property: true } }, nights: true }
    });
    if (current.version !== input.expectedVersion)
      fail(
        "VYBE_ACCOMMODATION_VERSION_CONFLICT",
        "Allocation version is stale; reload before retrying",
        409
      );
    if (current.status === "RELEASED")
      fail(
        "VYBE_ACCOMMODATION_ALLOCATION_RELEASED",
        "Released allocations cannot change lifecycle state",
        409
      );
    if (current.status === input.status) return current;
    if (input.status === "ACTIVE") {
      if (
        current.roomCategory.status !== "ACTIVE" ||
        current.roomCategory.property.status !== "ACTIVE"
      ) {
        fail(
          "VYBE_ACCOMMODATION_INACTIVE",
          "An allocation cannot be resumed while its property or room category is paused",
          409
        );
      }
      if (current.releaseCutoffAt.getTime() <= Date.now()) {
        fail(
          "VYBE_ACCOMMODATION_ALLOCATION_CUTOFF_PASSED",
          "An allocation cannot be resumed after its provider-agreed release cutoff",
          409
        );
      }
    } else {
      if (current.nights.some((night) => night.committedQuantity > 0)) {
        fail(
          "VYBE_ACCOMMODATION_ALLOCATION_COMMITTED",
          "An allocation with committed room nights cannot be paused",
          409
        );
      }
      const nightIds = current.nights.map((night) => night.id);
      if (nightIds.length) {
        const held = await tx.vybeAccommodationHoldNight.findFirst({
          where: {
            allocationNightId: { in: nightIds },
            hold: { is: { status: "ACTIVE", expiresAt: { gt: new Date() } } }
          },
          select: { id: true }
        });
        if (held)
          fail(
            "VYBE_ACCOMMODATION_ALLOCATION_HELD",
            "An allocation with active unexpired holds cannot be paused",
            409
          );
      }
    }
    const updated = await tx.vybeAccommodationAllocation.update({
      where: { id: current.id },
      data: { status: input.status, version: { increment: 1 } }
    });
    await recordSupplyEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.accommodation.allocation_status_changed",
      resourceType: "vybe_accommodation_allocation",
      resourceId: current.id,
      aggregateType: "vybe_accommodation_allocation",
      eventType: "vybe.accommodation.allocation_status_changed.v1",
      deduplicationKey: `vybe.accommodation.allocation:${current.id}:status:${updated.version}`,
      payload: {
        allocationId: current.id,
        roomCategoryId: current.roomCategoryId,
        previousStatus: current.status,
        status: updated.status,
        previousVersion: current.version,
        version: updated.version,
        reason: input.reason
      }
    });
    return updated;
  });
}
