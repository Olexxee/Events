import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { createSession } from "../src/modules/identity/identity.db.js";
import { createDraft, publishDraft } from "../src/modules/events/events.db.js";
import {
  createTicketType,
  createHold,
  releaseHold
} from "../src/modules/ticketing/ticketing.db.js";
import { createApp } from "../src/app.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();
const app = createApp();

describe.skipIf(!enabled)("Ticketing management integration", () => {
  let ownerId: string;
  let memberId: string;
  let organizationId: string;
  let eventId: string;
  let ticketTypeId: string;
  let ownerToken: string;
  let memberToken: string;

  beforeAll(async () => {
    await connectDatabase();
  });

  beforeEach(async () => {
    const owner = await prisma.user.create({
      data: {
        email: `ticket-management-owner-${crypto.randomUUID()}@events.test`,
        emailVerifiedAt: new Date()
      }
    });
    const member = await prisma.user.create({
      data: {
        email: `ticket-management-member-${crypto.randomUUID()}@events.test`
      }
    });
    ownerId = owner.id;
    memberId = member.id;
    const organization = await prisma.organization.create({
      data: {
        name: "Ticket Management Organizer",
        slug: `ticket-management-${crypto.randomUUID()}`,
        createdById: ownerId,
        memberships: {
          create: [
            { userId: ownerId, role: "OWNER", status: "ACTIVE" },
            { userId: memberId, role: "MEMBER", status: "ACTIVE" }
          ]
        }
      }
    });
    organizationId = organization.id;
    const categoryId = (
      await prisma.eventCategory.findUniqueOrThrow({
        where: { slug: "music" },
        select: { id: true }
      })
    ).id;
    const event = await createDraft({
      organizationId,
      actorUserId: ownerId,
      categoryId,
      title: "Ticket Management Test Event",
      slug: `ticket-management-event-${crypto.randomUUID()}`,
      summary: "An event for organizer ticket management tests.",
      description:
        "A PostgreSQL-backed event for ticket management verification.",
      format: "ONLINE",
      visibility: "PUBLIC",
      accessPolicy: "OPEN",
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
        organizationId,
        applicantUserId: ownerId,
        status: "APPROVED",
        applicationMessage: "Management integration fixture",
        decisionReason: "Approved fixture",
        reviewedAt: new Date(),
        reviewedByUserId: ownerId
      }
    });
    await publishDraft(eventId, ownerId);
    const type = await createTicketType({
      eventId,
      actorUserId: ownerId,
      name: "General Admission",
      description: "Original description",
      priceMinor: "250000",
      currency: "NGN",
      benefits: [],
      capacity: 10,
      minPerOrder: 1,
      maxPerOrder: 5,
      transferable: false
    });
    ticketTypeId = type.id;
    ownerToken = (await createSession({ userId: ownerId })).accessToken;
    memberToken = (await createSession({ userId: memberId })).accessToken;
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  const typePath = () =>
    `/api/v1/managed/events/${eventId}/ticket-types/${ticketTypeId}`;

  it("creates immutable versions and rejects stale version writes", async () => {
    const response = await request(app)
      .post(`${typePath()}/versions`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        expectedCurrentVersion: 1,
        name: "General Admission Plus",
        priceMinor: "300000",
        currency: "NGN",
        transferable: true
      });

    expect(response.status).toBe(200);
    expect(response.body.data.ticketType.currentVersion).toMatchObject({
      version: 2,
      name: "General Admission Plus",
      unitPriceMinor: "300000",
      transferable: true
    });
    const versions = await prisma.ticketTypeVersion.findMany({
      where: { ticketTypeId },
      orderBy: { version: "asc" }
    });
    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatchObject({
      version: 1,
      name: "General Admission",
      unitPriceMinor: 250000n,
      transferable: false
    });
    expect(versions[1]).toMatchObject({
      version: 2,
      name: "General Admission Plus",
      unitPriceMinor: 300000n,
      transferable: true
    });

    const stale = await request(app)
      .post(`${typePath()}/versions`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        expectedCurrentVersion: 1,
        name: "Stale Update",
        priceMinor: "350000",
        currency: "NGN"
      });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("TICKET_VERSION_CONFLICT");
  });

  it("denies ordinary organization members from changing ticket configuration", async () => {
    const response = await request(app)
      .patch(`${typePath()}/status`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ status: "PAUSED" });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("TICKETING_FORBIDDEN");
    expect(
      await prisma.ticketType.findUniqueOrThrow({
        where: { id: ticketTypeId },
        select: { status: true }
      })
    ).toMatchObject({ status: "ACTIVE" });
  });

  it("updates sales rules and rejects invalid combined per-order limits", async () => {
    const valid = await request(app)
      .patch(`${typePath()}/sales-rules`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ minPerOrder: 2, maxPerOrder: 4 });

    expect(valid.status).toBe(200);
    expect(valid.body.data.ticketType).toMatchObject({
      minPerOrder: 2,
      maxPerOrder: 4
    });

    const invalid = await request(app)
      .patch(`${typePath()}/sales-rules`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ maxPerOrder: 1 });

    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("TICKET_ORDER_LIMITS_INVALID");
    expect(
      await prisma.ticketType.findUniqueOrThrow({
        where: { id: ticketTypeId },
        select: { minPerOrder: true, maxPerOrder: true }
      })
    ).toMatchObject({ minPerOrder: 2, maxPerOrder: 4 });
  });

  it("pauses new holds without invalidating an existing hold and keeps archive terminal", async () => {
    const hold = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      items: [{ ticketTypeId, quantity: 2 }]
    });
    const paused = await request(app)
      .patch(`${typePath()}/status`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ status: "PAUSED" });
    expect(paused.status).toBe(200);
    expect(paused.body.data.ticketType.status).toBe("PAUSED");
    expect(
      await prisma.ticketHold.findUniqueOrThrow({
        where: { id: hold.id },
        select: { status: true }
      })
    ).toMatchObject({ status: "ACTIVE" });

    await expect(
      createHold({
        eventId,
        userId: ownerId,
        idempotencyKey: crypto.randomUUID(),
        items: [{ ticketTypeId, quantity: 1 }]
      })
    ).rejects.toMatchObject({ code: "TICKET_TYPE_UNAVAILABLE" });

    await releaseHold(hold.id, ownerId);
    const archived = await request(app)
      .patch(`${typePath()}/status`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ status: "ARCHIVED" });
    expect(archived.status).toBe(200);
    expect(archived.body.data.ticketType.status).toBe("ARCHIVED");

    const resume = await request(app)
      .patch(`${typePath()}/status`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ status: "ACTIVE" });
    expect(resume.status).toBe(409);
    expect(resume.body.error.code).toBe("TICKET_TYPE_ARCHIVED");
  });

  it("prevents capacity reductions below issued plus active held quantity", async () => {
    await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      items: [{ ticketTypeId, quantity: 3 }]
    });
    const rejected = await request(app)
      .post(`${typePath()}/capacity-adjustments`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        expectedCapacity: 10,
        newCapacity: 2,
        reason: "Reduce oversupply"
      });
    expect(rejected.status).toBe(409);
    expect(rejected.body.error.code).toBe("TICKET_CAPACITY_BELOW_COMMITTED");

    const increased = await request(app)
      .post(`${typePath()}/capacity-adjustments`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        expectedCapacity: 10,
        newCapacity: 12,
        reason: "Verified venue capacity increase"
      });
    expect(increased.status).toBe(200);
    expect(increased.body.data.ticketType.capacity).toBe(12);

    const stale = await request(app)
      .post(`${typePath()}/capacity-adjustments`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        expectedCapacity: 10,
        newCapacity: 13,
        reason: "Stale capacity request"
      });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("TICKET_CAPACITY_CONFLICT");
  });

  it("serializes capacity reductions against concurrent hold creation", async () => {
    const results = await Promise.allSettled([
      createHold({
        eventId,
        userId: ownerId,
        idempotencyKey: crypto.randomUUID(),
        items: [{ ticketTypeId, quantity: 4 }]
      }),
      request(app)
        .post(`${typePath()}/capacity-adjustments`)
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({
          expectedCapacity: 10,
          newCapacity: 3,
          reason: "Venue capacity correction"
        })
    ]);
    const stored = await prisma.ticketType.findUniqueOrThrow({
      where: { id: ticketTypeId },
      select: { capacity: true, issuedQuantity: true }
    });
    const held = await prisma.ticketHoldLine.aggregate({
      where: {
        ticketTypeId,
        hold: { status: "ACTIVE", expiresAt: { gt: new Date() } }
      },
      _sum: { quantity: true }
    });
    expect(stored.capacity).toBeGreaterThanOrEqual(
      stored.issuedQuantity + (held._sum.quantity ?? 0)
    );
    expect(results).toHaveLength(2);
  });

  it("paginates event-scoped hold inspection without exposing buyer identity or checkout references", async () => {
    await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      checkoutReference: "internal-checkout-secret",
      items: [{ ticketTypeId, quantity: 1 }]
    });
    await createHold({
      eventId,
      userId: memberId,
      idempotencyKey: crypto.randomUUID(),
      items: [{ ticketTypeId, quantity: 2 }]
    });

    const first = await request(app)
      .get(
        `/api/v1/managed/events/${eventId}/ticket-holds?limit=1&status=ACTIVE`
      )
      .set("Authorization", `Bearer ${ownerToken}`);
    expect(first.status).toBe(200);
    expect(first.body.data.holds.items).toHaveLength(1);
    expect(first.body.data.holds.pageInfo.hasMore).toBe(true);
    expect(first.body.data.holds.pageInfo.nextCursor).toBeTruthy();
    const serialized = JSON.stringify(first.body.data.holds);
    expect(serialized).not.toContain("userId");
    expect(serialized).not.toContain("checkoutReference");
    expect(serialized).not.toContain("internal-checkout-secret");

    const cursor = encodeURIComponent(
      first.body.data.holds.pageInfo.nextCursor
    );
    const second = await request(app)
      .get(
        `/api/v1/managed/events/${eventId}/ticket-holds?limit=1&status=ACTIVE&cursor=${cursor}`
      )
      .set("Authorization", `Bearer ${ownerToken}`);
    expect(second.status).toBe(200);
    expect(second.body.data.holds.items).toHaveLength(1);
    expect(second.body.data.holds.pageInfo.hasMore).toBe(false);
  });

  it("writes one audit and outbox record per successful mutation", async () => {
    const response = await request(app)
      .patch(`${typePath()}/status`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ status: "PAUSED" });
    expect(response.status).toBe(200);
    expect(
      await prisma.auditLog.count({
        where: {
          resourceType: "ticket_type",
          resourceId: ticketTypeId,
          action: "ticketing.ticket_type.status_changed"
        }
      })
    ).toBe(1);
    expect(
      await prisma.outboxMessage.count({
        where: {
          aggregateType: "ticket_type",
          aggregateId: ticketTypeId,
          eventType: "TicketTypeStatusChanged"
        }
      })
    ).toBe(1);
    const noOp = await request(app)
      .patch(`${typePath()}/status`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ status: "PAUSED" });
    expect(noOp.status).toBe(200);
    expect(
      await prisma.auditLog.count({
        where: {
          resourceType: "ticket_type",
          resourceId: ticketTypeId,
          action: "ticketing.ticket_type.status_changed"
        }
      })
    ).toBe(1);
  });
  it("allows anonymous reads for public events with open access", async () => {
    const response = await request(app).get(
      `/api/v1/events/${eventId}/ticket-types`
    );
    expect(response.status).toBe(200);
    expect(response.body.data.ticketTypes).toHaveLength(1);
    expect(response.body.data.ticketTypes[0]).toMatchObject({
      id: ticketTypeId,
      availableQuantity: 10,
      currentVersion: { unitPriceMinor: "250000" }
    });
  });

  it("requires authentication for unlisted or restricted ticket catalogues", async () => {
    for (const policy of [
      { visibility: "UNLISTED" as const, accessPolicy: "OPEN" as const },
      {
        visibility: "PUBLIC" as const,
        accessPolicy: "APPROVAL_REQUIRED" as const
      }
    ]) {
      await prisma.event.update({ where: { id: eventId }, data: policy });
      const response = await request(app).get(
        `/api/v1/events/${eventId}/ticket-types`
      );
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("AUTHENTICATION_REQUIRED");
    }
  });

  it("keeps ticket hold creation authenticated while catalogue browsing is public", async () => {
    const response = await request(app)
      .post(`/api/v1/events/${eventId}/ticket-holds`)
      .send({
        idempotencyKey: crypto.randomUUID(),
        items: [{ ticketTypeId, quantity: 1 }]
      });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHENTICATED");
  });
});
