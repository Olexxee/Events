import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { getVybeOfferingSupplyReadiness } from "../src/modules/vybe-catalogue/vybe-readiness.db.js";
import { publishOffering } from "../src/modules/vybe-catalogue/vybe-catalogue.db.js";
import {
  adjustInventoryAllocation,
  createInventoryHold,
  createInventoryPool,
  getInventoryAvailability,
  listProviderInventoryPools,
  listProviderInventoryPoolAllocations
} from "../src/modules/vybe-inventory/vybe-inventory.db.js";
import { confirmVybeBookingFromHold } from "../src/modules/vybe-bookings/vybe-bookings.service.js";
import { cancelMyVybeBooking } from "../src/modules/vybe-bookings/vybe-bookings.cancellations.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Vybe quantity inventory PostgreSQL integration",
  () => {
    let ownerId: string;
    let organizationId: string;
    let offeringId: string;

    beforeAll(async () => {
      await connectDatabase();
    });

    beforeEach(async () => {
      const owner = await prisma.user.create({
        data: { email: `vybe-inventory-${crypto.randomUUID()}@events.test` }
      });
      ownerId = owner.id;
      const organization = await prisma.organization.create({
        data: {
          name: "Vybe Inventory Provider",
          slug: `vybe-inventory-${crypto.randomUUID()}`,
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
          serviceDescription: "Approved provider inventory integration fixture",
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
          reason: "Integration fixture"
        },
        update: {
          isActive: true,
          checklist: [],
          reason: "Integration fixture"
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
                title: "Drinks package",
                location: {
                  city: "Lagos",
                  state: "Lagos",
                  country: "Nigeria"
                },
                cancellationPolicy: {
                  policyVersion: "provider-cancellation-v1",
                  customerCancellation: {
                    allowed: true,
                    cutoffMinutesBeforeService: null,
                    timezone: "Africa/Lagos",
                    displayText:
                      "Customers may cancel this booking at any time."
                  }
                },

                attributes: { category: "DRINKS" }
              },
              createdByUserId: ownerId,
              publishedAt: new Date()
            }
          }
        }
      });
      offeringId = offering.id;
    });

    async function createInventoryEvidenceAsset(
      purpose = "VYBE_INVENTORY_EVIDENCE"
    ) {
      const now = new Date();
      const asset = await prisma.mediaAsset.create({
        data: {
          organizationId,
          ownerUserId: ownerId,
          resourceType: "DOCUMENT",
          purpose,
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
      return asset.id;
    }

    afterAll(async () => {
      await disconnectDatabase();
    });

    it("fails closed when the Vybe category is inactive", async () => {
      await prisma.vybeCategoryActivation.update({
        where: { category: "DRINKS" },
        data: { isActive: false }
      });

      await expect(
        createInventoryPool({
          organizationId,
          offeringId,
          actorUserId: ownerId,
          allocatedQuantity: 8,
          reason: "Allocation while category is inactive",
          mediaAssetId: await createInventoryEvidenceAsset()
        })
      ).rejects.toMatchObject({
        code: "VYBE_CATEGORY_NOT_ACTIVE"
      });

      expect(
        await prisma.vybeInventoryPool.findUnique({ where: { offeringId } })
      ).toBeNull();
    });

    it("creates an auditable provider inventory allocation", async () => {
      const pool = await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 8,
        reason: "Initial secured inventory allocation",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      expect(pool.allocatedQuantity).toBe(8);
      expect(
        await prisma.vybeInventoryAllocation.count({
          where: { poolId: pool.id }
        })
      ).toBe(1);
      const allocation = await prisma.vybeInventoryAllocation.findFirstOrThrow({
        where: { poolId: pool.id }
      });
      expect(
        await prisma.vybeInventoryEvidence.findFirstOrThrow({
          where: {
            resourceType: "INVENTORY_ALLOCATION",
            resourceId: allocation.id,
            evidencePurpose: "INVENTORY_ALLOCATION",
            status: "ACTIVE"
          }
        })
      ).toMatchObject({
        organizationId,
        resourceId: allocation.id,
        status: "ACTIVE"
      });
    });

    it("rolls back initial allocation when evidence has the wrong purpose", async () => {
      const allocationCountBefore =
        await prisma.vybeInventoryAllocation.count();
      const mediaAssetId = await createInventoryEvidenceAsset(
        "VYBE_PROVIDER_EVIDENCE"
      );
      await expect(
        createInventoryPool({
          organizationId,
          offeringId,
          actorUserId: ownerId,
          allocatedQuantity: 8,
          reason: "Allocation with invalid evidence purpose",
          mediaAssetId
        })
      ).rejects.toMatchObject({
        code: "VYBE_INVENTORY_EVIDENCE_ASSET_INVALID"
      });
      expect(
        await prisma.vybeInventoryPool.findUnique({ where: { offeringId } })
      ).toBeNull();
      expect(await prisma.vybeInventoryAllocation.count()).toBe(
        allocationCountBefore
      );
    });

    it("rolls back allocation adjustments when evidence validation fails", async () => {
      const pool = await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 5,
        reason: "Valid initial inventory allocation",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const mediaAssetId = await createInventoryEvidenceAsset(
        "VYBE_PROVIDER_EVIDENCE"
      );
      await expect(
        adjustInventoryAllocation({
          poolId: pool.id,
          actorUserId: ownerId,
          quantityDelta: 2,
          reason: "Adjustment with invalid evidence purpose",
          mediaAssetId,
          idempotencyKey: `inventory-adjust-0-${crypto.randomUUID()}`
        })
      ).rejects.toMatchObject({
        code: "VYBE_INVENTORY_EVIDENCE_ASSET_INVALID"
      });
      expect(
        await prisma.vybeInventoryPool.findUniqueOrThrow({
          where: { id: pool.id }
        })
      ).toMatchObject({ allocatedQuantity: 5 });
      expect(
        await prisma.vybeInventoryAllocation.count({
          where: { poolId: pool.id }
        })
      ).toBe(1);
    });

    it(
      "replays allocation adjustments idempotently and rejects changed payloads",
      async () => {
        const pool = await createInventoryPool({
          organizationId,
          offeringId,
          actorUserId: ownerId,
          allocatedQuantity: 5,
          reason: "Initial allocation for adjustment retry test",
          mediaAssetId: await createInventoryEvidenceAsset()
        });
        const input = {
          poolId: pool.id,
          actorUserId: ownerId,
          quantityDelta: 2,
          reason: "Add stock with a retry-safe adjustment",
          mediaAssetId: await createInventoryEvidenceAsset(),
          idempotencyKey: `allocation-retry-${crypto.randomUUID()}`
        };
        const first = await adjustInventoryAllocation(input);
        const retry = await adjustInventoryAllocation(input);
        expect(first.allocatedQuantity).toBe(7);
        expect(retry.allocatedQuantity).toBe(7);
        expect(
          await prisma.vybeInventoryAllocation.count({
            where: { poolId: pool.id }
          })
        ).toBe(2);
        await expect(
          adjustInventoryAllocation({ ...input, quantityDelta: 3 })
        ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
        expect(
          await prisma.vybeInventoryPool.findUniqueOrThrow({
            where: { id: pool.id }
          })
        ).toMatchObject({ allocatedQuantity: 7 });
      }
    );

    it("prevents concurrent holds from overselling inventory", async () => {
      await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 1,
        reason: "One secured unit for concurrency test",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const results = await Promise.allSettled([
        createInventoryHold({
          offeringId,
          userId: ownerId,
          quantity: 1,
          idempotencyKey: crypto.randomUUID()
        }),
        createInventoryHold({
          offeringId,
          userId: ownerId,
          quantity: 1,
          idempotencyKey: crypto.randomUUID()
        })
      ]);
      expect(
        results.filter((result) => result.status === "fulfilled")
      ).toHaveLength(1);
      const availability = await getInventoryAvailability(offeringId);
      expect(availability).toMatchObject({
        offeringId,
        category: "DRINKS",
        available: false,
        inventoryEnabled: true
      });
      expect(availability).not.toHaveProperty("allocatedQuantity");
      expect(availability).not.toHaveProperty("heldQuantity");
      expect(availability).not.toHaveProperty("committedQuantity");
      expect(availability).not.toHaveProperty("availableQuantity");
    });

    it("reuses idempotent holds and rejects changed payloads", async () => {
      await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 3,
        reason: "Idempotency fixture allocation",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const idempotencyKey = crypto.randomUUID();
      const first = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey
      });
      const retry = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey
      });
      expect(retry.id).toBe(first.id);
      expect(first.expiresAt.getTime()).toBeGreaterThanOrEqual(
        Date.now() + 9 * 60 * 1000
      );
      expect(first.expiresAt.getTime()).toBeLessThanOrEqual(
        Date.now() + 11 * 60 * 1000
      );
      await expect(
        createInventoryHold({
          offeringId,
          userId: ownerId,
          quantity: 2,
          idempotencyKey
        })
      ).rejects.toMatchObject({
        code: "IDEMPOTENCY_KEY_REUSED"
      });
    });

    it("expires stale holds before allocating capacity again", async () => {
      await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 1,
        reason: "Expiry fixture allocation",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const old = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: crypto.randomUUID()
      });
      await prisma.vybeInventoryHold.update({
        where: { id: old.id },
        data: { expiresAt: new Date(Date.now() - 1000) }
      });
      const next = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: crypto.randomUUID()
      });
      expect(next.status).toBe("ACTIVE");
      expect(
        await prisma.vybeInventoryHold.findUniqueOrThrow({
          where: { id: old.id }
        })
      ).toMatchObject({
        status: "EXPIRED"
      });
    });

    it("rejects allocation reductions below active holds", async () => {
      const pool = await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 2,
        reason: "Allocation reduction fixture",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 2,
        idempotencyKey: crypto.randomUUID()
      });
      await expect(
        adjustInventoryAllocation({
          poolId: pool.id,
          actorUserId: ownerId,
          quantityDelta: -1,
          reason: "Attempted reduction below protected stock",
          mediaAssetId: await createInventoryEvidenceAsset(),
          idempotencyKey: `inventory-adjust-1-${crypto.randomUUID()}`
        })
      ).rejects.toMatchObject({
        code: "VYBE_ALLOCATION_BELOW_COMMITMENTS"
      });
    });

    it("converts a quantity hold exactly once and returns the same booking on concurrent retries", async () => {
      const pool = await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 4,
        reason: "Booking conversion fixture",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const hold = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 2,
        idempotencyKey: `booking-conversion-${crypto.randomUUID()}`
      });
      const reference = `free-order-${crypto.randomUUID()}`;
      const verifier = {
        verify: async () => ({
          kind: "FREE_ORDER_ACCEPTED" as const,
          reference,
          verifiedAt: new Date(),
          quote: {
            quoteReference: `quote-${reference}`,
            amountMinor: 0,
            currency: "NGN"
          }
        })
      };
      const acceptedTermsSnapshot = {
        version: "vybe-terms-v1",
        acceptedAt: new Date().toISOString()
      };
      const input = {
        sourceType: "QUANTITY_POOL" as const,
        sourceHoldId: hold.id,
        customerUserId: ownerId,
        acceptedTermsSnapshot
      };
      const results = await Promise.all([
        confirmVybeBookingFromHold(input, verifier),
        confirmVybeBookingFromHold(input, verifier)
      ]);
      expect(results[0].id).toBe(results[1].id);
      expect(results[0]).toMatchObject({
        sourceType: "QUANTITY_POOL",
        inventoryHoldId: hold.id,
        quantity: 2,
        offeringVersion: 1,
        status: "CONFIRMED"
      });
      expect(results[0].acceptedTermsSnapshot).toMatchObject({
        cancellationPolicy: {
          policyVersion: "provider-cancellation-v1",
          customerCancellation: {
            allowed: true,
            cutoffAt: null,
            timezone: "Africa/Lagos"
          },
          acceptedAt: expect.any(String)
        }
      });
      expect(
        await prisma.vybeInventoryHold.findUniqueOrThrow({
          where: { id: hold.id }
        })
      ).toMatchObject({ status: "CONVERTED" });
      expect(
        await prisma.vybeInventoryPool.findUniqueOrThrow({
          where: { id: pool.id }
        })
      ).toMatchObject({ committedQuantity: 2 });
      expect(
        await prisma.vybeBooking.count({
          where: { inventoryHoldId: hold.id }
        })
      ).toBe(1);
      expect(
        await prisma.vybeBookingStatusHistory.count({
          where: { bookingId: results[0].id, toStatus: "CONFIRMED" }
        })
      ).toBe(1);
      expect(
        await prisma.outboxMessage.count({
          where: {
            aggregateId: results[0].id,
            eventType: "vybe.booking.confirmed.v1"
          }
        })
      ).toBe(1);
      await expect(
        confirmVybeBookingFromHold(
          {
            ...input,
            acceptedTermsSnapshot: { version: "different-terms-v2" }
          },
          verifier
        )
      ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    });

    it("cancels a quantity-pool booking exactly once and replays idempotently", async () => {
      const pool = await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 2,
        reason: "Customer cancellation fixture",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const hold = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 2,
        idempotencyKey: `cancel-quantity-${crypto.randomUUID()}`
      });
      const reference = `cancel-quantity-${crypto.randomUUID()}`;
      const booking = await confirmVybeBookingFromHold(
        {
          sourceType: "QUANTITY_POOL",
          sourceHoldId: hold.id,
          customerUserId: ownerId,
          acceptedTermsSnapshot: { version: "vybe-terms-v1" }
        },
        {
          verify: async () => ({
            kind: "FREE_ORDER_ACCEPTED",
            reference,
            verifiedAt: new Date(),
            quote: {
              quoteReference: `quote-${reference}`,
              amountMinor: 0,
              currency: "NGN"
            }
          })
        }
      );

      const request = {
        bookingId: booking.id,
        customerUserId: ownerId,
        idempotencyKey: `customer-cancel-${crypto.randomUUID()}`,
        reason: "Plans changed"
      };
      const cancelled = await cancelMyVybeBooking(request);
      expect(cancelled.cancellation.decision).toBe("ACCEPTED");
      expect(cancelled.booking.status).toBe("CANCELLED");
      expect(
        await prisma.vybeInventoryPool.findUniqueOrThrow({
          where: { id: pool.id }
        })
      ).toMatchObject({ committedQuantity: 0 });
      expect(
        await prisma.vybeInventoryHold.findUniqueOrThrow({
          where: { id: hold.id }
        })
      ).toMatchObject({ status: "CONVERTED" });
      expect(
        await prisma.vybeBookingStatusHistory.count({
          where: {
            bookingId: booking.id,
            fromStatus: "CONFIRMED",
            toStatus: "CANCELLED"
          }
        })
      ).toBe(1);

      const replay = await cancelMyVybeBooking(request);
      expect(replay.replayed).toBe(true);
      await expect(
        cancelMyVybeBooking({ ...request, reason: "Different request payload" })
      ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
      expect(replay.cancellation.id).toBe(cancelled.cancellation.id);
      expect(
        await prisma.vybeInventoryPool.findUniqueOrThrow({
          where: { id: pool.id }
        })
      ).toMatchObject({ committedQuantity: 0 });

      const outboxBeforeAlreadyCancelled = await prisma.outboxMessage.count({
        where: {
          aggregateId: booking.id,
          eventType: {
            in: [
              "vybe.booking.cancellation_decided.v1",
              "vybe.booking.cancelled.v1"
            ]
          }
        }
      });
      const secondKey = await cancelMyVybeBooking({
        ...request,
        idempotencyKey: `customer-cancel-again-${crypto.randomUUID()}`
      });
      expect(secondKey.cancellation.decision).toBe("ALREADY_CANCELLED");
      expect(
        await prisma.vybeInventoryPool.findUniqueOrThrow({
          where: { id: pool.id }
        })
      ).toMatchObject({ committedQuantity: 0 });
      expect(
        await prisma.vybeBookingCancellation.count({
          where: { bookingId: booking.id, decision: "ACCEPTED" }
        })
      ).toBe(1);
      expect(
        await prisma.outboxMessage.count({
          where: {
            aggregateId: booking.id,
            eventType: {
              in: [
                "vybe.booking.cancellation_decided.v1",
                "vybe.booking.cancelled.v1"
              ]
            }
          }
        })
      ).toBe(outboxBeforeAlreadyCancelled);
    });

    it("serializes concurrent retries with the same cancellation idempotency key", async () => {
      const pool = await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 1,
        reason: "Concurrent cancellation fixture",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const hold = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: `concurrent-cancel-hold-${crypto.randomUUID()}`
      });
      const reference = `concurrent-cancel-${crypto.randomUUID()}`;
      const booking = await confirmVybeBookingFromHold(
        {
          sourceType: "QUANTITY_POOL",
          sourceHoldId: hold.id,
          customerUserId: ownerId,
          acceptedTermsSnapshot: { version: "vybe-terms-v1" }
        },
        {
          verify: async () => ({
            kind: "FREE_ORDER_ACCEPTED",
            reference,
            verifiedAt: new Date(),
            quote: {
              quoteReference: `quote-${reference}`,
              amountMinor: 0,
              currency: "NGN"
            }
          })
        }
      );
      const request = {
        bookingId: booking.id,
        customerUserId: ownerId,
        idempotencyKey: `concurrent-cancel-key-${crypto.randomUUID()}`,
        reason: "Plans changed"
      };

      const results = await Promise.all([
        cancelMyVybeBooking(request),
        cancelMyVybeBooking(request)
      ]);
      expect(results.map((result) => result.cancellation.decision)).toEqual([
        "ACCEPTED",
        "ACCEPTED"
      ]);
      expect(results.map((result) => result.replayed).sort()).toEqual([
        false,
        true
      ]);
      expect(results[0].cancellation.id).toBe(results[1].cancellation.id);
      expect(
        await prisma.vybeInventoryPool.findUniqueOrThrow({
          where: { id: pool.id }
        })
      ).toMatchObject({ committedQuantity: 0 });
      expect(
        await prisma.vybeBookingCancellation.count({
          where: { bookingId: booking.id, decision: "ACCEPTED" }
        })
      ).toBe(1);
    });

    it("allows only one accepted cancellation when concurrent requests use different keys", async () => {
      const pool = await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 1,
        reason: "Concurrent distinct-key cancellation fixture",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const hold = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: `concurrent-distinct-hold-${crypto.randomUUID()}`
      });
      const reference = `concurrent-distinct-${crypto.randomUUID()}`;
      const booking = await confirmVybeBookingFromHold(
        {
          sourceType: "QUANTITY_POOL",
          sourceHoldId: hold.id,
          customerUserId: ownerId,
          acceptedTermsSnapshot: { version: "vybe-terms-v1" }
        },
        {
          verify: async () => ({
            kind: "FREE_ORDER_ACCEPTED",
            reference,
            verifiedAt: new Date(),
            quote: {
              quoteReference: `quote-${reference}`,
              amountMinor: 0,
              currency: "NGN"
            }
          })
        }
      );

      const results = await Promise.all([
        cancelMyVybeBooking({
          bookingId: booking.id,
          customerUserId: ownerId,
          idempotencyKey: `distinct-cancel-a-${crypto.randomUUID()}`,
          reason: "Plans changed"
        }),
        cancelMyVybeBooking({
          bookingId: booking.id,
          customerUserId: ownerId,
          idempotencyKey: `distinct-cancel-b-${crypto.randomUUID()}`,
          reason: "Plans changed"
        })
      ]);
      expect(
        results.map((result) => result.cancellation.decision).sort()
      ).toEqual(["ACCEPTED", "ALREADY_CANCELLED"]);
      expect(
        await prisma.vybeInventoryPool.findUniqueOrThrow({
          where: { id: pool.id }
        })
      ).toMatchObject({ committedQuantity: 0 });
      expect(
        await prisma.vybeBookingCancellation.count({
          where: { bookingId: booking.id, decision: "ACCEPTED" }
        })
      ).toBe(1);
    });

    it("returns the same not-found response for unknown and not-owned bookings", async () => {
      const pool = await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 1,
        reason: "Booking ownership fixture",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const hold = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: `booking-ownership-${crypto.randomUUID()}`
      });
      const reference = `booking-ownership-${crypto.randomUUID()}`;
      const booking = await confirmVybeBookingFromHold(
        {
          sourceType: "QUANTITY_POOL",
          sourceHoldId: hold.id,
          customerUserId: ownerId,
          acceptedTermsSnapshot: { version: "vybe-terms-v1" }
        },
        {
          verify: async () => ({
            kind: "FREE_ORDER_ACCEPTED",
            reference,
            verifiedAt: new Date(),
            quote: {
              quoteReference: `quote-${reference}`,
              amountMinor: 0,
              currency: "NGN"
            }
          })
        }
      );
      const otherUser = await prisma.user.create({
        data: {
          email: `vybe-other-customer-${crypto.randomUUID()}@events.test`
        }
      });

      const [notOwned, unknown] = await Promise.allSettled([
        cancelMyVybeBooking({
          bookingId: booking.id,
          customerUserId: otherUser.id,
          idempotencyKey: `not-owned-${crypto.randomUUID()}`,
          reason: "Attempted access"
        }),
        cancelMyVybeBooking({
          bookingId: crypto.randomUUID(),
          customerUserId: ownerId,
          idempotencyKey: `unknown-booking-${crypto.randomUUID()}`,
          reason: "Unknown booking"
        })
      ]);
      expect(notOwned).toMatchObject({
        status: "rejected",
        reason: { code: "VYBE_BOOKING_NOT_FOUND", statusCode: 404 }
      });
      expect(unknown).toMatchObject({
        status: "rejected",
        reason: { code: "VYBE_BOOKING_NOT_FOUND", statusCode: 404 }
      });
      expect(
        await prisma.vybeInventoryPool.findUniqueOrThrow({
          where: { id: pool.id }
        })
      ).toMatchObject({ committedQuantity: 1 });
    });

    it("fails closed when the immutable offering version has no structured cancellation policy", async () => {
      const provider = await prisma.vybeOffering.findUniqueOrThrow({
        where: { id: offeringId },
        select: { providerProfileId: true }
      });
      const legacyOffering = await prisma.vybeOffering.create({
        data: {
          providerProfileId: provider.providerProfileId,
          category: "DRINKS",
          status: "PUBLISHED",
          currentPublishedVersion: 1,
          createdByUserId: ownerId,
          versions: {
            create: {
              version: 1,
              status: "PUBLISHED",
              content: {
                title: "Legacy drinks package",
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
      const pool = await createInventoryPool({
        organizationId,
        offeringId: legacyOffering.id,
        actorUserId: ownerId,
        allocatedQuantity: 1,
        reason: "Legacy policy failure fixture",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const hold = await createInventoryHold({
        offeringId: legacyOffering.id,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: `legacy-policy-${crypto.randomUUID()}`
      });
      let verifierCalled = false;
      await expect(
        confirmVybeBookingFromHold(
          {
            sourceType: "QUANTITY_POOL",
            sourceHoldId: hold.id,
            customerUserId: ownerId,
            acceptedTermsSnapshot: { version: "vybe-terms-v1" }
          },
          {
            verify: async () => {
              verifierCalled = true;
              throw new Error("The verifier must not run without a policy");
            }
          }
        )
      ).rejects.toMatchObject({
        code: "VYBE_BOOKING_CANCELLATION_POLICY_REQUIRED"
      });
      expect(verifierCalled).toBe(false);
      expect(
        await prisma.vybeInventoryHold.findUniqueOrThrow({
          where: { id: hold.id }
        })
      ).toMatchObject({ status: "ACTIVE" });
      expect(
        await prisma.vybeInventoryPool.findUniqueOrThrow({
          where: { id: pool.id }
        })
      ).toMatchObject({ committedQuantity: 0 });

      await prisma.$transaction(async (tx) => {
        await tx.vybeInventoryPool.update({
          where: { id: pool.id },
          data: { committedQuantity: 1 }
        });
        await tx.vybeInventoryHold.update({
          where: { id: hold.id },
          data: { status: "CONVERTED" }
        });
      });
      const legacyBooking = await prisma.vybeBooking.create({
        data: {
          publicReference: `LEGACY-${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
          customerUserId: ownerId,
          providerProfileId: provider.providerProfileId,
          providerOrganizationId: organizationId,
          offeringId: legacyOffering.id,
          offeringVersion: 1,
          sourceType: "QUANTITY_POOL",
          inventoryHoldId: hold.id,
          quantity: 1,
          offeringSnapshot: {
            schemaVersion: 1,
            offeringId: legacyOffering.id,
            offeringVersion: 1,
            content: {
              title: "Legacy drinks package",
              location: {
                city: "Lagos",
                state: "Lagos",
                country: "Nigeria"
              },
              attributes: { category: "DRINKS" }
            }
          },
          priceQuoteSnapshot: {
            schemaVersion: 1,
            quoteReference: "legacy-policy-quote",
            amountMinor: 1000,
            currency: "NGN",
            breakdown: [],
            confirmation: {
              kind: "FREE_ORDER_ACCEPTED",
              reference: "legacy-policy-confirmation"
            }
          },
          acceptedTermsSnapshot: { version: "legacy-terms-v1" }
        }
      });
      const legacyCancellation = await cancelMyVybeBooking({
        bookingId: legacyBooking.id,
        customerUserId: ownerId,
        idempotencyKey: `legacy-cancel-${crypto.randomUUID()}`,
        reason: "Customer requested cancellation"
      });
      expect(legacyCancellation.cancellation.decision).toBe("REJECTED");
      expect(legacyCancellation.cancellation.decisionCode).toBe(
        "VYBE_BOOKING_CANCELLATION_POLICY_UNSUPPORTED"
      );
      expect(legacyCancellation.booking.status).toBe("CONFIRMED");
      expect(
        await prisma.vybeInventoryPool.findUniqueOrThrow({
          where: { id: pool.id }
        })
      ).toMatchObject({ committedQuantity: 1 });
      expect(
        await prisma.vybeInventoryHold.findUniqueOrThrow({
          where: { id: hold.id }
        })
      ).toMatchObject({ status: "CONVERTED" });
    });

    it("rejects a cancellation policy supplied in accepted terms by the caller", async () => {
      await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 1,
        reason: "Client policy rejection fixture",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const hold = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: `client-policy-${crypto.randomUUID()}`
      });
      let verifierCalled = false;
      await expect(
        confirmVybeBookingFromHold(
          {
            sourceType: "QUANTITY_POOL",
            sourceHoldId: hold.id,
            customerUserId: ownerId,
            acceptedTermsSnapshot: {
              version: "vybe-terms-v1",
              cancellationPolicy: { policyVersion: "client-forged" }
            }
          },
          {
            verify: async () => {
              verifierCalled = true;
              throw new Error(
                "The verifier must not run for client policy input"
              );
            }
          }
        )
      ).rejects.toMatchObject({
        code: "VYBE_BOOKING_POLICY_CLIENT_SUPPLIED"
      });
      expect(verifierCalled).toBe(false);
      expect(
        await prisma.vybeInventoryHold.findUniqueOrThrow({
          where: { id: hold.id }
        })
      ).toMatchObject({ status: "ACTIVE" });
    });

    it("rolls back hold conversion and inventory commitment if booking creation fails", async () => {
      const pool = await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 3,
        reason: "Booking rollback fixture",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const firstHold = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: `booking-rollback-first-${crypto.randomUUID()}`
      });
      const secondHold = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: `booking-rollback-second-${crypto.randomUUID()}`
      });
      const reference = `rollback-order-${crypto.randomUUID()}`;
      const orderItemReference = `commerce-item-${crypto.randomUUID()}`;
      const verifier = {
        verify: async () => ({
          kind: "FREE_ORDER_ACCEPTED" as const,
          reference,
          verifiedAt: new Date(),
          quote: {
            quoteReference: `quote-${reference}`,
            amountMinor: 0,
            currency: "NGN"
          }
        })
      };
      const base = {
        sourceType: "QUANTITY_POOL" as const,
        customerUserId: ownerId,
        acceptedTermsSnapshot: { version: "vybe-terms-v1" },
        externalOrderItemReference: orderItemReference
      };
      await confirmVybeBookingFromHold(
        { ...base, sourceHoldId: firstHold.id },
        verifier
      );
      await expect(
        confirmVybeBookingFromHold(
          { ...base, sourceHoldId: secondHold.id },
          verifier
        )
      ).rejects.toThrow();
      expect(
        await prisma.vybeInventoryHold.findUniqueOrThrow({
          where: { id: secondHold.id }
        })
      ).toMatchObject({ status: "ACTIVE" });
      expect(
        await prisma.vybeInventoryPool.findUniqueOrThrow({
          where: { id: pool.id }
        })
      ).toMatchObject({ committedQuantity: 1 });
      expect(
        await prisma.vybeBooking.count({
          where: { inventoryHoldId: secondHold.id }
        })
      ).toBe(0);
    });

    it("accepts a paid booking only with positive server-verified confirmation evidence", async () => {
      await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 1,
        reason: "Paid confirmation contract fixture",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const hold = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: `paid-booking-${crypto.randomUUID()}`
      });
      const verifier = {
        verify: async () => ({
          kind: "PAYMENT_VERIFIED" as const,
          reference: `verified-payment-${crypto.randomUUID()}`,
          verifiedAt: new Date(),
          quote: {
            quoteReference: `paid-quote-${crypto.randomUUID()}`,
            amountMinor: 750000,
            currency: "NGN"
          }
        })
      };
      const booking = await confirmVybeBookingFromHold(
        {
          sourceType: "QUANTITY_POOL",
          sourceHoldId: hold.id,
          customerUserId: ownerId,
          acceptedTermsSnapshot: { version: "vybe-terms-v1" }
        },
        verifier
      );
      expect(booking.status).toBe("CONFIRMED");
      expect(booking.priceQuoteSnapshot).toMatchObject({
        amountMinor: 750000,
        currency: "NGN",
        confirmation: { kind: "PAYMENT_VERIFIED" }
      });
    });

    it("rejects paid confirmation evidence for a zero-value quote", async () => {
      await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 1,
        reason: "Invalid paid confirmation fixture",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const hold = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: `invalid-paid-booking-${crypto.randomUUID()}`
      });
      const verifier = {
        verify: async () => ({
          kind: "PAYMENT_VERIFIED" as const,
          reference: `invalid-payment-${crypto.randomUUID()}`,
          verifiedAt: new Date(),
          quote: {
            quoteReference: `zero-paid-quote-${crypto.randomUUID()}`,
            amountMinor: 0,
            currency: "NGN"
          }
        })
      };
      await expect(
        confirmVybeBookingFromHold(
          {
            sourceType: "QUANTITY_POOL",
            sourceHoldId: hold.id,
            customerUserId: ownerId,
            acceptedTermsSnapshot: { version: "vybe-terms-v1" }
          },
          verifier
        )
      ).rejects.toMatchObject({
        code: "VYBE_BOOKING_CONFIRMATION_INVALID"
      });
      expect(
        await prisma.vybeInventoryHold.findUniqueOrThrow({
          where: { id: hold.id }
        })
      ).toMatchObject({ status: "ACTIVE" });
      expect(
        await prisma.vybeBooking.count({
          where: { inventoryHoldId: hold.id }
        })
      ).toBe(0);
    });

    it("expires a quantity hold instead of confirming it after its deadline", async () => {
      await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 1,
        reason: "Expired booking fixture",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      const hold = await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: `booking-expiry-${crypto.randomUUID()}`
      });
      await prisma.vybeInventoryHold.update({
        where: { id: hold.id },
        data: { expiresAt: new Date(Date.now() - 1000) }
      });
      const verifier = {
        verify: async () => ({
          kind: "FREE_ORDER_ACCEPTED" as const,
          reference: `expired-order-${crypto.randomUUID()}`,
          verifiedAt: new Date(),
          quote: {
            quoteReference: `expired-quote-${crypto.randomUUID()}`,
            amountMinor: 0,
            currency: "NGN"
          }
        })
      };
      await expect(
        confirmVybeBookingFromHold(
          {
            sourceType: "QUANTITY_POOL",
            sourceHoldId: hold.id,
            customerUserId: ownerId,
            acceptedTermsSnapshot: { version: "vybe-terms-v1" }
          },
          verifier
        )
      ).rejects.toMatchObject({ code: "VYBE_BOOKING_HOLD_EXPIRED" });
      expect(
        await prisma.vybeInventoryHold.findUniqueOrThrow({
          where: { id: hold.id }
        })
      ).toMatchObject({ status: "EXPIRED" });
      expect(
        await prisma.vybeBooking.count({
          where: { inventoryHoldId: hold.id }
        })
      ).toBe(0);
      expect(
        await prisma.vybeInventoryPool.findUniqueOrThrow({
          where: { offeringId }
        })
      ).toMatchObject({ committedQuantity: 0 });
    });

    it("lists quantity pools and allocation evidence only within the authorized organization", async () => {
      const pool = await createInventoryPool({
        organizationId,
        offeringId,
        actorUserId: ownerId,
        allocatedQuantity: 4,
        reason: "Provider read contract fixture allocation",
        mediaAssetId: await createInventoryEvidenceAsset()
      });
      await adjustInventoryAllocation({
        poolId: pool.id,
        actorUserId: ownerId,
        quantityDelta: 2,
        reason: "Provider read contract adjustment",
        mediaAssetId: await createInventoryEvidenceAsset(),
        idempotencyKey: `inventory-adjustment-2-${crypto.randomUUID()}`
      });
      await createInventoryHold({
        offeringId,
        userId: ownerId,
        quantity: 1,
        idempotencyKey: `provider-pool-read-${crypto.randomUUID()}`
      });

      const result = await listProviderInventoryPools({
        organizationId,
        actorUserId: ownerId,
        limit: 10
      });
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        id: pool.id,
        allocatedQuantity: 6,
        heldQuantity: 1,
        committedQuantity: 0,
        availableQuantity: 5,
        offering: { id: offeringId, category: "DRINKS" }
      });

      const history = await listProviderInventoryPoolAllocations({
        organizationId,
        actorUserId: ownerId,
        poolId: pool.id,
        limit: 10
      });
      expect(history.items).toHaveLength(2);
      expect(
        history.items.every((item) => item.evidence?.status === "ACTIVE")
      ).toBe(true);
      expect(JSON.stringify(history.items)).not.toContain("mediaAssetId");
      expect(JSON.stringify(history.items)).not.toContain("legacyReference");

      await expect(
        listProviderInventoryPools({
          organizationId,
          actorUserId: ownerId,
          cursor: crypto.randomUUID(),
          limit: 10
        })
      ).rejects.toMatchObject({ code: "INVALID_CURSOR" });

      const otherOwner = await prisma.user.create({
        data: { email: `other-vybe-owner-${crypto.randomUUID()}@events.test` }
      });
      const otherOrganization = await prisma.organization.create({
        data: {
          name: "Other Vybe Organization",
          slug: `other-vybe-${crypto.randomUUID()}`,
          createdById: otherOwner.id,
          memberships: {
            create: {
              userId: otherOwner.id,
              role: "OWNER",
              status: "ACTIVE"
            }
          }
        }
      });
      await prisma.vybeProviderProfile.create({
        data: { organizationId: otherOrganization.id }
      });
      await expect(
        listProviderInventoryPoolAllocations({
          organizationId: otherOrganization.id,
          actorUserId: otherOwner.id,
          poolId: pool.id,
          limit: 10
        })
      ).rejects.toMatchObject({ code: "VYBE_INVENTORY_POOL_NOT_FOUND" });
    });
    it("supports Provider Entity quantity pool creation, adjustment, and scoped reads", async () => {
      await prisma.user.update({
        where: { id: ownerId },
        data: { emailVerifiedAt: new Date() }
      });
      const entity = await prisma.vybeProviderEntity.create({
        data: {
          ownershipType: "INDIVIDUAL",
          displayName: "Quantity inventory entity fixture",
          status: "ACTIVE",
          individualOwnerUserId: ownerId
        }
      });
      const profile = await prisma.vybeProviderProfile.create({
        data: { providerEntityId: entity.id }
      });
      const application = await prisma.vybeProviderApplication.create({
        data: {
          providerEntityId: entity.id,
          applicantUserId: ownerId,
          category: "DRINKS",
          serviceDescription:
            "Provider Entity quantity inventory integration fixture",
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
      const entityOffering = await prisma.vybeOffering.create({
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
                title: "Entity drinks package",
                location: { city: "Lagos", state: "Lagos", country: "Nigeria" },
                cancellationPolicy: {
                  policyVersion: "provider-cancellation-v1",
                  customerCancellation: {
                    allowed: true,
                    cutoffMinutesBeforeService: null,
                    timezone: "Africa/Lagos",
                    displayText:
                      "Customers may cancel this booking at any time."
                  }
                },
                attributes: { category: "DRINKS" }
              },
              createdByUserId: ownerId,
              publishedAt: new Date()
            }
          }
        }
      });
      const now = new Date();
      const mediaAsset = await prisma.mediaAsset.create({
        data: {
          providerEntityId: entity.id,
          ownerUserId: ownerId,
          resourceType: "DOCUMENT",
          purpose: "VYBE_INVENTORY_EVIDENCE",
          accessScope: "PRIVATE_EVIDENCE",
          scanStatus: "CLEAN",
          status: "ACTIVE",
          publicId: `events/provider-entities/${entity.id}/inventory/${crypto.randomUUID()}`,
          cloudinaryAssetId: `test-${crypto.randomUUID()}`,
          format: "pdf",
          bytes: 1024,
          expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
          uploadedAt: now
        }
      });

      const pool = await createInventoryPool({
        offeringId: entityOffering.id,
        actorUserId: ownerId,
        allocatedQuantity: 7,
        reason: "Initial Entity-owned stock allocation",
        mediaAssetId: mediaAsset.id
      });
      expect(pool.allocatedQuantity).toBe(7);
      const initialAllocation =
        await prisma.vybeInventoryAllocation.findFirstOrThrow({
          where: { poolId: pool.id }
        });
      expect(
        await prisma.vybeInventoryEvidence.findFirstOrThrow({
          where: {
            providerProfileId: profile.id,
            resourceType: "INVENTORY_ALLOCATION",
            resourceId: initialAllocation.id,
            evidencePurpose: "INVENTORY_ALLOCATION",
            status: "ACTIVE"
          }
        })
      ).toMatchObject({ providerProfileId: profile.id, organizationId: null });

      const history = await listProviderInventoryPoolAllocations({
        providerProfileId: profile.id,
        actorUserId: ownerId,
        poolId: pool.id,
        limit: 10
      });
      expect(history.items).toHaveLength(1);
      expect(history.items[0].evidence?.status).toBe("ACTIVE");

      const updated = await adjustInventoryAllocation({
        poolId: pool.id,
        actorUserId: ownerId,
        quantityDelta: 2,
        reason: "Additional Entity-owned supplier stock",
        mediaAssetId: (
          await prisma.mediaAsset.create({
            data: {
              providerEntityId: entity.id,
              ownerUserId: ownerId,
              resourceType: "DOCUMENT",
              purpose: "VYBE_INVENTORY_EVIDENCE",
              accessScope: "PRIVATE_EVIDENCE",
              scanStatus: "CLEAN",
              status: "ACTIVE",
              publicId: `events/provider-entities/${entity.id}/inventory/${crypto.randomUUID()}`,
              cloudinaryAssetId: `test-${crypto.randomUUID()}`,
              format: "pdf",
              bytes: 1024,
              expiresAt: new Date(Date.now() + 60 * 60 * 1000),
              uploadedAt: new Date()
            }
          })
        ).id,
        idempotencyKey: `inventory-adjustment-3-${crypto.randomUUID()}`
      });
      expect(updated.allocatedQuantity).toBe(9);

      const pools = await listProviderInventoryPools({
        providerProfileId: profile.id,
        actorUserId: ownerId,
        limit: 10
      });
      expect(pools.items).toHaveLength(1);
      expect(pools.items[0]).toMatchObject({
        id: pool.id,
        allocatedQuantity: 9
      });

      const unauthorizedUser = await prisma.user.create({
        data: {
          email: `unauthorized-quantity-${crypto.randomUUID()}@events.test`
        }
      });
      await expect(
        listProviderInventoryPools({
          providerProfileId: profile.id,
          actorUserId: unauthorizedUser.id,
          limit: 10
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });

      await prisma.vybeProviderEntity.update({
        where: { id: entity.id },
        data: { status: "SUSPENDED" }
      });
      await expect(
        listProviderInventoryPools({
          providerProfileId: profile.id,
          actorUserId: ownerId,
          limit: 10
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_STATUS_RESTRICTED" });
    });

    it("blocks a drinks offering when no active sellable stock exists", async () => {
      const readiness = await prisma.$transaction((tx) =>
        getVybeOfferingSupplyReadiness(tx, offeringId)
      );

      expect(readiness).toMatchObject({
        offeringId,
        category: "DRINKS",
        ready: false,
        blockers: ["ACTIVE_VARIANT_WITH_AVAILABLE_STOCK_REQUIRED"]
      });
    });

    it("rechecks stock inside the publish transaction after readiness becomes stale", async () => {
      const profile = await prisma.vybeProviderProfile.findUniqueOrThrow({
        where: { organizationId }
      });
      const location = await prisma.vybeFulfilmentLocation.create({
        data: {
          providerProfileId: profile.id,
          code: "PUBLISH-READINESS",
          name: "Publish Readiness Location",
          city: "Lagos",
          state: "Lagos",
          country: "Nigeria",
          timezone: "Africa/Lagos",
          fulfilmentMode: "PICKUP",
          createdByUserId: ownerId
        }
      });
      const variant = await prisma.vybeSellableVariant.create({
        data: {
          offeringId,
          sku: "PUBLISH-READINESS",
          name: "Publish Readiness Variant",
          unitLabel: "bottle",
          createdByUserId: ownerId
        }
      });
      await prisma.vybeStockBalance.create({
        data: {
          variantId: variant.id,
          locationId: location.id,
          onHandQuantity: 1,
          quarantinedQuantity: 0,
          heldQuantity: 0,
          committedQuantity: 0
        }
      });
      const publishedVersion =
        await prisma.vybeOfferingVersion.findFirstOrThrow({
          where: { offeringId, status: "PUBLISHED" }
        });
      await prisma.vybeOfferingVersion.create({
        data: {
          offeringId,
          version: 2,
          status: "DRAFT",
          content: publishedVersion.content,
          createdByUserId: ownerId
        }
      });

      const preview = await prisma.$transaction((tx) =>
        getVybeOfferingSupplyReadiness(tx, offeringId)
      );
      expect(preview.ready).toBe(true);

      await prisma.vybeStockBalance.update({
        where: {
          variantId_locationId: {
            variantId: variant.id,
            locationId: location.id
          }
        },
        data: { onHandQuantity: 0 }
      });

      await expect(
        publishOffering({ offeringId, actorUserId: ownerId })
      ).rejects.toMatchObject({ code: "VYBE_OFFERING_NOT_READY" });
      const draft = await prisma.vybeOfferingVersion.findFirstOrThrow({
        where: { offeringId, status: "DRAFT" }
      });
      expect(draft).toMatchObject({ status: "DRAFT", publishedAt: null });
    });

    it("counts only net available stock at active fulfilment locations", async () => {
      const profile = await prisma.vybeProviderProfile.findUniqueOrThrow({
        where: { organizationId }
      });
      const location = await prisma.vybeFulfilmentLocation.create({
        data: {
          providerProfileId: profile.id,
          code: "READINESS-TEST",
          name: "Readiness Test Location",
          city: "Lagos",
          state: "Lagos",
          country: "Nigeria",
          timezone: "Africa/Lagos",
          fulfilmentMode: "PICKUP",
          createdByUserId: ownerId
        }
      });
      const variant = await prisma.vybeSellableVariant.create({
        data: {
          offeringId,
          sku: "READINESS-TEST",
          name: "Readiness Test Variant",
          unitLabel: "bottle",
          createdByUserId: ownerId
        }
      });
      await prisma.vybeStockBalance.create({
        data: {
          variantId: variant.id,
          locationId: location.id,
          onHandQuantity: 6,
          quarantinedQuantity: 2,
          heldQuantity: 2,
          committedQuantity: 2
        }
      });

      const exhausted = await prisma.$transaction((tx) =>
        getVybeOfferingSupplyReadiness(tx, offeringId)
      );
      expect(exhausted.ready).toBe(false);

      await prisma.vybeStockBalance.update({
        where: {
          variantId_locationId: {
            variantId: variant.id,
            locationId: location.id
          }
        },
        data: { onHandQuantity: 7 }
      });

      const available = await prisma.$transaction((tx) =>
        getVybeOfferingSupplyReadiness(tx, offeringId)
      );
      expect(available).toMatchObject({
        offeringId,
        category: "DRINKS",
        ready: true,
        blockers: []
      });
    });
  }
);
