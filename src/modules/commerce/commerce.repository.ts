import type { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";

const orderInclude = {
  items: { orderBy: { lineNumber: "asc" as const } },
  reservationGroups: { orderBy: { createdAt: "asc" as const } },
  transitions: {
    orderBy: [{ occurredAt: "asc" as const }, { id: "asc" as const }]
  }
};

export async function findByIdempotencyKey(
  customerUserId: string,
  idempotencyKey: string
) {
  return getPrismaClient().commerceOrder.findUnique({
    where: {
      customerUserId_idempotencyKey: { customerUserId, idempotencyKey }
    },
    include: orderInclude
  });
}

export async function createOrder(input: {
  customerUserId: string;
  idempotencyKey: string;
  requestHash: string;
  requestId: string | null;
  items: {
    eventId: string;
    ticketTypeId: string;
    quantity: number;
    title: string;
    description: string | null;
    admissionClass: string | null;
    sourceVersion: number;
    unitAmountMinor: string;
    currency: "NGN";
    benefits: unknown;
    transferable: boolean;
  }[];
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const order = await tx.commerceOrder.create({
      data: {
        publicReference: `COM-${randomUUID()
          .replace(/-/g, "")
          .slice(0, 20)
          .toUpperCase()}`,
        customerUserId: input.customerUserId,
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
        currency: "NGN",
        status: "CREATED"
      }
    });

    const groupByEvent = new Map<string, string>();
    const eventIds = [...new Set(input.items.map((item) => item.eventId))];
    for (const eventId of eventIds) {
      const group = await tx.commerceReservationGroup.create({
        data: {
          orderId: order.id,
          domain: "TICKETING",
          sourceType: "EVENT",
          sourceReference: eventId,
          idempotencyKey: `commerce:${order.id}:ticketing:event:${eventId}`
        }
      });
      groupByEvent.set(eventId, group.id);
    }

    await tx.commerceOrderItem.createMany({
      data: input.items.map((item, index) => ({
        orderId: order.id,
        reservationGroupId: groupByEvent.get(item.eventId)!,
        lineNumber: index + 1,
        domain: "TICKETING",
        sellableType: "TICKET_TYPE",
        sourceReference: item.ticketTypeId,
        sourceVersion: item.sourceVersion,
        titleSnapshot: item.title,
        itemSnapshot: {
          eventId: item.eventId,
          ticketTypeId: item.ticketTypeId,
          title: item.title,
          description: item.description,
          admissionClass: item.admissionClass,
          benefits: item.benefits as Prisma.InputJsonValue,
          transferable: item.transferable,
          sourceVersion: item.sourceVersion,
          cataloguePreview: {
            unitAmountMinor: item.unitAmountMinor,
            currency: item.currency,
            sourceVersion: item.sourceVersion
          }
        } as Prisma.InputJsonValue,
        quantity: item.quantity,
        pricingUnit: "TICKET",
        currency: item.currency
      }))
    });

    await tx.commerceOrderTransition.create({
      data: {
        orderId: order.id,
        fromStatus: null,
        toStatus: "CREATED",
        reasonCode: "ORDER_INTENT_CREATED",
        actorType: "CUSTOMER",
        actorId: input.customerUserId,
        requestId: input.requestId
      }
    });

    await tx.auditLog.create({
      data: {
        actorId: input.customerUserId,
        actorType: "user",
        action: "commerce.order_intent.created",
        resourceType: "commerce_order",
        resourceId: order.id,
        metadata: {
          itemCount: input.items.length,
          reservationGroupCount: groupByEvent.size,
          requestId: input.requestId
        }
      }
    });

    return tx.commerceOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: orderInclude
    });
  });
}

export async function listCustomerOrders(input: {
  customerUserId: string;
  limit: number;
  cursor?: string;
}) {
  const prisma = getPrismaClient();
  if (input.cursor) {
    const cursorOrder = await prisma.commerceOrder.findFirst({
      where: { id: input.cursor, customerUserId: input.customerUserId },
      select: { id: true }
    });
    if (!cursorOrder) {
      throw new AppError("INVALID_CURSOR", "The order cursor is invalid", 400);
    }
  }

  const rows = await prisma.commerceOrder.findMany({
    where: { customerUserId: input.customerUserId },
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    take: input.limit + 1,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: {
      items: { orderBy: { lineNumber: "asc" } }
    }
  });

  const hasMore = rows.length > input.limit;
  const orders = rows.slice(0, input.limit);
  return {
    orders,
    page: {
      limit: input.limit,
      hasMore,
      nextCursor: hasMore ? orders[orders.length - 1]!.id : null
    }
  };
}

export async function getCustomerOrder(
  orderId: string,
  customerUserId: string
) {
  const order = await getPrismaClient().commerceOrder.findFirst({
    where: { id: orderId, customerUserId },
    include: orderInclude
  });
  if (!order) {
    throw new AppError("ORDER_NOT_FOUND", "Order was not found", 404);
  }
  return order;
}
