import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { createDraft, publishDraft } from "../src/modules/events/events.db.js";
import {
  consumeAndIssueTicketHold,
  createHold,
  createTicketType,
  expireTicketHolds,
  listManagedTicketTypes,
  listTicketTypes,
  listCustomerTickets,
  getCustomerTicketCredential,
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
      data: {
        email: `ticket-owner-${crypto.randomUUID()}@events.test`,
        emailVerifiedAt: new Date()
      }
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

  it("lists only the authenticated customer's tickets without exposing credentials", async () => {
    const type = await ticketType(3, "Customer Ticket");
    const orderReference = `order-${crypto.randomUUID()}`;
    const hold = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      checkoutReference: orderReference,
      items: [{ ticketTypeId: type.id, quantity: 2 }]
    });
    const issued = await consumeAndIssueTicketHold({
      holdId: hold.id,
      customerUserId: ownerId,
      commerceOrderReference: orderReference,
      commerceReservationReference: `reservation-${crypto.randomUUID()}`,
      items: [
        {
          ticketTypeId: type.id,
          commerceOrderItemReference: `item-${crypto.randomUUID()}`,
          quantity: 2
        }
      ]
    });

    const page = await listCustomerTickets({ holderUserId: ownerId, limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.pageInfo).toMatchObject({ hasMore: true });
    expect(page.items[0]).toMatchObject({
      eventId,
      eventTitle: "Ticketing Inventory Test",
      ticketName: "Customer Ticket",
      status: "ACTIVE"
    });
    expect(page.items[0]).not.toHaveProperty("credential");

    const nextPage = await listCustomerTickets({
      holderUserId: ownerId,
      cursor: page.pageInfo.nextCursor ?? undefined,
      limit: 1
    });
    expect(nextPage.items).toHaveLength(1);
    expect(nextPage.items[0].id).not.toBe(page.items[0].id);

    const credential = await getCustomerTicketCredential({
      ticketId: issued.tickets[0]!.id,
      holderUserId: ownerId
    });
    expect(credential.credential).toMatch(/^tk\.\d+\./);
  });

  it("does not disclose another customer's ticket and refuses credentials for revoked tickets", async () => {
    const type = await ticketType(2, "Ownership Ticket");
    const orderReference = `order-${crypto.randomUUID()}`;
    const hold = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      checkoutReference: orderReference,
      items: [{ ticketTypeId: type.id, quantity: 1 }]
    });
    const issued = await consumeAndIssueTicketHold({
      holdId: hold.id,
      customerUserId: ownerId,
      commerceOrderReference: orderReference,
      commerceReservationReference: `reservation-${crypto.randomUUID()}`,
      items: [
        {
          ticketTypeId: type.id,
          commerceOrderItemReference: `item-${crypto.randomUUID()}`,
          quantity: 1
        }
      ]
    });
    const otherUser = await prisma.user.create({
      data: { email: `other-ticket-user-${crypto.randomUUID()}@events.test` }
    });

    await expect(
      getCustomerTicketCredential({
        ticketId: issued.tickets[0]!.id,
        holderUserId: otherUser.id
      })
    ).rejects.toMatchObject({ code: "TICKET_NOT_FOUND" });

    await prisma.issuedTicket.update({
      where: { id: issued.tickets[0]!.id },
      data: {
        status: "REVOKED",
        revokedAt: new Date(),
        revocationReason: "Test revocation"
      }
    });
    await expect(
      getCustomerTicketCredential({
        ticketId: issued.tickets[0]!.id,
        holderUserId: ownerId
      })
    ).rejects.toMatchObject({ code: "TICKET_CREDENTIAL_UNAVAILABLE" });
  });

  it("regenerates a ticket credential with its historical key after key rotation", async () => {
    const originalKeys = process.env.TICKETING_CREDENTIAL_KEYS;
    const originalActiveVersion =
      process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION;
    process.env.TICKETING_CREDENTIAL_KEYS = JSON.stringify({
      1: Buffer.alloc(32, 1).toString("base64"),
      2: Buffer.alloc(32, 2).toString("base64")
    });
    process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION = "1";
    try {
      const type = await ticketType(1, "Key Rotation Ticket");
      const orderReference = `order-${crypto.randomUUID()}`;
      const hold = await createHold({
        eventId,
        userId: ownerId,
        idempotencyKey: crypto.randomUUID(),
        checkoutReference: orderReference,
        items: [{ ticketTypeId: type.id, quantity: 1 }]
      });
      const issued = await consumeAndIssueTicketHold({
        holdId: hold.id,
        customerUserId: ownerId,
        commerceOrderReference: orderReference,
        commerceReservationReference: `reservation-${crypto.randomUUID()}`,
        items: [
          {
            ticketTypeId: type.id,
            commerceOrderItemReference: `item-${crypto.randomUUID()}`,
            quantity: 1
          }
        ]
      });
      process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION = "2";
      const regenerated = await getCustomerTicketCredential({
        ticketId: issued.tickets[0]!.id,
        holderUserId: ownerId
      });
      expect(regenerated.credential).toMatch(/^tk\.1\./);
    } finally {
      if (originalKeys === undefined) {
        delete process.env.TICKETING_CREDENTIAL_KEYS;
      } else {
        process.env.TICKETING_CREDENTIAL_KEYS = originalKeys;
      }
      if (originalActiveVersion === undefined) {
        delete process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION;
      } else {
        process.env.TICKETING_CREDENTIAL_ACTIVE_KEY_VERSION =
          originalActiveVersion;
      }
    }
  });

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

  it("consumes a hold and issues one immutable ticket per unit exactly once", async () => {
    const type = await ticketType(5, "Atomic Issue");
    const orderReference = `order-${crypto.randomUUID()}`;
    const reservationReference = `reservation-${crypto.randomUUID()}`;
    const orderItemReference = `item-${crypto.randomUUID()}`;
    const hold = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      checkoutReference: orderReference,
      items: [{ ticketTypeId: type.id, quantity: 2 }]
    });
    const input = {
      holdId: hold.id,
      customerUserId: ownerId,
      commerceOrderReference: orderReference,
      commerceReservationReference: reservationReference,
      items: [
        {
          ticketTypeId: type.id,
          commerceOrderItemReference: orderItemReference,
          quantity: 2
        }
      ]
    };

    const issued = await consumeAndIssueTicketHold(input);
    expect(issued.status).toBe("CONSUMED");
    expect(issued.tickets).toHaveLength(2);
    expect(issued.tickets.map((ticket) => ticket.unitNumber)).toEqual([1, 2]);
    expect(
      issued.tickets.every((ticket) => ticket.credential.startsWith("tk.1."))
    ).toBe(true);

    const persisted = await prisma.ticketHold.findUniqueOrThrow({
      where: { id: hold.id },
      include: { issuedTickets: true }
    });
    expect(persisted.status).toBe("CONSUMED");
    expect(persisted.consumedAt).toBeInstanceOf(Date);
    expect(persisted.consumptionReference).toBe(reservationReference);
    expect(persisted.issuedTickets).toHaveLength(2);
    expect(
      persisted.issuedTickets.every(
        (ticket) => ticket.ticketNameSnapshot === "Atomic Issue"
      )
    ).toBe(true);
    expect(
      persisted.issuedTickets.every(
        (ticket) => ticket.unitPriceMinor === 250000n
      )
    ).toBe(true);
    expect(
      await prisma.ticketType.findUniqueOrThrow({ where: { id: type.id } })
    ).toMatchObject({ issuedQuantity: 2 });
    expect(
      await prisma.outboxMessage.count({
        where: { deduplicationKey: `ticket-issued:${hold.id}` }
      })
    ).toBe(1);

    const replay = await consumeAndIssueTicketHold(input);
    expect(replay.tickets.map((ticket) => ticket.id)).toEqual(
      issued.tickets.map((ticket) => ticket.id)
    );
    expect(replay.tickets.map((ticket) => ticket.credential)).toEqual(
      issued.tickets.map((ticket) => ticket.credential)
    );
    expect(
      await prisma.ticketType.findUniqueOrThrow({ where: { id: type.id } })
    ).toMatchObject({ issuedQuantity: 2 });
  });

  it("allows an existing valid hold to be issued while ticket sales are paused", async () => {
    const type = await ticketType(2);
    const orderReference = `order-${crypto.randomUUID()}`;
    const hold = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      checkoutReference: orderReference,
      items: [{ ticketTypeId: type.id, quantity: 1 }]
    });
    await prisma.event.update({
      where: { id: eventId },
      data: { status: "SALES_PAUSED" }
    });

    await expect(
      consumeAndIssueTicketHold({
        holdId: hold.id,
        customerUserId: ownerId,
        commerceOrderReference: orderReference,
        commerceReservationReference: `reservation-${crypto.randomUUID()}`,
        items: [
          {
            ticketTypeId: type.id,
            commerceOrderItemReference: `item-${crypto.randomUUID()}`,
            quantity: 1
          }
        ]
      })
    ).resolves.toMatchObject({ status: "CONSUMED" });
  });

  it("blocks issuance after event cancellation without consuming the hold or inventory", async () => {
    const type = await ticketType(2);
    const orderReference = `order-${crypto.randomUUID()}`;
    const hold = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      checkoutReference: orderReference,
      items: [{ ticketTypeId: type.id, quantity: 1 }]
    });
    await prisma.event.update({
      where: { id: eventId },
      data: { status: "CANCELLED" }
    });

    await expect(
      consumeAndIssueTicketHold({
        holdId: hold.id,
        customerUserId: ownerId,
        commerceOrderReference: orderReference,
        commerceReservationReference: `reservation-${crypto.randomUUID()}`,
        items: [
          {
            ticketTypeId: type.id,
            commerceOrderItemReference: `item-${crypto.randomUUID()}`,
            quantity: 1
          }
        ]
      })
    ).rejects.toMatchObject({ code: "TICKET_EVENT_ADMISSION_UNAVAILABLE" });

    expect(
      await prisma.ticketHold.findUniqueOrThrow({ where: { id: hold.id } })
    ).toMatchObject({ status: "ACTIVE", consumedAt: null });
    expect(
      await prisma.ticketType.findUniqueOrThrow({ where: { id: type.id } })
    ).toMatchObject({ issuedQuantity: 0 });
    expect(
      await prisma.issuedTicket.count({ where: { holdId: hold.id } })
    ).toBe(0);
  });

  it("blocks issuance when the event has an active access hold", async () => {
    const type = await ticketType(2);
    const orderReference = `order-${crypto.randomUUID()}`;
    const hold = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      checkoutReference: orderReference,
      items: [{ ticketTypeId: type.id, quantity: 1 }]
    });
    await prisma.eventAccessHold.create({
      data: {
        eventId,
        reason: "Admission restriction integration test",
        createdByUserId: ownerId
      }
    });

    await expect(
      consumeAndIssueTicketHold({
        holdId: hold.id,
        customerUserId: ownerId,
        commerceOrderReference: orderReference,
        commerceReservationReference: `reservation-${crypto.randomUUID()}`,
        items: [
          {
            ticketTypeId: type.id,
            commerceOrderItemReference: `item-${crypto.randomUUID()}`,
            quantity: 1
          }
        ]
      })
    ).rejects.toMatchObject({ code: "TICKET_EVENT_ADMISSION_UNAVAILABLE" });
    expect(
      await prisma.ticketHold.findUniqueOrThrow({ where: { id: hold.id } })
    ).toMatchObject({ status: "ACTIVE" });
  });

  it("rejects changed issuance replay and mismatched order without mutating inventory", async () => {
    const type = await ticketType(5);
    const orderReference = `order-${crypto.randomUUID()}`;
    const hold = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      checkoutReference: orderReference,
      items: [{ ticketTypeId: type.id, quantity: 1 }]
    });
    const input = {
      holdId: hold.id,
      customerUserId: ownerId,
      commerceOrderReference: orderReference,
      commerceReservationReference: `reservation-${crypto.randomUUID()}`,
      items: [
        {
          ticketTypeId: type.id,
          commerceOrderItemReference: `item-${crypto.randomUUID()}`,
          quantity: 1
        }
      ]
    };
    await expect(
      consumeAndIssueTicketHold({
        ...input,
        commerceOrderReference: "different-order"
      })
    ).rejects.toMatchObject({ code: "TICKET_ORDER_REFERENCE_MISMATCH" });
    await expect(consumeAndIssueTicketHold(input)).resolves.toMatchObject({
      status: "CONSUMED"
    });
    await expect(
      consumeAndIssueTicketHold({
        ...input,
        items: [
          { ...input.items[0]!, commerceOrderItemReference: "changed-item" }
        ]
      })
    ).rejects.toMatchObject({ code: "TICKET_CONSUMPTION_REPLAY_CONFLICT" });
    expect(
      await prisma.ticketType.findUniqueOrThrow({ where: { id: type.id } })
    ).toMatchObject({ issuedQuantity: 1 });
  });

  it("serializes concurrent duplicate consumption into one durable issuance", async () => {
    const type = await ticketType(3);
    const orderReference = `order-${crypto.randomUUID()}`;
    const hold = await createHold({
      eventId,
      userId: ownerId,
      idempotencyKey: crypto.randomUUID(),
      checkoutReference: orderReference,
      items: [{ ticketTypeId: type.id, quantity: 1 }]
    });
    const input = {
      holdId: hold.id,
      customerUserId: ownerId,
      commerceOrderReference: orderReference,
      commerceReservationReference: `reservation-${crypto.randomUUID()}`,
      items: [
        {
          ticketTypeId: type.id,
          commerceOrderItemReference: `item-${crypto.randomUUID()}`,
          quantity: 1
        }
      ]
    };
    const [first, second] = await Promise.all([
      consumeAndIssueTicketHold(input),
      consumeAndIssueTicketHold(input)
    ]);
    expect(first.tickets.map((ticket) => ticket.id)).toEqual(
      second.tickets.map((ticket) => ticket.id)
    );
    expect(
      await prisma.issuedTicket.count({ where: { holdId: hold.id } })
    ).toBe(1);
    expect(
      await prisma.ticketType.findUniqueOrThrow({ where: { id: type.id } })
    ).toMatchObject({ issuedQuantity: 1 });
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
