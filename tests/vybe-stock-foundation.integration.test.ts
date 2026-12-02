import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  createVybeFulfilmentLocation,
  createVybeSellableVariant,
  recordVybeStockMovement
} from "../src/modules/vybe-inventory/vybe-stock.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Vybe food and beverage stock PostgreSQL integration",
  () => {
    let ownerId: string;
    let organizationId: string;
    let variantId: string;
    let locationId: string;

    beforeAll(async () => {
      await connectDatabase();
    });

    beforeEach(async () => {
      const owner = await prisma.user.create({
        data: { email: `vybe-stock-${crypto.randomUUID()}@events.test` }
      });
      ownerId = owner.id;
      const organization = await prisma.organization.create({
        data: {
          name: "Vybe Stock Provider",
          slug: `vybe-stock-${crypto.randomUUID()}`,
          createdById: ownerId,
          memberships: {
            create: { userId: ownerId, role: "OWNER", status: "ACTIVE" }
          }
        }
      });
      organizationId = organization.id;
      const profile = await prisma.vybeProviderProfile.create({
        data: { organizationId }
      });
      const application = await prisma.vybeProviderApplication.create({
        data: {
          organizationId,
          applicantUserId: ownerId,
          category: "DRINKS",
          serviceDescription: "Approved food and beverage stock fixture",
          supplyAuthorityStatement:
            "The provider controls the stock allocated to Vybe.",
          supplyAuthorityAttested: true,
          termsVersion: "vybe-provider-v1",
          termsAcceptedAt: new Date(),
          status: "APPROVED"
        }
      });
      await prisma.vybeProviderApproval.create({
        data: {
          applicationId: application.id,
          providerProfileId: profile.id,
          category: "DRINKS",
          status: "ACTIVE",
          locations: [{ city: "Lagos", state: "Lagos", country: "Nigeria" }],
          approvedByUserId: ownerId
        }
      });
      await prisma.vybeCategoryActivation.upsert({
        where: { category: "DRINKS" },
        create: {
          category: "DRINKS",
          isActive: true,
          checklist: [],
          reason: "Stock integration fixture"
        },
        update: {
          isActive: true,
          checklist: [],
          reason: "Stock integration fixture"
        }
      });
      const offering = await prisma.vybeOffering.create({
        data: {
          providerProfileId: profile.id,
          category: "DRINKS",
          status: "PUBLISHED",
          currentPublishedVersion: 1,
          createdByUserId: ownerId,
          versions: {
            create: {
              version: 1,
              status: "PUBLISHED",
              content: {
                title: "Non-alcoholic drinks",
                location: {
                  city: "Lagos",
                  state: "Lagos",
                  country: "Nigeria"
                },
                attributes: { category: "DRINKS" }
              },
              createdByUserId: ownerId,
              publishedAt: new Date()
            }
          }
        }
      });
      const location = await createVybeFulfilmentLocation({
        organizationId,
        actorUserId: ownerId,
        code: "lagos-pickup",
        name: "Lagos Pickup",
        city: "Lagos",
        state: "Lagos",
        country: "Nigeria",
        timezone: "Africa/Lagos",
        fulfilmentMode: "PICKUP"
      });
      locationId = location.id;
      const variant = await createVybeSellableVariant({
        organizationId,
        actorUserId: ownerId,
        offeringId: offering.id,
        sku: "COLA-330",
        name: "Cola 330ml",
        unitLabel: "can",
        unitsPerSellable: 1
      });
      variantId = variant.id;
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    it("records receipts and quarantine without overselling", async () => {
      const receipt = await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "RECEIPT",
        quantity: 5,
        idempotencyKey: `receipt-${crypto.randomUUID()}`,
        reason: "Initial stock receipt from provider"
      });
      expect(receipt.balance).toMatchObject({
        onHandQuantity: 5,
        quarantinedQuantity: 0
      });

      const quarantine = await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "QUARANTINE",
        quantity: 2,
        idempotencyKey: `quarantine-${crypto.randomUUID()}`,
        reason: "Two units isolated for quality review"
      });
      expect(quarantine.balance).toMatchObject({
        onHandQuantity: 5,
        quarantinedQuantity: 2
      });

      await expect(
        recordVybeStockMovement({
          actorUserId: ownerId,
          variantId,
          locationId,
          movementType: "WASTE",
          quantity: 4,
          idempotencyKey: `waste-${crypto.randomUUID()}`,
          reason: "Attempted waste beyond available stock"
        })
      ).rejects.toMatchObject({
        code: "VYBE_STOCK_INSUFFICIENT_AVAILABLE"
      });

      const release = await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "RELEASE_QUARANTINE",
        quantity: 1,
        idempotencyKey: `release-${crypto.randomUUID()}`,
        reason: "One inspected unit returned to available stock"
      });
      expect(release.balance).toMatchObject({
        onHandQuantity: 5,
        quarantinedQuantity: 1
      });
    });

    it("replays stock movements idempotently without double-counting", async () => {
      const idempotencyKey = `receipt-${crypto.randomUUID()}`;
      const input = {
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "RECEIPT" as const,
        quantity: 3,
        idempotencyKey,
        reason: "Idempotent receipt replay fixture"
      };
      const first = await recordVybeStockMovement(input);
      const retry = await recordVybeStockMovement(input);

      expect(retry.movement.id).toBe(first.movement.id);
      expect(retry.balance.onHandQuantity).toBe(3);
      await expect(
        recordVybeStockMovement({
          ...input,
          quantity: 4
        })
      ).rejects.toMatchObject({
        code: "IDEMPOTENCY_KEY_REUSED"
      });
      expect(
        await prisma.vybeStockMovement.count({
          where: { actorUserId: ownerId, idempotencyKey }
        })
      ).toBe(1);
      expect(
        await prisma.auditLog.count({
          where: {
            resourceId: first.movement.id,
            action: "vybe.stock.movement_recorded"
          }
        })
      ).toBe(1);
      expect(
        await prisma.outboxMessage.count({
          where: {
            aggregateId: first.balance.id,
            eventType: "vybe.stock.movement_recorded.v1"
          }
        })
      ).toBe(1);
    });


    it("serializes concurrent receipts against the same stock balance", async () => {
      await Promise.all([
        recordVybeStockMovement({
          actorUserId: ownerId,
          variantId,
          locationId,
          movementType: "RECEIPT",
          quantity: 2,
          idempotencyKey: `concurrent-a-${crypto.randomUUID()}`,
          reason: "Concurrent stock receipt A"
        }),
        recordVybeStockMovement({
          actorUserId: ownerId,
          variantId,
          locationId,
          movementType: "RECEIPT",
          quantity: 3,
          idempotencyKey: `concurrent-b-${crypto.randomUUID()}`,
          reason: "Concurrent stock receipt B"
        })
      ]);

      const balance = await prisma.vybeStockBalance.findUniqueOrThrow({
        where: {
          variantId_locationId: {
            variantId,
            locationId
          }
        }
      });
      expect(balance.onHandQuantity).toBe(5);
      expect(
        await prisma.vybeStockMovement.count({
          where: { variantId, locationId }
        })
      ).toBe(2);
    });

    it("rejects updates and deletes to the immutable stock movement ledger", async () => {
      const result = await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "RECEIPT",
        quantity: 1,
        idempotencyKey: `immutable-${crypto.randomUUID()}`,
        reason: "Immutable ledger movement fixture"
      });

      await expect(
        prisma.vybeStockMovement.update({
          where: { id: result.movement.id },
          data: { reason: "Tampered movement reason" }
        })
      ).rejects.toBeDefined();

      await expect(
        prisma.vybeStockMovement.delete({
          where: { id: result.movement.id }
        })
      ).rejects.toBeDefined();
    });

    it("rejects stock writes from non-members of the provider organization", async () => {
      const outsider = await prisma.user.create({
        data: {
          email: `vybe-outsider-${crypto.randomUUID()}@events.test`
        }
      });

      await expect(
        recordVybeStockMovement({
          actorUserId: outsider.id,
          variantId,
          locationId,
          movementType: "RECEIPT",
          quantity: 1,
          idempotencyKey: `outsider-${crypto.randomUUID()}`,
          reason: "Unauthorized stock receipt attempt"
        })
      ).rejects.toMatchObject({
        code: "ORGANIZATION_AUTHORITY_REQUIRED"
      });
    });
  }
);
