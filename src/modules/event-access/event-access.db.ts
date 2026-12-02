import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { enqueueOutboxMessage } from "../../shared/outbox/outbox.repository.js";
import { encryptInvitationToken } from "./event-access.token-crypto.js";

const prisma = getPrismaClient();
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const fail = (code: string, message: string, status = 409): never => {
  throw new AppError(code, message, status);
};

function decodePageCursor(value?: string): string | null {
  if (!value) return null;
  try {
    const id = Buffer.from(value, "base64url").toString("utf8");
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        id
      )
    ) {
      throw new Error("Invalid cursor payload");
    }
    return id;
  } catch {
    throw new AppError(
      "INVALID_PAGE_CURSOR",
      "The page cursor is invalid",
      400
    );
  }
}

function paginated<T extends { id: string }>(rows: T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    pageInfo: {
      hasMore,
      nextCursor:
        hasMore && last ? Buffer.from(last.id).toString("base64url") : null
    }
  };
}

async function activeEvent(tx: Prisma.TransactionClient, eventId: string) {
  const event = await tx.event.findUnique({
    where: { id: eventId },
    include: {
      schedules: true,
      organization: { select: { status: true } },
      accessHolds: { where: { releasedAt: null }, take: 1 }
    }
  });
  if (!event) throw new AppError("EVENT_NOT_FOUND", "Event was not found", 404);
  if (event.status === "DRAFT")
    throw new AppError("EVENT_NOT_FOUND", "Event was not found", 404);
  if (
    !["PUBLISHED", "SALES_PAUSED", "ONGOING"].includes(event.status) ||
    event.organization.status !== "ACTIVE"
  )
    fail("EVENT_ACCESS_CLOSED", "Event access is not available");
  const organizerApproval = await tx.organizerApplication.findFirst({
    where: { organizationId: event.organizationId, status: "APPROVED" },
    select: { id: true }
  });
  if (!organizerApproval)
    fail(
      "ORGANIZER_APPROVAL_REQUIRED",
      "Organizer approval is no longer active",
      403
    );
  if (event.moderationStatus !== "CLEAR")
    fail("EVENT_ACCESS_RESTRICTED", "Event access is restricted", 403);
  if (event.accessHolds.length > 0)
    fail("EVENT_ACCESS_ON_HOLD", "Event access is temporarily restricted", 403);
  const endsAt = event.schedules.reduce<Date | null>(
    (latest, item) => (!latest || item.endsAt > latest ? item.endsAt : latest),
    null
  );
  if (!endsAt || endsAt <= new Date())
    throw new AppError(
      "EVENT_ACCESS_CLOSED",
      "The event access window has ended",
      409
    );
  return { event, grantExpiry: endsAt };
}

async function assertManager(
  tx: Prisma.TransactionClient,
  organizationId: string,
  eventId: string,
  userId: string
) {
  const membership = await tx.organizationMembership.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: {
      role: true,
      status: true,
      organization: { select: { status: true } }
    }
  });
  if (
    !membership ||
    membership.status !== "ACTIVE" ||
    !["OWNER", "ADMIN"].includes(membership.role) ||
    membership.organization.status !== "ACTIVE"
  )
    fail(
      "EVENT_ACCESS_FORBIDDEN",
      "Active organization owners or admins may manage event access",
      403
    );
  const approval = await tx.organizerApplication.findFirst({
    where: { organizationId, status: "APPROVED" },
    select: { id: true }
  });
  if (!approval)
    fail(
      "ORGANIZER_APPROVAL_REQUIRED",
      "The organization is not approved to manage events",
      403
    );
  const event = await tx.event.findFirst({
    where: { id: eventId, organizationId },
    select: { id: true }
  });
  if (!event) fail("EVENT_NOT_FOUND", "Event was not found", 404);
}

async function createGrant(
  tx: Prisma.TransactionClient,
  input: {
    eventId: string;
    organizationId: string;
    userId: string;
    source: "INVITATION" | "ACCESS_REQUEST" | "PLATFORM";
    sourceId: string;
    expiresAt: Date;
  }
) {
  const existing = await tx.eventAccessGrant.findFirst({
    where: {
      eventId: input.eventId,
      userId: input.userId,
      status: "ACTIVE",
      expiresAt: { gt: new Date() }
    }
  });
  if (existing) {
    const currentEvent = await tx.event.findUniqueOrThrow({
      where: { id: input.eventId },
      select: { visibility: true, accessPolicy: true }
    });
    const invitationRequired =
      currentEvent.visibility === "INVITATION_ONLY" ||
      currentEvent.accessPolicy === "INVITATION_ONLY";
    if (
      input.source === "ACCESS_REQUEST" &&
      currentEvent.accessPolicy === "APPROVAL_REQUIRED" &&
      existing.source === "INVITATION"
    ) {
      const updated = await tx.eventAccessGrant.update({
        where: { id: existing.id },
        data: { canCheckout: true }
      });
      await tx.outboxMessage.create({
        data: {
          aggregateType: "event_access_grant",
          aggregateId: updated.id,
          eventType: "EventAccessGrantUpdated",
          deduplicationKey: `event.access.checkout-enabled:${updated.id}:${input.sourceId}`,
          payload: {
            eventId: input.eventId,
            grantId: updated.id,
            canCheckout: true,
            sourceId: input.sourceId
          }
        }
      });
      return updated;
    }
    if (!invitationRequired || existing.source !== "ACCESS_REQUEST")
      return existing;
    await tx.eventAccessGrant.update({
      where: { id: existing.id },
      data: {
        status: "REVOKED",
        revokedAt: new Date(),
        revokeReason: "Access policy changed to invitation-only"
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "event_access_grant",
        aggregateId: existing.id,
        eventType: "EventAccessRevoked",
        deduplicationKey: `event.access.policy-revoked:${existing.id}`,
        payload: {
          eventId: input.eventId,
          grantId: existing.id,
          reason: "POLICY_CHANGED"
        }
      }
    });
  }
  const currentEvent = await tx.event.findUniqueOrThrow({
    where: { id: input.eventId },
    select: { accessPolicy: true }
  });
  const grant = await tx.eventAccessGrant.create({
    data: {
      ...input,
      canViewDetails: true,
      canCheckout: !(
        input.source === "INVITATION" &&
        currentEvent.accessPolicy === "APPROVAL_REQUIRED"
      )
    }
  });
  await tx.outboxMessage.create({
    data: {
      aggregateType: "event_access_grant",
      aggregateId: grant.id,
      eventType: "EventAccessGranted",
      deduplicationKey: `event.access.granted:${grant.id}`,
      payload: {
        eventId: input.eventId,
        userId: input.userId,
        grantId: grant.id
      }
    }
  });
  return grant;
}

export async function submitRequest(
  eventId: string,
  userId: string,
  message?: string
) {
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { status: true }
    });
    if (!user || user.status !== "ACTIVE")
      fail("ACCOUNT_INACTIVE", "An active account is required", 403);
    const { event } = await activeEvent(tx, eventId);
    if (event.accessPolicy !== "APPROVAL_REQUIRED")
      fail(
        "ACCESS_REQUEST_NOT_ALLOWED",
        "This event does not accept access requests",
        400
      );

    // Serialize submissions for this event/user pair so concurrent requests cannot create duplicate pending rows.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${eventId}), hashtext(${userId}))::text AS lock_result`;
    const pendingRequest = await tx.eventAccessRequest.findFirst({
      where: { eventId, requesterUserId: userId, status: "SUBMITTED" },
      select: { id: true }
    });
    if (pendingRequest)
      fail(
        "ACCESS_REQUEST_ALREADY_PENDING",
        "You already have a pending access request for this event",
        409
      );

    if (event.visibility === "INVITATION_ONLY") {
      const invitationGrant = await tx.eventAccessGrant.findFirst({
        where: {
          eventId,
          userId,
          source: "INVITATION",
          status: "ACTIVE",
          expiresAt: { gt: new Date() }
        },
        select: { id: true }
      });
      if (!invitationGrant)
        fail(
          "INVITATION_REQUIRED",
          "This event requires an organizer invitation before requesting checkout approval",
          403
        );
    }
    const existingGrant = await tx.eventAccessGrant.findFirst({
      where: {
        eventId,
        userId,
        status: "ACTIVE",
        expiresAt: { gt: new Date() }
      },
      select: { id: true, canCheckout: true }
    });
    if (existingGrant?.canCheckout)
      fail(
        "ACCESS_ALREADY_GRANTED",
        "You already have checkout access to this event"
      );
    const request = await tx.eventAccessRequest.create({
      data: {
        eventId,
        organizationId: event.organizationId,
        requesterUserId: userId,
        ...(message ? { message } : {})
      },
      select: {
        id: true,
        eventId: true,
        status: true,
        message: true,
        createdAt: true
      }
    });
    await tx.auditLog.create({
      data: {
        actorId: userId,
        actorType: "user",
        action: "event.access.requested",
        resourceType: "event_access_request",
        resourceId: request.id
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "event_access_request",
        aggregateId: request.id,
        eventType: "EventAccessRequested",
        deduplicationKey: `event.access.requested:${request.id}`,
        payload: {
          eventId,
          organizationId: event.organizationId,
          requestId: request.id,
          requesterUserId: userId
        }
      }
    });
    return request;
  });
}

export async function myAccess(eventId: string, userId: string) {
  return prisma.$transaction(async (tx) => {
    const { event } = await activeEvent(tx, eventId);
    const grant = await tx.eventAccessGrant.findFirst({
      where: {
        eventId,
        userId,
        status: "ACTIVE",
        expiresAt: { gt: new Date() },
        ...(event.visibility === "INVITATION_ONLY" ||
        event.accessPolicy === "INVITATION_ONLY"
          ? { source: { in: ["INVITATION", "PLATFORM"] } }
          : {})
      },
      select: {
        id: true,
        canViewDetails: true,
        canCheckout: true,
        expiresAt: true,
        source: true
      }
    });
    const request = await tx.eventAccessRequest.findFirst({
      where: { eventId, requesterUserId: userId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        status: true,
        message: true,
        decisionReason: true,
        createdAt: true
      }
    });
    const invitation = await tx.eventInvitation.findFirst({
      where: {
        eventId,
        recipientUserId: userId,
        status: "PENDING",
        expiresAt: { gt: new Date() }
      },
      select: { id: true, expiresAt: true }
    });
    if (event.visibility === "INVITATION_ONLY" && !grant && !invitation)
      fail("EVENT_NOT_FOUND", "Event was not found", 404);
    const allowedWithoutGrant =
      event.visibility !== "INVITATION_ONLY" && event.accessPolicy === "OPEN";
    return {
      eventId,
      visibility: event.visibility,
      accessPolicy: event.accessPolicy,
      canViewDetails: allowedWithoutGrant || Boolean(grant?.canViewDetails),
      canCheckout:
        event.status !== "SALES_PAUSED" &&
        ((event.accessPolicy === "OPEN" &&
          event.visibility !== "INVITATION_ONLY") ||
          (Boolean(grant?.canCheckout) &&
            (event.accessPolicy !== "APPROVAL_REQUIRED" ||
              grant?.source === "PLATFORM" ||
              request?.status === "APPROVED"))),
      grant,
      request,
      pendingInvitation: Boolean(invitation)
    };
  });
}

export async function withdrawRequest(requestId: string, userId: string) {
  return prisma.$transaction(async (tx) => {
    const changed = await tx.eventAccessRequest.updateMany({
      where: { id: requestId, requesterUserId: userId, status: "SUBMITTED" },
      data: { status: "WITHDRAWN", withdrawnAt: new Date() }
    });
    if (changed.count !== 1)
      fail(
        "ACCESS_REQUEST_NOT_WITHDRAWABLE",
        "The request does not exist or is no longer pending",
        404
      );
    await tx.auditLog.create({
      data: {
        actorId: userId,
        actorType: "user",
        action: "event.access.request.withdrawn",
        resourceType: "event_access_request",
        resourceId: requestId
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "event_access_request",
        aggregateId: requestId,
        eventType: "EventAccessRequestWithdrawn",
        deduplicationKey: `event.access.request.withdrawn:${requestId}`,
        payload: { requestId, requesterUserId: userId }
      }
    });
    return { id: requestId, status: "WITHDRAWN" as const };
  });
}

export async function listRequests(
  eventId: string,
  organizationId: string,
  actorId: string,
  options: { cursor?: string; limit: number }
) {
  return prisma.$transaction(async (tx) => {
    await assertManager(tx, organizationId, eventId, actorId);
    const cursor = decodePageCursor(options.cursor);
    const rows = await tx.eventAccessRequest.findMany({
      where: {
        eventId,
        organizationId,
        status: "SUBMITTED"
      },
      select: {
        id: true,
        status: true,
        message: true,
        createdAt: true,
        requester: {
          select: {
            id: true,
            email: true,
            profile: { select: { displayName: true } }
          }
        }
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: options.limit + 1
    });
    return paginated(rows, options.limit);
  });
}

export async function listInvitations(
  eventId: string,
  organizationId: string,
  actorId: string,
  options: {
    cursor?: string;
    limit: number;
    status?: "PENDING" | "ACCEPTED" | "DECLINED" | "EXPIRED" | "REVOKED";
  }
) {
  return prisma.$transaction(async (tx) => {
    await assertManager(tx, organizationId, eventId, actorId);
    const cursor = decodePageCursor(options.cursor);
    const rows = await tx.eventInvitation.findMany({
      where: {
        eventId,
        organizationId,
        ...(options.status ? { status: options.status } : {})
      },
      select: {
        id: true,
        status: true,
        expiresAt: true,
        acceptedAt: true,
        declinedAt: true,
        revokedAt: true,
        deliveryStatus: true,
        deliverySentAt: true,
        deliveryErrorCode: true,
        createdAt: true,
        recipient: {
          select: {
            id: true,
            email: true,
            profile: { select: { displayName: true } }
          }
        },
        issuer: {
          select: {
            id: true,
            email: true,
            profile: { select: { displayName: true } }
          }
        }
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: options.limit + 1
    });
    return paginated(rows, options.limit);
  });
}

export async function listGrants(
  eventId: string,
  organizationId: string,
  actorId: string,
  options: {
    cursor?: string;
    limit: number;
    status?: "ACTIVE" | "REVOKED" | "EXPIRED";
  }
) {
  return prisma.$transaction(async (tx) => {
    await assertManager(tx, organizationId, eventId, actorId);
    const cursor = decodePageCursor(options.cursor);
    const rows = await tx.eventAccessGrant.findMany({
      where: {
        eventId,
        organizationId,
        ...(options.status ? { status: options.status } : {})
      },
      select: {
        id: true,
        status: true,
        source: true,
        sourceId: true,
        canViewDetails: true,
        canCheckout: true,
        expiresAt: true,
        revokedAt: true,
        revokeReason: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            email: true,
            profile: { select: { displayName: true } }
          }
        }
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: options.limit + 1
    });
    return paginated(rows, options.limit);
  });
}

export async function decideRequest(input: {
  requestId: string;
  organizationId: string;
  eventId: string;
  actorId: string;
  decision: "APPROVED" | "REJECTED";
  reason: string;
}) {
  return prisma.$transaction(async (tx) => {
    await assertManager(tx, input.organizationId, input.eventId, input.actorId);
    const { event, grantExpiry } = await activeEvent(tx, input.eventId);
    if (event.accessPolicy !== "APPROVAL_REQUIRED")
      fail(
        "ACCESS_REQUEST_POLICY_CHANGED",
        "This event no longer accepts access requests"
      );
    const request = await tx.eventAccessRequest.findFirst({
      where: {
        id: input.requestId,
        eventId: input.eventId,
        organizationId: input.organizationId,
        status: "SUBMITTED"
      }
    });
    if (!request)
      throw new AppError(
        "ACCESS_REQUEST_NOT_REVIEWABLE",
        "The request is missing or no longer pending",
        404
      );
    const changed = await tx.eventAccessRequest.updateMany({
      where: { id: request.id, status: "SUBMITTED" },
      data: {
        status: input.decision,
        decisionReason: input.reason,
        decidedByUserId: input.actorId,
        decidedAt: new Date()
      }
    });
    if (changed.count !== 1)
      fail(
        "ACCESS_REQUEST_NOT_REVIEWABLE",
        "The request has already been decided"
      );
    if (input.decision === "APPROVED") {
      await createGrant(tx, {
        eventId: event.id,
        organizationId: event.organizationId,
        userId: request.requesterUserId,
        source: "ACCESS_REQUEST",
        sourceId: request.id,
        expiresAt: grantExpiry
      });
    }
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        actorType: "user",
        action: `event.access.request.${input.decision.toLowerCase()}`,
        resourceType: "event_access_request",
        resourceId: request.id,
        metadata: { reason: input.reason }
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "event_access_request",
        aggregateId: request.id,
        eventType:
          input.decision === "APPROVED"
            ? "EventAccessRequestApproved"
            : "EventAccessRequestRejected",
        deduplicationKey: `event.access.request.decision:${request.id}`,
        payload: {
          eventId: event.id,
          requestId: request.id,
          requesterUserId: request.requesterUserId,
          decision: input.decision,
          reason: input.reason
        }
      }
    });
    return { id: request.id, status: input.decision };
  });
}

export async function issueInvitation(input: {
  eventId: string;
  organizationId: string;
  actorId: string;
  recipientEmail: string;
  expiresInDays?: number;
}) {
  const rawToken = randomBytes(32).toString("base64url");
  const tokenDigest = digest(rawToken);
  const invitationId = randomUUID();
  const result = await prisma.$transaction(async (tx) => {
    await assertManager(tx, input.organizationId, input.eventId, input.actorId);
    const { event } = await activeEvent(tx, input.eventId);
    const recipient = await tx.user.findUnique({
      where: { email: input.recipientEmail.toLowerCase() },
      select: { id: true, emailVerifiedAt: true, status: true }
    });
    if (
      !recipient ||
      !recipient.emailVerifiedAt ||
      recipient.status !== "ACTIVE"
    ) {
      throw new AppError(
        "INVITATION_RECIPIENT_UNAVAILABLE",
        "A verified, active Events account is required",
        400
      );
    }
    const encryptedToken = encryptInvitationToken(rawToken, invitationId);
    const expiresAt = new Date(
      Math.min(
        Date.now() + Math.min(input.expiresInDays ?? 7, 7) * 86400000,
        Math.max(
          ...event.schedules.map((schedule) => schedule.endsAt.getTime())
        )
      )
    );
    if (expiresAt <= new Date()) {
      fail("EVENT_ACCESS_CLOSED", "The event access window has ended");
    }

    const invitation = await tx.eventInvitation.create({
      data: {
        id: invitationId,
        eventId: event.id,
        organizationId: event.organizationId,
        recipientUserId: recipient.id,
        issuedByUserId: input.actorId,
        tokenDigest,
        deliveryStatus: "QUEUED",
        expiresAt
      },
      select: {
        id: true,
        eventId: true,
        status: true,
        expiresAt: true,
        deliveryStatus: true,
        deliverySentAt: true,
        deliveryErrorCode: true
      }
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        actorType: "user",
        action: "event.access.invitation.issued",
        resourceType: "event_invitation",
        resourceId: invitation.id,
        metadata: { recipientUserId: recipient.id }
      }
    });
    await enqueueOutboxMessage(tx, {
      aggregateType: "event_invitation",
      aggregateId: invitation.id,
      eventType: "EventInvitationIssued",
      deduplicationKey: `event.access.invitation.issued:${invitation.id}`,
      payload: {
        eventId: event.id,
        invitationId: invitation.id,
        recipientUserId: recipient.id,
        expiresAt: invitation.expiresAt.toISOString(),
        encryptedToken: {
          version: encryptedToken.version,
          algorithm: encryptedToken.algorithm,
          iv: encryptedToken.iv,
          ciphertext: encryptedToken.ciphertext,
          authTag: encryptedToken.authTag
        }
      }
    });
    return invitation;
  });
  return { invitation: result, token: rawToken };
}

export async function resendInvitation(input: {
  invitationId: string;
  eventId: string;
  organizationId: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    await assertManager(tx, input.organizationId, input.eventId, input.actorId);
    const invitation = await tx.eventInvitation.findFirst({
      where: {
        id: input.invitationId,
        eventId: input.eventId,
        organizationId: input.organizationId
      },
      select: {
        id: true,
        status: true,
        deliveryStatus: true,
        expiresAt: true,
        recipientUserId: true
      }
    });
    if (!invitation) {
      throw new AppError(
        "INVITATION_NOT_FOUND",
        "Invitation was not found",
        404
      );
    }
    if (invitation.status !== "PENDING" || invitation.expiresAt <= new Date()) {
      fail(
        "INVITATION_NOT_RESENDABLE",
        "Only unexpired pending invitations can be resent"
      );
    }
    if (invitation.deliveryStatus !== "FAILED") {
      fail(
        "INVITATION_DELIVERY_NOT_FAILED",
        "Only failed invitation deliveries can be resent"
      );
    }

    const recentRetries = await tx.outboxMessage.count({
      where: {
        aggregateType: "event_invitation",
        aggregateId: invitation.id,
        eventType: "EventInvitationIssued",
        deduplicationKey: {
          startsWith: `event.access.invitation.delivery-retry:${invitation.id}:`
        },
        occurredAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
      }
    });
    if (recentRetries >= 3) {
      fail(
        "INVITATION_RESEND_RATE_LIMITED",
        "This invitation has reached its resend limit for the last 24 hours",
        429
      );
    }

    const originalMessage = await tx.outboxMessage.findFirst({
      where: {
        aggregateType: "event_invitation",
        aggregateId: invitation.id,
        eventType: "EventInvitationIssued"
      },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      select: { payload: true }
    });
    const originalPayload = originalMessage?.payload;
    if (
      !originalPayload ||
      typeof originalPayload !== "object" ||
      !("encryptedToken" in originalPayload)
    ) {
      fail(
        "INVITATION_TOKEN_UNAVAILABLE",
        "This legacy invitation cannot be resent. Revoke it and issue a new invitation.",
        409
      );
    }

    const transitioned = await tx.eventInvitation.updateMany({
      where: {
        id: invitation.id,
        status: "PENDING",
        deliveryStatus: "FAILED",
        expiresAt: { gt: new Date() }
      },
      data: {
        deliveryStatus: "QUEUED",
        deliverySentAt: null,
        deliveryErrorCode: null
      }
    });
    if (transitioned.count !== 1) {
      fail(
        "INVITATION_DELIVERY_STATE_CHANGED",
        "Invitation delivery state changed before it could be resent"
      );
    }
    await enqueueOutboxMessage(tx, {
      aggregateType: "event_invitation",
      aggregateId: invitation.id,
      eventType: "EventInvitationIssued",
      deduplicationKey: `event.access.invitation.delivery-retry:${invitation.id}:${randomUUID()}`,
      payload: originalPayload as Prisma.InputJsonValue
    });
    const updated = await tx.eventInvitation.findUniqueOrThrow({
      where: { id: invitation.id },
      select: {
        id: true,
        status: true,
        expiresAt: true,
        deliveryStatus: true,
        deliverySentAt: true,
        deliveryErrorCode: true
      }
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        actorType: "user",
        action: "event.access.invitation.delivery.requeued",
        resourceType: "event_invitation",
        resourceId: invitation.id,
        metadata: { recipientUserId: invitation.recipientUserId }
      }
    });
    return updated;
  });
}

export async function respondToInvitation(
  token: string,
  userId: string,
  decision: "ACCEPTED" | "DECLINED"
) {
  return prisma.$transaction(async (tx) => {
    const invitation = await tx.eventInvitation.findUnique({
      where: { tokenDigest: digest(token) }
    });
    if (!invitation || invitation.recipientUserId !== userId)
      throw new AppError(
        "INVITATION_INVALID",
        "Invitation is invalid or unavailable",
        404
      );
    if (invitation.status !== "PENDING" || invitation.expiresAt <= new Date())
      throw new AppError(
        "INVITATION_INVALID",
        "Invitation is invalid or unavailable",
        404
      );
    const recipient = await tx.user.findUnique({
      where: { id: userId },
      select: { status: true, emailVerifiedAt: true }
    });
    if (
      !recipient ||
      recipient.status !== "ACTIVE" ||
      !recipient.emailVerifiedAt
    )
      throw new AppError(
        "ACCOUNT_VERIFICATION_REQUIRED",
        "A verified active account is required",
        403
      );
    const { event, grantExpiry } = await activeEvent(tx, invitation.eventId);
    const changed = await tx.eventInvitation.updateMany({
      where: {
        id: invitation.id,
        recipientUserId: userId,
        status: "PENDING",
        expiresAt: { gt: new Date() }
      },
      data:
        decision === "ACCEPTED"
          ? { status: "ACCEPTED", acceptedAt: new Date() }
          : { status: "DECLINED", declinedAt: new Date() }
    });
    if (changed.count !== 1)
      fail("INVITATION_INVALID", "Invitation is invalid or unavailable", 404);
    if (decision === "ACCEPTED")
      await createGrant(tx, {
        eventId: event.id,
        organizationId: event.organizationId,
        userId,
        source: "INVITATION",
        sourceId: invitation.id,
        expiresAt: grantExpiry
      });
    await tx.auditLog.create({
      data: {
        actorId: userId,
        actorType: "user",
        action: `event.access.invitation.${decision.toLowerCase()}`,
        resourceType: "event_invitation",
        resourceId: invitation.id
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "event_invitation",
        aggregateId: invitation.id,
        eventType:
          decision === "ACCEPTED"
            ? "EventInvitationAccepted"
            : "EventInvitationDeclined",
        deduplicationKey: `event.access.invitation.response:${invitation.id}`,
        payload: {
          eventId: event.id,
          invitationId: invitation.id,
          recipientUserId: userId,
          decision
        }
      }
    });
    return { id: invitation.id, status: decision };
  });
}

export async function revokeGrant(input: {
  grantId: string;
  eventId: string;
  organizationId: string;
  actorId: string;
  reason: string;
}) {
  return prisma.$transaction(async (tx) => {
    await assertManager(tx, input.organizationId, input.eventId, input.actorId);
    const changed = await tx.eventAccessGrant.updateMany({
      where: {
        id: input.grantId,
        eventId: input.eventId,
        organizationId: input.organizationId,
        status: "ACTIVE",
        source: { in: ["INVITATION", "ACCESS_REQUEST"] }
      },
      data: {
        status: "REVOKED",
        revokedAt: new Date(),
        revokedByUserId: input.actorId,
        revokeReason: input.reason
      }
    });
    if (changed.count !== 1)
      fail(
        "ACCESS_GRANT_NOT_REVOCABLE",
        "Active access grant was not found",
        404
      );
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        actorType: "user",
        action: "event.access.grant.revoked",
        resourceType: "event_access_grant",
        resourceId: input.grantId,
        metadata: { reason: input.reason }
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "event_access_grant",
        aggregateId: input.grantId,
        eventType: "EventAccessRevoked",
        deduplicationKey: `event.access.revoked:${input.grantId}`,
        payload: { eventId: input.eventId, grantId: input.grantId }
      }
    });
    return { id: input.grantId, status: "REVOKED" as const };
  });
}

export async function setPlatformHold(input: {
  eventId: string;
  actorId: string;
  reason: string;
  release: boolean;
}) {
  return prisma.$transaction(async (tx) => {
    const event = await tx.event.findUnique({
      where: { id: input.eventId },
      select: { id: true }
    });
    if (!event) fail("EVENT_NOT_FOUND", "Event was not found", 404);
    if (input.release) {
      const hold = await tx.eventAccessHold.findFirst({
        where: { eventId: input.eventId, releasedAt: null },
        orderBy: { createdAt: "desc" }
      });
      if (!hold)
        throw new AppError(
          "ACCESS_HOLD_NOT_ACTIVE",
          "No active access hold exists",
          404
        );
      await tx.eventAccessHold.update({
        where: { id: hold.id },
        data: { releasedAt: new Date(), releasedByUserId: input.actorId }
      });
    } else {
      await tx.eventAccessHold.create({
        data: {
          eventId: input.eventId,
          reason: input.reason,
          createdByUserId: input.actorId
        }
      });
    }
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        actorType: "user",
        action: input.release
          ? "event.access.hold.released"
          : "event.access.hold.placed",
        resourceType: "event",
        resourceId: input.eventId,
        metadata: { reason: input.reason }
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "event",
        aggregateId: input.eventId,
        eventType: input.release
          ? "EventAccessHoldReleased"
          : "EventAccessHoldPlaced",
        deduplicationKey: `event.access.hold:${input.eventId}:${input.release ? "released" : "placed"}:${Date.now()}`,
        payload: { eventId: input.eventId, reason: input.reason }
      }
    });
    return { eventId: input.eventId, holdActive: !input.release };
  });
}

export async function expireAccessRecords() {
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const invitations = await tx.eventInvitation.updateMany({
      where: { status: "PENDING", expiresAt: { lte: now } },
      data: { status: "EXPIRED" }
    });
    const undeliverableInvitations = await tx.eventInvitation.updateMany({
      where: {
        status: "EXPIRED",
        deliveryStatus: "QUEUED",
        expiresAt: { lte: now }
      },
      data: {
        deliveryStatus: "FAILED",
        deliveryErrorCode: "INVITATION_EXPIRED_BEFORE_DELIVERY"
      }
    });
    const grants = await tx.eventAccessGrant.updateMany({
      where: { status: "ACTIVE", expiresAt: { lte: now } },
      data: { status: "EXPIRED" }
    });
    return {
      invitationsExpired: invitations.count,
      invitationsMarkedUndeliverable: undeliverableInvitations.count,
      grantsExpired: grants.count
    };
  });
}

export async function revokeInvitation(input: {
  invitationId: string;
  eventId: string;
  organizationId: string;
  actorId: string;
  reason: string;
}) {
  return prisma.$transaction(async (tx) => {
    await assertManager(tx, input.organizationId, input.eventId, input.actorId);
    const changed = await tx.eventInvitation.updateMany({
      where: {
        id: input.invitationId,
        eventId: input.eventId,
        organizationId: input.organizationId,
        status: "PENDING"
      },
      data: { status: "REVOKED", revokedAt: new Date() }
    });
    if (changed.count !== 1)
      fail("INVITATION_NOT_REVOCABLE", "Pending invitation was not found", 404);
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        actorType: "user",
        action: "event.access.invitation.revoked",
        resourceType: "event_invitation",
        resourceId: input.invitationId,
        metadata: { reason: input.reason }
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "event_invitation",
        aggregateId: input.invitationId,
        eventType: "EventInvitationRevoked",
        deduplicationKey: `event.access.invitation.revoked:${input.invitationId}`,
        payload: {
          eventId: input.eventId,
          invitationId: input.invitationId,
          reason: input.reason
        }
      }
    });
    return { id: input.invitationId, status: "REVOKED" as const };
  });
}

export async function revokeGrantByPlatform(input: {
  grantId: string;
  eventId: string;
  actorId: string;
  reason: string;
}) {
  return prisma.$transaction(async (tx) => {
    const changed = await tx.eventAccessGrant.updateMany({
      where: { id: input.grantId, eventId: input.eventId, status: "ACTIVE" },
      data: {
        status: "REVOKED",
        revokedAt: new Date(),
        revokedByUserId: input.actorId,
        revokeReason: input.reason
      }
    });
    if (changed.count !== 1)
      fail(
        "ACCESS_GRANT_NOT_REVOCABLE",
        "Active access grant was not found",
        404
      );
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        actorType: "user",
        action: "event.access.grant.platform_revoked",
        resourceType: "event_access_grant",
        resourceId: input.grantId,
        metadata: { reason: input.reason }
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "event_access_grant",
        aggregateId: input.grantId,
        eventType: "EventAccessRevoked",
        deduplicationKey: `event.access.platform-revoked:${input.grantId}`,
        payload: {
          eventId: input.eventId,
          grantId: input.grantId,
          platformIntervention: true
        }
      }
    });
    return { id: input.grantId, status: "REVOKED" as const };
  });
}
