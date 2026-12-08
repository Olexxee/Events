import { Prisma } from "@prisma/client";
import { z } from "zod";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import type { createLogger } from "../../infrastructure/logging/logger.js";
import {
  consumeAndIssueTicketHold,
  createHold,
  releaseHold
} from "../ticketing/ticketing.db.js";

type WorkerLogger = ReturnType<typeof createLogger>;

const reservePayloadSchema = z.object({
  customerUserId: z.string().uuid(),
  eventId: z.string().uuid(),
  checkoutReference: z.string().min(1).max(160),
  items: z
    .array(
      z.object({
        orderItemId: z.string().uuid(),
        ticketTypeId: z.string().uuid(),
        quantity: z.number().int().positive(),
        sourceVersion: z.number().int().positive()
      })
    )
    .min(1)
});

const releasePayloadSchema = z.object({
  customerUserId: z.string().uuid(),
  holdId: z.string().uuid()
});

const fulfilPayloadSchema = z.object({
  customerUserId: z.string().uuid(),
  holdId: z.string().uuid(),
  checkoutReference: z.string().min(1).max(160),
  commerceReservationReference: z.string().min(1).max(200),
  items: z
    .array(
      z.object({
        ticketTypeId: z.string().uuid(),
        commerceOrderItemReference: z.string().uuid(),
        quantity: z.number().int().positive()
      })
    )
    .min(1)
});

type ClaimedCommand = {
  id: string;
  orderId: string;
  reservationGroupId: string | null;
  commandType: "RESERVE" | "RELEASE" | "FULFIL";
  idempotencyKey: string;
  payload: Prisma.JsonValue;
  attempts: number;
  maxAttempts: number;
  leaseToken: string;
};

type BatchOptions = {
  batchSize?: number;
  leaseDurationSeconds?: number;
  logger?: WorkerLogger;
  orderId?: string;
  afterHoldCreated?: (holdId: string) => Promise<void>;
};

const DEFAULT_BATCH_SIZE = 10;
const DEFAULT_LEASE_SECONDS = 90;
const MAX_RETRY_DELAY_MS = 5 * 60_000;
const prisma = getPrismaClient();

function errorCode(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  )
    return error.code.slice(0, 100);
  return "COMMERCE_RESERVATION_WORKER_FAILED";
}

async function claimCommands(
  batchSize: number,
  leaseDurationSeconds: number,
  orderId?: string
): Promise<ClaimedCommand[]> {
  return prisma.$transaction((tx) =>
    tx.$queryRaw<ClaimedCommand[]>(Prisma.sql`
      WITH candidates AS (
        SELECT id
        FROM commerce_saga_commands
        WHERE command_type IN ('RESERVE', 'RELEASE', 'FULFIL')
          AND (${orderId ?? null}::uuid IS NULL OR order_id = ${orderId ?? null}::uuid)
          AND (
            (
              status IN ('PENDING', 'RETRY')
              AND available_at <= CURRENT_TIMESTAMP
              AND attempts < max_attempts
            )
            OR (
              status = 'PROCESSING'
              AND lease_expires_at <= CURRENT_TIMESTAMP
            )
          )
        ORDER BY available_at ASC, created_at ASC, id ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE commerce_saga_commands AS command
      SET status = 'PROCESSING',
          attempts = command.attempts + 1,
          lease_token = gen_random_uuid(),
          lease_expires_at = CURRENT_TIMESTAMP + make_interval(secs => ${leaseDurationSeconds}),
          updated_at = CURRENT_TIMESTAMP
      FROM candidates
      WHERE command.id = candidates.id
      RETURNING
        command.id,
        command.order_id AS "orderId",
        command.reservation_group_id AS "reservationGroupId",
        command.command_type AS "commandType",
        command.idempotency_key AS "idempotencyKey",
        command.payload,
        command.attempts,
        command.max_attempts AS "maxAttempts",
        command.lease_token AS "leaseToken"
    `)
  );
}

async function completeCommand(
  tx: Prisma.TransactionClient,
  command: ClaimedCommand,
  resultSnapshot: Prisma.InputJsonValue
): Promise<boolean> {
  const updated = await tx.commerceSagaCommand.updateMany({
    where: {
      id: command.id,
      status: "PROCESSING",
      leaseToken: command.leaseToken
    },
    data: {
      status: "COMPLETED",
      resultSnapshot,
      completedAt: new Date(),
      leaseToken: null,
      leaseExpiresAt: null,
      lastErrorCode: null
    }
  });
  return updated.count === 1;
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
  await tx.commerceSagaCommand.upsert({
    where: {
      idempotencyKey: `commerce:order:${input.orderId}:group:${input.groupId}:release:v1`
    },
    create: {
      orderId: input.orderId,
      reservationGroupId: input.groupId,
      commandType: "RELEASE",
      idempotencyKey: `commerce:order:${input.orderId}:group:${input.groupId}:release:v1`,
      payload: {
        customerUserId: input.customerUserId,
        holdId: input.holdId
      }
    },
    update: {}
  });
}

async function transitionOrder(
  tx: Prisma.TransactionClient,
  input: {
    orderId: string;
    fromStatus: "RESERVING" | "RESERVED" | "COMPENSATING" | "FAILED";
    toStatus: "RESERVED" | "COMPENSATING" | "FAILED" | "EXPIRED";
    reasonCode: string;
    metadata?: Prisma.InputJsonObject;
  }
): Promise<void> {
  await tx.commerceOrder.update({
    where: { id: input.orderId },
    data: { status: input.toStatus, version: { increment: 1 } }
  });
  await tx.commerceOrderTransition.create({
    data: {
      orderId: input.orderId,
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      reasonCode: input.reasonCode,
      actorType: "SYSTEM",
      metadata: input.metadata ?? {}
    }
  });
}

async function finalizeCompensation(
  tx: Prisma.TransactionClient,
  orderId: string
): Promise<void> {
  const groups = await tx.commerceReservationGroup.findMany({
    where: { orderId },
    select: { status: true }
  });
  const unresolved = groups.some(
    (group) => !["RELEASED", "FAILED", "EXPIRED"].includes(group.status)
  );
  const activeCommands = await tx.commerceSagaCommand.count({
    where: {
      orderId,
      commandType: { in: ["RESERVE", "RELEASE"] },
      status: { in: ["PENDING", "RETRY", "PROCESSING"] }
    }
  });
  if (unresolved || activeCommands > 0) {
    return;
  }

  const order = await tx.commerceOrder.findUnique({
    where: { id: orderId },
    select: { status: true }
  });
  if (!order || order.status !== "COMPENSATING") {
    return;
  }
  const compensation = await tx.commerceOrderTransition.findFirst({
    where: { orderId, toStatus: "COMPENSATING" },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    select: { reasonCode: true }
  });
  const expired = compensation?.reasonCode === "TICKETING_RESERVATION_EXPIRED";
  await transitionOrder(tx, {
    orderId,
    fromStatus: "COMPENSATING",
    toStatus: expired ? "EXPIRED" : "FAILED",
    reasonCode: expired
      ? "TICKETING_RESERVATION_EXPIRY_RECONCILED"
      : "TICKETING_RESERVATION_COMPENSATION_COMPLETED"
  });
}

async function persistReservation(
  command: ClaimedCommand,
  hold: Awaited<ReturnType<typeof createHold>>,
  payload: z.infer<typeof reservePayloadSchema>
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM commerce_orders WHERE id = ${command.orderId}::uuid FOR UPDATE`
    );
    const order = await tx.commerceOrder.findUnique({
      where: { id: command.orderId },
      select: { id: true, customerUserId: true, status: true }
    });
    if (!order || !command.reservationGroupId) {
      return;
    }
    const group = await tx.commerceReservationGroup.findUnique({
      where: { id: command.reservationGroupId }
    });
    if (!group) {
      return;
    }

    const holdSnapshot: Prisma.InputJsonObject = {
      holdId: hold.id,
      status: hold.status,
      expiresAt: hold.expiresAt.toISOString(),
      lines: hold.lines.map((line) => ({
        ticketTypeId: line.ticketTypeId,
        quantity: line.quantity,
        typeVersion: line.typeVersion,
        unitPriceMinor: line.unitPriceMinor.toString(),
        currency: line.currency
      }))
    };

    if (!(await completeCommand(tx, command, holdSnapshot))) {
      return;
    }

    if (order.status !== "RESERVING" && order.status !== "RESERVED") {
      await tx.commerceReservationGroup.update({
        where: { id: group.id },
        data: {
          sourceHoldReference: hold.id,
          expiresAt: hold.expiresAt,
          status: "COMPENSATION_REQUIRED",
          version: { increment: 1 }
        }
      });
      await addReleaseCommand(tx, {
        orderId: order.id,
        groupId: group.id,
        customerUserId: order.customerUserId,
        holdId: hold.id
      });
      return;
    }

    await tx.commerceReservationGroup.update({
      where: { id: group.id },
      data: {
        sourceHoldReference: hold.id,
        expiresAt: hold.expiresAt,
        status: "RESERVED",
        version: { increment: 1 },
        lastErrorCode: null
      }
    });
    for (const line of hold.lines) {
      const orderItem = payload.items.find(
        (item) => item.ticketTypeId === line.ticketTypeId
      );
      if (!orderItem) {
        throw new Error("TICKETING_HOLD_LINE_MISMATCH");
      }
      const lineAmountMinor = line.unitPriceMinor * BigInt(line.quantity);
      await tx.commerceOrderItem.update({
        where: { id: orderItem.orderItemId },
        data: {
          status: "RESERVED",
          quoteReference: hold.id,
          quoteSnapshot: {
            holdId: hold.id,
            ticketTypeId: line.ticketTypeId,
            quantity: line.quantity,
            typeVersion: line.typeVersion,
            unitPriceMinor: line.unitPriceMinor.toString(),
            lineAmountMinor: lineAmountMinor.toString(),
            currency: line.currency
          },
          unitAmountMinor: line.unitPriceMinor,
          lineAmountMinor,
          currency: line.currency
        }
      });
    }

    const totals = await tx.commerceOrderItem.aggregate({
      where: { orderId: order.id },
      _sum: { lineAmountMinor: true }
    });
    const orderTotal = totals._sum.lineAmountMinor ?? 0n;
    const reservedGroups = await tx.commerceReservationGroup.findMany({
      where: {
        orderId: order.id,
        status: "RESERVED",
        expiresAt: { not: null }
      },
      select: { expiresAt: true }
    });
    const earliestExpiry = reservedGroups.reduce<Date | null>(
      (earliest, item) =>
        item.expiresAt && (!earliest || item.expiresAt < earliest)
          ? item.expiresAt
          : earliest,
      null
    );
    const remaining = await tx.commerceReservationGroup.count({
      where: { orderId: order.id, status: { not: "RESERVED" } }
    });
    await tx.commerceOrder.update({
      where: { id: order.id },
      data: {
        ...(earliestExpiry ? { expiresAt: earliestExpiry } : {}),
        ...(remaining === 0
          ? { subtotalMinor: orderTotal, totalMinor: orderTotal }
          : {})
      }
    });
    if (remaining === 0 && order.status === "RESERVING") {
      await transitionOrder(tx, {
        orderId: order.id,
        fromStatus: "RESERVING",
        toStatus: "RESERVED",
        reasonCode: "TICKETING_RESERVATIONS_ACQUIRED",
        metadata: { reservationGroupCount: reservedGroups.length }
      });
    }
  });
}

async function persistRelease(
  command: ClaimedCommand,
  result: Awaited<ReturnType<typeof releaseHold>>
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM commerce_orders WHERE id = ${command.orderId}::uuid FOR UPDATE`
    );
    if (!command.reservationGroupId) {
      return;
    }
    const group = await tx.commerceReservationGroup.findUnique({
      where: { id: command.reservationGroupId }
    });
    if (!group) return;

    if (result.status !== "RELEASED" && result.status !== "EXPIRED") {
      throw new Error("TICKET_HOLD_NOT_RELEASED");
    }
    if (
      !(await completeCommand(tx, command, {
        holdId: result.id,
        status: result.status
      }))
    )
      return;

    await tx.commerceReservationGroup.update({
      where: { id: group.id },
      data: {
        status: result.status === "EXPIRED" ? "EXPIRED" : "RELEASED",
        version: { increment: 1 }
      }
    });
    await tx.commerceOrderItem.updateMany({
      where: { reservationGroupId: group.id },
      data: { status: "RELEASED" }
    });
    await finalizeCompensation(tx, command.orderId);
  });
}

async function beginCompensation(
  command: ClaimedCommand,
  failureCode: string
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM commerce_orders WHERE id = ${command.orderId}::uuid FOR UPDATE`
    );
    const order = await tx.commerceOrder.findUnique({
      where: { id: command.orderId },
      select: { id: true, customerUserId: true, status: true }
    });
    if (!order || !command.reservationGroupId) return;
    const owned = await tx.commerceSagaCommand.updateMany({
      where: {
        id: command.id,
        status: "PROCESSING",
        leaseToken: command.leaseToken
      },
      data: {
        status: "DEAD_LETTER",
        failedAt: new Date(),
        lastErrorCode: failureCode,
        leaseToken: null,
        leaseExpiresAt: null
      }
    });
    if (owned.count !== 1) {
      return;
    }

    const reservePayload = reservePayloadSchema.safeParse(command.payload);
    const existingHold =
      command.commandType === "RESERVE" && reservePayload.success
        ? await tx.ticketHold.findUnique({
            where: {
              userId_idempotencyKey: {
                userId: reservePayload.data.customerUserId,
                idempotencyKey: command.idempotencyKey
              }
            },
            include: { lines: true }
          })
        : null;

    if (existingHold?.status === "ACTIVE") {
      await tx.commerceReservationGroup.update({
        where: { id: command.reservationGroupId },
        data: {
          status: "COMPENSATION_REQUIRED",
          sourceHoldReference: existingHold.id,
          expiresAt: existingHold.expiresAt,
          lastErrorCode: failureCode,
          version: { increment: 1 }
        }
      });
      await addReleaseCommand(tx, {
        orderId: order.id,
        groupId: command.reservationGroupId,
        customerUserId: order.customerUserId,
        holdId: existingHold.id
      });
    } else if (existingHold?.status === "CONSUMED") {
      await tx.commerceReservationGroup.update({
        where: { id: command.reservationGroupId },
        data: {
          status: "COMPENSATION_REQUIRED",
          sourceHoldReference: existingHold.id,
          expiresAt: existingHold.expiresAt,
          lastErrorCode: "TICKET_HOLD_ALREADY_CONSUMED",
          version: { increment: 1 }
        }
      });
    } else {
      await tx.commerceReservationGroup.update({
        where: { id: command.reservationGroupId },
        data: {
          status:
            existingHold?.status === "EXPIRED" ||
            existingHold?.status === "RELEASED"
              ? existingHold.status
              : "FAILED",
          ...(existingHold
            ? {
                sourceHoldReference: existingHold.id,
                expiresAt: existingHold.expiresAt
              }
            : {}),
          lastErrorCode: failureCode,
          version: { increment: 1 }
        }
      });
      await tx.commerceOrderItem.updateMany({
        where: { reservationGroupId: command.reservationGroupId },
        data: { status: existingHold ? "RELEASED" : "FAILED" }
      });
    }

    const unstarted = await tx.commerceSagaCommand.findMany({
      where: {
        orderId: order.id,
        commandType: "RESERVE",
        status: { in: ["PENDING", "RETRY"] },
        id: { not: command.id }
      },
      select: { id: true, reservationGroupId: true }
    });
    if (unstarted.length) {
      await tx.commerceSagaCommand.updateMany({
        where: { id: { in: unstarted.map((item) => item.id) } },
        data: {
          status: "DEAD_LETTER",
          failedAt: new Date(),
          lastErrorCode: "ORDER_COMPENSATION_STARTED"
        }
      });
      for (const pending of unstarted) {
        if (pending.reservationGroupId) {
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

    const reserved = await tx.commerceReservationGroup.findMany({
      where: {
        orderId: order.id,
        status: "RESERVED",
        sourceHoldReference: { not: null }
      },
      select: { id: true, sourceHoldReference: true }
    });
    for (const item of reserved) {
      await tx.commerceReservationGroup.update({
        where: { id: item.id },
        data: { status: "COMPENSATION_REQUIRED", version: { increment: 1 } }
      });
      await addReleaseCommand(tx, {
        orderId: order.id,
        groupId: item.id,
        customerUserId: order.customerUserId,
        holdId: item.sourceHoldReference!
      });
    }

    if (order.status !== "COMPENSATING" && order.status !== "FAILED") {
      await transitionOrder(tx, {
        orderId: order.id,
        fromStatus: order.status as
          "RESERVING" | "RESERVED" | "COMPENSATING" | "FAILED",
        toStatus: "COMPENSATING",
        reasonCode: "TICKETING_RESERVATION_FAILED",
        metadata: { failureCode }
      });
    }
    await finalizeCompensation(tx, order.id);
  });
}

async function finalizeFulfilment(
  tx: Prisma.TransactionClient,
  orderId: string
): Promise<void> {
  const order = await tx.commerceOrder.findUnique({
    where: { id: orderId },
    select: { status: true }
  });
  if (!order || order.status !== "FULFILMENT_PENDING") return;
  const active = await tx.commerceSagaCommand.count({
    where: {
      orderId,
      commandType: "FULFIL",
      status: { in: ["PENDING", "RETRY", "PROCESSING"] }
    }
  });
  if (active > 0) return;
  const groups = await tx.commerceReservationGroup.findMany({
    where: { orderId },
    select: { status: true }
  });
  const fulfilled = groups.filter(
    (group) => group.status === "CONSUMED"
  ).length;
  const allFulfilled = groups.length > 0 && fulfilled === groups.length;
  const nextStatus = allFulfilled
    ? "CONFIRMED"
    : fulfilled > 0
      ? "PARTIALLY_FULFILLED"
      : "FAILED";
  await tx.commerceOrder.update({
    where: { id: orderId },
    data: { status: nextStatus, version: { increment: 1 } }
  });
  await tx.commerceOrderTransition.create({
    data: {
      orderId,
      fromStatus: "FULFILMENT_PENDING",
      toStatus: nextStatus,
      reasonCode: allFulfilled
        ? "TICKETING_FULFILMENT_COMPLETED"
        : fulfilled > 0
          ? "TICKETING_FULFILMENT_PARTIAL"
          : "TICKETING_FULFILMENT_FAILED",
      actorType: "SYSTEM",
      metadata: {
        fulfilledReservationGroupCount: fulfilled,
        reservationGroupCount: groups.length
      }
    }
  });
}

async function persistFulfilment(
  command: ClaimedCommand,
  result: Awaited<ReturnType<typeof consumeAndIssueTicketHold>>
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM commerce_orders WHERE id = ${command.orderId}::uuid FOR UPDATE`
    );
    if (!command.reservationGroupId) {
      throw new Error("FULFILMENT_RESERVATION_GROUP_REQUIRED");
    }
    const group = await tx.commerceReservationGroup.findUnique({
      where: { id: command.reservationGroupId }
    });
    if (!group) {
      throw new Error("FULFILMENT_RESERVATION_GROUP_NOT_FOUND");
    }
    if (result.status !== "CONSUMED") {
      throw new Error("TICKET_HOLD_NOT_CONSUMED");
    }
    const safeTickets = result.tickets.map((ticket) => ({
      ticketId: ticket.id,
      publicReference: ticket.publicReference,
      status: ticket.status
    }));
    if (
      !(await completeCommand(tx, command, {
        holdId: result.holdId,
        status: result.status,
        ticketCount: safeTickets.length,
        tickets: safeTickets
      }))
    )
      return;
    await tx.commerceReservationGroup.update({
      where: { id: group.id },
      data: {
        status: "CONSUMED",
        version: { increment: 1 },
        lastErrorCode: null
      }
    });
    await tx.commerceOrderItem.updateMany({
      where: { reservationGroupId: group.id },
      data: { status: "FULFILLED" }
    });
    await finalizeFulfilment(tx, command.orderId);
  });
}

async function failFulfilment(
  command: ClaimedCommand,
  failureCode: string
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM commerce_orders WHERE id = ${command.orderId}::uuid FOR UPDATE`
    );
    const owned = await tx.commerceSagaCommand.updateMany({
      where: {
        id: command.id,
        status: "PROCESSING",
        leaseToken: command.leaseToken
      },
      data: {
        status: "DEAD_LETTER",
        failedAt: new Date(),
        lastErrorCode: failureCode,
        leaseToken: null,
        leaseExpiresAt: null
      }
    });
    if (owned.count !== 1) return;

    if (command.reservationGroupId) {
      const [order, group] = await Promise.all([
        tx.commerceOrder.findUnique({
          where: { id: command.orderId },
          select: { customerUserId: true }
        }),
        tx.commerceReservationGroup.findUnique({
          where: { id: command.reservationGroupId },
          select: { id: true, sourceHoldReference: true }
        })
      ]);

      await tx.commerceReservationGroup.updateMany({
        where: {
          id: command.reservationGroupId,
          status: "CONSUMPTION_REQUESTED"
        },
        data: {
          status: "FAILED",
          lastErrorCode: failureCode,
          version: { increment: 1 }
        }
      });
      await tx.commerceOrderItem.updateMany({
        where: {
          reservationGroupId: command.reservationGroupId,
          status: "FULFILMENT_PENDING"
        },
        data: { status: "FAILED" }
      });

      if (order && group?.sourceHoldReference) {
        const hold = await tx.ticketHold.findUnique({
          where: { id: group.sourceHoldReference },
          select: { status: true }
        });
        if (hold?.status === "ACTIVE") {
          await addReleaseCommand(tx, {
            orderId: command.orderId,
            groupId: group.id,
            customerUserId: order.customerUserId,
            holdId: group.sourceHoldReference
          });
        }
      }
    }

    await finalizeFulfilment(tx, command.orderId);
  });
}

async function retryOrCompensate(
  command: ClaimedCommand,
  failureCode: string
): Promise<void> {
  if (command.attempts >= command.maxAttempts) {
    if (command.commandType === "RELEASE") {
      await prisma.commerceSagaCommand.updateMany({
        where: {
          id: command.id,
          status: "PROCESSING",
          leaseToken: command.leaseToken
        },
        data: {
          status: "DEAD_LETTER",
          failedAt: new Date(),
          lastErrorCode: failureCode,
          leaseToken: null,
          leaseExpiresAt: null
        }
      });
      return;
    }
    await beginCompensation(command, failureCode);
    return;
  }
  const delay = Math.min(
    1000 * 2 ** Math.max(0, command.attempts - 1),
    MAX_RETRY_DELAY_MS
  );
  await prisma.commerceSagaCommand.updateMany({
    where: {
      id: command.id,
      status: "PROCESSING",
      leaseToken: command.leaseToken
    },
    data: {
      status: "RETRY",
      availableAt: new Date(Date.now() + delay),
      lastErrorCode: failureCode,
      leaseToken: null,
      leaseExpiresAt: null
    }
  });
}

async function processCommand(
  command: ClaimedCommand,
  afterHoldCreated?: (holdId: string) => Promise<void>
): Promise<void> {
  if (command.commandType === "FULFIL") {
    const parsed = fulfilPayloadSchema.safeParse(command.payload);
    if (!parsed.success) {
      await failFulfilment(command, "INVALID_FULFILMENT_COMMAND_PAYLOAD");
      return;
    }
    const payload = parsed.data;
    const result = await consumeAndIssueTicketHold({
      holdId: payload.holdId,
      customerUserId: payload.customerUserId,
      commerceOrderReference: payload.checkoutReference,
      commerceReservationReference: payload.commerceReservationReference,
      items: payload.items
    });
    await persistFulfilment(command, result);
    return;
  }
  if (command.commandType === "RESERVE") {
    const parsed = reservePayloadSchema.safeParse(command.payload);
    if (!parsed.success) {
      await beginCompensation(command, "INVALID_RESERVATION_COMMAND_PAYLOAD");
      return;
    }

    const order = await prisma.commerceOrder.findUnique({
      where: { id: command.orderId },
      select: { status: true }
    });
    if (
      !order ||
      order.status === "COMPENSATING" ||
      order.status === "FAILED" ||
      order.status === "CANCELLED"
    ) {
      await beginCompensation(command, "ORDER_NO_LONGER_RESERVABLE");
      return;
    }

    const payload = parsed.data;
    const hold = await createHold({
      eventId: payload.eventId,
      userId: payload.customerUserId,
      idempotencyKey: command.idempotencyKey,
      checkoutReference: payload.checkoutReference,
      items: payload.items.map((item) => ({
        ticketTypeId: item.ticketTypeId,
        quantity: item.quantity,
        expectedVersion: item.sourceVersion
      }))
    });
    await afterHoldCreated?.(hold.id);
    await persistReservation(command, hold, payload);
    return;
  }

  const parsed = releasePayloadSchema.safeParse(command.payload);
  if (!parsed.success) {
    await retryOrCompensate(command, "INVALID_RELEASE_COMMAND_PAYLOAD");
    return;
  }
  const result = await releaseHold(
    parsed.data.holdId,
    parsed.data.customerUserId
  );
  await persistRelease(command, result);
}

export async function processCommerceReservationBatch(
  options: BatchOptions = {}
): Promise<{
  claimed: number;
  completed: number;
  retried: number;
  failed: number;
}> {
  const commands = await claimCommands(
    options.batchSize ?? DEFAULT_BATCH_SIZE,
    options.leaseDurationSeconds ?? DEFAULT_LEASE_SECONDS,
    options.orderId
  );
  let completed = 0;
  let retried = 0;
  let failed = 0;

  for (const command of commands) {
    try {
      await processCommand(command, options.afterHoldCreated);
      completed += 1;
    } catch (error) {
      const code = errorCode(error);
      options.logger?.error(
        {
          commandId: command.id,
          commandType: command.commandType,
          errorCode: code
        },
        "Commerce reservation command failed"
      );
      const permanentReservationErrors = new Set([
        "TICKET_VERSION_CHANGED",
        "TICKET_TYPE_UNAVAILABLE",
        "TICKET_VERSION_MISSING",
        "EVENT_NOT_SELLABLE",
        "EVENT_ADMISSION_CLOSED",
        "EVENT_CHECKOUT_ACCESS_REQUIRED",
        "TICKET_SALES_CLOSED",
        "TICKET_QUANTITY_INVALID",
        "ACCOUNT_INACTIVE",
        "IDEMPOTENCY_KEY_REUSED",
        "INVALID_RESERVATION_COMMAND_PAYLOAD"
      ]);
      if (command.commandType === "FULFIL") {
        if (command.attempts >= command.maxAttempts) {
          await failFulfilment(command, code);
          failed += 1;
        } else {
          await retryOrCompensate(command, code);
          retried += 1;
        }
      } else if (command.commandType === "RELEASE") {
        await retryOrCompensate(command, code);
        retried += 1;
      } else if (
        command.attempts >= command.maxAttempts ||
        permanentReservationErrors.has(code)
      ) {
        await beginCompensation(command, code);
        failed += 1;
      } else {
        await retryOrCompensate(command, code);
        retried += 1;
      }
    }
  }

  return { claimed: commands.length, completed, retried, failed };
}

export function startCommerceReservationWorker(options: {
  logger: WorkerLogger;
  pollIntervalMs?: number;
  batchSize?: number;
  leaseDurationSeconds?: number;
}): () => Promise<void> {
  let activeRun: Promise<void> | undefined;
  const run = () => {
    if (activeRun) return activeRun;
    activeRun = processCommerceReservationBatch({
      logger: options.logger,
      ...(options.batchSize === undefined
        ? {}
        : { batchSize: options.batchSize }),
      ...(options.leaseDurationSeconds === undefined
        ? {}
        : { leaseDurationSeconds: options.leaseDurationSeconds })
    })
      .then((result) => {
        if (result.claimed > 0) {
          options.logger.info(result, "Processed Commerce reservation batch");
        }
      })
      .catch((error: unknown) => {
        options.logger.error(
          { errorCode: errorCode(error) },
          "Commerce reservation worker batch failed"
        );
      })
      .finally(() => {
        activeRun = undefined;
      });
    return activeRun;
  };

  void run();
  const timer = setInterval(() => void run(), options.pollIntervalMs ?? 5000);
  timer.unref();

  return async () => {
    clearInterval(timer);
    if (activeRun) await activeRun;
  };
}
