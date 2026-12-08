import { Prisma } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";

const prisma = getPrismaClient();

export async function listDeadLetterReleases(input: { limit: number }) {
  const commands = await prisma.commerceSagaCommand.findMany({
    where: { commandType: "RELEASE", status: "DEAD_LETTER" },
    orderBy: [{ failedAt: "asc" }, { id: "asc" }],
    take: input.limit,
    select: {
      id: true,
      orderId: true,
      reservationGroupId: true,
      status: true,
      attempts: true,
      maxAttempts: true,
      lastErrorCode: true,
      failedAt: true,
      updatedAt: true,
      reservationGroup: {
        select: { status: true, sourceHoldReference: true }
      }
    }
  });

  return commands.map((command) => ({
    ...command,
    reservationGroup: command.reservationGroup
      ? {
          status: command.reservationGroup.status,
          hasSourceHold: Boolean(command.reservationGroup.sourceHoldReference)
        }
      : null
  }));
}

export async function retryDeadLetterRelease(input: {
  commandId: string;
  actorUserId: string;
  requestId: string | null;
  reason: string;
}) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM commerce_saga_commands
      WHERE id = ${input.commandId}::uuid
      FOR UPDATE
    `);
    if (!rows.length) {
      throw new AppError(
        "COMMERCE_COMMAND_NOT_FOUND",
        "Command was not found",
        404
      );
    }

    const command = await tx.commerceSagaCommand.findUniqueOrThrow({
      where: { id: input.commandId },
      include: {
        order: {
          select: { id: true, status: true, customerUserId: true }
        },
        reservationGroup: {
          select: { id: true, status: true, sourceHoldReference: true }
        }
      }
    });

    if (command.commandType !== "RELEASE" || command.status !== "DEAD_LETTER") {
      throw new AppError(
        "COMMERCE_COMMAND_NOT_RECOVERABLE",
        "Only dead-lettered release commands can be retried",
        409
      );
    }
    if (
      command.order.status !== "COMPENSATING" ||
      !command.reservationGroup ||
      command.reservationGroup.status !== "COMPENSATION_REQUIRED" ||
      !command.reservationGroup.sourceHoldReference
    ) {
      throw new AppError(
        "COMMERCE_RELEASE_NO_LONGER_REQUIRED",
        "The order or reservation group is no longer eligible for release recovery",
        409
      );
    }

    const payload =
      typeof command.payload === "object" &&
      command.payload !== null &&
      !Array.isArray(command.payload)
        ? command.payload
        : null;
    const holdId = payload && "holdId" in payload ? payload.holdId : null;
    const customerUserId =
      payload && "customerUserId" in payload ? payload.customerUserId : null;

    if (
      typeof holdId !== "string" ||
      holdId !== command.reservationGroup.sourceHoldReference ||
      typeof customerUserId !== "string" ||
      customerUserId !== command.order.customerUserId
    ) {
      throw new AppError(
        "COMMERCE_RELEASE_PAYLOAD_INVALID",
        "The release command does not match its reservation",
        409
      );
    }

    await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM ticket_holds WHERE id = ${holdId}::uuid FOR UPDATE
    `);
    const hold = await tx.ticketHold.findUnique({
      where: { id: holdId },
      select: { id: true, userId: true, status: true }
    });
    if (
      !hold ||
      hold.userId !== customerUserId ||
      hold.status !== "ACTIVE"
    ) {
      throw new AppError(
        "COMMERCE_RELEASE_HOLD_NOT_ACTIVE",
        "Only an active hold owned by the order customer can be released",
        409
      );
    }

    const recoveryIdempotencyKey = `commerce-release-recovery:${command.id}`;
    const activeRelease = await tx.commerceSagaCommand.findFirst({
      where: {
        reservationGroupId: command.reservationGroupId,
        commandType: "RELEASE",
        status: { in: ["PENDING", "PROCESSING", "RETRY"] }
      },
      select: { id: true }
    });
    if (activeRelease) {
      throw new AppError(
        "COMMERCE_RELEASE_RECOVERY_ALREADY_QUEUED",
        "A release command is already active for this reservation",
        409
      );
    }

    const existingRecovery = await tx.commerceSagaCommand.findUnique({
      where: { idempotencyKey: recoveryIdempotencyKey },
      select: { id: true }
    });
    if (existingRecovery) {
      throw new AppError(
        "COMMERCE_RELEASE_RECOVERY_ALREADY_CREATED",
        "This dead-letter command has already been recovered",
        409
      );
    }

    const recoveryCommand = await tx.commerceSagaCommand.create({
      data: {
        orderId: command.orderId,
        reservationGroupId: command.reservationGroupId,
        commandType: "RELEASE",
        idempotencyKey: recoveryIdempotencyKey,
        status: "RETRY",
        payload: { holdId, customerUserId },
        maxAttempts: command.maxAttempts,
        availableAt: new Date()
      }
    });

    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "USER",
        action: "COMMERCE_RELEASE_COMMAND_RETRIED",
        resourceType: "COMMERCE_SAGA_COMMAND",
        resourceId: command.id,
        requestId: input.requestId,
        metadata: {
          recoveryCommandId: recoveryCommand.id,
          orderId: command.orderId,
          reservationGroupId: command.reservationGroupId,
          sourceAttempts: command.attempts,
          sourceMaxAttempts: command.maxAttempts,
          reason: input.reason
        }
      }
    });

    await tx.commerceOrderTransition.create({
      data: {
        orderId: command.orderId,
        fromStatus: "COMPENSATING",
        toStatus: "COMPENSATING",
        reasonCode: "OPERATOR_RELEASE_RECOVERY_QUEUED",
        actorType: "USER",
        actorId: input.actorUserId,
        requestId: input.requestId,
        metadata: {
          commandId: command.id,
          recoveryCommandId: recoveryCommand.id,
          reservationGroupId: command.reservationGroupId,
          reason: input.reason
        }
      }
    });

    return {
      commandId: recoveryCommand.id,
      sourceCommandId: command.id,
      status: "RETRY" as const
    };
  });
}
