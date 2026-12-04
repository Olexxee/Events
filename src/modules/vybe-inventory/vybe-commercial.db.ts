import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";
import { enqueueOutboxMessage } from "../../shared/outbox/outbox.repository.js";
import { assertOrganizationAuthority } from "../organizations/organizations.contracts.js";
import { assertOfferingCanTrade } from "./vybe-inventory.db.js";

const QUOTE_TTL_SECONDS = 300;
const MAX_LINE_AMOUNT_MINOR = 999999999999999999n;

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

function assertLocationMatchesOffering(
  offering: Awaited<ReturnType<typeof assertOfferingCanTrade>>,
  location: {
    city: string;
    state: string;
    country: string;
  }
) {
  const published = offering.versions.find(
    (version) => version.version === offering.currentPublishedVersion
  );
  const content = published?.content as Record<string, unknown> | undefined;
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
}

function getOfferingCommercialSnapshot(
  offering: Awaited<ReturnType<typeof assertOfferingCanTrade>>
) {
  const published = offering.versions.find(
    (version) => version.version === offering.currentPublishedVersion
  );
  const content = published?.content as Record<string, unknown> | undefined;
  return {
    title: String(content?.title ?? ""),
    description: String(content?.description ?? ""),
    inclusions: Array.isArray(content?.inclusions) ? content.inclusions : [],
    exclusions: Array.isArray(content?.exclusions) ? content.exclusions : [],
    fulfilmentTerms: String(content?.fulfilmentTerms ?? ""),
    cancellationTerms: String(content?.cancellationTerms ?? ""),
    cancellationPolicy: content?.cancellationPolicy ?? null
  };
}

async function recordCommercialEvent(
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

function serializeQuote<
  T extends {
    unitAmountMinor: bigint;
    lineAmountMinor: bigint;
  }
>(quote: T) {
  return {
    ...quote,
    unitAmountMinor: quote.unitAmountMinor.toString(),
    lineAmountMinor: quote.lineAmountMinor.toString()
  };
}

export async function createVybeSellableVariantVersion(input: {
  organizationId: string;
  actorUserId: string;
  variantId: string;
  name: string;
  unitLabel: string;
  unitsPerSellable: number;
  amountMinor: string;
  currency: "NGN";
  idempotencyKey: string;
}) {
  const prisma = getPrismaClient();
  const requestHash = createHash("sha256")
    .update(
      JSON.stringify({
        actorUserId: input.actorUserId,
        variantId: input.variantId,
        name: normalized(input.name),
        unitLabel: normalized(input.unitLabel),
        unitsPerSellable: input.unitsPerSellable,
        amountMinor: input.amountMinor,
        currency: input.currency
      })
    )
    .digest("hex");
  return prisma.$transaction(async (tx) => {
    const variant = await tx.vybeSellableVariant.findUnique({
      where: { id: input.variantId },
      include: { offering: { include: { providerProfile: true } } }
    });
    if (!variant) {
      fail(
        "VYBE_STOCK_VARIANT_NOT_FOUND",
        "The sellable variant was not found",
        404
      );
    }

    await assertOrganizationAuthority(tx, {
      organizationId: input.organizationId,
      userId: input.actorUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });
    const offering = await assertOfferingCanTrade(tx, variant.offeringId);
    assertNonAgeRestrictedDrinks(offering);
    if (
      variant.offering.providerProfile.organizationId !== input.organizationId
    ) {
      fail(
        "VYBE_INVENTORY_FORBIDDEN",
        "Only the offering's provider organization may version its variants",
        403
      );
    }
    if (variant.status !== "ACTIVE") {
      fail(
        "VYBE_STOCK_VARIANT_UNAVAILABLE",
        "Only active sellable variants can receive a new commercial version"
      );
    }

    const prior = await tx.vybeSellableVariantVersion.findUnique({
      where: {
        variantId_idempotencyKey: {
          variantId: variant.id,
          idempotencyKey: input.idempotencyKey
        }
      }
    });
    if (prior) {
      if (prior.requestHash !== requestHash) {
        fail(
          "IDEMPOTENCY_KEY_REUSED",
          "This idempotency key was already used for a different variant version"
        );
      }
      return { ...prior, amountMinor: prior.amountMinor.toString() };
    }

    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id
        FROM vybe_sellable_variants
        WHERE id = ${variant.id}::uuid
        FOR UPDATE`
    );
    const retry = await tx.vybeSellableVariantVersion.findUnique({
      where: {
        variantId_idempotencyKey: {
          variantId: variant.id,
          idempotencyKey: input.idempotencyKey
        }
      }
    });
    if (retry) {
      if (retry.requestHash !== requestHash) {
        fail(
          "IDEMPOTENCY_KEY_REUSED",
          "This idempotency key was already used for a different variant version"
        );
      }
      return { ...retry, amountMinor: retry.amountMinor.toString() };
    }

    const lockedVariant = await tx.vybeSellableVariant.findUniqueOrThrow({
      where: { id: variant.id }
    });
    const versionNumber = lockedVariant.currentVersion + 1;
    const version = await tx.vybeSellableVariantVersion.create({
      data: {
        variantId: variant.id,
        version: versionNumber,
        name: normalized(input.name),
        unitLabel: normalized(input.unitLabel),
        unitsPerSellable: input.unitsPerSellable,
        amountMinor: BigInt(input.amountMinor),
        currency: input.currency,
        pricingUnit: "PER_ITEM",
        idempotencyKey: input.idempotencyKey,
        requestHash,
        createdByUserId: input.actorUserId
      }
    });
    await tx.vybeSellableVariant.update({
      where: { id: variant.id },
      data: {
        name: version.name,
        unitLabel: version.unitLabel,
        unitsPerSellable: version.unitsPerSellable,
        currentVersion: version.version
      }
    });

    await recordCommercialEvent(tx, {
      actorUserId: input.actorUserId,
      action: "vybe.stock.variant_version_created",
      resourceType: "vybe_sellable_variant_version",
      resourceId: version.id,
      aggregateType: "vybe_sellable_variant",
      aggregateId: variant.id,
      eventType: "vybe.stock.variant_version_created.v1",
      key: `vybe.stock.variant:${variant.id}:version:${version.version}`,
      payload: {
        variantId: variant.id,
        offeringId: variant.offeringId,
        version: version.version,
        amountMinor: version.amountMinor.toString(),
        currency: version.currency
      }
    });

    return {
      ...version,
      amountMinor: version.amountMinor.toString()
    };
  });
}

export async function createVybeStockQuote(input: {
  customerUserId: string;
  variantId: string;
  locationId: string;
  quantity: number;
  idempotencyKey: string;
}) {
  const prisma = getPrismaClient();
  const requestHash = createHash("sha256")
    .update(
      JSON.stringify({
        variantId: input.variantId,
        locationId: input.locationId,
        quantity: input.quantity
      })
    )
    .digest("hex");

  try {
    return await prisma.$transaction(async (tx) => {
      const prior = await tx.vybeStockQuote.findUnique({
        where: {
          customerUserId_idempotencyKey: {
            customerUserId: input.customerUserId,
            idempotencyKey: input.idempotencyKey
          }
        }
      });
      if (prior) {
        if (prior.requestHash !== requestHash) {
          fail(
            "IDEMPOTENCY_KEY_REUSED",
            "This idempotency key was already used for a different quote"
          );
        }
        return serializeQuote(prior);
      }

      const variant = await tx.vybeSellableVariant.findUnique({
        where: { id: input.variantId },
        include: { offering: { include: { providerProfile: true } } }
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
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id FROM vybe_sellable_variants WHERE id = ${variant.id}::uuid FOR SHARE`
      );
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id FROM vybe_fulfilment_locations WHERE id = ${location.id}::uuid FOR SHARE`
      );
      const lockedVariant = await tx.vybeSellableVariant.findUniqueOrThrow({
        where: { id: variant.id },
        include: { offering: { include: { providerProfile: true } } }
      });
      const lockedLocation = await tx.vybeFulfilmentLocation.findUniqueOrThrow({
        where: { id: location.id }
      });
      if (
        lockedVariant.status !== "ACTIVE" ||
        lockedLocation.status !== "ACTIVE" ||
        lockedVariant.offering.providerProfileId !==
          lockedLocation.providerProfileId
      ) {
        fail(
          "VYBE_STOCK_RESOURCE_UNAVAILABLE",
          "The active variant and fulfilment location must belong to the same provider"
        );
      }

      const offering = await assertOfferingCanTrade(
        tx,
        lockedVariant.offeringId
      );
      assertNonAgeRestrictedDrinks(offering);
      assertLocationMatchesOffering(offering, lockedLocation);

      const version = await tx.vybeSellableVariantVersion.findUnique({
        where: {
          variantId_version: {
            variantId: lockedVariant.id,
            version: lockedVariant.currentVersion
          }
        }
      });
      if (!version) {
        fail(
          "VYBE_VARIANT_PRICE_VERSION_REQUIRED",
          "The sellable variant has no current commercial version",
          409
        );
      }

      const balance = await tx.vybeStockBalance.findUnique({
        where: {
          variantId_locationId: {
            variantId: lockedVariant.id,
            locationId: lockedLocation.id
          }
        }
      });
      const availableQuantity = balance
        ? balance.onHandQuantity -
          balance.quarantinedQuantity -
          balance.heldQuantity -
          balance.committedQuantity
        : 0;
      if (availableQuantity < input.quantity) {
        fail(
          "VYBE_STOCK_INSUFFICIENT_AVAILABLE",
          "There is not enough available stock at the selected fulfilment location"
        );
      }

      const unitAmountMinor = version.amountMinor;
      const lineAmountMinor = unitAmountMinor * BigInt(input.quantity);
      if (lineAmountMinor > MAX_LINE_AMOUNT_MINOR) {
        fail(
          "VYBE_QUOTE_AMOUNT_OUT_OF_RANGE",
          "The calculated quote exceeds the supported NGN amount range",
          422
        );
      }

      const quoteReference = `VYQ-${randomUUID()
        .replace(/-/g, "")
        .slice(0, 24)
        .toUpperCase()}`;
      const expiresAt = new Date(Date.now() + QUOTE_TTL_SECONDS * 1000);
      const snapshot = {
        quoteReference,
        offeringSnapshot: getOfferingCommercialSnapshot(offering),
        customerUserId: input.customerUserId,
        offeringId: offering.id,
        offeringVersion: offering.currentPublishedVersion,
        variantId: lockedVariant.id,
        variantVersion: version.version,
        sku: lockedVariant.sku,
        name: version.name,
        unitLabel: version.unitLabel,
        unitsPerSellable: version.unitsPerSellable,
        locationId: lockedLocation.id,
        locationName: lockedLocation.name,
        fulfilmentMode: lockedLocation.fulfilmentMode,
        quantity: input.quantity,
        unitAmountMinor: unitAmountMinor.toString(),
        lineAmountMinor: lineAmountMinor.toString(),
        currency: version.currency,
        pricingUnit: version.pricingUnit,
        expiresAt: expiresAt.toISOString()
      };

      const quote = await tx.vybeStockQuote.create({
        data: {
          quoteReference,
          customerUserId: input.customerUserId,
          offeringId: offering.id,
          offeringVersion: offering.currentPublishedVersion!,
          variantId: lockedVariant.id,
          variantVersion: version.version,
          locationId: lockedLocation.id,
          quantity: input.quantity,
          unitAmountMinor,
          lineAmountMinor,
          currency: version.currency,
          pricingUnit: version.pricingUnit,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          snapshot,
          expiresAt
        }
      });

      await recordCommercialEvent(tx, {
        actorUserId: input.customerUserId,
        action: "vybe.stock.quote_issued",
        resourceType: "vybe_stock_quote",
        resourceId: quote.id,
        aggregateType: "vybe_stock_quote",
        aggregateId: quote.id,
        eventType: "vybe.stock.quote_issued.v1",
        key: `vybe.stock.quote:${quote.id}:issued`,
        payload: {
          quoteReference: quote.quoteReference,
          variantId: lockedVariant.id,
          variantVersion: version.version,
          locationId: lockedLocation.id,
          quantity: input.quantity,
          lineAmountMinor: lineAmountMinor.toString(),
          currency: version.currency,
          expiresAt: expiresAt.toISOString()
        }
      });

      return serializeQuote(quote);
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const prior = await prisma.vybeStockQuote.findUnique({
        where: {
          customerUserId_idempotencyKey: {
            customerUserId: input.customerUserId,
            idempotencyKey: input.idempotencyKey
          }
        }
      });
      if (prior) {
        if (prior.requestHash !== requestHash) {
          fail(
            "IDEMPOTENCY_KEY_REUSED",
            "This idempotency key was already used for a different quote"
          );
        }
        return serializeQuote(prior);
      }
    }
    throw error;
  }
}
