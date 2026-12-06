import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Commerce core persistence PostgreSQL integration",
  () => {
    beforeAll(async () => {
      await connectDatabase();
    });
  
    afterAll(async () => {
      await disconnectDatabase();
    });
  
    async function createOrder() {
      const suffix = crypto.randomUUID();
      const user = await prisma.user.create({
        data: { email: `commerce-schema-${suffix}@events.test` }
      });
      const order = await prisma.commerceOrder.create({
        data: {
          publicReference: `COM-${suffix.slice(0, 12).toUpperCase()}`,
          customerUserId: user.id,
          idempotencyKey: `request-${suffix}`,
          requestHash: "a".repeat(64)
        }
      });
      return { user, order, suffix };
    }
  
    async function createGroup(
      orderId: string,
      suffix: string,
      input: {
        domain?: "TICKETING" | "VYBE";
        sourceType?:
          | "EVENT"
          | "QUANTITY_POOL"
          | "CAPACITY_SESSION"
          | "EXCLUSIVE_RESOURCE";
        sourceHoldReference?: string;
      } = {}
    ) {
      return prisma.commerceReservationGroup.create({
        data: {
          orderId,
          domain: input.domain ?? "TICKETING",
          sourceType: input.sourceType ?? "EVENT",
          sourceReference: `source-${suffix}`,
          sourceHoldReference: input.sourceHoldReference,
          idempotencyKey: `group-${suffix}`
        }
      });
    }
  
    it(
      "enforces customer idempotency, NGN totals and paired total snapshots",
      async () => {
        const { order } = await createOrder();
        await expect(
          prisma.commerceOrder.create({
            data: {
              publicReference: `COM-DUP-${crypto.randomUUID().slice(0, 8)}`,
              customerUserId: order.customerUserId,
              idempotencyKey: order.idempotencyKey,
              requestHash: "a".repeat(64)
            }
          })
        ).rejects.toThrow();
    
        await expect(
          prisma.commerceOrder.update({
            where: { id: order.id },
            data: { subtotalMinor: 100n }
          })
        ).rejects.toThrow();
    
        await prisma.commerceOrder.update({
          where: { id: order.id },
          data: { subtotalMinor: 100n, totalMinor: 100n }
        });
        await expect(
          prisma.commerceOrder.update({
            where: { id: order.id },
            data: { currency: "USD" }
          })
        ).rejects.toThrow();
        await expect(
          prisma.commerceOrder.update({
            where: { id: order.id },
            data: { requestHash: "b".repeat(64) }
          })
        ).rejects.toThrow();
        await expect(
          prisma.commerceOrder.update({
            where: { id: order.id },
            data: { subtotalMinor: 101n, totalMinor: 101n }
          })
        ).rejects.toThrow();
    }
  );
  
    it("rejects unsupported domain/source combinations", async () => {
      const { order, suffix } = await createOrder();
      await expect(
        createGroup(order.id, suffix, {
          domain: "TICKETING",
          sourceType: "QUANTITY_POOL"
        })
      ).rejects.toThrow();
    });
  
    it(
      "binds order items to the same order and domain as their reservation group",
      async () => {
        const first = await createOrder();
        const second = await createOrder();
        const group = await createGroup(first.order.id, first.suffix);
    
        await expect(
          prisma.commerceOrderItem.create({
            data: {
              orderId: second.order.id,
              reservationGroupId: group.id,
              lineNumber: 1,
              domain: "TICKETING",
              sellableType: "TICKET_TYPE",
              sourceReference: "ticket-type-1",
              titleSnapshot: "General admission",
              itemSnapshot: { name: "General admission" },
              quantity: 1,
              pricingUnit: "TICKET"
            }
          })
        ).rejects.toThrow();
    
        await expect(
          prisma.commerceOrderItem.create({
            data: {
              orderId: first.order.id,
              reservationGroupId: group.id,
              lineNumber: 1,
              domain: "VYBE",
              sellableType: "EXPERIENCE",
              sourceReference: "offering-1",
              titleSnapshot: "Dinner",
              itemSnapshot: { name: "Dinner" },
              quantity: 1,
              pricingUnit: "ITEM"
            }
          })
        ).rejects.toThrow();
    }
  );
  
    it(
      "enforces exact line arithmetic and immutable item snapshots",
      async () => {
        const { order, suffix } = await createOrder();
        const group = await createGroup(order.id, suffix);
        const base = {
          orderId: order.id,
          reservationGroupId: group.id,
          lineNumber: 1,
          domain: "TICKETING" as const,
          sellableType: "TICKET_TYPE",
          sourceReference: "ticket-type-1",
          titleSnapshot: "General admission",
          itemSnapshot: { name: "General admission" },
          quantity: 2,
          pricingUnit: "TICKET" as const
        };
    
        await expect(
          prisma.commerceOrderItem.create({
            data: { ...base, unitAmountMinor: 100n, lineAmountMinor: 199n }
          })
        ).rejects.toThrow();
    
        const item = await prisma.commerceOrderItem.create({
          data: { ...base, unitAmountMinor: 100n, lineAmountMinor: 200n }
        });
        await expect(
          prisma.commerceOrderItem.update({
            where: { id: item.id },
            data: { titleSnapshot: "Changed title" }
          })
        ).rejects.toThrow();
        await expect(
          prisma.commerceOrderItem.update({
            where: { id: item.id },
            data: { unitAmountMinor: 101n, lineAmountMinor: 202n }
          })
        ).rejects.toThrow();
    }
  );
  
    it(
      "deduplicates source holds and enforces command lease ownership",
      async () => {
        const first = await createOrder();
        const second = await createOrder();
        const holdReference = `source-hold-${crypto.randomUUID()}`;
        const firstGroup = await createGroup(first.order.id, first.suffix, {
          sourceHoldReference: holdReference
        });
        await expect(
          prisma.commerceReservationGroup.update({
            where: { id: firstGroup.id },
            data: { sourceHoldReference: `${holdReference}-replacement` }
          })
        ).rejects.toThrow();
    
        await expect(
          createGroup(second.order.id, second.suffix, {
            sourceHoldReference: holdReference
          })
        ).rejects.toThrow();
    
        await expect(
          prisma.commerceSagaCommand.create({
            data: {
              orderId: first.order.id,
              reservationGroupId: firstGroup.id,
              commandType: "RESERVE",
              idempotencyKey: `command-invalid-${first.suffix}`,
              status: "PROCESSING",
              payload: { sourceReference: "ticket-type-1" }
            }
          })
        ).rejects.toThrow();
    
        const command = await prisma.commerceSagaCommand.create({
          data: {
            orderId: first.order.id,
            reservationGroupId: firstGroup.id,
            commandType: "RESERVE",
            idempotencyKey: `command-valid-${first.suffix}`,
            status: "PROCESSING",
            payload: { sourceReference: "ticket-type-1" },
            leaseToken: crypto.randomUUID(),
            leaseExpiresAt: new Date(Date.now() + 60_000)
          }
        });
    
        await expect(
          prisma.commerceSagaCommand.update({
            where: { id: command.id },
            data: { payload: { sourceReference: "different-source" } }
          })
        ).rejects.toThrow();
    
        await prisma.commerceSagaCommand.update({
          where: { id: command.id },
          data: {
            status: "COMPLETED",
            leaseToken: null,
            leaseExpiresAt: null,
            completedAt: new Date()
          }
        });
    }
  );
  
    it("keeps order transition history append-only", async () => {
      const { order } = await createOrder();
      const transition = await prisma.commerceOrderTransition.create({
        data: {
          orderId: order.id,
          fromStatus: null,
          toStatus: "CREATED",
          reasonCode: "ORDER_CREATED",
          actorType: "CUSTOMER"
        }
      });
  
      await expect(
        prisma.commerceOrderTransition.update({
          where: { id: transition.id },
          data: { reasonCode: "REWRITTEN" }
        })
      ).rejects.toThrow();
      await expect(
        prisma.commerceOrderTransition.delete({
          where: { id: transition.id }
        })
      ).rejects.toThrow();
    });
  }
);