import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { createDraft, publishDraft } from "../src/modules/events/events.db.js";
import {
  submitRequest,
  withdrawRequest,
  listRequests,
  issueInvitation,
  respondToInvitation,
  listInvitations,
  listGrants,
  resendInvitation,
  expireAccessRecords
} from "../src/modules/event-access/event-access.db.js";
import { processOutboxBatch } from "../src/shared/outbox/outbox.worker.js";
import { createLogger } from "../src/infrastructure/logging/logger.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)("Event Access request concurrency", () => {
  let ownerId: string;
  let requesterId: string;
  let eventId: string;

  const previousTokenKey = process.env.EVENT_INVITATION_TOKEN_ENCRYPTION_KEY;

  beforeAll(async () => {
    process.env.EVENT_INVITATION_TOKEN_ENCRYPTION_KEY = Buffer.alloc(
      32,
      23
    ).toString("base64");
    await connectDatabase();
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (previousTokenKey === undefined) {
      delete process.env.EVENT_INVITATION_TOKEN_ENCRYPTION_KEY;
    } else {
      process.env.EVENT_INVITATION_TOKEN_ENCRYPTION_KEY = previousTokenKey;
    }
  });

  it("allows one pending request per user and event, including concurrent submissions", async () => {
    const owner = await prisma.user.create({
      data: {
        email: `access-owner-${crypto.randomUUID()}@events.test`,
        emailVerifiedAt: new Date()
      }
    });
    ownerId = owner.id;
    const requester = await prisma.user.create({
      data: { email: `access-requester-${crypto.randomUUID()}@events.test` }
    });
    requesterId = requester.id;

    const organization = await prisma.organization.create({
      data: {
        name: "Event Access Integration Organizer",
        slug: `access-${crypto.randomUUID()}`,
        createdById: ownerId,
        memberships: {
          create: { userId: ownerId, role: "OWNER", status: "ACTIVE" }
        }
      }
    });

    const categoryId = (
      await prisma.eventCategory.findUniqueOrThrow({
        where: { slug: "music" },
        select: { id: true }
      })
    ).id;

    const event = await createDraft({
      organizationId: organization.id,
      actorUserId: ownerId,
      categoryId,
      title: "Event Access Request Test",
      slug: `access-request-${crypto.randomUUID()}`,
      summary: "An integration event for access request concurrency.",
      description:
        "A PostgreSQL-backed event for access request concurrency checks.",
      format: "ONLINE",
      visibility: "PUBLIC",
      accessPolicy: "APPROVAL_REQUIRED",
      timezone: "Africa/Lagos",
      schedules: [
        {
          startsAt: "2027-04-10T09:00:00Z",
          endsAt: "2027-04-10T17:00:00Z"
        }
      ]
    });
    eventId = event.id;

    await prisma.organizerApplication.create({
      data: {
        organizationId: organization.id,
        applicantUserId: ownerId,
        status: "APPROVED",
        applicationMessage: "Integration fixture approval",
        decisionReason: "Integration fixture approval",
        reviewedAt: new Date(),
        reviewedByUserId: ownerId
      }
    });
    await publishDraft(eventId, ownerId);

    const secondRequester = await prisma.user.create({
      data: { email: `access-requester-two-${crypto.randomUUID()}@events.test` }
    });
    await prisma.user.update({
      where: { id: requesterId },
      data: { emailVerifiedAt: new Date() }
    });

    const attempts = await Promise.allSettled([
      submitRequest(eventId, requesterId, "Please approve my access request."),
      submitRequest(
        eventId,
        requesterId,
        "Duplicate concurrent access request."
      )
    ]);
    const successful = attempts.filter((item) => item.status === "fulfilled");
    const rejected = attempts.filter((item) => item.status === "rejected");
    expect(successful).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    if (rejected[0]?.status === "rejected") {
      expect(rejected[0].reason).toMatchObject({
        code: "ACCESS_REQUEST_ALREADY_PENDING",
        statusCode: 409
      });
    }

    if (successful[0]?.status !== "fulfilled") {
      throw new Error("Expected one successful access request");
    }
    const firstSuccess = successful[0];
    const pending = await prisma.eventAccessRequest.findMany({
      where: {
        eventId,
        requesterUserId: requesterId,
        status: "SUBMITTED"
      }
    });
    expect(pending).toHaveLength(1);

    await withdrawRequest(firstSuccess.value.id, requesterId);

    const retry = await submitRequest(
      eventId,
      requesterId,
      "I would like to request access again."
    );
    expect(retry.status).toBe("SUBMITTED");
    expect(retry.id).not.toBe(firstSuccess.value.id);

    await submitRequest(eventId, secondRequester.id, "Second requester.");
    const firstRequestPage = await listRequests(
      eventId,
      organization.id,
      ownerId,
      { limit: 1 }
    );
    expect(firstRequestPage.items).toHaveLength(1);
    expect(firstRequestPage.pageInfo.hasMore).toBe(true);
    expect(firstRequestPage.pageInfo.nextCursor).toBeTruthy();
    const secondRequestPage = await listRequests(
      eventId,
      organization.id,
      ownerId,
      { limit: 1, cursor: firstRequestPage.pageInfo.nextCursor ?? undefined }
    );
    expect(secondRequestPage.items).toHaveLength(1);
    expect(secondRequestPage.pageInfo.hasMore).toBe(false);

    const requesterEmail = (
      await prisma.user.findUniqueOrThrow({
        where: { id: requesterId },
        select: { email: true }
      })
    ).email;
    const issued = await issueInvitation({
      eventId,
      organizationId: organization.id,
      actorId: ownerId,
      recipientEmail: requesterEmail
    });
    const outboxRecord = await prisma.outboxMessage.findFirstOrThrow({
      where: {
        aggregateId: issued.invitation.id,
        eventType: "EventInvitationIssued"
      },
      select: { payload: true }
    });
    expect(JSON.stringify(outboxRecord.payload)).not.toContain(issued.token);
    expect(outboxRecord.payload).toHaveProperty("encryptedToken");

    const deliveredEmails: Array<{ to: string; invitationUrl: string }> = [];
    const logger = createLogger("silent");
    const delivery = await processOutboxBatch({
      logger,
      sendInvitationEmail: async (message) => {
        deliveredEmails.push({
          to: message.to,
          invitationUrl: message.invitationUrl
        });
      }
    });
    expect(delivery.sent).toBe(1);
    expect(deliveredEmails[0]?.to).toBe(requesterEmail);
    expect(deliveredEmails[0]?.invitationUrl).toContain(
      `#token=${encodeURIComponent(issued.token)}`
    );

    const invitations = await listInvitations(
      eventId,
      organization.id,
      ownerId,
      {
        limit: 10,
        status: "PENDING"
      }
    );
    const sentInvitation = invitations.items.find(
      (item) => item.id === issued.invitation.id
    );
    expect(sentInvitation?.deliveryStatus).toBe("SENT");
    expect(sentInvitation?.deliverySentAt).toBeInstanceOf(Date);
    expect(invitations.items[0]).not.toHaveProperty("tokenDigest");

    await respondToInvitation(issued.token, requesterId, "ACCEPTED");
    const grants = await listGrants(eventId, organization.id, ownerId, {
      limit: 10,
      status: "ACTIVE"
    });
    expect(grants.items.some((item) => item.user.id === requesterId)).toBe(
      true
    );
    expect(
      grants.items.find((item) => item.user.id === requesterId)?.canCheckout
    ).toBe(false);

    await prisma.user.update({
      where: { id: secondRequester.id },
      data: { emailVerifiedAt: new Date() }
    });
    const secondInvitation = await issueInvitation({
      eventId,
      organizationId: organization.id,
      actorId: ownerId,
      recipientEmail: secondRequester.email
    });
    await prisma.outboxMessage.updateMany({
      where: { aggregateId: secondInvitation.invitation.id },
      data: { attempts: 7, availableAt: new Date(Date.now() - 1000) }
    });
    const failedDelivery = await processOutboxBatch({
      logger,
      sendInvitationEmail: async () => {
        throw new Error("SMTP response contains sensitive transport details");
      }
    });
    expect(failedDelivery.failed).toBe(1);
    const failedInvitation = await prisma.eventInvitation.findUniqueOrThrow({
      where: { id: secondInvitation.invitation.id },
      select: { deliveryStatus: true, deliveryErrorCode: true }
    });
    expect(failedInvitation.deliveryStatus).toBe("FAILED");
    expect(failedInvitation.deliveryErrorCode).toBe(
      "INVITATION_EMAIL_DELIVERY_FAILED"
    );
    const failedOutbox = await prisma.outboxMessage.findFirstOrThrow({
      where: { aggregateId: secondInvitation.invitation.id },
      select: { failedAt: true, lastError: true }
    });
    expect(failedOutbox.failedAt).toBeInstanceOf(Date);
    expect(failedOutbox.lastError).toBe("INVITATION_EMAIL_DELIVERY_FAILED");

    const resent = await resendInvitation({
      invitationId: secondInvitation.invitation.id,
      eventId,
      organizationId: organization.id,
      actorId: ownerId
    });
    expect(resent.deliveryStatus).toBe("QUEUED");
    const resentDelivery = await processOutboxBatch({
      logger,
      sendInvitationEmail: async () => {}
    });
    expect(resentDelivery.sent).toBe(1);
    const resentInvitation = await prisma.eventInvitation.findUniqueOrThrow({
      where: { id: secondInvitation.invitation.id },
      select: { deliveryStatus: true }
    });
    expect(resentInvitation.deliveryStatus).toBe("SENT");

    const thirdRequester = await prisma.user.create({
      data: {
        email: `access-requester-three-${crypto.randomUUID()}@events.test`,
        emailVerifiedAt: new Date()
      }
    });
    const expiringInvitation = await issueInvitation({
      eventId,
      organizationId: organization.id,
      actorId: ownerId,
      recipientEmail: thirdRequester.email
    });
    await prisma.eventInvitation.update({
      where: { id: expiringInvitation.invitation.id },
      data: { expiresAt: new Date(Date.now() - 1000) }
    });
    const expirySweep = await expireAccessRecords();
    expect(expirySweep.invitationsExpired).toBeGreaterThanOrEqual(1);
    expect(expirySweep.invitationsMarkedUndeliverable).toBeGreaterThanOrEqual(
      1
    );
    const expiredDelivery = await processOutboxBatch({
      logger,
      sendInvitationEmail: async () => {
        throw new Error("Expired invitations must not be emailed");
      }
    });
    expect(expiredDelivery.skipped).toBe(1);
    const expiredInvitation = await prisma.eventInvitation.findUniqueOrThrow({
      where: { id: expiringInvitation.invitation.id },
      select: { status: true, deliveryStatus: true, deliveryErrorCode: true }
    });
    expect(expiredInvitation.status).toBe("EXPIRED");
    expect(expiredInvitation.deliveryStatus).toBe("FAILED");
    expect(expiredInvitation.deliveryErrorCode).toBe(
      "INVITATION_EXPIRED_BEFORE_DELIVERY"
    );
  });
});
