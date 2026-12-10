import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { createDraft, publishDraft } from "../src/modules/events/events.db.js";
import { createTicketType } from "../src/modules/ticketing/ticketing.db.js";
import * as commerce from "../src/modules/commerce/commerce.service.js";
import type { CreateOrderRequest } from "../src/modules/commerce/commerce.validators.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Commerce customer order PostgreSQL integration",
  () => {
    let ownerId: string;
    let customerId: string;
    let eventId: string;
    let firstTicketTypeId: string;
    let secondTicketTypeId: string;

    beforeAll(async () => {
      await connectDatabase();
    });

    beforeEach(async () => {
      const owner = await prisma.user.create({
        data: {
          email: `commerce-owner-${crypto.randomUUID()}@events.test`,
          emailVerifiedAt: new Date()
        }
      });
      const customer = await prisma.user.create({
        data: { email: `commerce-customer-${crypto.randomUUID()}@events.test` }
      });
      ownerId = owner.id;
      customerId = customer.id;

      const organization = await prisma.organization.create({
        data: {
          name: "Commerce Integration Organizer",
          slug: `commerce-${crypto.randomUUID()}`,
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
        title: "Commerce Integration Event",
        slug: `commerce-event-${crypto.randomUUID()}`,
        summary: "An event used to test customer Commerce order intents.",
        description:
          "A published event fixture for Commerce order persistence and API contract tests.",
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
          applicationMessage: "Commerce integration fixture",
          decisionReason: "Commerce integration fixture approval",
          reviewedAt: new Date(),
          reviewedByUserId: ownerId
        }
      });
      await publishDraft(eventId, ownerId);

      const first = await createTicketType({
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
      const second = await createTicketType({
        eventId,
        actorUserId: ownerId,
        name: "VIP Admission",
        description: "Premium event admission",
        priceMinor: "500000",
        currency: "NGN",
        benefits: [{ code: "VIP", name: "VIP access", quantity: 1 }],
        capacity: 10,
        minPerOrder: 1,
        maxPerOrder: 5,
        transferable: false
      });
      firstTicketTypeId = first.id;
      secondTicketTypeId = second.id;
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    function request(
      items: CreateOrderRequest["items"] = [
        {
          domain: "TICKETING",
          eventId,
          ticketTypeId: firstTicketTypeId,
          quantity: 2
        }
      ]
    ) {
      return {
        customerUserId: customerId,
        idempotencyKey: crypto.randomUUID(),
        requestId: crypto.randomUUID(),
        body: { items }
      };
    }

    it("creates grouped ticket lines with preview pricing", async () => {
      const input = request([
        {
          domain: "TICKETING",
          eventId,
          ticketTypeId: firstTicketTypeId,
          quantity: 2
        },
        {
          domain: "TICKETING",
          eventId,
          ticketTypeId: secondTicketTypeId,
          quantity: 1
        }
      ]);
      const result = await commerce.createOrder(input);

      expect(result.replayed).toBe(false);
      expect(result.order).toMatchObject({
        status: "CREATED",
        currency: "NGN",
        pricing: {
          status: "PENDING_RESERVATION",
          subtotalMinor: null,
          totalMinor: null
        }
      });
      expect(result.order.items).toHaveLength(2);
      expect(result.order.items[0]).toMatchObject({
        title: "General Admission",
        quantity: 2,
        cataloguePreview: {
          unitAmountMinor: "250000",
          currency: "NGN",
          sourceVersion: 1
        },
        status: "PENDING_RESERVATION"
      });
      expect(result.order.reservationGroups).toHaveLength(1);
      const persistedItem = await prisma.commerceOrderItem.findUniqueOrThrow({
        where: { id: result.order.items[0].id }
      });
      expect(persistedItem.quoteSnapshot).toBeNull();
      expect(persistedItem.unitAmountMinor).toBeNull();
      expect(result.order.history).toHaveLength(1);
      expect(
        await prisma.commerceOrderTransition.count({
          where: { orderId: result.order.id }
        })
      ).toBe(1);
    });

    it("replays identical requests and rejects changed payloads", async () => {
      const input = request();
      const first = await commerce.createOrder(input);
      const replay = await commerce.createOrder(input);

      expect(replay.replayed).toBe(true);
      expect(replay.order.id).toBe(first.order.id);

      await expect(
        commerce.createOrder({
          ...input,
          body: {
            items: [
              {
                domain: "TICKETING",
                eventId,
                ticketTypeId: firstTicketTypeId,
                quantity: 3
              }
            ]
          }
        })
      ).rejects.toMatchObject({
        code: "IDEMPOTENCY_KEY_REUSED",
        statusCode: 409
      });
    });

    it("deduplicates concurrent requests for one customer key", async () => {
      const input = request();
      const results = await Promise.all([
        commerce.createOrder(input),
        commerce.createOrder(input)
      ]);

      expect(results[0].order.id).toBe(results[1].order.id);
      expect(results.filter((result) => result.replayed)).toHaveLength(1);
      expect(
        await prisma.commerceOrder.count({
          where: {
            customerUserId: customerId,
            idempotencyKey: input.idempotencyKey
          }
        })
      ).toBe(1);
    });

    it("enforces customer ownership and cursor pagination", async () => {
      const first = await commerce.createOrder(request());
      const second = await commerce.createOrder(
        request([
          {
            domain: "TICKETING",
            eventId,
            ticketTypeId: secondTicketTypeId,
            quantity: 1
          }
        ])
      );

      await expect(
        commerce.getOrder(first.order.id, ownerId)
      ).rejects.toMatchObject({ code: "ORDER_NOT_FOUND", statusCode: 404 });

      const pageOne = await commerce.listOrders({
        customerUserId: customerId,
        limit: 1
      });
      expect(pageOne.orders).toHaveLength(1);
      expect(pageOne.page.hasMore).toBe(true);
      const pageTwo = await commerce.listOrders({
        customerUserId: customerId,
        limit: 1,
        cursor: pageOne.page.nextCursor ?? undefined
      });
      expect(pageTwo.orders).toHaveLength(1);
      expect(pageTwo.orders[0].id).not.toBe(pageOne.orders[0].id);
      expect([first.order.id, second.order.id]).toContain(pageTwo.orders[0].id);
    });

    it("rejects Vybe until its adapter is released", async () => {
      await expect(
        commerce.createOrder({
          ...request(),
          body: {
            items: [
              {
                domain: "VYBE",
                sourceType: "QUANTITY_POOL",
                sourceReference: crypto.randomUUID(),
                quantity: 1
              }
            ]
          }
        })
      ).rejects.toMatchObject({
        code: "COMMERCE_DOMAIN_NOT_AVAILABLE",
        statusCode: 422
      });
    });
  }
);
