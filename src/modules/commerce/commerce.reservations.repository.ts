import { Prisma } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";

const reservationOrderInclude = {
  items: { orderBy: { lineNumber: "asc" as const } },
  reservationGroups: { orderBy: { createdAt: "asc" as const } },
  transitions: {
    orderBy: [{ occurredAt: "asc" as const }, { id: "asc" as const }]
  }
};

export async function initiateTicketingReservations(input: {
  orderId: string;
  customerUserId: string;
  requestId: string | null;
}) {
  const prisma = getPrismaClient();

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM commerce_orders
        WHERE id = ${input.orderId}::uuid
        FOR UPDATE`
    );

    const order = await tx.commerceOrder.findFirst({
      where: {
        id: input.orderId,
        customerUserId: input.customerUserId
      },
      include: {
        items: { orderBy: { lineNumber: "asc" } },
        reservationGroups: { orderBy: { createdAt: "asc" } }
      }
    });

    if (!order) {
      throw new AppError("ORDER_NOT_FOUND", "Order was not found", 404);
    }

    if (order.status !== "CREATED") {
      if (
        new Set<string>([
          "RESERVING",
          "RESERVED",
          "FULFILMENT_PENDING",
          "CONFIRMED"
        ]).has(order.status)
      ) {
        const commandCount = await tx.commerceSagaCommand.count({
          where: {
            orderId: order.id,
            commandType: "RESERVE",
            reservationGroupId: { in: order.reservationGroups.map((g) => g.id) }
          }
        });
        if (
          order.reservationGroups.length === 0 ||
          commandCount !== order.reservationGroups.length
        ) {
          throw new AppError(
            "RESERVATION_COMMANDS_INCOMPLETE",
            "The order reservation state is inconsistent and requires reconciliation",
            409
          );
        }
        return tx.commerceOrder.findUniqueOrThrow({
          where: { id: order.id },
          include: reservationOrderInclude
        });
      }

      throw new AppError(
        "ORDER_NOT_RESERVABLE",
        "This order is not eligible to start reservations",
        409
      );
    }

    if (
      order.items.length === 0 ||
      order.reservationGroups.length === 0 ||
      order.items.some((item) => item.domain !== "TICKETING") ||
      order.reservationGroups.some(
        (group) =>
          group.domain !== "TICKETING" || group.sourceType !== "EVENT"
      )
    ) {
      throw new AppError(
        "ORDER_DOMAIN_NOT_SUPPORTED",
        "Only complete Ticketing event orders can enter reservation in this release",
        422
      );
    }

    for (const group of order.reservationGroups) {
      const items = order.items.filter(
        (item) => item.reservationGroupId === group.id
      );
      if (
        items.length === 0 ||
        items.some((item) => {
          const snapshot = item.itemSnapshot as Record<string, unknown>;
          return (
            item.sourceVersion === null ||
            snapshot.eventId !== group.sourceReference ||
            typeof snapshot.ticketTypeId !== "string" ||
            snapshot.ticketTypeId !== item.sourceReference
          );
        })
      ) {
        throw new AppError(
          "ORDER_RESERVATION_SNAPSHOT_INVALID",
          "The order contains an invalid Ticketing reservation snapshot",
          409
        );
      }

      const payload = {
        customerUserId: order.customerUserId,
        eventId: group.sourceReference,
        checkoutReference: order.id,
        items: items.map((item) => ({
          orderItemId: item.id,
          ticketTypeId: item.sourceReference,
          quantity: item.quantity,
          sourceVersion: item.sourceVersion
        }))
      } satisfies Prisma.InputJsonObject;

      await tx.commerceSagaCommand.create({
        data: {
          orderId: order.id,
          reservationGroupId: group.id,
          commandType: "RESERVE",
          idempotencyKey: `commerce:order:${order.id}:group:${group.id}:reserve:v1`,
          payload
        }
      });

      await tx.commerceReservationGroup.update({
        where: { id: group.id },
        data: { status: "RESERVING", version: { increment: 1 } }
      });
    }

    await tx.commerceOrder.update({
      where: { id: order.id },
      data: { status: "RESERVING", version: { increment: 1 } }
    });

    await tx.commerceOrderTransition.create({
      data: {
        orderId: order.id,
        fromStatus: "CREATED",
        toStatus: "RESERVING",
        reasonCode: "TICKETING_RESERVATION_REQUESTED",
        actorType: "CUSTOMER",
        actorId: input.customerUserId,
        requestId: input.requestId,
        metadata: {
          reservationGroupCount: order.reservationGroups.length,
          commandCount: order.reservationGroups.length
        }
      }
    });

    await tx.auditLog.create({
      data: {
        actorId: input.customerUserId,
        actorType: "user",
        action: "commerce.ticketing_reservation.requested",
        resourceType: "commerce_order",
        resourceId: order.id,
        metadata: {
          reservationGroupCount: order.reservationGroups.length,
          requestId: input.requestId
        }
      }
    });

    return tx.commerceOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: reservationOrderInclude
    });
  });
}
