import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  createVybeFulfilmentLocation,
  createVybeSellableVariant,
  setVybeFulfilmentLocationStatus,
  setVybeSellableVariantStatus,
  listVybeProviderLocations,
  listVybeProviderStock,
  listVybeProviderVariants,
  listVybeStockMovements,
  recordVybeStockMovement
} from "../src/modules/vybe-inventory/vybe-stock.db.js";
import {
  createVybeSellableVariantVersion,
  createVybeStockQuote
} from "../src/modules/vybe-inventory/vybe-commercial.db.js";
import {
  createVybeStockReservation,
  expireVybeStockReservations,
  releaseVybeStockReservation
} from "../src/modules/vybe-inventory/vybe-reservations.db.js";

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
                description:
                  "A chilled non-alcoholic beverage available for provider pickup.",
                location: {
                  city: "Lagos",
                  state: "Lagos",
                  country: "Nigeria"
                },
                inclusions: ["One 330ml can"],
                exclusions: ["Delivery"],
                fulfilmentTerms:
                  "Collect the selected item from the provider's approved Lagos location.",
                cancellationTerms:
                  "Orders may be cancelled before provider fulfilment begins.",
                attributes: { category: "DRINKS", ageRestricted: false }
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
        unitsPerSellable: 1,
        amountMinor: "1500",
        currency: "NGN"
      });
      variantId = variant.id;
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    it("attaches optional movement evidence through the private evidence ledger", async () => {
      const now = new Date();
      const asset = await prisma.mediaAsset.create({
        data: {
          organizationId,
          ownerUserId: ownerId,
          resourceType: "DOCUMENT",
          purpose: "VYBE_INVENTORY_EVIDENCE",
          accessScope: "PRIVATE_EVIDENCE",
          scanStatus: "CLEAN",
          status: "ACTIVE",
          publicId: `events/organizations/${organizationId}/vybe/private-evidence/${crypto.randomUUID()}`,
          cloudinaryAssetId: `test-${crypto.randomUUID()}`,
          secureUrl: null,
          format: "pdf",
          bytes: 1024,
          expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
          uploadedAt: now
        }
      });
      const input = {
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "RECEIPT" as const,
        quantity: 2,
        idempotencyKey: `evidence-receipt-${crypto.randomUUID()}`,
        reason: "Receipt supported by verified supplier evidence",
        mediaAssetId: asset.id
      };

      const result = await recordVybeStockMovement(input);
      const evidence = await prisma.vybeInventoryEvidence.findFirstOrThrow({
        where: {
          resourceType: "STOCK_MOVEMENT",
          resourceId: result.movement.id,
          evidencePurpose: "STOCK_MOVEMENT",
          status: "ACTIVE"
        }
      });

      expect(evidence).toMatchObject({
        organizationId,
        resourceId: result.movement.id,
        mediaAssetId: asset.id,
        status: "ACTIVE",
        legacyReference: null,
        createdByUserId: ownerId
      });
      expect(result.balance.onHandQuantity).toBe(2);

      const retry = await recordVybeStockMovement(input);
      expect(retry.movement.id).toBe(result.movement.id);
      expect(retry.balance.onHandQuantity).toBe(2);
    });

    it("rejects non-inventory private evidence for stock movements", async () => {
      const now = new Date();
      const asset = await prisma.mediaAsset.create({
        data: {
          organizationId,
          ownerUserId: ownerId,
          resourceType: "DOCUMENT",
          purpose: "VYBE_PROVIDER_EVIDENCE",
          accessScope: "PRIVATE_EVIDENCE",
          scanStatus: "CLEAN",
          status: "ACTIVE",
          publicId: `events/organizations/${organizationId}/vybe/private-evidence/${crypto.randomUUID()}`,
          cloudinaryAssetId: `test-${crypto.randomUUID()}`,
          secureUrl: null,
          format: "pdf",
          bytes: 1024,
          expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
          uploadedAt: now
        }
      });

      await expect(
        recordVybeStockMovement({
          actorUserId: ownerId,
          variantId,
          locationId,
          movementType: "RECEIPT",
          quantity: 1,
          idempotencyKey: `wrong-evidence-${crypto.randomUUID()}`,
          reason: "Receipt with incorrect evidence purpose",
          mediaAssetId: asset.id
        })
      ).rejects.toMatchObject({
        code: "VYBE_INVENTORY_EVIDENCE_ASSET_INVALID"
      });

      expect(
        await prisma.vybeStockBalance.findUnique({
          where: { variantId_locationId: { variantId, locationId } }
        })
      ).toBeNull();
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

    it("quotes immutable variant prices and preserves old quote snapshots", async () => {
      await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "RECEIPT",
        quantity: 5,
        idempotencyKey: `quote-stock-${crypto.randomUUID()}`,
        reason: "Initial stock for quote integration test"
      });

      const quoteKey = `quote-${crypto.randomUUID()}`;
      const firstQuote = await createVybeStockQuote({
        customerUserId: ownerId,
        variantId,
        locationId,
        quantity: 2,
        idempotencyKey: quoteKey
      });
      expect(firstQuote).toMatchObject({
        unitAmountMinor: "1500",
        lineAmountMinor: "3000",
        currency: "NGN",
        variantVersion: 1
      });
      expect(firstQuote.snapshot).toMatchObject({
        unitAmountMinor: "1500",
        lineAmountMinor: "3000",
        variantVersion: 1,
        offeringSnapshot: {
          title: "Non-alcoholic drinks",
          fulfilmentTerms:
            "Collect the selected item from the provider's approved Lagos location."
        }
      });

      await expect(
        prisma.vybeStockQuote.update({
          where: { id: firstQuote.id },
          data: { quantity: 4 }
        })
      ).rejects.toBeDefined();

      const quoteRetry = await createVybeStockQuote({
        customerUserId: ownerId,
        variantId,
        locationId,
        quantity: 2,
        idempotencyKey: quoteKey
      });
      expect(quoteRetry.id).toBe(firstQuote.id);
      await expect(
        createVybeStockQuote({
          customerUserId: ownerId,
          variantId,
          locationId,
          quantity: 3,
          idempotencyKey: quoteKey
        })
      ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });

      const versionKey = `variant-version-${crypto.randomUUID()}`;
      const version = await createVybeSellableVariantVersion({
        organizationId,
        actorUserId: ownerId,
        variantId,
        name: "Cola 330ml",
        unitLabel: "can",
        unitsPerSellable: 1,
        amountMinor: "2000",
        currency: "NGN",
        idempotencyKey: versionKey
      });
      expect(version).toMatchObject({
        version: 2,
        amountMinor: "2000",
        currency: "NGN"
      });
      const versionRetry = await createVybeSellableVariantVersion({
        organizationId,
        actorUserId: ownerId,
        variantId,
        name: "Cola 330ml",
        unitLabel: "can",
        unitsPerSellable: 1,
        amountMinor: "2000",
        currency: "NGN",
        idempotencyKey: versionKey
      });
      expect(versionRetry.id).toBe(version.id);
      await expect(
        prisma.vybeSellableVariantVersion.update({
          where: { id: version.id },
          data: { amountMinor: 2500n }
        })
      ).rejects.toBeDefined();

      const secondQuote = await createVybeStockQuote({
        customerUserId: ownerId,
        variantId,
        locationId,
        quantity: 2,
        idempotencyKey: `quote-after-price-change-${crypto.randomUUID()}`
      });
      expect(secondQuote).toMatchObject({
        unitAmountMinor: "2000",
        lineAmountMinor: "4000",
        variantVersion: 2
      });
      expect(firstQuote.snapshot).toMatchObject({
        unitAmountMinor: "1500",
        lineAmountMinor: "3000",
        variantVersion: 1
      });

      const balance = await prisma.vybeStockBalance.findUniqueOrThrow({
        where: {
          variantId_locationId: { variantId, locationId }
        }
      });
      expect(balance.onHandQuantity).toBe(5);
    });

    it("rejects age-restricted drinks from the non-age-restricted stock flow", async () => {
      const profile = await prisma.vybeProviderProfile.findUniqueOrThrow({
        where: { organizationId }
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
                title: "Age-restricted drinks",
                description:
                  "A beverage marked as age restricted for regulatory testing.",
                location: {
                  city: "Lagos",
                  state: "Lagos",
                  country: "Nigeria"
                },
                fulfilmentTerms:
                  "Collect the selected item from the approved provider location.",
                cancellationTerms:
                  "Orders may be cancelled before provider fulfilment begins.",
                attributes: { category: "DRINKS", ageRestricted: true }
              },
              createdByUserId: ownerId,
              publishedAt: new Date()
            }
          }
        }
      });

      await expect(
        createVybeSellableVariant({
          organizationId,
          actorUserId: ownerId,
          offeringId: offering.id,
          sku: "AGE-RESTRICTED-001",
          name: "Age-restricted item",
          unitLabel: "item",
          unitsPerSellable: 1,
          amountMinor: "5000",
          currency: "NGN"
        })
      ).rejects.toMatchObject({
        code: "VYBE_AGE_RESTRICTED_DRINKS_UNSUPPORTED"
      });
    });

    it("holds quoted stock once and releases it exactly once", async () => {
      await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "RECEIPT",
        quantity: 5,
        idempotencyKey: `reservation-stock-${crypto.randomUUID()}`,
        reason: "Initial stock for reservation test"
      });
      const quote = await createVybeStockQuote({
        customerUserId: ownerId,
        variantId,
        locationId,
        quantity: 2,
        idempotencyKey: `reservation-quote-${crypto.randomUUID()}`
      });
      const idempotencyKey = `reservation-${crypto.randomUUID()}`;
      const input = {
        customerUserId: ownerId,
        quoteReference: quote.quoteReference,
        idempotencyKey
      };
      const first = await createVybeStockReservation(input);
      const retry = await createVybeStockReservation(input);

      expect(retry.reservation.id).toBe(first.reservation.id);
      expect(first.reservation.status).toBe("ACTIVE_HOLD");
      expect(first.balance.heldQuantity).toBe(2);
      expect(first.balance.onHandQuantity).toBe(5);

      const released = await releaseVybeStockReservation({
        reservationId: first.reservation.id,
        customerUserId: ownerId
      });
      const releaseRetry = await releaseVybeStockReservation({
        reservationId: first.reservation.id,
        customerUserId: ownerId
      });
      expect(released.reservation.status).toBe("RELEASED");
      expect(releaseRetry.reservation.status).toBe("RELEASED");
      expect(releaseRetry.balance.heldQuantity).toBe(0);
      expect(releaseRetry.balance.onHandQuantity).toBe(5);
    });

    it("prevents concurrent quotes from overselling the same location stock", async () => {
      await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "RECEIPT",
        quantity: 5,
        idempotencyKey: `concurrent-reservation-stock-${crypto.randomUUID()}`,
        reason: "Initial stock for concurrent reservation test"
      });
      const [firstQuote, secondQuote] = await Promise.all([
        createVybeStockQuote({
          customerUserId: ownerId,
          variantId,
          locationId,
          quantity: 3,
          idempotencyKey: `concurrent-quote-a-${crypto.randomUUID()}`
        }),
        createVybeStockQuote({
          customerUserId: ownerId,
          variantId,
          locationId,
          quantity: 3,
          idempotencyKey: `concurrent-quote-b-${crypto.randomUUID()}`
        })
      ]);
      const results = await Promise.allSettled([
        createVybeStockReservation({
          customerUserId: ownerId,
          quoteReference: firstQuote.quoteReference,
          idempotencyKey: `concurrent-hold-a-${crypto.randomUUID()}`
        }),
        createVybeStockReservation({
          customerUserId: ownerId,
          quoteReference: secondQuote.quoteReference,
          idempotencyKey: `concurrent-hold-b-${crypto.randomUUID()}`
        })
      ]);

      expect(
        results.filter((result) => result.status === "fulfilled")
      ).toHaveLength(1);
      expect(
        results.filter((result) => result.status === "rejected")
      ).toHaveLength(1);
      const balance = await prisma.vybeStockBalance.findUniqueOrThrow({
        where: { variantId_locationId: { variantId, locationId } }
      });
      expect(balance.heldQuantity).toBe(3);
      expect(balance.onHandQuantity).toBe(5);
    });

    it("releases expired holds through the independent reservation sweep", async () => {
      await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "RECEIPT",
        quantity: 4,
        idempotencyKey: `expiry-stock-${crypto.randomUUID()}`,
        reason: "Initial stock for reservation expiry test"
      });
      const quote = await createVybeStockQuote({
        customerUserId: ownerId,
        variantId,
        locationId,
        quantity: 2,
        idempotencyKey: `expiry-quote-${crypto.randomUUID()}`
      });
      const reservation = await createVybeStockReservation({
        customerUserId: ownerId,
        quoteReference: quote.quoteReference,
        idempotencyKey: `expiry-hold-${crypto.randomUUID()}`
      });
      await prisma.$executeRaw`
        UPDATE "vybe_stock_reservations"
        SET "expires_at" = "created_at" + INTERVAL '1 millisecond'
        WHERE "id" = ${reservation.reservation.id}::uuid
      `;
      await new Promise((resolve) => setTimeout(resolve, 10));

      const result = await expireVybeStockReservations();
      const expired = await prisma.vybeStockReservation.findUniqueOrThrow({
        where: { id: reservation.reservation.id }
      });
      const balance = await prisma.vybeStockBalance.findUniqueOrThrow({
        where: { id: reservation.balance.id }
      });
      expect(result.expired).toBe(1);
      expect(expired.status).toBe("EXPIRED");
      expect(balance.heldQuantity).toBe(0);
    });

    it("rejects holds against a stale variant price quote", async () => {
      await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "RECEIPT",
        quantity: 4,
        idempotencyKey: `stale-stock-${crypto.randomUUID()}`,
        reason: "Initial stock for stale quote test"
      });
      const quote = await createVybeStockQuote({
        customerUserId: ownerId,
        variantId,
        locationId,
        quantity: 2,
        idempotencyKey: `stale-quote-${crypto.randomUUID()}`
      });
      await createVybeSellableVariantVersion({
        organizationId,
        actorUserId: ownerId,
        variantId,
        name: "Cola 330ml",
        unitLabel: "can",
        unitsPerSellable: 1,
        amountMinor: "2100",
        currency: "NGN",
        idempotencyKey: `stale-price-${crypto.randomUUID()}`
      });

      await expect(
        createVybeStockReservation({
          customerUserId: ownerId,
          quoteReference: quote.quoteReference,
          idempotencyKey: `stale-hold-${crypto.randomUUID()}`
        })
      ).rejects.toMatchObject({ code: "VYBE_QUOTE_STALE" });
      const balance = await prisma.vybeStockBalance.findUniqueOrThrow({
        where: { variantId_locationId: { variantId, locationId } }
      });
      expect(balance.heldQuantity).toBe(0);
    });

    it("provides organization-scoped location, variant and movement pages", async () => {
      await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "RECEIPT",
        quantity: 3,
        idempotencyKey: `read-api-receipt-${crypto.randomUUID()}`,
        reason: "Initial receipt for provider stock read test"
      });
      await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "ADJUSTMENT_IN",
        quantity: 2,
        idempotencyKey: `read-api-adjustment-${crypto.randomUUID()}`,
        reason: "Additional stock for provider history pagination"
      });

      const locations = await listVybeProviderLocations({
        organizationId,
        actorUserId: ownerId,
        limit: 10
      });
      expect(locations.items).toHaveLength(1);
      expect(locations.items[0]).toMatchObject({
        id: locationId,
        code: "LAGOS-PICKUP",
        status: "ACTIVE",
        lifecycleVersion: 1
      });

      const variants = await listVybeProviderVariants({
        organizationId,
        actorUserId: ownerId,
        limit: 10
      });
      expect(variants.items).toHaveLength(1);
      expect(variants.items[0]).toMatchObject({
        id: variantId,
        lifecycleVersion: 1,
        currentPriceVersion: {
          version: 1,
          amountMinor: "1500",
          currency: "NGN"
        }
      });

      const firstPage = await listVybeStockMovements({
        organizationId,
        actorUserId: ownerId,
        variantId,
        locationId,
        limit: 1
      });
      expect(firstPage.items).toHaveLength(1);
      expect(firstPage.hasMore).toBe(true);
      expect(firstPage.nextCursor).toBeTruthy();

      const secondPage = await listVybeStockMovements({
        organizationId,
        actorUserId: ownerId,
        variantId,
        locationId,
        cursor: firstPage.nextCursor!,
        limit: 1
      });
      expect(secondPage.items).toHaveLength(1);
      expect(secondPage.items[0].id).not.toBe(firstPage.items[0].id);
      expect(secondPage.hasMore).toBe(false);
    });

    it("does not expose another organization's provider stock reads", async () => {
      const other = await prisma.user.create({
        data: {
          email: `vybe-stock-outsider-${crypto.randomUUID()}@events.test`
        }
      });
      const otherOrganization = await prisma.organization.create({
        data: {
          name: "Unrelated Provider",
          slug: `unrelated-provider-${crypto.randomUUID()}`,
          createdById: other.id,
          memberships: {
            create: { userId: other.id, role: "OWNER", status: "ACTIVE" }
          }
        }
      });

      await expect(
        listVybeProviderLocations({
          organizationId: otherOrganization.id,
          actorUserId: ownerId,
          limit: 10
        })
      ).rejects.toMatchObject({ code: "ORGANIZATION_AUTHORITY_REQUIRED" });
    });

    it("pauses and resumes provider stock without cancelling holds or blocking stock corrections", async () => {
      await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "RECEIPT",
        quantity: 5,
        idempotencyKey: `lifecycle-receipt-${crypto.randomUUID()}`,
        reason: "Initial stock for lifecycle control test"
      });
      const quote = await createVybeStockQuote({
        customerUserId: ownerId,
        variantId,
        locationId,
        quantity: 2,
        idempotencyKey: `lifecycle-quote-${crypto.randomUUID()}`
      });
      const reservation = await createVybeStockReservation({
        customerUserId: ownerId,
        quoteReference: quote.quoteReference,
        idempotencyKey: `lifecycle-reservation-${crypto.randomUUID()}`
      });

      const pausedLocation = await setVybeFulfilmentLocationStatus({
        organizationId,
        actorUserId: ownerId,
        locationId,
        status: "PAUSED",
        expectedLifecycleVersion: 1,
        reason: "Temporarily stop sales at this location"
      });
      expect(pausedLocation).toMatchObject({
        status: "PAUSED",
        lifecycleVersion: 2
      });
      const pauseRetry = await setVybeFulfilmentLocationStatus({
        organizationId,
        actorUserId: ownerId,
        locationId,
        status: "PAUSED",
        expectedLifecycleVersion: 1,
        reason: "Retry the location pause command safely"
      });
      expect(pauseRetry.lifecycleVersion).toBe(2);
      expect(
        await prisma.auditLog.count({
          where: {
            resourceId: locationId,
            action: "vybe.stock.location_paused"
          }
        })
      ).toBe(1);
      expect(
        await prisma.outboxMessage.count({
          where: {
            aggregateId: locationId,
            eventType: "vybe.stock.location_paused.v1"
          }
        })
      ).toBe(1);

      await expect(
        createVybeStockQuote({
          customerUserId: ownerId,
          variantId,
          locationId,
          quantity: 1,
          idempotencyKey: `paused-location-quote-${crypto.randomUUID()}`
        })
      ).rejects.toMatchObject({ code: "VYBE_STOCK_RESOURCE_UNAVAILABLE" });

      const adjustment = await recordVybeStockMovement({
        actorUserId: ownerId,
        variantId,
        locationId,
        movementType: "ADJUSTMENT_IN",
        quantity: 1,
        idempotencyKey: `paused-location-adjustment-${crypto.randomUUID()}`,
        reason: "Correct physical stock while sales are paused"
      });
      expect(adjustment.balance.onHandQuantity).toBe(6);
      expect(
        (
          await prisma.vybeStockReservation.findUniqueOrThrow({
            where: { id: reservation.reservation.id }
          })
        ).status
      ).toBe("ACTIVE_HOLD");

      const released = await releaseVybeStockReservation({
        reservationId: reservation.reservation.id,
        customerUserId: ownerId
      });
      expect(released.balance.heldQuantity).toBe(0);

      const resumedLocation = await setVybeFulfilmentLocationStatus({
        organizationId,
        actorUserId: ownerId,
        locationId,
        status: "ACTIVE",
        expectedLifecycleVersion: 2,
        reason: "Resume sales after the location is ready"
      });
      expect(resumedLocation).toMatchObject({
        status: "ACTIVE",
        lifecycleVersion: 3
      });

      const pausedVariant = await setVybeSellableVariantStatus({
        organizationId,
        actorUserId: ownerId,
        variantId,
        status: "PAUSED",
        expectedLifecycleVersion: 1,
        reason: "Temporarily stop sales for this variant"
      });
      expect(pausedVariant).toMatchObject({
        status: "PAUSED",
        lifecycleVersion: 2
      });
      await expect(
        createVybeStockQuote({
          customerUserId: ownerId,
          variantId,
          locationId,
          quantity: 1,
          idempotencyKey: `paused-variant-quote-${crypto.randomUUID()}`
        })
      ).rejects.toMatchObject({ code: "VYBE_STOCK_RESOURCE_UNAVAILABLE" });
      const resumedVariant = await setVybeSellableVariantStatus({
        organizationId,
        actorUserId: ownerId,
        variantId,
        status: "ACTIVE",
        expectedLifecycleVersion: 2,
        reason: "Resume sales for this variant"
      });
      expect(resumedVariant).toMatchObject({
        status: "ACTIVE",
        lifecycleVersion: 3
      });
    });

    it("rejects stale lifecycle versions and cross-organization mutations", async () => {
      const paused = await setVybeFulfilmentLocationStatus({
        organizationId,
        actorUserId: ownerId,
        locationId,
        status: "PAUSED",
        expectedLifecycleVersion: 1,
        reason: "Pause the location for concurrency testing"
      });
      await expect(
        setVybeFulfilmentLocationStatus({
          organizationId,
          actorUserId: ownerId,
          locationId,
          status: "ACTIVE",
          expectedLifecycleVersion: 1,
          reason: "Attempt stale location resume"
        })
      ).rejects.toMatchObject({ code: "VYBE_STOCK_LIFECYCLE_CONFLICT" });
      expect(paused.lifecycleVersion).toBe(2);

      const outsider = await prisma.user.create({
        data: {
          email: `vybe-lifecycle-outsider-${crypto.randomUUID()}@events.test`
        }
      });
      const otherOrg = await prisma.organization.create({
        data: {
          name: "Other Lifecycle Provider",
          slug: `other-lifecycle-${crypto.randomUUID()}`,
          createdById: outsider.id,
          memberships: {
            create: { userId: outsider.id, role: "OWNER", status: "ACTIVE" }
          }
        }
      });
      await expect(
        setVybeSellableVariantStatus({
          organizationId: otherOrg.id,
          actorUserId: outsider.id,
          variantId,
          status: "PAUSED",
          expectedLifecycleVersion: 1,
          reason: "Unauthorized cross-provider pause attempt"
        })
      ).rejects.toMatchObject({ code: "VYBE_STOCK_VARIANT_NOT_FOUND" });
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

    it("supports Provider Entity-owned fulfilment locations and sellable variants without Organization membership", async () => {
      const controller = await prisma.user.create({
        data: {
          email: `vybe-entity-stock-${crypto.randomUUID()}@events.test`,
          emailVerifiedAt: new Date()
        }
      });
      const outsider = await prisma.user.create({
        data: {
          email: `vybe-entity-stock-outsider-${crypto.randomUUID()}@events.test`
        }
      });
      const entity = await prisma.vybeProviderEntity.create({
        data: {
          ownershipType: "INDIVIDUAL",
          status: "ACTIVE",
          displayName: "Independent Stock Provider",
          individualOwnerUserId: controller.id
        }
      });
      const profile = await prisma.vybeProviderProfile.create({
        data: { providerEntityId: entity.id }
      });
      const application = await prisma.vybeProviderApplication.create({
        data: {
          providerEntityId: entity.id,
          applicantUserId: controller.id,
          category: "DRINKS",
          serviceDescription: "Approved independent beverage provider",
          supplyAuthorityStatement:
            "I control the beverage stock supplied through Vybe.",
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
          locations: [{ city: "Ibadan", state: "Oyo", country: "Nigeria" }],
          approvedByUserId: ownerId
        }
      });
      const offering = await prisma.vybeOffering.create({
        data: {
          providerProfileId: profile.id,
          category: "DRINKS",
          status: "PUBLISHED",
          currentPublishedVersion: 1,
          createdByUserId: controller.id,
          versions: {
            create: {
              version: 1,
              status: "PUBLISHED",
              content: {
                title: "Fresh juice",
                description: "Freshly prepared non-alcoholic juice.",
                location: { city: "Ibadan", state: "Oyo", country: "Nigeria" },
                inclusions: ["One bottle"],
                exclusions: ["Delivery"],
                fulfilmentTerms: "Collect from the approved provider location.",
                cancellationTerms: "Cancel before fulfilment begins.",
                attributes: { category: "DRINKS", ageRestricted: false }
              },
              createdByUserId: controller.id,
              publishedAt: new Date()
            }
          }
        }
      });

      const principal = {
        subjectId: controller.id,
        subjectType: "user" as const
      };
      const location = await createVybeFulfilmentLocation({
        providerProfileId: profile.id,
        principal,
        code: "ibadan-pickup",
        name: "Ibadan Pickup",
        city: "Ibadan",
        state: "Oyo",
        country: "Nigeria",
        timezone: "Africa/Lagos",
        fulfilmentMode: "PICKUP"
      });
      const variant = await createVybeSellableVariant({
        providerProfileId: profile.id,
        principal,
        offeringId: offering.id,
        sku: "JUICE-500",
        name: "Fresh Juice 500ml",
        unitLabel: "bottle",
        unitsPerSellable: 1,
        amountMinor: "2500",
        currency: "NGN"
      });

      expect(location.providerProfileId).toBe(profile.id);
      expect(variant.offeringId).toBe(offering.id);

      const versionKey = `entity-variant-version-${crypto.randomUUID()}`;
      const version = await createVybeSellableVariantVersion({
        providerProfileId: profile.id,
        principal,
        variantId: variant.id,
        name: "Fresh Juice 500ml",
        unitLabel: "bottle",
        unitsPerSellable: 1,
        amountMinor: "3000",
        currency: "NGN",
        idempotencyKey: versionKey
      });
      expect(version).toMatchObject({
        version: 2,
        amountMinor: "3000",
        currency: "NGN"
      });
      const versionRetry = await createVybeSellableVariantVersion({
        providerProfileId: profile.id,
        principal,
        variantId: variant.id,
        name: "Fresh Juice 500ml",
        unitLabel: "bottle",
        unitsPerSellable: 1,
        amountMinor: "3000",
        currency: "NGN",
        idempotencyKey: versionKey
      });
      expect(versionRetry.id).toBe(version.id);
      await expect(
        createVybeSellableVariantVersion({
          providerProfileId: profile.id,
          principal: { subjectId: outsider.id, subjectType: "user" },
          variantId: variant.id,
          name: "Fresh Juice 500ml",
          unitLabel: "bottle",
          unitsPerSellable: 1,
          amountMinor: "3100",
          currency: "NGN",
          idempotencyKey: `entity-variant-outsider-${crypto.randomUUID()}`
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });

      const now = new Date();
      const movementAsset = await prisma.mediaAsset.create({
        data: {
          providerEntityId: entity.id,
          ownerUserId: controller.id,
          resourceType: "DOCUMENT",
          purpose: "VYBE_INVENTORY_EVIDENCE",
          accessScope: "PRIVATE_EVIDENCE",
          scanStatus: "CLEAN",
          status: "ACTIVE",
          publicId: `events/provider-entities/${entity.id}/stock/${crypto.randomUUID()}`,
          cloudinaryAssetId: `test-${crypto.randomUUID()}`,
          format: "pdf",
          bytes: 1024,
          expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
          uploadedAt: now
        }
      });
      const movement = await recordVybeStockMovement({
        principal,
        variantId: variant.id,
        locationId: location.id,
        movementType: "RECEIPT",
        quantity: 6,
        idempotencyKey: `entity-stock-receipt-${crypto.randomUUID()}`,
        reason: "Initial verified receipt for Entity-owned stock",
        mediaAssetId: movementAsset.id
      });
      expect(movement.balance.onHandQuantity).toBe(6);
      const retry = await recordVybeStockMovement({
        principal,
        variantId: variant.id,
        locationId: location.id,
        movementType: "RECEIPT",
        quantity: 6,
        idempotencyKey: movement.movement.idempotencyKey,
        reason: "Initial verified receipt for Entity-owned stock",
        mediaAssetId: movementAsset.id
      });
      expect(retry.movement.id).toBe(movement.movement.id);
      expect(retry.balance.onHandQuantity).toBe(6);

      const entityQuote = await createVybeStockQuote({
        customerUserId: controller.id,
        variantId: variant.id,
        locationId: location.id,
        quantity: 2,
        idempotencyKey: `entity-variant-quote-${crypto.randomUUID()}`
      });
      expect(entityQuote).toMatchObject({
        unitAmountMinor: "3000",
        lineAmountMinor: "6000",
        variantVersion: 2
      });

      const stock = await listVybeProviderStock({
        providerProfileId: profile.id,
        principal
      });
      expect(stock).toHaveLength(1);
      expect(stock[0]).toMatchObject({
        variantId: variant.id,
        locationId: location.id,
        onHandQuantity: 6
      });

      const movements = await listVybeStockMovements({
        providerProfileId: profile.id,
        principal,
        variantId: variant.id,
        locationId: location.id,
        limit: 10
      });
      expect(movements.items).toHaveLength(1);
      expect(movements.items[0]).toMatchObject({
        id: movement.movement.id,
        movementType: "RECEIPT",
        quantity: 6,
        evidence: { purpose: "STOCK_MOVEMENT", status: "ACTIVE" }
      });
      expect(movements.items[0].evidence).not.toHaveProperty("mediaAssetId");

      await expect(
        listVybeStockMovements({
          providerProfileId: profile.id,
          principal: { subjectId: outsider.id, subjectType: "user" },
          limit: 10
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });
      await expect(
        recordVybeStockMovement({
          principal: { subjectId: outsider.id, subjectType: "user" },
          variantId: variant.id,
          locationId: location.id,
          movementType: "RECEIPT",
          quantity: 1,
          idempotencyKey: `entity-stock-outsider-${crypto.randomUUID()}`,
          reason: "Reject an unrelated provider stock receipt"
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });

      await expect(
        listVybeProviderLocations({
          providerProfileId: profile.id,
          principal: { subjectId: outsider.id, subjectType: "user" },
          limit: 10
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });

      const locations = await listVybeProviderLocations({
        providerProfileId: profile.id,
        principal,
        limit: 10
      });
      const variants = await listVybeProviderVariants({
        providerProfileId: profile.id,
        principal,
        limit: 10
      });
      expect(locations.items.map((item) => item.id)).toContain(location.id);
      expect(variants.items.map((item) => item.id)).toContain(variant.id);

      const pausedLocation = await setVybeFulfilmentLocationStatus({
        providerProfileId: profile.id,
        principal,
        locationId: location.id,
        status: "PAUSED",
        expectedLifecycleVersion: 1,
        reason: "Temporarily pause this provider pickup location"
      });
      const pausedVariant = await setVybeSellableVariantStatus({
        providerProfileId: profile.id,
        principal,
        variantId: variant.id,
        status: "PAUSED",
        expectedLifecycleVersion: 1,
        reason: "Temporarily pause this sellable beverage variant"
      });
      expect(pausedLocation.status).toBe("PAUSED");
      expect(pausedVariant.status).toBe("PAUSED");

      await prisma.vybeProviderEntity.update({
        where: { id: entity.id },
        data: { status: "SUSPENDED" }
      });
      await expect(
        listVybeProviderStock({ providerProfileId: profile.id, principal })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_STATUS_RESTRICTED" });
      await expect(
        recordVybeStockMovement({
          principal,
          variantId: variant.id,
          locationId: location.id,
          movementType: "RECEIPT",
          quantity: 1,
          idempotencyKey: `suspended-entity-stock-${crypto.randomUUID()}`,
          reason: "Reject stock receipt for suspended provider"
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_STATUS_RESTRICTED" });
    });
  }
);
