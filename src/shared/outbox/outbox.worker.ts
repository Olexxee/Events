import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { createLogger } from "../../infrastructure/logging/logger.js";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { expireAccessRecords } from "../../modules/event-access/event-access.db.js";
import { AppError } from "../errors/app-error.js";
import { EmailDeliveryError } from "../email/email.service.js";
import {
  decryptInvitationToken,
  type EncryptedInvitationToken
} from "../../modules/event-access/event-access.token-crypto.js";
import {
  sendInvitationEmail,
  type InvitationEmailInput
} from "../../modules/event-access/event-access.email.js";

const prisma = getPrismaClient();
const MAX_ATTEMPTS = 8;
const RETRY_DELAYS_MS = [
  60_000,
  5 * 60_000,
  15 * 60_000,
  60 * 60_000,
  6 * 60 * 60_000,
  12 * 60 * 60_000,
  24 * 60 * 60_000
];

const encryptedTokenSchema = z.object({
  version: z.literal(1),
  algorithm: z.literal("A256GCM"),
  iv: z.string(),
  ciphertext: z.string(),
  authTag: z.string()
});

const invitationPayloadSchema = z.object({
  eventId: z.string().uuid(),
  invitationId: z.string().uuid(),
  recipientUserId: z.string().uuid(),
  expiresAt: z.string().datetime(),
  encryptedToken: encryptedTokenSchema
});

type ClaimedOutboxMessage = {
  id: string;
  aggregateId: string;
  payload: Prisma.JsonValue;
  attempts: number;
};

type WorkerLogger = ReturnType<typeof createLogger>;
type InvitationEmailSender = (input: InvitationEmailInput) => Promise<void>;

export interface ProcessOutboxBatchOptions {
  batchSize?: number;
  logger?: WorkerLogger;
  sendInvitationEmail?: InvitationEmailSender;
}

function safeErrorCode(error: unknown): string {
  if (error instanceof EmailDeliveryError) return error.code;
  if (error instanceof AppError) return error.code;
  if (error instanceof z.ZodError) return "INVALID_INVITATION_DELIVERY_PAYLOAD";
  return "INVITATION_EMAIL_DELIVERY_FAILED";
}

async function claimMessages(
  batchSize: number
): Promise<ClaimedOutboxMessage[]> {
  return prisma.$transaction((tx) =>
    tx.$queryRaw<ClaimedOutboxMessage[]>`
      WITH candidates AS (
        SELECT id
        FROM outbox_messages
        WHERE
          event_type = 'EventInvitationIssued'
          AND processed_at IS NULL
          AND failed_at IS NULL
          AND available_at <= CURRENT_TIMESTAMP
        ORDER BY occurred_at ASC, id ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE outbox_messages AS message
      SET
        attempts = message.attempts + 1,
        available_at = CURRENT_TIMESTAMP + INTERVAL '5 minutes'
      FROM candidates
      WHERE message.id = candidates.id
      RETURNING
        message.id,
        message.aggregate_id AS "aggregateId",
        message.payload,
        message.attempts
    `
  );
}

async function markProcessed(
  messageId: string,
  lastError: string | null = null
): Promise<void> {
  await prisma.outboxMessage.update({
    where: { id: messageId },
    data: { processedAt: new Date(), lastError }
  });
}

async function markNotDeliverable(
  message: ClaimedOutboxMessage,
  deliveryStatus: "FAILED" | "NOT_APPLICABLE",
  errorCode: string
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.eventInvitation.updateMany({
      where: {
        id: message.aggregateId,
        deliveryStatus: "QUEUED",
        ...(deliveryStatus === "FAILED"
          ? { status: "PENDING", expiresAt: { lte: new Date() } }
          : {})
      },
      data: {
        ...(deliveryStatus === "FAILED" ? { status: "EXPIRED" } : {}),
        deliveryStatus,
        deliveryErrorCode:
          deliveryStatus === "FAILED" ? errorCode : null
      }
    });
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: { processedAt: new Date(), lastError: errorCode }
    });
  });
}

async function markFailed(
  message: ClaimedOutboxMessage,
  errorCode: string
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.eventInvitation.updateMany({
      where: {
        id: message.aggregateId,
        deliveryStatus: "QUEUED"
      },
      data: {
        deliveryStatus: "FAILED",
        deliveryErrorCode: errorCode
      }
    });
    await tx.outboxMessage.update({
      where: { id: message.id },
      data: { failedAt: new Date(), lastError: errorCode }
    });
  });
}

async function scheduleRetry(
  message: ClaimedOutboxMessage,
  errorCode: string
): Promise<void> {
  const delay =
    RETRY_DELAYS_MS[Math.min(message.attempts - 1, RETRY_DELAYS_MS.length - 1)] ??
    RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]!;
  await prisma.outboxMessage.update({
    where: { id: message.id },
    data: {
      availableAt: new Date(Date.now() + delay),
      lastError: errorCode
    }
  });
}

async function processMessage(
  message: ClaimedOutboxMessage,
  sender: InvitationEmailSender,
  logger: WorkerLogger
): Promise<"sent" | "skipped" | "retry" | "failed"> {
  try {
    const payload = invitationPayloadSchema.parse(message.payload);
    if (payload.invitationId !== message.aggregateId) {
      await markFailed(message, "INVALID_INVITATION_DELIVERY_PAYLOAD");
      return "failed";
    }

    const invitation = await prisma.eventInvitation.findUnique({
      where: { id: message.aggregateId },
      select: {
        id: true,
        eventId: true,
        recipientUserId: true,
        status: true,
        deliveryStatus: true,
        expiresAt: true,
        event: {
          select: {
            title: true,
            timezone: true
          }
        },
        organization: { select: { name: true } },
        recipient: { select: { email: true } }
      }
    });

    if (!invitation) {
      await markFailed(message, "INVITATION_NOT_FOUND");
      return "failed";
    }
    if (
      payload.eventId !== invitation.eventId ||
      payload.recipientUserId !== invitation.recipientUserId
    ) {
      await markFailed(message, "INVALID_INVITATION_DELIVERY_PAYLOAD");
      return "failed";
    }

    if (
      invitation.status !== "PENDING" ||
      invitation.expiresAt <= new Date()
    ) {
      const stillPending = invitation.status === "PENDING";
      await markNotDeliverable(
        message,
        stillPending ? "FAILED" : "NOT_APPLICABLE",
        "INVITATION_NOT_DELIVERABLE"
      );
      return "skipped";
    }

    if (invitation.deliveryStatus !== "QUEUED") {
      await markProcessed(message.id);
      return "skipped";
    }

    const token = decryptInvitationToken(
      payload.encryptedToken as EncryptedInvitationToken,
      invitation.id
    );
    const frontendUrl = (
      process.env.FRONTEND_URL ?? "http://localhost:5173"
    ).replace(/\/$/, "");
    const invitationUrl = `${frontendUrl}/event-invitations/accept#token=${encodeURIComponent(token)}`;

    await sender({
      to: invitation.recipient.email,
      eventTitle: invitation.event.title,
      organizationName: invitation.organization.name,
      invitationUrl,
      expiresAt: invitation.expiresAt,
      timezone: invitation.event.timezone
    });

    await prisma.$transaction(async (tx) => {
      await tx.eventInvitation.updateMany({
        where: {
          id: invitation.id,
          deliveryStatus: "QUEUED"
        },
        data: {
          deliveryStatus: "SENT",
          deliverySentAt: new Date(),
          deliveryErrorCode: null
        }
      });
      await tx.outboxMessage.update({
        where: { id: message.id },
        data: { processedAt: new Date(), lastError: null }
      });
    });
    logger.info(
      { invitationId: invitation.id },
      "Invitation email accepted by the configured provider"
    );
    return "sent";
  } catch (error) {
    const errorCode = safeErrorCode(error);
    const permanent =
      errorCode === "INVALID_INVITATION_DELIVERY_PAYLOAD" ||
      errorCode === "INVALID_INVITATION_TOKEN_PAYLOAD" ||
      errorCode === "INVITATION_NOT_FOUND";
    if (permanent || message.attempts >= MAX_ATTEMPTS) {
      await markFailed(message, errorCode);
      logger.error(
        {
          invitationId: message.aggregateId,
          attempts: message.attempts,
          errorCode
        },
        "Invitation email delivery permanently failed"
      );
      return "failed";
    }

    await scheduleRetry(message, errorCode);
    logger.error(
      {
        invitationId: message.aggregateId,
        attempts: message.attempts,
        errorCode
      },
      "Invitation email delivery will be retried"
    );
    return "retry";
  }
}

export async function processOutboxBatch(
  options: ProcessOutboxBatchOptions = {}
): Promise<{
  claimed: number;
  sent: number;
  skipped: number;
  retried: number;
  failed: number;
}> {
  const logger = options.logger ?? createLogger("info");
  const sender = options.sendInvitationEmail ?? sendInvitationEmail;
  const batchSize = Math.min(Math.max(options.batchSize ?? 10, 1), 100);
  const messages = await claimMessages(batchSize);
  const result = {
    claimed: messages.length,
    sent: 0,
    skipped: 0,
    retried: 0,
    failed: 0
  };

  for (const message of messages) {
    const outcome = await processMessage(message, sender, logger);
    if (outcome === "sent") result.sent += 1;
    if (outcome === "skipped") result.skipped += 1;
    if (outcome === "retry") result.retried += 1;
    if (outcome === "failed") result.failed += 1;
  }
  return result;
}

export function startOutboxWorker(options: {
  logger: WorkerLogger;
  pollIntervalMs: number;
}): () => Promise<void> {
  let activeRun: Promise<void> | undefined;
  let lastExpirySweepAt = 0;
  const run = () => {
    if (activeRun) return activeRun;
    activeRun = (async () => {
      if (Date.now() - lastExpirySweepAt >= 60_000) {
        await expireAccessRecords();
        lastExpirySweepAt = Date.now();
      }
      const result = await processOutboxBatch({ logger: options.logger });
      if (result.claimed > 0) {
        options.logger.info(result, "Outbox batch completed");
      }
    })()
      .catch(() => {
        options.logger.error(
          { errorCode: "OUTBOX_BATCH_FAILED" },
          "Outbox batch could not be processed"
        );
      })
      .finally(() => {
        activeRun = undefined;
      });
    return activeRun;
  };

  void run();
  const timer = setInterval(() => void run(), options.pollIntervalMs);
  timer.unref();

  return async () => {
    clearInterval(timer);
    if (activeRun) await activeRun;
  };
}
