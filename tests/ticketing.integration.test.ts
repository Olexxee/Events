import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { createDraft, publishDraft } from "../src/modules/events/events.db.js";
import {
  createHold,
  createTicketType,
  expireTicketHolds,
  listManagedTicketTypes,
  listTicketTypes,
  releaseHold
} from "../src/modules/ticketing/ticketing.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)("Ticketing inventory PostgreSQL integration", () => {
  let ownerId: string;
  let organizationId: string;
  let categoryId: string;
  let eventId: string;

  beforeAll(async () => {
    await connectDatabase();
  });

  beforeEach(async () => {
    const owner = await prisma.user.create({
      data: { email: `ticket-owner-${crypto.randomUUID()}@events.test` }
    });
    ownerId = owner.id;
    const organization = await prisma.organization.create({
      data: {
        name: "Ticketing Integration Organizer",
        slug: `ticketing-${crypto.randomUUID()}`,
        createdById: ownerId,
        memberships: {
          create: { userId: ownerId, role: "OWNER", status: "ACTIVE" }
        }
      }
    });
    organizationId = organization.id;
    categoryId = (
      await prisma.eventCategory.findUniqueOrThrow({
        where: { slug: "music" },
        select: { id: true }
      })
    ).id;

    const event = await createDraft({
      organizationId,
      actorUserId: ownerId,
      categoryId,
      title: "Ticketing Inventory Test",
      slug: `ticketing-test-${crypto.randomUUID()}`,
      summary: "An integration event for inventory and hold verification.",
      description:
        "A PostgreSQL-backed event used to test ticket inventory and holds.",
      format: "ONLINE",
      visibility: "PUBLIC",
      accessPolicy: "OPEN",
      timezone: "Africa/Lagos",
      schedules: [
        { startsAt: "2027-04-10T09:00:00Z", endsAt: "2027-04-10T17:00:00Z" }
      ]
    });
    eventId = event.id;
    await prisma.organizerApplication.create({
      data: {
        organizationId,
        applicantUserId: ownerId,
        status: "APPROVED",
        applicationMessage: "Integration fixture approval",
        decisionReason: "Integration fixture approval",
        reviewedAt: new Date(),
        reviewedByUserId: ownerId
      }
    });
    await publishDraft(eventId, ownerId);
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  async function ticketType(capacity: number, name = "General Admission") {
    return createTicketType({
      eventId,
      actorUserId: ownerId,
      name,
      priceMinor: "250000",
      currency: "NGN",
      benefits: [],
      capacity,
      minPerOrder: 1,
      maxPerOrder: 10,
      transferable: false
    });
  }

  it("creates an immutable version-one price and benefit snapshot", async () => {
    const type = await ticketType(10);
    expect(type.currentVersion).toMatchObject({
      version: 1,
      unitPriceMinor: "250000",
      currency: "NGN",
      benefits: []
    });
    expect(type.capacity).toBe(10);
    expect(
      await prisma.ticketTypeVersion.count({ where: { ticketTypeId: type.id } })
    ).toBe(1);
  });

  it("creates a multi-ticket-type hold atomically with a ten-minute expiry", async () => {
    const first = await ticketType(5, "General");
    const second = await ticketType(5, "VIP");
    const before = Date.now();
    const hold = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      items: [
        { ticketTypeId: first.id, quantity: 2 },
        { ticketTypeId: second.id, quantity: 1 }
      ]
    });
    expect(hold.lines).toHaveLength(2);
    expect(hold.lines.map((line) => line.quantity).sort()).toEqual([1, 2]);
    expect(hold.expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + 9 * 60 * 1000
    );
    expect(hold.expiresAt.getTime()).toBeLessThanOrEqual(
      before + 11 * 60 * 1000
    );
  });

  it("does not oversell when concurrent holds compete for the final unit", async () => {
    const type = await ticketType(1);
    const attempts = await Promise.allSettled([
      createHold({
        eventId,
        userId: ownerId,
        idempotencyKey: crypto.randomUUID(),
        items: [{ ticketTypeId: type.id, quantity: 1 }]
      }),
      createHold({
        eventId,
        userId: ownerId,
        idempotencyKey: crypto.randomUUID(),
        items: [{ ticketTypeId: type.id, quantity: 1 }]
      })
    ]);
    const successful = attempts.filter((item) => item.status === "fulfilled");
    expect(successful).toHaveLength(1);
    const active = await prisma.ticketHoldLine.aggregate({
      where: {
        ticketTypeId: type.id,
        hold: { status: "ACTIVE", expiresAt: { gt: new Date() } }
      },
      _sum: { quantity: true }
    });
    expect(active._sum.quantity).toBeLessThanOrEqual(1);
  });

  it("binds an idempotency key to its checkout reference and exact request", async () => {
    const type = await ticketType(10);
    const idempotencyKey = crypto.randomUUID();
    const input = {
      eventId,
      userId: ownerId,
      idempotencyKey,
      checkoutReference: "checkout-A",
      items: [{ ticketTypeId: type.id, quantity: 2 }]
    };
    const first = await createHold(input);
    const replay = await createHold(input);
    expect(replay.id).toBe(first.id);

    await expect(
      createHold({ ...input, checkoutReference: "checkout-B" })
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    await expect(
      createHold({
        ...input,
        items: [{ ticketTypeId: type.id, quantity: 3 }]
      })
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("writes one terminal audit and outbox event for concurrent releases", async () => {
    const type = await ticketType(2);
    const hold = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      items: [{ ticketTypeId: type.id, quantity: 1 }]
    });

    const results = await Promise.all([
      releaseHold(hold.id, ownerId),
      releaseHold(hold.id, ownerId)
    ]);
    expect(results.map((result) => result.status)).toEqual([
      "RELEASED",
      "RELEASED"
    ]);
    expect(
      await prisma.outboxMessage.count({
        where: { deduplicationKey: `ticket-hold.terminal:${hold.id}` }
      })
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: {
          resourceType: "ticket_hold",
          resourceId: hold.id,
          action: "ticketing.hold.released"
        }
      })
    ).toBe(1);
  });

  it("does not expose a public catalogue after the latest event schedule ends", async () => {
    await ticketType(10);
    await prisma.eventSchedule.updateMany({
      where: { eventId },
      data: {
        startsAt: new Date(Date.now() - 120_000),
        endsAt: new Date(Date.now() - 60_000)
      }
    });
    await expect(listTicketTypes(eventId, ownerId)).rejects.toMatchObject({
      code: "EVENT_ADMISSION_CLOSED"
    });
  });

  it("keeps organizer catalogue reads available while sales are paused or ongoing", async () => {
    await ticketType(10);
    for (const status of ["SALES_PAUSED", "ONGOING"] as const) {
      await prisma.event.update({ where: { id: eventId }, data: { status } });
      await expect(
        listManagedTicketTypes(eventId, ownerId)
      ).resolves.toHaveLength(1);
    }
    await prisma.event.update({
      where: { id: eventId },
      data: { status: "SALES_PAUSED" }
    });
    await expect(
      createTicketType({
        eventId,
        actorUserId: ownerId,
        name: "Late ticket",
        priceMinor: "1000",
        currency: "NGN",
        benefits: [],
        capacity: 10,
        minPerOrder: 1,
        maxPerOrder: 10,
        transferable: false
      })
    ).rejects.toMatchObject({ code: "EVENT_NOT_SELLABLE" });
  });

  it("sweeps stale holds with one audit and outbox event while freeing inventory", async () => {
    const type = await ticketType(1);
    const old = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      items: [{ ticketTypeId: type.id, quantity: 1 }]
    });
    await prisma.ticketHold.update({
      where: { id: old.id },
      data: { expiresAt: new Date(Date.now() - 1000) }
    });
    const next = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      items: [{ ticketTypeId: type.id, quantity: 1 }]
    });
    expect(next.status).toBe("ACTIVE");

    const result = await expireTicketHolds(10, eventId);
    expect(result.expired).toBe(1);
    expect(
      await prisma.ticketHold.findUniqueOrThrow({ where: { id: old.id } })
    ).toMatchObject({ status: "EXPIRED" });
    expect(
      await prisma.auditLog.count({
        where: {
          resourceType: "ticket_hold",
          resourceId: old.id,
          action: "ticketing.hold.expired"
        }
      })
    ).toBe(1);
    expect(
      await prisma.outboxMessage.count({
        where: { deduplicationKey: `ticket-hold.terminal:${old.id}` }
      })
    ).toBe(1);
  });

  it("expires a hold once when concurrent bounded sweeps compete for it", async () => {
    const type = await ticketType(1);
    const hold = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      items: [{ ticketTypeId: type.id, quantity: 1 }]
    });
    await prisma.ticketHold.update({
      where: { id: hold.id },
      data: { expiresAt: new Date(Date.now() - 1000) }
    });

    const results = await Promise.all([
      expireTicketHolds(1, eventId),
      expireTicketHolds(1, eventId)
    ]);
    expect(results.reduce((sum, result) => sum + result.expired, 0)).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: {
          resourceType: "ticket_hold",
          resourceId: hold.id,
          action: "ticketing.hold.expired"
        }
      })
    ).toBe(1);
    expect(
      await prisma.outboxMessage.count({
        where: { deduplicationKey: `ticket-hold.terminal:${hold.id}` }
      })
    ).toBe(1);
  });
});
