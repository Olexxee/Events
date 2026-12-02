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
  listGrants
} from "../src/modules/event-access/event-access.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)("Event Access request concurrency", () => {
  let ownerId: string;
  let requesterId: string;
  let eventId: string;

  beforeAll(async () => {
    await connectDatabase();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it("allows one pending request per user and event, including concurrent submissions", async () => {
    const owner = await prisma.user.create({
      data: { email: `access-owner-${crypto.randomUUID()}@events.test` }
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
    const invitations = await listInvitations(
      eventId,
      organization.id,
      ownerId,
      {
        limit: 10,
        status: "PENDING"
      }
    );
    expect(
      invitations.items.some((item) => item.id === issued.invitation.id)
    ).toBe(true);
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
  });
});
