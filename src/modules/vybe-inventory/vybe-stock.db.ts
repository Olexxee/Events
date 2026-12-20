import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";
import { enqueueOutboxMessage } from "../../shared/outbox/outbox.repository.js";
import { assertOrganizationAuthority } from "../organizations/organizations.contracts.js";
import {
  resolveVybeStockProviderProfile,
  type VybeStockOwnerInput,
  type VybeStockPrincipal
} from "./vybe-stock-authorization.js";
import { assertOfferingCanTrade } from "./vybe-inventory.db.js";
import { createVybeInventoryEvidence } from "./vybe-inventory-evidence.db.js";

type StockMovementType =
  | "RECEIPT"
  | "ADJUSTMENT_IN"
  | "ADJUSTMENT_OUT"
  | "QUARANTINE"
  | "RELEASE_QUARANTINE"
  | "WASTE";

function fail(code: string, message: string, status = 409): never {
  throw new AppError(code, message, status);
}

function normalized(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function assertNonAgeRestrictedDrinks(
  offering: Awaited<ReturnType<typeof assertOfferingCanTrade>>
) {
  if (offering.category !== "DRINKS") return;
  const published = offering.versions.find(
    (version) => version.version === offering.currentPublishedVersion
  );
  const content = published?.content as Record<string, unknown> | undefined;
  const attributes = content?.attributes as Record<string, unknown> | undefined;
  if (attributes?.ageRestricted !== false) {
    fail(
      "VYBE_AGE_RESTRICTED_DRINKS_UNSUPPORTED",
      "Age-restricted drinks cannot use this non-age-restricted stock workflow",
      422
    );
  }
}

async function recordStockEvent(
  tx: Prisma.TransactionClient,
  input: {
    actorUserId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    aggregateType: string;
    aggregateId: string;
    eventType: string;
    key: string;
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
    aggregateId: input.aggregateId,
    eventType: input.eventType,
    deduplicationKey: input.key,
    payload: input.payload
  });
}

export async function createVybeFulfilmentLocation(
  input: VybeStockOwnerInput & {
    code: string;
    name: string;
    addressLine?: string;
    city: string;
    state: string;
    country: string;
    timezone: string;
    fulfilmentMode: "PICKUP" | "ONSITE_SERVICE";
  }
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const profile = await resolveVybeStockProviderProfile(tx, input);
    const locationApproved = profile.approvals.some((approval) =>
      (Array.isArray(approval.locations) ? approval.locations : []).some(
        (entry) => {
          if (!entry || typeof entry !== "object" || Array.isArray(entry))
            return false;
          const item = entry as Record<string, unknown>;
          return (
            String(item.city ?? "").toLowerCase() ===
              input.city.trim().toLowerCase() &&
            String(item.state ?? "").toLowerCase() ===
              input.state.trim().toLowerCase() &&
            String(item.country ?? "").toLowerCase() ===
              input.country.trim().toLowerCase()
          );
        }
      )
    );
    if (!locationApproved) {
      fail(
        "VYBE_PROVIDER_LOCATION_NOT_APPROVED",
        "The fulfilment location is outside the provider's approved locations",
        403
      );
    }
    const actorUserId =
      "principal" in input ? input.principal.subjectId : input.actorUserId;
    const location = await tx.vybeFulfilmentLocation.create({
      data: {
        providerProfileId: profile.id,
        code: normalized(input.code).toUpperCase(),
        name: normalized(input.name),
        addressLine: input.addressLine ? normalized(input.addressLine) : null,
        city: normalized(input.city),
        state: normalized(input.state),
        country: normalized(input.country),
        timezone: normalized(input.timezone),
        fulfilmentMode: input.fulfilmentMode,
        createdByUserId: actorUserId
      }
    });
    await recordStockEvent(tx, {
      actorUserId,
      action: "vybe.stock.location_created",
      resourceType: "vybe_fulfilment_location",
      resourceId: location.id,
      aggregateType: "vybe_fulfilment_location",
      aggregateId: location.id,
      eventType: "vybe.stock.location_created.v1",
      key: `vybe.stock.location:${location.id}:created`,
      payload: {
        providerProfileId: profile.id,
        code: location.code,
        city: location.city,
        state: location.state,
        country: location.country
      }
    });
    return location;
  });
}

export async function createVybeSellableVariant(
  input: VybeStockOwnerInput & {
    offeringId: string;
    sku: string;
    name: string;
    unitLabel: string;
    unitsPerSellable: number;
    amountMinor: string;
    currency: "NGN";
  }
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const profile = await resolveVybeStockProviderProfile(tx, input);
    const offering = await assertOfferingCanTrade(tx, input.offeringId);
    if (!["DINING", "DRINKS"].includes(offering.category)) {
      fail(
        "VYBE_STOCK_CATEGORY_UNSUPPORTED",
        "Sellable stock variants are currently limited to food and beverage offerings",
        422
      );
    }
    assertNonAgeRestrictedDrinks(offering);
    if (offering.providerProfileId !== profile.id) {
      fail(
        "VYBE_INVENTORY_FORBIDDEN",
        "Only the offering's provider may manage its variants",
        403
      );
    }
    const actorUserId =
      "principal" in input ? input.principal.subjectId : input.actorUserId;
    const variant = await tx.vybeSellableVariant.create({
      data: {
        offeringId: input.offeringId,
        sku: normalized(input.sku).toUpperCase(),
        name: normalized(input.name),
        unitLabel: normalized(input.unitLabel),
        unitsPerSellable: input.unitsPerSellable,
        createdByUserId: actorUserId
      }
    });
    const variantVersion = await tx.vybeSellableVariantVersion.create({
      data: {
        variantId: variant.id,
        version: 1,
        name: variant.name,
        unitLabel: variant.unitLabel,
        unitsPerSellable: variant.unitsPerSellable,
        amountMinor: BigInt(input.amountMinor),
        currency: input.currency,
        pricingUnit: "PER_ITEM",
        createdByUserId: actorUserId
      }
    });
    await recordStockEvent(tx, {
      actorUserId,
      action: "vybe.stock.variant_created",
      resourceType: "vybe_sellable_variant",
      resourceId: variant.id,
      aggregateType: "vybe_sellable_variant",
      aggregateId: variant.id,
      eventType: "vybe.stock.variant_created.v1",
      key: `vybe.stock.variant:${variant.id}:created`,
      payload: {
        providerProfileId: profile.id,
        offeringId: offering.id,
        sku: variant.sku,
        unitLabel: variant.unitLabel,
        unitsPerSellable: variant.unitsPerSellable,
        variantVersion: variantVersion.version,
        amountMinor: variantVersion.amountMinor.toString(),
        currency: variantVersion.currency
      }
    });
    return {
      ...variant,
      price: {
        amountMinor: variantVersion.amountMinor.toString(),
        currency: variantVersion.currency,
        pricingUnit: variantVersion.pricingUnit
      }
    };
  });
}

async function getIdempotentMovement(
  tx: Prisma.TransactionClient,
  input: {
    actorUserId: string;
    variantId: string;
    locationId: string;
    movementType: StockMovementType;
    quantity: number;
    idempotencyKey: string;
    reason: string;
    mediaAssetId?: string;
  }
) {
  const existing = await tx.vybeStockMovement.findUnique({
    where: {
      actorUserId_idempotencyKey: {
        actorUserId: input.actorUserId,
        idempotencyKey: input.idempotencyKey
      }
    }
  });

  if (!existing) return null;

  const evidence = await tx.vybeInventoryEvidence.findFirst({
    where: {
      resourceType: "STOCK_MOVEMENT",
      resourceId: existing.id,
      evidencePurpose: "STOCK_MOVEMENT",
      status: "ACTIVE"
    },
    select: { mediaAssetId: true }
  });

  if (
    existing.variantId !== input.variantId ||
    existing.locationId !== input.locationId ||
    existing.movementType !== input.movementType ||
    existing.quantity !== input.quantity ||
    existing.reason !== normalized(input.reason) ||
    (evidence?.mediaAssetId ?? undefined) !== input.mediaAssetId
  ) {
    fail(
      "IDEMPOTENCY_KEY_REUSED",
      "This idempotency key was already used for a different stock movement"
    );
  }

  const balance = await tx.vybeStockBalance.findUniqueOrThrow({
    where: { id: existing.balanceId }
  });
  return { movement: existing, balance };
}

export async function recordVybeStockMovement(
  input: {
    variantId: string;
    locationId: string;
    movementType: StockMovementType;
    quantity: number;
    idempotencyKey: string;
    reason: string;
    mediaAssetId?: string;
  } & (
    | { actorUserId: string; principal?: never }
    | { principal: VybeStockPrincipal; actorUserId?: never }
  )
) {
  const prisma = getPrismaClient();
  const actorUserId =
    "principal" in input && input.principal
      ? input.principal.subjectId
      : input.actorUserId;
  if (!actorUserId) {
    fail(
      "PROVIDER_ENTITY_PRINCIPAL_REQUIRED",
      "A verified provider principal is required for this stock operation",
      403
    );
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const variant = await tx.vybeSellableVariant.findUnique({
        where: { id: input.variantId },
        include: {
          offering: { include: { providerProfile: true } }
        }
      });
      const location = await tx.vybeFulfilmentLocation.findUnique({
        where: { id: input.locationId }
      });

      if (!variant || !location) {
        fail(
          "VYBE_STOCK_RESOURCE_NOT_FOUND",
          "The sellable variant or fulfilment location was not found",
          404
        );
      }

      const providerProfile = variant.offering.providerProfile;
      const ownerInput =
        "principal" in input && input.principal
          ? {
              providerProfileId: providerProfile.id,
              principal: input.principal
            }
          : providerProfile.organizationId && "actorUserId" in input
            ? {
                organizationId: providerProfile.organizationId,
                actorUserId: input.actorUserId
              }
            : fail(
                "PROVIDER_ENTITY_PRINCIPAL_REQUIRED",
                "A verified provider principal is required for this stock operation",
                403
              );
      const profile = await resolveVybeStockProviderProfile(tx, ownerInput);
      await assertOfferingCanTrade(tx, variant.offeringId);

      if (location.providerProfileId !== variant.offering.providerProfileId) {
        fail(
          "VYBE_STOCK_RESOURCE_UNAVAILABLE",
          "The variant and fulfilment location must belong to the same provider",
          409
        );
      }

      const offeringVersion = await tx.vybeOfferingVersion.findFirst({
        where: {
          offeringId: variant.offeringId,
          version: variant.offering.currentPublishedVersion ?? -1,
          status: "PUBLISHED"
        },
        select: { content: true }
      });
      const content = offeringVersion?.content as
        Record<string, unknown> | undefined;
      const offeringLocation = content?.location as
        Record<string, unknown> | undefined;

      if (
        String(offeringLocation?.city ?? "").toLowerCase() !==
          location.city.toLowerCase() ||
        String(offeringLocation?.state ?? "").toLowerCase() !==
          location.state.toLowerCase() ||
        String(offeringLocation?.country ?? "").toLowerCase() !==
          location.country.toLowerCase()
      ) {
        fail(
          "VYBE_STOCK_LOCATION_MISMATCH",
          "The fulfilment location must match the published offering's approved location",
          422
        );
      }

      const prior = await getIdempotentMovement(tx, { ...input, actorUserId });
      if (prior) return prior;

      await tx.$executeRaw(
        Prisma.sql`INSERT INTO vybe_stock_balances (id, variant_id, location_id, updated_at)
          VALUES (${randomUUID()}::uuid, ${input.variantId}::uuid, ${input.locationId}::uuid, NOW())
          ON CONFLICT (variant_id, location_id) DO NOTHING`
      );

      const balances = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id
          FROM vybe_stock_balances
          WHERE variant_id = ${input.variantId}::uuid
            AND location_id = ${input.locationId}::uuid
          FOR UPDATE`
      );
      if (balances.length === 0) {
        fail(
          "VYBE_STOCK_BALANCE_NOT_FOUND",
          "Stock balance could not be initialized",
          500
        );
      }

      const retry = await getIdempotentMovement(tx, { ...input, actorUserId });
      if (retry) return retry;

      const balance = await tx.vybeStockBalance.findUniqueOrThrow({
        where: {
          variantId_locationId: {
            variantId: input.variantId,
            locationId: input.locationId
          }
        }
      });

      let onHandQuantity = balance.onHandQuantity;
      let quarantinedQuantity = balance.quarantinedQuantity;

      switch (input.movementType) {
        case "RECEIPT":
        case "ADJUSTMENT_IN":
          onHandQuantity += input.quantity;
          break;
        case "ADJUSTMENT_OUT":
        case "WASTE":
          if (
            onHandQuantity -
              quarantinedQuantity -
              balance.heldQuantity -
              balance.committedQuantity <
            input.quantity
          ) {
            fail(
              "VYBE_STOCK_INSUFFICIENT_AVAILABLE",
              "The movement would reduce available stock below zero"
            );
          }
          onHandQuantity -= input.quantity;
          break;
        case "QUARANTINE":
          if (
            onHandQuantity -
              quarantinedQuantity -
              balance.heldQuantity -
              balance.committedQuantity <
            input.quantity
          ) {
            fail(
              "VYBE_STOCK_INSUFFICIENT_AVAILABLE",
              "Cannot quarantine more than the available stock"
            );
          }
          quarantinedQuantity += input.quantity;
          break;
        case "RELEASE_QUARANTINE":
          if (quarantinedQuantity < input.quantity) {
            fail(
              "VYBE_STOCK_QUARANTINE_INSUFFICIENT",
              "Cannot release more stock from quarantine than is currently quarantined"
            );
          }
          quarantinedQuantity -= input.quantity;
          break;
      }

      const updated = await tx.vybeStockBalance.update({
        where: { id: balance.id },
        data: { onHandQuantity, quarantinedQuantity }
      });
      const movement = await tx.vybeStockMovement.create({
        data: {
          balanceId: balance.id,
          variantId: input.variantId,
          locationId: input.locationId,
          actorUserId,
          movementType: input.movementType,
          quantity: input.quantity,
          idempotencyKey: input.idempotencyKey,
          reason: normalized(input.reason)
        }
      });

      if (input.mediaAssetId) {
        await createVybeInventoryEvidence(tx, {
          ...(profile.organizationId
            ? { organizationId: profile.organizationId }
            : { providerProfileId: profile.id }),
          actorUserId,
          resourceType: "STOCK_MOVEMENT",
          resourceId: movement.id,
          evidencePurpose: "STOCK_MOVEMENT",
          mediaAssetId: input.mediaAssetId
        });
      }

      await recordStockEvent(tx, {
        actorUserId,
        action: "vybe.stock.movement_recorded",
        resourceType: "vybe_stock_movement",
        resourceId: movement.id,
        aggregateType: "vybe_stock_balance",
        aggregateId: balance.id,
        eventType: "vybe.stock.movement_recorded.v1",
        key: `vybe.stock.movement:${movement.id}:recorded`,
        payload: {
          movementId: movement.id,
          balanceId: balance.id,
          variantId: input.variantId,
          locationId: input.locationId,
          movementType: input.movementType,
          quantity: input.quantity,
          onHandQuantity: updated.onHandQuantity,
          quarantinedQuantity: updated.quarantinedQuantity
        }
      });

      return { movement, balance: updated };
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      // A concurrent retry with the same idempotency key may win the insert.
      // Only translate that collision when the matching movement now exists;
      // unrelated unique-constraint failures must retain their real error.
      const prior = await prisma.$transaction((tx) =>
        getIdempotentMovement(tx, { ...input, actorUserId })
      );
      if (prior) return prior;
    }
    throw error;
  }
}

export async function listVybeProviderStock(input: VybeStockOwnerInput) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const profile = await resolveVybeStockProviderProfile(tx, input);
    return tx.vybeStockBalance.findMany({
      where: { location: { providerProfileId: profile.id } },
      include: {
        variant: {
          select: {
            id: true,
            sku: true,
            name: true,
            unitLabel: true,
            unitsPerSellable: true,
            status: true,
            offeringId: true
          }
        },
        location: {
          select: {
            id: true,
            code: true,
            name: true,
            city: true,
            state: true,
            country: true,
            status: true
          }
        }
      },
      orderBy: [{ locationId: "asc" }, { variantId: "asc" }]
    });
  });
}

async function getAuthorizedStockProviderProfile(
  tx: Prisma.TransactionClient,
  input: VybeStockOwnerInput
) {
  return resolveVybeStockProviderProfile(tx, input);
}

export async function listVybeProviderLocations(
  input: VybeStockOwnerInput & {
    status?: "ACTIVE" | "PAUSED";
    cursor?: string;
    limit: number;
  }
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const profile = await getAuthorizedStockProviderProfile(tx, input);
    const where = {
      providerProfileId: profile.id,
      ...(input.status ? { status: input.status } : {})
    };
    if (input.cursor) {
      const cursor = await tx.vybeFulfilmentLocation.findFirst({
        where: { id: input.cursor, ...where },
        select: { id: true }
      });
      if (!cursor) {
        fail("INVALID_CURSOR", "The location cursor is not valid", 400);
      }
    }
    const records = await tx.vybeFulfilmentLocation.findMany({
      where,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.limit + 1,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        code: true,
        name: true,
        addressLine: true,
        city: true,
        state: true,
        country: true,
        timezone: true,
        fulfilmentMode: true,
        status: true,
        lifecycleVersion: true,
        createdAt: true,
        updatedAt: true
      }
    });
    const hasMore = records.length > input.limit;
    const items = hasMore ? records.slice(0, input.limit) : records;
    return {
      items,
      nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
      hasMore
    };
  });
}

export async function listVybeProviderVariants(
  input: VybeStockOwnerInput & {
    status?: "ACTIVE" | "PAUSED" | "ARCHIVED";
    offeringId?: string;
    cursor?: string;
    limit: number;
  }
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const profile = await getAuthorizedStockProviderProfile(tx, input);
    const where = {
      offering: {
        providerProfileId: profile.id,
        ...(input.offeringId ? { id: input.offeringId } : {})
      },
      ...(input.status ? { status: input.status } : {})
    };
    if (input.cursor) {
      const cursor = await tx.vybeSellableVariant.findFirst({
        where: { id: input.cursor, ...where },
        select: { id: true }
      });
      if (!cursor) {
        fail("INVALID_CURSOR", "The variant cursor is not valid", 400);
      }
    }
    const records = await tx.vybeSellableVariant.findMany({
      where,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.limit + 1,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        offeringId: true,
        sku: true,
        name: true,
        unitLabel: true,
        unitsPerSellable: true,
        currentVersion: true,
        status: true,
        lifecycleVersion: true,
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
        versions: {
          orderBy: { version: "desc" },
          take: 1,
          select: {
            id: true,
            version: true,
            name: true,
            unitLabel: true,
            unitsPerSellable: true,
            amountMinor: true,
            currency: true,
            pricingUnit: true,
            createdAt: true
          }
        },
        stockBalances: {
          orderBy: { updatedAt: "desc" },
          select: {
            id: true,
            onHandQuantity: true,
            quarantinedQuantity: true,
            heldQuantity: true,
            committedQuantity: true,
            createdAt: true,
            updatedAt: true,
            location: {
              select: {
                id: true,
                code: true,
                name: true,
                status: true,
                city: true,
                state: true,
                country: true
              }
            }
          }
        }
      }
    });
    const hasMore = records.length > input.limit;
    const page = hasMore ? records.slice(0, input.limit) : records;
    const items = page.map((variant) => {
      const { versions, ...record } = variant;
      const currentPriceVersion = versions[0]
        ? {
            ...versions[0],
            amountMinor: versions[0].amountMinor.toString()
          }
        : null;
      return { ...record, currentPriceVersion };
    });
    return {
      items,
      nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
      hasMore
    };
  });
}

export async function listVybeStockMovements(
  input: VybeStockOwnerInput & {
    variantId?: string;
    locationId?: string;
    movementType?: StockMovementType;
    cursor?: string;
    limit: number;
  }
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const profile = await getAuthorizedStockProviderProfile(tx, input);
    const where = {
      variant: { offering: { providerProfileId: profile.id } },
      location: { providerProfileId: profile.id },
      ...(input.variantId ? { variantId: input.variantId } : {}),
      ...(input.locationId ? { locationId: input.locationId } : {}),
      ...(input.movementType ? { movementType: input.movementType } : {})
    };
    if (input.cursor) {
      const cursor = await tx.vybeStockMovement.findFirst({
        where: { id: input.cursor, ...where },
        select: { id: true }
      });
      if (!cursor) {
        fail("INVALID_CURSOR", "The stock movement cursor is not valid", 400);
      }
    }
    const records = await tx.vybeStockMovement.findMany({
      where,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.limit + 1,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        balanceId: true,
        variantId: true,
        locationId: true,
        actorUserId: true,
        movementType: true,
        quantity: true,
        reason: true,
        createdAt: true,
        variant: { select: { id: true, sku: true, name: true } },
        location: { select: { id: true, code: true, name: true } }
      }
    });
    const hasMore = records.length > input.limit;
    const page = hasMore ? records.slice(0, input.limit) : records;
    const evidence = page.length
      ? await tx.vybeInventoryEvidence.findMany({
          where: {
            ...(profile.organizationId
              ? { organizationId: profile.organizationId }
              : { providerProfileId: profile.id }),
            resourceType: "STOCK_MOVEMENT",
            resourceId: { in: page.map((item) => item.id) },
            evidencePurpose: "STOCK_MOVEMENT",
            status: "ACTIVE"
          },
          select: {
            id: true,
            resourceId: true,
            evidencePurpose: true,
            status: true,
            createdAt: true
          }
        })
      : [];
    const evidenceByMovement = new Map(
      evidence.map((item) => [item.resourceId, item])
    );
    const items = page.map((item) => ({
      ...item,
      evidence: evidenceByMovement.get(item.id)
        ? {
            id: evidenceByMovement.get(item.id)!.id,
            purpose: evidenceByMovement.get(item.id)!.evidencePurpose,
            status: evidenceByMovement.get(item.id)!.status,
            createdAt: evidenceByMovement.get(item.id)!.createdAt
          }
        : null
    }));
    return {
      items,
      nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
      hasMore
    };
  });
}

export async function setVybeFulfilmentLocationStatus(
  input: VybeStockOwnerInput & {
    locationId: string;
    status: "ACTIVE" | "PAUSED";
    expectedLifecycleVersion: number;
    reason: string;
  }
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const location = await tx.vybeFulfilmentLocation.findUnique({
      where: { id: input.locationId },
      select: { id: true, providerProfileId: true }
    });
    if (!location) {
      fail(
        "VYBE_STOCK_LOCATION_NOT_FOUND",
        "The fulfilment location was not found",
        404
      );
    }
    if ("organizationId" in input) {
      await assertOrganizationAuthority(tx, {
        organizationId: input.organizationId,
        userId: input.actorUserId,
        allowedRoles: ["OWNER", "ADMIN"]
      });
      const owner = await tx.vybeProviderProfile.findUnique({
        where: { id: location.providerProfileId },
        select: { organizationId: true }
      });
      if (owner?.organizationId !== input.organizationId) {
        fail(
          "VYBE_STOCK_LOCATION_NOT_FOUND",
          "The fulfilment location was not found",
          404
        );
      }
    }
    const profile = await resolveVybeStockProviderProfile(tx, input);
    if (profile.id !== location.providerProfileId) {
      fail(
        "VYBE_STOCK_LOCATION_NOT_FOUND",
        "The fulfilment location was not found",
        404
      );
    }

    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM vybe_fulfilment_locations WHERE id = ${input.locationId}::uuid FOR UPDATE`
    );
    const current = await tx.vybeFulfilmentLocation.findUniqueOrThrow({
      where: { id: input.locationId },
      select: {
        id: true,
        providerProfileId: true,
        status: true,
        lifecycleVersion: true,
        updatedAt: true
      }
    });
    if (current.providerProfileId !== profile.id) {
      fail(
        "VYBE_STOCK_LOCATION_NOT_FOUND",
        "The fulfilment location was not found",
        404
      );
    }
    if (current.status === input.status) {
      return {
        id: current.id,
        status: current.status,
        lifecycleVersion: current.lifecycleVersion,
        updatedAt: current.updatedAt
      };
    }
    if (current.lifecycleVersion !== input.expectedLifecycleVersion) {
      fail(
        "VYBE_STOCK_LIFECYCLE_CONFLICT",
        "The location changed; refresh and retry",
        409
      );
    }

    const updated = await tx.vybeFulfilmentLocation.update({
      where: { id: current.id },
      data: { status: input.status, lifecycleVersion: { increment: 1 } }
    });
    const action = input.status === "PAUSED" ? "paused" : "resumed";
    const actorUserId =
      "principal" in input ? input.principal.subjectId : input.actorUserId;
    await recordStockEvent(tx, {
      actorUserId,
      action: `vybe.stock.location_${action}`,
      resourceType: "vybe_fulfilment_location",
      resourceId: updated.id,
      aggregateType: "vybe_fulfilment_location",
      aggregateId: updated.id,
      eventType: `vybe.stock.location_${action}.v1`,
      key: `vybe.stock.location:${updated.id}:lifecycle:${updated.lifecycleVersion}`,
      payload: {
        providerProfileId: profile.id,
        locationId: updated.id,
        previousStatus: current.status,
        status: updated.status,
        lifecycleVersion: updated.lifecycleVersion,
        reason: normalized(input.reason)
      }
    });
    return {
      id: updated.id,
      status: updated.status,
      lifecycleVersion: updated.lifecycleVersion,
      updatedAt: updated.updatedAt
    };
  });
}

export async function setVybeSellableVariantStatus(
  input: VybeStockOwnerInput & {
    variantId: string;
    status: "ACTIVE" | "PAUSED";
    expectedLifecycleVersion: number;
    reason: string;
  }
) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const variant = await tx.vybeSellableVariant.findUnique({
      where: { id: input.variantId },
      select: {
        id: true,
        offering: { select: { providerProfileId: true } }
      }
    });
    if (!variant) {
      fail(
        "VYBE_STOCK_VARIANT_NOT_FOUND",
        "The sellable variant was not found",
        404
      );
    }
    if ("organizationId" in input) {
      await assertOrganizationAuthority(tx, {
        organizationId: input.organizationId,
        userId: input.actorUserId,
        allowedRoles: ["OWNER", "ADMIN"]
      });
      const owner = await tx.vybeProviderProfile.findUnique({
        where: { id: variant.offering.providerProfileId },
        select: { organizationId: true }
      });
      if (owner?.organizationId !== input.organizationId) {
        fail(
          "VYBE_STOCK_VARIANT_NOT_FOUND",
          "The sellable variant was not found",
          404
        );
      }
    }
    const profile = await resolveVybeStockProviderProfile(tx, input);
    if (variant.offering.providerProfileId !== profile.id) {
      fail(
        "VYBE_STOCK_VARIANT_NOT_FOUND",
        "The sellable variant was not found",
        404
      );
    }

    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM vybe_sellable_variants WHERE id = ${input.variantId}::uuid FOR UPDATE`
    );
    const current = await tx.vybeSellableVariant.findUniqueOrThrow({
      where: { id: input.variantId },
      include: {
        offering: { select: { id: true, providerProfileId: true } }
      }
    });
    if (current.offering.providerProfileId !== profile.id) {
      fail(
        "VYBE_STOCK_VARIANT_NOT_FOUND",
        "The sellable variant was not found",
        404
      );
    }
    if (current.status === "ARCHIVED") {
      fail(
        "VYBE_VARIANT_ARCHIVED",
        "Archived variants cannot be resumed or paused",
        409
      );
    }
    if (current.status === input.status) {
      return {
        id: current.id,
        status: current.status,
        lifecycleVersion: current.lifecycleVersion,
        updatedAt: current.updatedAt
      };
    }
    if (current.lifecycleVersion !== input.expectedLifecycleVersion) {
      fail(
        "VYBE_STOCK_LIFECYCLE_CONFLICT",
        "The variant changed; refresh and retry",
        409
      );
    }

    const updated = await tx.vybeSellableVariant.update({
      where: { id: current.id },
      data: { status: input.status, lifecycleVersion: { increment: 1 } }
    });
    const action = input.status === "PAUSED" ? "paused" : "resumed";
    const actorUserId =
      "principal" in input ? input.principal.subjectId : input.actorUserId;
    await recordStockEvent(tx, {
      actorUserId,
      action: `vybe.stock.variant_${action}`,
      resourceType: "vybe_sellable_variant",
      resourceId: updated.id,
      aggregateType: "vybe_sellable_variant",
      aggregateId: updated.id,
      eventType: `vybe.stock.variant_${action}.v1`,
      key: `vybe.stock.variant:${updated.id}:lifecycle:${updated.lifecycleVersion}`,
      payload: {
        providerProfileId: profile.id,
        variantId: updated.id,
        offeringId: updated.offeringId,
        previousStatus: current.status,
        status: updated.status,
        lifecycleVersion: updated.lifecycleVersion,
        reason: normalized(input.reason)
      }
    });
    return {
      id: updated.id,
      status: updated.status,
      lifecycleVersion: updated.lifecycleVersion,
      updatedAt: updated.updatedAt
    };
  });
}
