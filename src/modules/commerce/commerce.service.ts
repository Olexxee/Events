import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import * as ticketing from "../ticketing/ticketing.service.js";
import * as repository from "./commerce.repository.js";
import type { CreateOrderRequest } from "./commerce.validators.js";

function requestDigest(input: CreateOrderRequest) {
  const items = [...input.items].sort((left, right) => {
    const leftKey =
      left.domain === "TICKETING"
        ? `TICKETING:${left.eventId}:${left.ticketTypeId}`
        : `VYBE:${left.sourceType}:${left.sourceReference}`;
    const rightKey =
      right.domain === "TICKETING"
        ? `TICKETING:${right.eventId}:${right.ticketTypeId}`
        : `VYBE:${right.sourceType}:${right.sourceReference}`;
    return leftKey.localeCompare(rightKey);
  });
  return createHash("sha256")
    .update(JSON.stringify({ items }))
    .digest("hex");
}

function assertIdempotencyReplay(
  existing: NonNullable<
    Awaited<ReturnType<typeof repository.findByIdempotencyKey>>
  >,
  requestHash: string
) {
  if (existing.requestHash !== requestHash) {
    throw new AppError(
      "IDEMPOTENCY_KEY_REUSED",
      "This idempotency key was already used for a different order request",
      409
    );
  }
  return existing;
}

function serializeOrder(order: {
  id: string;
  publicReference: string;
  status: string;
  currency: string;
  subtotalMinor: bigint | null;
  totalMinor: bigint | null;
  createdAt: Date;
  updatedAt: Date;
  items: {
    id: string;
    lineNumber: number;
    domain: string;
    sellableType: string;
    sourceReference: string;
    titleSnapshot: string;
    itemSnapshot: unknown;
    quantity: number;
    pricingUnit: string;
    unitAmountMinor: bigint | null;
    lineAmountMinor: bigint | null;
    currency: string;
    status: string;
  }[];
  reservationGroups?: {
    id: string;
    domain: string;
    sourceType: string;
    status: string;
    expiresAt: Date | null;
  }[];
  transitions?: {
    fromStatus: string | null;
    toStatus: string;
    reasonCode: string;
    occurredAt: Date;
  }[];
}) {
  return {
    id: order.id,
    reference: order.publicReference,
    status: order.status,
    currency: order.currency,
    pricing: {
      status: order.totalMinor === null ? "PENDING_RESERVATION" : "LOCKED",
      subtotalMinor: order.subtotalMinor?.toString() ?? null,
      totalMinor: order.totalMinor?.toString() ?? null
    },
    items: order.items.map((item) => {
      const snapshot = item.itemSnapshot as Record<string, unknown>;
      const previewSnapshot = snapshot.cataloguePreview as
        | Record<string, unknown>
        | undefined;
      const preview = previewSnapshot
        ? {
            unitAmountMinor: String(previewSnapshot.unitAmountMinor),
            currency: String(previewSnapshot.currency),
            sourceVersion: Number(previewSnapshot.sourceVersion)
          }
        : null;
      return {
        id: item.id,
        lineNumber: item.lineNumber,
        domain: item.domain,
        sellableType: item.sellableType,
        sourceReference: item.sourceReference,
        eventId: typeof snapshot.eventId === "string" ? snapshot.eventId : null,
        title: item.titleSnapshot,
        description:
          typeof snapshot.description === "string"
            ? snapshot.description
            : null,
        quantity: item.quantity,
        pricingUnit: item.pricingUnit,
        cataloguePreview: preview,
        unitAmountMinor: item.unitAmountMinor?.toString() ?? null,
        lineAmountMinor: item.lineAmountMinor?.toString() ?? null,
        currency: item.currency,
        status: item.status
      };
    }),
    ...(order.reservationGroups
      ? {
          reservationGroups: order.reservationGroups.map((group) => ({
            id: group.id,
            domain: group.domain,
            sourceType: group.sourceType,
            status: group.status,
            expiresAt: group.expiresAt?.toISOString() ?? null
          }))
        }
      : {}),
    ...(order.transitions
      ? {
          history: order.transitions.map((transition) => ({
            fromStatus: transition.fromStatus,
            toStatus: transition.toStatus,
            reasonCode: transition.reasonCode,
            occurredAt: transition.occurredAt.toISOString()
          }))
        }
      : {}),
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString()
  };
}

export async function createOrder(input: {
  customerUserId: string;
  idempotencyKey: string;
  requestId: string | null;
  body: CreateOrderRequest;
}) {
  const requestHash = requestDigest(input.body);
  const existing = await repository.findByIdempotencyKey(
    input.customerUserId,
    input.idempotencyKey
  );
  if (existing) {
    return {
      order: serializeOrder(assertIdempotencyReplay(existing, requestHash)),
      replayed: true
    };
  }

  if (input.body.items.some((item) => item.domain === "VYBE")) {
    throw new AppError(
      "COMMERCE_DOMAIN_NOT_AVAILABLE",
      "Vybe checkout is not available in this Commerce release",
      422
    );
  }

  const eventIds = [
    ...new Set(
      input.body.items.map((item) =>
        item.domain === "TICKETING" ? item.eventId : ""
      )
    )
  ];
  const catalogues = await Promise.all(
    eventIds.map(async (eventId) => ({
      eventId,
      ticketTypes: await ticketing.listTicketTypes(
        eventId,
        input.customerUserId
      )
    }))
  );
  const ticketTypesByEvent = new Map(
    catalogues.map((catalogue) => [
      catalogue.eventId,
      new Map(
        catalogue.ticketTypes.map((ticketType) => [ticketType.id, ticketType])
      )
    ])
  );

  const resolvedItems = input.body.items.map((item) => {
    if (item.domain !== "TICKETING") {
      throw new AppError(
        "COMMERCE_DOMAIN_NOT_AVAILABLE",
        "This sellable domain is not available",
        422
      );
    }
    const ticketType = ticketTypesByEvent
      .get(item.eventId)
      ?.get(item.ticketTypeId);
    if (!ticketType) {
      throw new AppError(
        "TICKET_TYPE_NOT_FOUND",
        "The selected ticket type is unavailable",
        404
      );
    }
    if (
      item.quantity < ticketType.minPerOrder ||
      item.quantity > ticketType.maxPerOrder
    ) {
      throw new AppError(
        "TICKET_QUANTITY_INVALID",
        "The selected quantity is outside the ticket type order limits",
        422
      );
    }
    if (item.quantity > ticketType.availableQuantity) {
      throw new AppError(
        "TICKET_QUANTITY_UNAVAILABLE",
        "There is not enough ticket inventory for the selected quantity",
        409
      );
    }
    if (ticketType.currentVersion.currency !== "NGN") {
      throw new AppError(
        "COMMERCE_CURRENCY_NOT_SUPPORTED",
        "Only NGN ticket prices are supported in this Commerce release",
        422
      );
    }
    return {
      eventId: item.eventId,
      ticketTypeId: item.ticketTypeId,
      quantity: item.quantity,
      title: ticketType.currentVersion.name,
      description: ticketType.currentVersion.description,
      admissionClass: ticketType.currentVersion.admissionClass,
      sourceVersion: ticketType.currentVersion.version,
      unitAmountMinor: ticketType.currentVersion.unitPriceMinor,
      currency: ticketType.currentVersion.currency as "NGN",
      benefits: ticketType.currentVersion.benefits,
      transferable: ticketType.currentVersion.transferable
    };
  });

  try {
    const order = await repository.createOrder({
      customerUserId: input.customerUserId,
      idempotencyKey: input.idempotencyKey,
      requestHash,
      requestId: input.requestId,
      items: resolvedItems
    });
    return { order: serializeOrder(order), replayed: false };
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const raced = await repository.findByIdempotencyKey(
        input.customerUserId,
        input.idempotencyKey
      );
      if (raced) {
        return {
          order: serializeOrder(assertIdempotencyReplay(raced, requestHash)),
          replayed: true
        };
      }
    }
    throw error;
  }
}

export async function listOrders(input: {
  customerUserId: string;
  limit: number;
  cursor?: string;
}) {
  const result = await repository.listCustomerOrders(input);
  return {
    orders: result.orders.map((order) => serializeOrder(order)),
    page: result.page
  };
}

export async function getOrder(orderId: string, customerUserId: string) {
  return {
    order: serializeOrder(
      await repository.getCustomerOrder(orderId, customerUserId)
    )
  };
}
