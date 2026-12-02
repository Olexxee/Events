import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";
import { enqueueOutboxMessage } from "../../shared/outbox/outbox.repository.js";
import { assertOfferingCanTrade } from "./vybe-inventory.db.js";

const DEFAULT_HOLD_DURATION_SECONDS = 600;
const EXPIRY_BATCH_SIZE = 100;

function fail(code: string, message: string, status = 409): never {
  throw new AppError(code, message, status);
}

function requestHash(customerUserId: string, quoteReference: string) {
  return createHash("sha256")
    .update(JSON.stringify({ customerUserId, quoteReference }))
    .digest("hex");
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
      "Age-restricted drinks cannot use this stock reservation workflow",
      422
    );
  }
}

function assertQuoteLocationMatchesOffering(
  offering: Awaited<ReturnType<typeof assertOfferingCanTrade>>,
  location: { city: string; state: string; country: string }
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
      "The reservation location no longer matches the published offering",
      422
    );
  }
}

async function recordReservationEvent(
  tx: Prisma.TransactionClient,
  input: {
    actorUserId: string | null;
    actorType: "user" | "system";
    action: string;
    reservationId: string;
    balanceId: string;
    eventType: string;
    key: string;
    payload: Prisma.InputJsonObject;
  }
) {
  await tx.auditLog.create({
    data: {
      actorId: input.actorUserId,
      actorType: input.actorType,
      action: input.action,
      resourceType: "vybe_stock_reservation",
      resourceId: input.reservationId,
      metadata: input.payload
    }
  });
  await enqueueOutboxMessage(tx, {
    aggregateType: "vybe_stock_balance",
    aggregateId: input.balanceId,
    eventType: input.eventType,
    deduplicationKey: input.key,
    payload: input.payload
  });
}

async function readReservationResult(
  tx: Prisma.TransactionClient,
  reservation: { id: string; balanceId: string }
) {
  const [current, balance] = await Promise.all([
    tx.vybeStockReservation.findUniqueOrThrow({
      where: { id: reservation.id }
    }),
    tx.vybeStockBalance.findUniqueOrThrow({
      where: { id: reservation.balanceId }
    })
  ]);
  return { reservation: current, balance };
}

export async function createVybeStockReservation(input: {
  customerUserId: string;
  quoteReference: string;
  idempotencyKey: string;
}) {
  const prisma = getPrismaClient();
  const hash = requestHash(input.customerUserId, input.quoteReference);

  try {
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: input.customerUserId },
        select: { status: true }
      });
      if (!user || user.status !== "ACTIVE") {
        fail("ACCOUNT_INACTIVE", "An active account is required", 403);
      }

      const prior = await tx.vybeStockReservation.findUnique({
        where: {
          customerUserId_idempotencyKey: {
            customerUserId: input.customerUserId,
            idempotencyKey: input.idempotencyKey
          }
        }
      });
      if (prior) {
        if (prior.requestHash !== hash) {
          fail(
            "IDEMPOTENCY_KEY_REUSED",
            "This idempotency key was already used for a different stock reservation"
          );
        }
        if (prior.status !== "ACTIVE_HOLD" || prior.expiresAt <= new Date()) {
          fail(
            "VYBE_RESERVATION_NO_LONGER_ACTIVE",
            "This idempotent stock reservation is no longer active"
          );
        }
        return readReservationResult(tx, prior);
      }

      const quote = await tx.vybeStockQuote.findUnique({
        where: { quoteReference: input.quoteReference }
      });
      if (!quote || quote.customerUserId !== input.customerUserId) {
        fail(
          "VYBE_QUOTE_NOT_FOUND",
          "A quote for this account was not found",
          404
        );
      }
      const now = new Date();
      if (quote.expiresAt <= now) {
        fail(
          "VYBE_QUOTE_EXPIRED",
          "The quote has expired; request a new quote"
        );
      }

      const variant = await tx.vybeSellableVariant.findUnique({
        where: { id: quote.variantId },
        include: { offering: { include: { providerProfile: true } } }
      });
      const location = await tx.vybeFulfilmentLocation.findUnique({
        where: { id: quote.locationId }
      });
      if (!variant || !location) {
        fail(
          "VYBE_STOCK_RESOURCE_NOT_FOUND",
          "The quoted variant or fulfilment location was not found",
          404
        );
      }
      if (
        variant.status !== "ACTIVE" ||
        location.status !== "ACTIVE" ||
        variant.offering.providerProfileId !== location.providerProfileId
      ) {
        fail(
          "VYBE_STOCK_RESOURCE_UNAVAILABLE",
          "The quoted variant and fulfilment location are no longer available"
        );
      }

      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id
          FROM vybe_sellable_variants
          WHERE id = ${variant.id}::uuid
          FOR SHARE`
      );
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id
          FROM vybe_offerings
          WHERE id = ${variant.offeringId}::uuid
          FOR SHARE`
      );
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id
          FROM vybe_fulfilment_locations
          WHERE id = ${location.id}::uuid
          FOR SHARE`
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
          "The quoted variant or fulfilment location is no longer active"
        );
      }

      const offering = await assertOfferingCanTrade(
        tx,
        lockedVariant.offeringId
      );
      assertNonAgeRestrictedDrinks(offering);
      assertQuoteLocationMatchesOffering(offering, lockedLocation);
      if (
        offering.currentPublishedVersion !== quote.offeringVersion ||
        lockedVariant.currentVersion !== quote.variantVersion
      ) {
        fail(
          "VYBE_QUOTE_STALE",
          "The offering or variant price changed; request a new quote"
        );
      }

      const variantVersion = await tx.vybeSellableVariantVersion.findUnique({
        where: {
          variantId_version: {
            variantId: lockedVariant.id,
            version: quote.variantVersion
          }
        }
      });
      if (!variantVersion) {
        fail(
          "VYBE_VARIANT_PRICE_VERSION_REQUIRED",
          "The quoted variant price version is no longer available"
        );
      }
      if (
        variantVersion.amountMinor !== quote.unitAmountMinor ||
        variantVersion.currency !== quote.currency ||
        variantVersion.pricingUnit !== quote.pricingUnit
      ) {
        fail(
          "VYBE_QUOTE_PRICE_MISMATCH",
          "The quote does not match the immutable variant price version"
        );
      }

      const balance = await tx.vybeStockBalance.findUnique({
        where: {
          variantId_locationId: {
            variantId: quote.variantId,
            locationId: quote.locationId
          }
        }
      });
      if (!balance) {
        fail(
          "VYBE_STOCK_INSUFFICIENT_AVAILABLE",
          "There is no stock at the selected fulfilment location"
        );
      }

      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id
          FROM vybe_stock_balances
          WHERE id = ${balance.id}::uuid
          FOR UPDATE`
      );

      const retry = await tx.vybeStockReservation.findUnique({
        where: {
          customerUserId_idempotencyKey: {
            customerUserId: input.customerUserId,
            idempotencyKey: input.idempotencyKey
          }
        }
      });
      if (retry) {
        if (retry.requestHash !== hash) {
          fail(
            "IDEMPOTENCY_KEY_REUSED",
            "This idempotency key was already used for a different stock reservation"
          );
        }
        if (retry.status !== "ACTIVE_HOLD" || retry.expiresAt <= new Date()) {
          fail(
            "VYBE_RESERVATION_NO_LONGER_ACTIVE",
            "This idempotent stock reservation is no longer active"
          );
        }
        return readReservationResult(tx, retry);
      }

      const quoteReservation = await tx.vybeStockReservation.findUnique({
        where: { quoteId: quote.id }
      });
      if (quoteReservation) {
        fail(
          "VYBE_QUOTE_ALREADY_RESERVED",
          "This quote has already been used to create a stock reservation"
        );
      }

      const lockedQuote = await tx.vybeStockQuote.findUniqueOrThrow({
        where: { id: quote.id }
      });
      if (lockedQuote.expiresAt <= new Date()) {
        fail(
          "VYBE_QUOTE_EXPIRED",
          "The quote has expired; request a new quote"
        );
      }

      const currentBalance = await tx.vybeStockBalance.findUniqueOrThrow({
        where: { id: balance.id }
      });
      const availableQuantity =
        currentBalance.onHandQuantity -
        currentBalance.quarantinedQuantity -
        currentBalance.heldQuantity -
        currentBalance.committedQuantity;
      if (availableQuantity < quote.quantity) {
        fail(
          "VYBE_STOCK_INSUFFICIENT_AVAILABLE",
          "The requested quantity is no longer available"
        );
      }

      const policy = await tx.vybeInventoryPolicy.findUnique({
        where: { category: offering.category }
      });
      const holdDurationSeconds =
        policy?.holdDurationSeconds ?? DEFAULT_HOLD_DURATION_SECONDS;
      const expiresAt = new Date(now.getTime() + holdDurationSeconds * 1000);

      const updatedBalance = await tx.vybeStockBalance.update({
        where: { id: currentBalance.id },
        data: { heldQuantity: { increment: quote.quantity } }
      });
      const reservation = await tx.vybeStockReservation.create({
        data: {
          quoteId: quote.id,
          customerUserId: input.customerUserId,
          balanceId: currentBalance.id,
          variantId: quote.variantId,
          locationId: quote.locationId,
          quantity: quote.quantity,
          idempotencyKey: input.idempotencyKey,
          requestHash: hash,
          expiresAt
        }
      });

      await recordReservationEvent(tx, {
        actorUserId: input.customerUserId,
        actorType: "user",
        action: "vybe.stock.reservation_created",
        reservationId: reservation.id,
        balanceId: currentBalance.id,
        eventType: "vybe.stock.reservation_created.v1",
        key: `vybe.stock.reservation:${reservation.id}:created`,
        payload: {
          reservationId: reservation.id,
          quoteReference: quote.quoteReference,
          variantId: quote.variantId,
          locationId: quote.locationId,
          quantity: quote.quantity,
          expiresAt: expiresAt.toISOString(),
          heldQuantity: updatedBalance.heldQuantity
        }
      });

      return { reservation, balance: updatedBalance };
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const prior = await prisma.vybeStockReservation.findUnique({
        where: {
          customerUserId_idempotencyKey: {
            customerUserId: input.customerUserId,
            idempotencyKey: input.idempotencyKey
          }
        }
      });
      if (prior && prior.requestHash === hash) {
        if (prior.status !== "ACTIVE_HOLD" || prior.expiresAt <= new Date()) {
          fail(
            "VYBE_RESERVATION_NO_LONGER_ACTIVE",
            "This idempotent stock reservation is no longer active"
          );
        }
        const balance = await prisma.vybeStockBalance.findUniqueOrThrow({
          where: { id: prior.balanceId }
        });
        return { reservation: prior, balance };
      }
      if (prior) {
        fail(
          "IDEMPOTENCY_KEY_REUSED",
          "This idempotency key was already used for a different stock reservation"
        );
      }
      throw new AppError(
        "VYBE_QUOTE_ALREADY_RESERVED",
        "This quote has already been used to create a stock reservation",
        409
      );
    }
    throw error;
  }
}

export async function releaseVybeStockReservation(input: {
  reservationId: string;
  customerUserId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const reservation = await tx.vybeStockReservation.findUnique({
      where: { id: input.reservationId }
    });
    if (!reservation) {
      fail(
        "VYBE_RESERVATION_NOT_FOUND",
        "The stock reservation was not found",
        404
      );
    }
    if (reservation.customerUserId !== input.customerUserId) {
      fail(
        "VYBE_RESERVATION_FORBIDDEN",
        "Only the reservation owner may release it",
        403
      );
    }

    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id
        FROM vybe_stock_balances
        WHERE id = ${reservation.balanceId}::uuid
        FOR UPDATE`
    );
    const current = await tx.vybeStockReservation.findUniqueOrThrow({
      where: { id: reservation.id }
    });
    if (current.status !== "ACTIVE_HOLD") {
      return readReservationResult(tx, current);
    }

    const status = current.expiresAt <= new Date() ? "EXPIRED" : "RELEASED";
    const balance = await tx.vybeStockBalance.findUniqueOrThrow({
      where: { id: current.balanceId }
    });
    if (balance.heldQuantity < current.quantity) {
      fail(
        "VYBE_STOCK_RESERVATION_INVARIANT_BROKEN",
        "The stock balance does not contain the reservation quantity",
        500
      );
    }
    const updatedBalance = await tx.vybeStockBalance.update({
      where: { id: balance.id },
      data: { heldQuantity: { decrement: current.quantity } }
    });
    const updated = await tx.vybeStockReservation.update({
      where: { id: current.id },
      data: { status }
    });

    await recordReservationEvent(tx, {
      actorUserId: input.customerUserId,
      actorType: "user",
      action:
        status === "EXPIRED"
          ? "vybe.stock.reservation_expired"
          : "vybe.stock.reservation_released",
      reservationId: updated.id,
      balanceId: updated.balanceId,
      eventType:
        status === "EXPIRED"
          ? "vybe.stock.reservation_expired.v1"
          : "vybe.stock.reservation_released.v1",
      key: `vybe.stock.reservation:${updated.id}:${status.toLowerCase()}`,
      payload: {
        reservationId: updated.id,
        quantity: updated.quantity,
        status,
        heldQuantity: updatedBalance.heldQuantity
      }
    });

    return { reservation: updated, balance: updatedBalance };
  });
}

export async function expireVybeStockReservations(
  batchSize = EXPIRY_BATCH_SIZE
) {
  const prisma = getPrismaClient();
  const candidates = await prisma.vybeStockReservation.findMany({
    where: {
      status: "ACTIVE_HOLD",
      expiresAt: { lte: new Date() }
    },
    select: { id: true, balanceId: true },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
    take: Math.min(Math.max(batchSize, 1), 500)
  });

  let expired = 0;
  for (const candidate of candidates) {
    const didExpire = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id
          FROM vybe_stock_balances
          WHERE id = ${candidate.balanceId}::uuid
          FOR UPDATE`
      );
      const current = await tx.vybeStockReservation.findUnique({
        where: { id: candidate.id }
      });
      if (
        !current ||
        current.status !== "ACTIVE_HOLD" ||
        current.expiresAt > new Date()
      ) {
        return false;
      }

      const balance = await tx.vybeStockBalance.findUniqueOrThrow({
        where: { id: current.balanceId }
      });
      if (balance.heldQuantity < current.quantity) {
        fail(
          "VYBE_STOCK_RESERVATION_INVARIANT_BROKEN",
          "The stock balance does not contain the expired reservation quantity",
          500
        );
      }
      const updatedBalance = await tx.vybeStockBalance.update({
        where: { id: balance.id },
        data: { heldQuantity: { decrement: current.quantity } }
      });
      const updated = await tx.vybeStockReservation.update({
        where: { id: current.id },
        data: { status: "EXPIRED" }
      });

      await recordReservationEvent(tx, {
        actorUserId: null,
        actorType: "system",
        action: "vybe.stock.reservation_expired",
        reservationId: updated.id,
        balanceId: updated.balanceId,
        eventType: "vybe.stock.reservation_expired.v1",
        key: `vybe.stock.reservation:${updated.id}:expired`,
        payload: {
          reservationId: updated.id,
          quantity: updated.quantity,
          status: "EXPIRED",
          heldQuantity: updatedBalance.heldQuantity
        }
      });
      return true;
    });
    if (didExpire) expired += 1;
  }
  return { examined: candidates.length, expired };
}
