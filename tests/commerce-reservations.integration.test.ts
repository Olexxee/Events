import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { createDraft, publishDraft } from "../src/modules/events/events.db.js";
import { createTicketType } from "../src/modules/ticketing/ticketing.db.js";
import * as commerce from "../src/modules/commerce/commerce.service.js";
import * as reservations from "../src/modules/commerce/commerce.reservations.service.js";
import { processCommerceReservationBatch } from "../src/modules/commerce/commerce.reservations.worker.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Commerce Ticketing reservation initiation PostgreSQL integration",
  () => {
    let ownerId: string;
    let customerId: string;
    let eventId: string;
    let ticketTypeId: string;

    beforeAll(async () => {
      await connectDatabase();
    });

    beforeEach(async () => {
      const owner = await prisma.user.create({
        data: { email: `reservation-owner-${crypto.randomUUID()}@events.test` }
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

    async function createIntent() {
      const result = await commerce.createOrder({
        customerUserId: customerId,
        idempotencyKey: crypto.randomUUID(),
        requestId: crypto.randomUUID(),
        body: {
          items: [
            {
              domain: "TICKETING",
              eventId,
              ticketTypeId,
              quantity: 2
            }
          ]
        }
      });
      return result.order;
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
  }
);
