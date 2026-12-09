import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { createDraft, publishDraft } from "../src/modules/events/events.db.js";
import {
  createTicketType,
  expireTicketHolds
} from "../src/modules/ticketing/ticketing.db.js";
import * as commerce from "../src/modules/commerce/commerce.service.js";
import * as reservations from "../src/modules/commerce/commerce.reservations.service.js";
import * as recovery from "../src/modules/commerce/commerce.recovery.service.js";
import { processCommerceReservationBatch } from "../src/modules/commerce/commerce.reservations.worker.js";
import { processTicketHoldExpiryEvents } from "../src/modules/commerce/commerce.hold-expiry.worker.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Commerce Ticketing reservation initiation PostgreSQL integration",
  () => {
    let ownerId: string;
    let customerId: string;
    let organizationId: string;
    let eventId: string;
    let ticketTypeId: string;

    beforeAll(async () => {
      await connectDatabase();
    });

    beforeEach(async () => {
      const owner = await prisma.user.create({
        data: {
          email: `reservation-owner-${crypto.randomUUID()}@events.test`,
          emailVerifiedAt: new Date()
        }
      });
      const customer = await prisma.user.create({
        data: {
          email: `reservation-customer-${crypto.randomUUID()}@events.test`
        }
      });
      ownerId = owner.id;
      customerId = customer.id;

      const organization = await prisma.organization.create({
        data: {
          name: "Commerce Reservation Organizer",
          slug: `reservation-${crypto.randomUUID()}`,
          createdById: ownerId,
          memberships: {
            create: { userId: ownerId, role: "OWNER", status: "ACTIVE" }
          }
        }
      });
      organizationId = organization.id;
      const category = await prisma.eventCategory.findUniqueOrThrow({
        where: { slug: "music" },
        select: { id: true }
      });
      const event = await createDraft({
        organizationId: organization.id,
        actorUserId: ownerId,
        categoryId: category.id,
        title: "Commerce Reservation Event",
        slug: `reservation-event-${crypto.randomUUID()}`,
        summary: "An event used to test reservation initiation.",
        description:
          "A published event fixture for Commerce reservation initiation.",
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
          organizationId: organization.id,
          applicantUserId: ownerId,
          status: "APPROVED",
          applicationMessage: "Commerce reservation fixture",
          decisionReason: "Commerce reservation fixture approval",
          reviewedAt: new Date(),
          reviewedByUserId: ownerId
        }
      });
      await publishDraft(eventId, ownerId);

      const ticketType = await createTicketType({
        eventId,
        actorUserId: ownerId,
        name: "General Admission",
        description: "Standard event admission",
        priceMinor: "250000",
        currency: "NGN",
        benefits: [],
        capacity: 20,
        minPerOrder: 1,
        maxPerOrder: 10,
        transferable: false
      });
      ticketTypeId = ticketType.id;
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    async function createIntent(
      items: Array<{
        domain: "TICKETING";
        eventId: string;
        ticketTypeId: string;
        quantity: number;
      }> = [{ domain: "TICKETING", eventId, ticketTypeId, quantity: 2 }]
    ) {
      const result = await commerce.createOrder({
        customerUserId: customerId,
        idempotencyKey: crypto.randomUUID(),
        requestId: crypto.randomUUID(),
        body: { items }
      });
      return result.order;
    }

    async function createAdditionalEvent() {
      const category = await prisma.eventCategory.findUniqueOrThrow({
        where: { slug: "music" },
        select: { id: true }
      });
      const event = await createDraft({
        organizationId,
        actorUserId: ownerId,
        categoryId: category.id,
        title: "Second Commerce Reservation Event",
        slug: `reservation-event-${crypto.randomUUID()}`,
        summary: "A second event for multi-event expiry reconciliation.",
        description: "A published event used to test multi-event compensation.",
        format: "ONLINE",
        visibility: "PUBLIC",
        accessPolicy: "OPEN",
        timezone: "Africa/Lagos",
        schedules: [
          {
            startsAt: "2027-04-11T09:00:00Z",
            endsAt: "2027-04-11T17:00:00Z"
          }
        ]
      });
      await publishDraft(event.id, ownerId);
      const type = await createTicketType({
        eventId: event.id,
        actorUserId: ownerId,
        name: "Second Event General Admission",
        description: "Standard admission for the second event",
        priceMinor: "150000",
        currency: "NGN",
        benefits: [],
        capacity: 20,
        minPerOrder: 1,
        maxPerOrder: 10,
        transferable: false
      });
      return { eventId: event.id, ticketTypeId: type.id };
    }

    it("atomically moves the order to RESERVING and enqueues one command per event", async () => {
      const order = await createIntent();
      const result = await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: crypto.randomUUID()
      });

      expect(result.order.status).toBe("RESERVING");
      expect(result.order.reservationGroups).toHaveLength(1);
      expect(result.order.reservationGroups[0].status).toBe("RESERVING");

      const commands = await prisma.commerceSagaCommand.findMany({
        where: { orderId: order.id, commandType: "RESERVE" }
      });
      expect(commands).toHaveLength(1);
      expect(commands[0]).toMatchObject({
        reservationGroupId: result.order.reservationGroups[0].id,
        status: "PENDING",
        attempts: 0
      });
      expect(commands[0].payload).toMatchObject({
        customerUserId: customerId,
        eventId,
        checkoutReference: order.id,
        items: [
          {
            orderItemId: order.items[0].id,
            ticketTypeId,
            quantity: 2,
            sourceVersion: 1
          }
        ]
      });
      expect(result.order.history).toHaveLength(2);
      expect(result.order.pricing.totalMinor).toBeNull();
    });

    it("is idempotent when reservation initiation is repeated", async () => {
      const order = await createIntent();
      const first = await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });
      const replay = await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });

      expect(replay.order.status).toBe("RESERVING");
      expect(replay.order.id).toBe(first.order.id);
      expect(
        await prisma.commerceSagaCommand.count({
          where: { orderId: order.id, commandType: "RESERVE" }
        })
      ).toBe(1);
      expect(
        await prisma.commerceOrderTransition.count({
          where: { orderId: order.id }
        })
      ).toBe(2);
    });

    it("enforces customer ownership before exposing reservation state", async () => {
      const order = await createIntent();

      await expect(
        reservations.initiateReservations({
          orderId: order.id,
          customerUserId: ownerId,
          requestId: null
        })
      ).rejects.toMatchObject({
        code: "ORDER_NOT_FOUND",
        statusCode: 404
      });
      expect(
        await prisma.commerceSagaCommand.count({ where: { orderId: order.id } })
      ).toBe(0);
    });

    it("serializes concurrent initiation into one durable command", async () => {
      const order = await createIntent();
      const [first, second] = await Promise.all([
        reservations.initiateReservations({
          orderId: order.id,
          customerUserId: customerId,
          requestId: null
        }),
        reservations.initiateReservations({
          orderId: order.id,
          customerUserId: customerId,
          requestId: null
        })
      ]);

      expect(first.order.status).toBe("RESERVING");
      expect(second.order.status).toBe("RESERVING");
      expect(
        await prisma.commerceSagaCommand.count({
          where: { orderId: order.id, commandType: "RESERVE" }
        })
      ).toBe(1);
      expect(
        await prisma.commerceOrderTransition.count({
          where: { orderId: order.id }
        })
      ).toBe(2);
    });

    it("expires one event hold and compensates other event reservations before expiring the order", async () => {
      const secondEvent = await createAdditionalEvent();
      const order = await createIntent([
        { domain: "TICKETING", eventId, ticketTypeId, quantity: 1 },
        {
          domain: "TICKETING",
          eventId: secondEvent.eventId,
          ticketTypeId: secondEvent.ticketTypeId,
          quantity: 1
        }
      ]);
      await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });
      const firstReserveResult = await processCommerceReservationBatch({
        batchSize: 1,
        orderId: order.id
      });
      expect(firstReserveResult.claimed).toBe(1);
      expect(firstReserveResult.failed).toBe(0);
      const partiallyReservedOrder =
        await prisma.commerceOrder.findUniqueOrThrow({
          where: { id: order.id },
          select: { status: true, totalMinor: true, expiresAt: true }
        });
      expect(partiallyReservedOrder).toMatchObject({
        status: "RESERVING",
        totalMinor: null
      });
      expect(partiallyReservedOrder.expiresAt).not.toBeNull();

      const reserveResult = await processCommerceReservationBatch({
        batchSize: 1,
        orderId: order.id
      });
      expect(reserveResult.claimed).toBe(1);
      expect(reserveResult.failed).toBe(0);
      expect(reserveResult.retried).toBe(0);

      const reserved = await prisma.commerceReservationGroup.findMany({
        where: { orderId: order.id },
        orderBy: { createdAt: "asc" }
      });
      expect(reserved).toHaveLength(2);
      expect(reserved.every((group) => group.status === "RESERVED")).toBe(true);
      const expiringGroup = reserved[0]!;
      const expiringHoldId = expiringGroup.sourceHoldReference!;
      await prisma.ticketHold.update({
        where: { id: expiringHoldId },
        data: { expiresAt: new Date(Date.now() - 1000) }
      });

      const sweep = await expireTicketHolds(10, expiringGroup.sourceReference);
      expect(sweep.expired).toBe(1);
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const expiryMessage = await prisma.outboxMessage.findUnique({
          where: { deduplicationKey: `ticket-hold.terminal:${expiringHoldId}` },
          select: { processedAt: true }
        });
        if (expiryMessage?.processedAt) break;
        await processTicketHoldExpiryEvents({ batchSize: 100 });
      }
      const expiryMessage = await prisma.outboxMessage.findUniqueOrThrow({
        where: { deduplicationKey: `ticket-hold.terminal:${expiringHoldId}` },
        select: { processedAt: true }
      });
      expect(expiryMessage.processedAt).not.toBeNull();

      const compensating = await prisma.commerceReservationGroup.findMany({
        where: { orderId: order.id }
      });
      const expiredGroup = compensating.find(
        (group) => group.id === expiringGroup.id
      );
      expect(expiredGroup?.status).toBe("EXPIRED");
      expect(expiredGroup?.expiresAt?.getTime()).toBe(
        expiringGroup.expiresAt?.getTime()
      );
      expect(
        compensating.some(
          (group) =>
            group.id !== expiringGroup.id &&
            group.status === "COMPENSATION_REQUIRED"
        )
      ).toBe(true);
      expect(
        await prisma.commerceSagaCommand.count({
          where: {
            orderId: order.id,
            commandType: "RELEASE",
            status: "PENDING"
          }
        })
      ).toBe(1);

      const releaseResult = await processCommerceReservationBatch({
        batchSize: 100,
        orderId: order.id
      });
      expect(releaseResult.failed).toBe(0);
      expect(releaseResult.retried).toBe(0);

      const finalOrder = await prisma.commerceOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { reservationGroups: true, transitions: true }
      });
      expect(finalOrder.status).toBe("EXPIRED");
      expect(finalOrder.totalMinor).toBe(400000n);
      expect(
        finalOrder.reservationGroups.map((group) => group.status).sort()
      ).toEqual(["EXPIRED", "RELEASED"]);
      expect(
        finalOrder.transitions.some(
          (transition) =>
            transition.reasonCode === "TICKETING_RESERVATION_EXPIRED"
        )
      ).toBe(true);

      const holds = await prisma.ticketHold.findMany({
        where: { checkoutReference: order.id },
        orderBy: { eventId: "asc" }
      });
      expect(holds).toHaveLength(2);
      expect(holds.map((hold) => hold.status).sort()).toEqual([
        "EXPIRED",
        "RELEASED"
      ]);
    });

    it("creates an idempotent Ticketing hold and persists its authoritative quote", async () => {
      const order = await createIntent();
      await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });

      const result = await processCommerceReservationBatch({ batchSize: 100 });
      expect(result.claimed).toBeGreaterThanOrEqual(1);
      expect(result.completed).toBe(result.claimed);
      expect(result.retried).toBe(0);
      expect(result.failed).toBe(0);

      const persisted = await prisma.commerceOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true, reservationGroups: true, commands: true }
      });
      expect(persisted.status).toBe("RESERVED");
      expect(persisted.reservationGroups[0]?.status).toBe("RESERVED");
      expect(persisted.reservationGroups[0]?.sourceHoldReference).toBeTruthy();
      expect(persisted.items[0]).toMatchObject({
        status: "RESERVED",
        unitAmountMinor: 250000n,
        lineAmountMinor: 500000n,
        currency: "NGN"
      });
      expect(persisted.subtotalMinor).toBe(500000n);
      expect(persisted.totalMinor).toBe(500000n);
      expect(persisted.commands[0]?.status).toBe("COMPLETED");

      const hold = await prisma.ticketHold.findUniqueOrThrow({
        where: { id: persisted.reservationGroups[0]!.sourceHoldReference! },
        include: { lines: true }
      });
      expect(hold).toMatchObject({
        userId: customerId,
        eventId,
        checkoutReference: order.id,
        status: "ACTIVE"
      });
      expect(hold.lines).toHaveLength(1);
      expect(hold.lines[0]).toMatchObject({
        ticketTypeId,
        quantity: 2,
        unitPriceMinor: 250000n,
        currency: "NGN"
      });
    });

    it("compensates a hold created while its order expires before reservation persistence", async () => {
      const order = await createIntent();
      await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });

      let signalHoldCreated!: (holdId: string) => void;
      let resumePersistence!: () => void;
      const holdCreated = new Promise<string>((resolve) => {
        signalHoldCreated = resolve;
      });
      const persistenceGate = new Promise<void>((resolve) => {
        resumePersistence = resolve;
      });

      const reserveRun = processCommerceReservationBatch({
        batchSize: 1,
        orderId: order.id,
        afterHoldCreated: async (holdId) => {
          signalHoldCreated(holdId);
          await persistenceGate;
        }
      });

      const holdId = await holdCreated;
      await prisma.ticketHold.update({
        where: { id: holdId },
        data: { expiresAt: new Date(Date.now() - 1000) }
      });
      const sweep = await expireTicketHolds(10, eventId);
      expect(sweep.expired).toBe(1);

      for (let attempt = 0; attempt < 10; attempt += 1) {
        const message = await prisma.outboxMessage.findUnique({
          where: { deduplicationKey: `ticket-hold.terminal:${holdId}` },
          select: { processedAt: true }
        });
        if (message?.processedAt) break;
        await processTicketHoldExpiryEvents({ batchSize: 100 });
      }
      const expiryMessage = await prisma.outboxMessage.findUniqueOrThrow({
        where: { deduplicationKey: `ticket-hold.terminal:${holdId}` },
        select: { processedAt: true }
      });
      expect(expiryMessage.processedAt).not.toBeNull();

      resumePersistence();
      const reserveResult = await reserveRun;
      expect(reserveResult.claimed).toBe(1);
      expect(reserveResult.failed).toBe(0);

      const group = await prisma.commerceReservationGroup.findFirstOrThrow({
        where: { orderId: order.id }
      });
      expect(group.status).toBe("COMPENSATION_REQUIRED");
      expect(group.sourceHoldReference).toBe(holdId);
      expect(
        await prisma.commerceSagaCommand.count({
          where: {
            orderId: order.id,
            commandType: "RELEASE",
            status: "PENDING"
          }
        })
      ).toBe(1);
      const compensatingOrder = await prisma.commerceOrder.findUniqueOrThrow({
        where: { id: order.id },
        select: { status: true }
      });
      expect(compensatingOrder.status).toBe("COMPENSATING");

      const releaseResult = await processCommerceReservationBatch({
        batchSize: 10,
        orderId: order.id
      });
      expect(releaseResult.failed).toBe(0);
      const finalOrder = await prisma.commerceOrder.findUniqueOrThrow({
        where: { id: order.id },
        select: { status: true }
      });
      expect(finalOrder.status).toBe("EXPIRED");
      const terminalHold = await prisma.ticketHold.findUniqueOrThrow({
        where: { id: holdId },
        select: { status: true }
      });
      expect(terminalHold.status).toBe("EXPIRED");
    });

    it("does not accept a zero-value order after any reservation has expired", async () => {
      const freeTicketType = await createTicketType({
        eventId,
        actorUserId: ownerId,
        name: "Expired Complimentary Admission",
        description: "Zero-value admission with an expired hold",
        priceMinor: "0",
        currency: "NGN",
        benefits: [],
        capacity: 20,
        minPerOrder: 1,
        maxPerOrder: 10,
        transferable: false
      });
      const order = await createIntent([
        {
          domain: "TICKETING",
          eventId,
          ticketTypeId: freeTicketType.id,
          quantity: 1
        }
      ]);
      await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });
      await processCommerceReservationBatch({
        batchSize: 10,
        orderId: order.id
      });
      const group = await prisma.commerceReservationGroup.findFirstOrThrow({
        where: { orderId: order.id }
      });
      const holdId = group.sourceHoldReference;
      expect(holdId).toBeTruthy();

      // Expire the source hold through Ticketing's lifecycle. Commerce's
      // reservation-group expiry is an immutable snapshot and must not be
      // rewritten by this test.
      await prisma.ticketHold.update({
        where: { id: holdId! },
        data: { expiresAt: new Date(Date.now() - 1000) }
      });
      const sweep = await expireTicketHolds(10, eventId);
      expect(sweep.expired).toBe(1);

      for (let attempt = 0; attempt < 10; attempt += 1) {
        const message = await prisma.outboxMessage.findUnique({
          where: { deduplicationKey: `ticket-hold.terminal:${holdId}` },
          select: { processedAt: true }
        });
        if (message?.processedAt) break;
        await processTicketHoldExpiryEvents({ batchSize: 100 });
      }
      const expiryMessage = await prisma.outboxMessage.findUniqueOrThrow({
        where: { deduplicationKey: `ticket-hold.terminal:${holdId}` },
        select: { processedAt: true }
      });
      expect(expiryMessage.processedAt).not.toBeNull();

      const expiredGroup =
        await prisma.commerceReservationGroup.findUniqueOrThrow({
          where: { id: group.id }
        });
      expect(expiredGroup.status).toBe("EXPIRED");
      expect(expiredGroup.expiresAt?.getTime()).toBe(
        group.expiresAt?.getTime()
      );

      await expect(
        reservations.acceptZeroValue({
          orderId: order.id,
          customerUserId: customerId,
          requestId: null
        })
      ).rejects.toMatchObject({
        code: "ORDER_NOT_ACCEPTABLE",
        statusCode: 409
      });
      expect(
        await prisma.commerceSagaCommand.count({
          where: { orderId: order.id, commandType: "FULFIL" }
        })
      ).toBe(0);
      expect(
        await prisma.commerceOrder.findUniqueOrThrow({
          where: { id: order.id },
          select: { status: true }
        })
      ).toMatchObject({ status: "EXPIRED" });
    });

    it("serializes concurrent zero-value acceptance into one fulfilment command per reservation group", async () => {
      const freeTicketType = await createTicketType({
        eventId,
        actorUserId: ownerId,
        name: "Concurrent Complimentary Admission",
        description: "Zero-value admission for concurrent acceptance",
        priceMinor: "0",
        currency: "NGN",
        benefits: [],
        capacity: 20,
        minPerOrder: 1,
        maxPerOrder: 10,
        transferable: false
      });
      const order = await createIntent([
        {
          domain: "TICKETING",
          eventId,
          ticketTypeId: freeTicketType.id,
          quantity: 1
        }
      ]);
      await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });
      await processCommerceReservationBatch({
        batchSize: 10,
        orderId: order.id
      });

      const [first, replay] = await Promise.all([
        reservations.acceptZeroValue({
          orderId: order.id,
          customerUserId: customerId,
          requestId: crypto.randomUUID()
        }),
        reservations.acceptZeroValue({
          orderId: order.id,
          customerUserId: customerId,
          requestId: crypto.randomUUID()
        })
      ]);
      expect(first.order.status).toBe("FULFILMENT_PENDING");
      expect(replay.order.status).toBe("FULFILMENT_PENDING");
      expect(
        await prisma.commerceSagaCommand.count({
          where: { orderId: order.id, commandType: "FULFIL" }
        })
      ).toBe(1);
      expect(
        await prisma.commerceOrderTransition.count({
          where: {
            orderId: order.id,
            reasonCode: "CUSTOMER_ACCEPTED_ZERO_VALUE_ORDER"
          }
        })
      ).toBe(1);
      expect(
        await prisma.auditLog.count({
          where: {
            action: "commerce.zero_value_order.accepted",
            resourceId: order.id
          }
        })
      ).toBe(1);
    });

    it("keeps an accepted order pending with no issued tickets until the fulfilment worker processes its command", async () => {
      const freeTicketType = await createTicketType({
        eventId,
        actorUserId: ownerId,
        name: "Queued Complimentary Admission",
        description: "Zero-value admission awaiting worker processing",
        priceMinor: "0",
        currency: "NGN",
        benefits: [],
        capacity: 20,
        minPerOrder: 1,
        maxPerOrder: 10,
        transferable: false
      });
      const order = await createIntent([
        {
          domain: "TICKETING",
          eventId,
          ticketTypeId: freeTicketType.id,
          quantity: 2
        }
      ]);
      await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });
      await processCommerceReservationBatch({
        batchSize: 10,
        orderId: order.id
      });
      const accepted = await reservations.acceptZeroValue({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });

      expect(accepted.order.status).toBe("FULFILMENT_PENDING");
      expect(
        await prisma.commerceSagaCommand.count({
          where: {
            orderId: order.id,
            commandType: "FULFIL",
            status: "PENDING"
          }
        })
      ).toBe(1);
      expect(
        await prisma.issuedTicket.count({
          where: { commerceOrderReference: order.id }
        })
      ).toBe(0);
      expect(
        await prisma.commerceOrder.findUniqueOrThrow({
          where: { id: order.id },
          select: { status: true }
        })
      ).toMatchObject({ status: "FULFILMENT_PENDING" });
    });

    it("records partial fulfilment and expires the reservation that could not be issued", async () => {
      const secondEvent = await createAdditionalEvent();
      const freeTicketTypes = await Promise.all([
        createTicketType({
          eventId,
          actorUserId: ownerId,
          name: "Partial Fulfilment Admission A",
          description: "Zero-value admission for partial fulfilment",
          priceMinor: "0",
          currency: "NGN",
          benefits: [],
          capacity: 20,
          minPerOrder: 1,
          maxPerOrder: 10,
          transferable: false
        }),
        createTicketType({
          eventId: secondEvent.eventId,
          actorUserId: ownerId,
          name: "Partial Fulfilment Admission B",
          description: "Zero-value admission for partial fulfilment",
          priceMinor: "0",
          currency: "NGN",
          benefits: [],
          capacity: 20,
          minPerOrder: 1,
          maxPerOrder: 10,
          transferable: false
        })
      ]);
      const order = await createIntent([
        {
          domain: "TICKETING",
          eventId,
          ticketTypeId: freeTicketTypes[0].id,
          quantity: 1
        },
        {
          domain: "TICKETING",
          eventId: secondEvent.eventId,
          ticketTypeId: freeTicketTypes[1].id,
          quantity: 1
        }
      ]);
      await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });
      const reserveResult = await processCommerceReservationBatch({
        batchSize: 10,
        orderId: order.id
      });
      expect(reserveResult.failed).toBe(0);

      await reservations.acceptZeroValue({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });
      const fulfilCommands = await prisma.commerceSagaCommand.findMany({
        where: { orderId: order.id, commandType: "FULFIL" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }]
      });
      expect(fulfilCommands).toHaveLength(2);
      const failedCommand = fulfilCommands[1]!;
      const failedGroup =
        await prisma.commerceReservationGroup.findUniqueOrThrow({
          where: { id: failedCommand.reservationGroupId! }
        });
      const expiredAt = new Date(Date.now() - 1000);
      await prisma.ticketHold.update({
        where: { id: failedGroup.sourceHoldReference! },
        data: { expiresAt: expiredAt }
      });
      await prisma.commerceSagaCommand.update({
        where: { id: failedCommand.id },
        data: {
          attempts: failedCommand.maxAttempts - 1,
          availableAt: new Date(Date.now() + 60_000)
        }
      });

      const firstFulfilment = await processCommerceReservationBatch({
        batchSize: 1,
        orderId: order.id
      });
      expect(firstFulfilment.completed).toBe(1);
      await prisma.commerceSagaCommand.update({
        where: { id: failedCommand.id },
        data: { availableAt: new Date(Date.now() - 1000) }
      });
      const failedFulfilment = await processCommerceReservationBatch({
        batchSize: 1,
        orderId: order.id
      });
      expect(failedFulfilment.failed).toBe(1);

      const partiallyFulfilled = await prisma.commerceOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { reservationGroups: true, items: true }
      });
      expect(partiallyFulfilled.status).toBe("PARTIALLY_FULFILLED");
      expect(
        partiallyFulfilled.reservationGroups.map((group) => group.status).sort()
      ).toEqual(["CONSUMED", "FAILED"]);
      expect(
        partiallyFulfilled.items.map((item) => item.status).sort()
      ).toEqual(["FAILED", "FULFILLED"]);
      expect(
        await prisma.issuedTicket.count({
          where: { commerceOrderReference: order.id }
        })
      ).toBe(1);

      const releaseResult = await processCommerceReservationBatch({
        batchSize: 10,
        orderId: order.id
      });
      expect(releaseResult.failed).toBe(0);
      expect(
        await prisma.ticketHold.findUniqueOrThrow({
          where: { id: failedGroup.sourceHoldReference! },
          select: { status: true }
        })
      ).toMatchObject({ status: "EXPIRED" });
    });

    it("accepts and fulfils a zero-value order without persisting ticket credentials", async () => {
      const freeTicketType = await createTicketType({
        eventId,
        actorUserId: ownerId,
        name: "Complimentary Admission",
        description: "Zero-value admission",
        priceMinor: "0",
        currency: "NGN",
        benefits: [],
        capacity: 20,
        minPerOrder: 1,
        maxPerOrder: 10,
        transferable: false
      });
      const order = await createIntent([
        {
          domain: "TICKETING",
          eventId,
          ticketTypeId: freeTicketType.id,
          quantity: 2
        }
      ]);
      await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: crypto.randomUUID()
      });
      const reservation = await processCommerceReservationBatch({
        batchSize: 10,
        orderId: order.id
      });
      expect(reservation.completed).toBe(1);

      const accepted = await reservations.acceptZeroValue({
        orderId: order.id,
        customerUserId: customerId,
        requestId: crypto.randomUUID()
      });
      expect(accepted.order.status).toBe("FULFILMENT_PENDING");
      expect(accepted.order.pricing.totalMinor).toBe("0");

      const replay = await reservations.acceptZeroValue({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });
      expect(replay.order.status).toBe("FULFILMENT_PENDING");

      const fulfilment = await processCommerceReservationBatch({
        batchSize: 10,
        orderId: order.id
      });
      expect(fulfilment.completed).toBe(1);

      const persisted = await prisma.commerceOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true, reservationGroups: true, commands: true }
      });
      expect(persisted.status).toBe("CONFIRMED");
      expect(persisted.reservationGroups[0]?.status).toBe("CONSUMED");
      expect(persisted.items[0]?.status).toBe("FULFILLED");
      const fulfilCommand = persisted.commands.find(
        (command) => command.commandType === "FULFIL"
      );
      expect(fulfilCommand?.status).toBe("COMPLETED");
      expect(JSON.stringify(fulfilCommand?.resultSnapshot)).not.toContain(
        "credential"
      );
      expect(
        await prisma.issuedTicket.count({
          where: { commerceOrderReference: order.id }
        })
      ).toBe(2);
    });

    it("rejects positive-value acceptance and hides orders from other customers", async () => {
      const order = await createIntent();
      await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });
      await processCommerceReservationBatch({
        batchSize: 10,
        orderId: order.id
      });

      await expect(
        reservations.acceptZeroValue({
          orderId: order.id,
          customerUserId: ownerId,
          requestId: null
        })
      ).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
      await expect(
        reservations.acceptZeroValue({
          orderId: order.id,
          customerUserId: customerId,
          requestId: null
        })
      ).rejects.toMatchObject({ code: "PAYMENT_REQUIRED" });
    });

    it("recovers only an active dead-lettered release and records operator audit", async () => {
      const order = await createIntent();
      await reservations.initiateReservations({
        orderId: order.id,
        customerUserId: customerId,
        requestId: null
      });
      await processCommerceReservationBatch({
        batchSize: 10,
        orderId: order.id
      });

      const group = await prisma.commerceReservationGroup.findFirstOrThrow({
        where: { orderId: order.id }
      });
      const holdId = group.sourceHoldReference!;
      await prisma.commerceOrder.update({
        where: { id: order.id },
        data: { status: "COMPENSATING" }
      });
      await prisma.commerceReservationGroup.update({
        where: { id: group.id },
        data: { status: "COMPENSATION_REQUIRED" }
      });
      const command = await prisma.commerceSagaCommand.create({
        data: {
          orderId: order.id,
          reservationGroupId: group.id,
          commandType: "RELEASE",
          idempotencyKey: `test:dead-letter-release:${crypto.randomUUID()}`,
          status: "DEAD_LETTER",
          payload: { customerUserId: customerId, holdId },
          attempts: 8,
          maxAttempts: 8,
          failedAt: new Date(),
          lastErrorCode: "TICKET_RELEASE_TEMPORARILY_UNAVAILABLE"
        }
      });

      const result = await recovery.retryDeadLetterRelease({
        commandId: command.id,
        actorUserId: ownerId,
        requestId: crypto.randomUUID(),
        reason: "Verified the upstream hold remains active"
      });
      expect(result).toMatchObject({
        sourceCommandId: command.id,
        status: "RETRY"
      });

      const retried = await prisma.commerceSagaCommand.findUniqueOrThrow({
        where: { id: result.commandId }
      });
      expect(retried).toMatchObject({
        commandType: "RELEASE",
        status: "RETRY",
        attempts: 0,
        maxAttempts: 8,
        payload: { customerUserId: customerId, holdId }
      });
      const original = await prisma.commerceSagaCommand.findUniqueOrThrow({
        where: { id: command.id }
      });
      expect(original).toMatchObject({
        status: "DEAD_LETTER",
        attempts: 8,
        maxAttempts: 8
      });
      expect(
        await prisma.auditLog.count({
          where: {
            action: "COMMERCE_RELEASE_COMMAND_RETRIED",
            resourceId: command.id
          }
        })
      ).toBe(1);
      expect(
        await prisma.commerceOrderTransition.count({
          where: {
            orderId: order.id,
            reasonCode: "OPERATOR_RELEASE_RECOVERY_QUEUED",
            actorId: ownerId
          }
        })
      ).toBe(1);
      await expect(
        recovery.retryDeadLetterRelease({
          commandId: command.id,
          actorUserId: ownerId,
          requestId: null,
          reason: "Duplicate request must not reset command history"
        })
      ).rejects.toMatchObject({
        code: "COMMERCE_RELEASE_RECOVERY_ALREADY_QUEUED"
      });
    });
  }
);
