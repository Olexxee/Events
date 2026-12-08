import { Prisma } from "@prisma/client";
import { z } from "zod";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import type { createLogger } from "../../infrastructure/logging/logger.js";

type WorkerLogger = ReturnType<typeof createLogger>;

const expiryEventSchema = z.object({
  holdId: z.string().uuid(),
  eventId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  checkoutReference: z.string().min(1).max(160).optional(),
  expiresAt: z.string().datetime().optional(),
  status: z.literal("EXPIRED")
});

type ClaimedExpiryEvent = {
  id: string;
  aggregateId: string;
  payload: Prisma.JsonValue;
  attempts: number;
};

const prisma = getPrismaClient();
const DEFAULT_BATCH_SIZE = 25;
const DEFAULT_POLL_INTERVAL_MS = 5_000;

async function transitionOrderToCompensating(
  tx: Prisma.TransactionClient,
  input: {
    orderId: string;
    fromStatus: "RESERVING" | "RESERVED";
    holdId: string;
    reservationGroupId: string;
  }
): Promise<void> {
  await tx.commerceOrder.update({
    where: { id: input.orderId },
    data: { status: "COMPENSATING", version: { increment: 1 } }
  });
  await tx.commerceOrderTransition.create({
    data: {
      orderId: input.orderId,
      fromStatus: input.fromStatus,
      toStatus: "COMPENSATING",
      reasonCode: "TICKETING_RESERVATION_EXPIRED",
      actorType: "SYSTEM",
      metadata: {
        expiredHoldId: input.holdId,
        reservationGroupId: input.reservationGroupId
      }
    }
  });
}

async function addReleaseCommand(
  tx: Prisma.TransactionClient,
  input: {
    orderId: string;
    groupId: string;
    customerUserId: string;
    holdId: string;
  }
): Promise<void> {
  const idempotencyKey = `commerce:order:${input.orderId}:group:${input.groupId}:release:v1`;
  await tx.commerceSagaCommand.upsert({
    where: { idempotencyKey },
    create: {
      orderId: input.orderId,
      reservationGroupId: input.groupId,
      commandType: "RELEASE",
      idempotencyKey,
      payload: {
        customerUserId: input.customerUserId,
        holdId: input.holdId
      }
    },
    update: {}
  });
}

async function finalizeExpiredOrder(
  tx: Prisma.TransactionClient,
  orderId: string
): Promise<void> {
  const groups = await tx.commerceReservationGroup.findMany({
    where: { orderId },
    select: { status: true }
  });
  if (
    groups.some(
      (group) => !["RELEASED", "FAILED", "EXPIRED"].includes(group.status)
    )
  ) {
    return;
  }

  const activeCommands = await tx.commerceSagaCommand.count({
    where: {
      orderId,
      commandType: { in: ["RESERVE", "RELEASE"] },
      status: { in: ["PENDING", "RETRY", "PROCESSING"] }
    }
  });
  if (activeCommands > 0) return;

  const order = await tx.commerceOrder.findUnique({
    where: { id: orderId },
    select: { status: true }
  });
  if (!order || order.status !== "COMPENSATING") return;

  const transition = await tx.commerceOrderTransition.findFirst({
    where: { orderId, toStatus: "COMPENSATING" },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    select: { reasonCode: true }
  });
  if (transition?.reasonCode !== "TICKETING_RESERVATION_EXPIRED") return;

  await tx.commerceOrder.update({
    where: { id: orderId },
    data: { status: "EXPIRED", version: { increment: 1 } }
  });
  await tx.commerceOrderTransition.create({
    data: {
      orderId,
      fromStatus: "COMPENSATING",
      toStatus: "EXPIRED",
      reasonCode: "TICKETING_RESERVATION_EXPIRY_RECONCILED",
      actorType: "SYSTEM",
      metadata: {}
    }
  });
}

async function processEvent(
  tx: Prisma.TransactionClient,
  message: ClaimedExpiryEvent
): Promise<"processed" | "deferred" | "failed"> {
  const parsed = expiryEventSchema.safeParse(message.payload);
  if (!parsed.success || parsed.data.holdId !== message.aggregateId) {
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: {
        failedAt: new Date(),
        processedAt: new Date(),
        lastError: "INVALID_TICKET_HOLD_EXPIRY_EVENT"
      }
    });
    return "failed";
  }

  const event = parsed.data;
  if (
    !event.checkoutReference ||
    !z.string().uuid().safeParse(event.checkoutReference).success
  ) {
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: { processedAt: new Date(), lastError: null }
    });
    return "processed";
  }

  if (!event.eventId || !event.expiresAt) {
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: {
        failedAt: new Date(),
        processedAt: new Date(),
        lastError: "INCOMPLETE_TICKET_HOLD_EXPIRY_EVENT"
      }
    });
    return "failed";
  }

  await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM commerce_orders WHERE id = ${event.checkoutReference}::uuid FOR UPDATE`
  );
  const order = await tx.commerceOrder.findUnique({
    where: { id: event.checkoutReference },
    select: { id: true, customerUserId: true, status: true }
  });
  if (!order) {
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: {
        failedAt: new Date(),
        processedAt: new Date(),
        lastError: "COMMERCE_ORDER_NOT_FOUND_FOR_EXPIRED_HOLD"
      }
    });
    return "failed";
  }

  const group = await tx.commerceReservationGroup.findFirst({
    where: {
      orderId: order.id,
      domain: "TICKETING",
      sourceType: "EVENT",
      sourceReference: event.eventId
    }
  });
  if (!group) {
    const exhausted = message.attempts + 1 >= 8;
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: {
        attempts: { increment: 1 },
        availableAt: new Date(Date.now() + 60_000),
        ...(exhausted
          ? {
              failedAt: new Date(),
              processedAt: new Date(),
              lastError: "COMMERCE_RESERVATION_GROUP_NOT_FOUND"
            }
          : { lastError: "COMMERCE_RESERVATION_GROUP_NOT_YET_AVAILABLE" })
      }
    });
    return exhausted ? "failed" : "deferred";
  }

  if (group.status === "CONSUMED") {
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: { processedAt: new Date(), lastError: null }
    });
    return "processed";
  }
  if (["CONFIRMED", "PARTIALLY_FULFILLED"].includes(order.status)) {
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: {
        failedAt: new Date(),
        processedAt: new Date(),
        lastError: "FULFILLED_ORDER_HAS_UNCONSUMED_TICKET_HOLD"
      }
    });
    return "failed";
  }
  if (order.status === "FULFILMENT_PENDING") {
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: {
        failedAt: new Date(),
        processedAt: new Date(),
        lastError: "HOLD_EXPIRED_AFTER_FULFILMENT_PENDING"
      }
    });
    return "failed";
  }
  if (["EXPIRED", "RELEASED", "FAILED"].includes(group.status)) {
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: { processedAt: new Date(), lastError: null }
    });
    return "processed";
  }
  if (group.sourceHoldReference && group.sourceHoldReference !== event.holdId) {
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: {
        failedAt: new Date(),
        processedAt: new Date(),
        lastError: "TICKET_HOLD_REFERENCE_MISMATCH"
      }
    });
    return "failed";
  }

  await tx.commerceReservationGroup.update({
    where: { id: group.id },
    data: {
      // Reservation persistence records the source hold and its expiry once.
      // Reconciliation changes lifecycle state only; it must not rewrite the
      // immutable source-hold snapshot from a later expiry event.
      status: "EXPIRED",
      lastErrorCode: "TICKET_HOLD_EXPIRED",
      version: { increment: 1 }
    }
  });
  await tx.commerceOrderItem.updateMany({
    where: { reservationGroupId: group.id },
    data: { status: "RELEASED" }
  });

  if (order.status === "RESERVING" || order.status === "RESERVED") {
    await transitionOrderToCompensating(tx, {
      orderId: order.id,
      fromStatus: order.status,
      holdId: event.holdId,
      reservationGroupId: group.id
    });
  }

  const pendingReserves = await tx.commerceSagaCommand.findMany({
    where: {
      orderId: order.id,
      commandType: "RESERVE",
      status: { in: ["PENDING", "RETRY"] }
    },
    select: { id: true, reservationGroupId: true }
  });
  if (pendingReserves.length > 0) {
    await tx.commerceSagaCommand.updateMany({
      where: { id: { in: pendingReserves.map((item) => item.id) } },
      data: {
        status: "DEAD_LETTER",
        failedAt: new Date(),
        lastErrorCode: "ORDER_COMPENSATION_STARTED"
      }
    });
    for (const pending of pendingReserves) {
      if (
        pending.reservationGroupId &&
        pending.reservationGroupId !== group.id
      ) {
        await tx.commerceReservationGroup.updateMany({
          where: {
            id: pending.reservationGroupId,
            status: { in: ["PENDING", "RESERVING"] }
          },
          data: {
            status: "FAILED",
            lastErrorCode: "ORDER_COMPENSATION_STARTED",
            version: { increment: 1 }
          }
        });
        await tx.commerceOrderItem.updateMany({
          where: { reservationGroupId: pending.reservationGroupId },
          data: { status: "FAILED" }
        });
      }
    }
  }

  const stillReservingGroups = await tx.commerceReservationGroup.findMany({
    where: {
      orderId: order.id,
      id: { not: group.id },
      status: { in: ["PENDING", "RESERVING"] }
    },
    select: { id: true }
  });
  for (const pendingGroup of stillReservingGroups) {
    const inFlight = await tx.commerceSagaCommand.count({
      where: {
        reservationGroupId: pendingGroup.id,
        commandType: "RESERVE",
        status: "PROCESSING"
      }
    });
    if (inFlight === 0) {
      await tx.commerceReservationGroup.update({
        where: { id: pendingGroup.id },
        data: {
          status: "FAILED",
          lastErrorCode: "ORDER_COMPENSATION_STARTED",
          version: { increment: 1 }
        }
      });
      await tx.commerceOrderItem.updateMany({
        where: { reservationGroupId: pendingGroup.id },
        data: { status: "FAILED" }
      });
    }
  }

  const reservedGroups = await tx.commerceReservationGroup.findMany({
    where: {
      orderId: order.id,
      id: { not: group.id },
      status: "RESERVED",
      sourceHoldReference: { not: null }
    },
    select: { id: true, sourceHoldReference: true }
  });
  for (const reserved of reservedGroups) {
    await tx.commerceReservationGroup.update({
      where: { id: reserved.id },
      data: {
        status: "COMPENSATION_REQUIRED",
        lastErrorCode: "ORDER_COMPENSATION_STARTED",
        version: { increment: 1 }
      }
    });
    await addReleaseCommand(tx, {
      orderId: order.id,
      groupId: reserved.id,
      customerUserId: order.customerUserId,
      holdId: reserved.sourceHoldReference!
    });
  }

  await tx.outboxMessage.update({
    where: { id: message.id },
    data: { processedAt: new Date(), lastError: null }
  });
  await finalizeExpiredOrder(tx, order.id);
  return "processed";
}

export async function processTicketHoldExpiryEvents(
  options: { batchSize?: number } = {}
): Promise<{
  claimed: number;
  processed: number;
  deferred: number;
  failed: number;
}> {
  const batchSize = Math.min(
    Math.max(Math.trunc(options.batchSize ?? DEFAULT_BATCH_SIZE), 1),
    100
  );
  return prisma.$transaction(async (tx) => {
    const messages = await tx.$queryRaw<ClaimedExpiryEvent[]>(Prisma.sql`
      SELECT id, aggregate_id AS "aggregateId", payload, attempts
      FROM outbox_messages
      WHERE event_type = 'TicketHoldExpired'
        AND processed_at IS NULL
        AND failed_at IS NULL
        AND available_at <= CURRENT_TIMESTAMP
      ORDER BY payload->>'checkoutReference' ASC NULLS FIRST, occurred_at ASC, id ASC
      LIMIT ${batchSize}
      FOR UPDATE SKIP LOCKED
    `);
    const result = {
      claimed: messages.length,
      processed: 0,
      deferred: 0,
      failed: 0
    };
    for (const message of messages) {
      const outcome = await processEvent(tx, message);
      if (outcome === "processed") result.processed += 1;
      if (outcome === "deferred") result.deferred += 1;
      if (outcome === "failed") result.failed += 1;
    }
    return result;
  });
}

export function startTicketHoldExpiryReconciliationWorker(options: {
  logger: WorkerLogger;
  pollIntervalMs?: number;
  batchSize?: number;
}): () => Promise<void> {
  let activeRun: Promise<void> | undefined;
  const run = () => {
    if (activeRun) return activeRun;
    activeRun = processTicketHoldExpiryEvents(
      options.batchSize === undefined ? {} : { batchSize: options.batchSize }
    )
      .then((result) => {
        if (result.claimed > 0) {
          options.logger.info(result, "Processed Ticketing hold expiry events");
        }
      })
      .catch(() => {
        options.logger.error(
          { errorCode: "COMMERCE_HOLD_EXPIRY_RECONCILIATION_FAILED" },
          "Ticketing hold expiry reconciliation failed"
        );
      })
      .finally(() => {
        activeRun = undefined;
      });
    return activeRun;
  };

  void run();
  const timer = setInterval(
    () => void run(),
    options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  );
  timer.unref();

  return async () => {
    clearInterval(timer);
    if (activeRun) await activeRun;
  };
}
