import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  createTimeSlotCapacityHold,
  createTimeSlotOccurrence,
  getTimeSlotCapacityAvailability,
  releaseTimeSlotCapacityHold
} from "../src/modules/vybe-time-slots/vybe-time-slots.db.js";
import { confirmVybeBookingFromHold } from "../src/modules/vybe-bookings/vybe-bookings.service.js";
import { getVybeOfferingSupplyReadiness } from "../src/modules/vybe-catalogue/vybe-readiness.db.js";
import { cancelMyVybeBooking } from "../src/modules/vybe-bookings/vybe-bookings.cancellations.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

type CapacityFixtureCategory =
  "DRINKS" | "DINING" | "VIP_EXPERIENCES" | "OTHER_SERVICES";

async function createPrivateEvidenceAsset(
  organizationId: string,
  ownerUserId: string
) {
  const now = new Date();
  const asset = await prisma.mediaAsset.create({
    data: {
      organizationId,
      ownerUserId,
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
  return asset.id;
}

describe.skipIf(!enabled)(
  "Vybe time-slot capacity holds PostgreSQL integration",
  () => {
    beforeAll(async () => {
      await connectDatabase();
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    async function createCapacityFixture(
      capacity: number,
      policyOptions: {
        allowed?: boolean;
        cutoffMinutesBeforeService?: number | null;
      } = {},
      category: CapacityFixtureCategory = "DRINKS"
    ) {
      const suffix = crypto.randomUUID();
      const user = await prisma.user.create({
        data: { email: `vybe-time-slot-hold-${suffix}@events.test` }
      });
      const organization = await prisma.organization.create({
        data: {
          name: `Vybe Time Slot Hold Provider ${suffix}`,
          slug: `vybe-time-slot-hold-${suffix}`,
          createdById: user.id,
          memberships: {
            create: { userId: user.id, role: "OWNER", status: "ACTIVE" }
          }
        }
      });
      const profile = await prisma.vybeProviderProfile.create({
        data: { organizationId: organization.id }
      });
      const application = await prisma.vybeProviderApplication.create({
        data: {
          organizationId: organization.id,
          applicantUserId: user.id,
          category,
          serviceDescription: "Capacity hold integration fixture",
          supplyAuthorityStatement: "The provider controls the supply.",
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
          category,
          status: "ACTIVE",
          locations: [{ city: "Lagos", state: "Lagos", country: "Nigeria" }],
          approvedByUserId: user.id
        }
      });
      await prisma.vybeCategoryActivation.upsert({
        where: { category },
        create: {
          category,
          isActive: true,
          checklist: [],
          reason: "Time-slot capacity hold integration fixture"
        },
        update: {
          isActive: true,
          checklist: [],
          reason: "Time-slot capacity hold integration fixture"
        }
      });
      const offering = await prisma.vybeOffering.create({
        data: {
          providerProfileId: profile.id,
          category,
          status: "PUBLISHED",
          currentPublishedVersion: 1,
          createdByUserId: user.id,
          versions: {
            create: {
              version: 1,
              status: "PUBLISHED",
              content: {
                title: "Capacity hold test offering",
                location: { city: "Lagos", state: "Lagos", country: "Nigeria" },
                cancellationPolicy: {
                  policyVersion: "provider-cancellation-v1",
                  customerCancellation: {
                    allowed: policyOptions.allowed ?? true,
                    cutoffMinutesBeforeService:
                      policyOptions.cutoffMinutesBeforeService === undefined
                        ? 60
                        : policyOptions.cutoffMinutesBeforeService,
                    timezone: "Africa/Lagos",
                    displayText:
                      "Customers may cancel up to 60 minutes before service."
                  }
                },

                attributes: { category }
              },
              createdByUserId: user.id,
              publishedAt: new Date()
            }
          }
        }
      });
      const occurrence = await createTimeSlotOccurrence({
        offeringId: offering.id,
        actorUserId: user.id,
        inventoryMode: "CAPACITY",
        timezone: "Africa/Lagos",
        serviceStartsAt: "2027-06-15T18:00:00+01:00",
        serviceEndsAt: "2027-06-15T19:00:00+01:00",
        preBufferSeconds: 300,
        postBufferSeconds: 600,
        capacity,
        mediaAssetId: await createPrivateEvidenceAsset(organization.id, user.id)
      });
      return {
        userId: user.id,
        occurrenceId: occurrence.id,
        offeringId: offering.id
      };
    }

    it("requires future capacity for dining, VIP experiences and other services", async () => {
      for (const category of [
        "DINING",
        "VIP_EXPERIENCES",
        "OTHER_SERVICES"
      ] as const) {
        const fixture = await createCapacityFixture(3, {}, category);
        const readiness = await prisma.$transaction((tx) =>
          getVybeOfferingSupplyReadiness(tx, fixture.offeringId)
        );
        expect(readiness).toMatchObject({
          category,
          ready: true,
          blockers: []
        });
      }
    });


    it("accepts available quantity pools when time-slot capacity is exhausted", async () => {
      for (const category of ["DINING", "OTHER_SERVICES"] as const) {
        const fixture = await createCapacityFixture(1, {}, category);
        await prisma.vybeTimeSlotCapacity.update({
          where: { occurrenceId: fixture.occurrenceId },
          data: { committedQuantity: 1 }
        });
        const pool = await prisma.vybeInventoryPool.create({
          data: {
            offeringId: fixture.offeringId,
            allocatedQuantity: 2
          }
        });

        const available = await prisma.$transaction((tx) =>
          getVybeOfferingSupplyReadiness(tx, fixture.offeringId)
        );
        expect(available).toMatchObject({
          category,
          ready: true,
          blockers: []
        });

        await prisma.vybeInventoryPool.update({
          where: { id: pool.id },
          data: { allocatedQuantity: 0 }
        });
        const exhausted = await prisma.$transaction((tx) =>
          getVybeOfferingSupplyReadiness(tx, fixture.offeringId)
        );
        expect(exhausted).toMatchObject({
          category,
          ready: false
        });
      }
    });

    it("serializes competing final-unit holds so capacity cannot be oversold", async () => {
      const fixture = await createCapacityFixture(1);
      const results = await Promise.allSettled([
        createTimeSlotCapacityHold({
          ...fixture,
          quantity: 1,
          idempotencyKey: `final-unit-a-${crypto.randomUUID()}`
        }),
        createTimeSlotCapacityHold({
          ...fixture,
          quantity: 1,
          idempotencyKey: `final-unit-b-${crypto.randomUUID()}`
        })
      ]);
      expect(
        results.filter((result) => result.status === "fulfilled")
      ).toHaveLength(1);
      expect(
        results.filter((result) => result.status === "rejected")
      ).toHaveLength(1);
      const availability = await getTimeSlotCapacityAvailability(
        fixture.occurrenceId
      );
      expect(availability.availableQuantity).toBe(0);
      expect(availability.heldQuantity).toBe(1);
    });

    it("prevents concurrent multi-unit requests from exceeding total capacity", async () => {
      const fixture = await createCapacityFixture(3);
      const results = await Promise.allSettled([
        createTimeSlotCapacityHold({
          ...fixture,
          quantity: 2,
          idempotencyKey: `multi-unit-a-${crypto.randomUUID()}`
        }),
        createTimeSlotCapacityHold({
          ...fixture,
          quantity: 2,
          idempotencyKey: `multi-unit-b-${crypto.randomUUID()}`
        })
      ]);
      expect(
        results.filter((result) => result.status === "fulfilled")
      ).toHaveLength(1);
      expect(
        (await getTimeSlotCapacityAvailability(fixture.occurrenceId))
          .heldQuantity
      ).toBe(2);
    });

    it("returns the original hold for an identical idempotent replay", async () => {
      const fixture = await createCapacityFixture(5);
      const input = {
        ...fixture,
        quantity: 2,
        idempotencyKey: `idempotent-${crypto.randomUUID()}`
      };
      const first = await createTimeSlotCapacityHold(input);
      const replay = await createTimeSlotCapacityHold(input);
      expect(replay.id).toBe(first.id);
      expect(
        await prisma.vybeTimeSlotHold.count({
          where: { occurrenceId: fixture.occurrenceId, userId: fixture.userId }
        })
      ).toBe(1);
    });

    it("rejects reuse of an idempotency key with a changed payload", async () => {
      const fixture = await createCapacityFixture(5);
      const idempotencyKey = `changed-payload-${crypto.randomUUID()}`;
      await createTimeSlotCapacityHold({
        ...fixture,
        quantity: 1,
        idempotencyKey
      });
      await expect(
        createTimeSlotCapacityHold({ ...fixture, quantity: 2, idempotencyKey })
      ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    });

    it("expires stale holds synchronously before allocating capacity again", async () => {
      const fixture = await createCapacityFixture(1);
      const hold = await createTimeSlotCapacityHold({
        ...fixture,
        quantity: 1,
        idempotencyKey: `expiry-${crypto.randomUUID()}`
      });
      await prisma.vybeTimeSlotHold.update({
        where: { id: hold.id },
        data: { expiresAt: new Date(Date.now() - 1000) }
      });
      const next = await createTimeSlotCapacityHold({
        ...fixture,
        quantity: 1,
        idempotencyKey: `after-expiry-${crypto.randomUUID()}`
      });
      expect(next.status).toBe("ACTIVE");
      expect(
        await prisma.vybeTimeSlotHold.findUniqueOrThrow({
          where: { id: hold.id }
        })
      ).toMatchObject({ status: "EXPIRED" });
      expect(
        await prisma.auditLog.findFirst({
          where: {
            resourceId: hold.id,
            action: "vybe.time_slot_hold.expired"
          }
        })
      ).not.toBeNull();
    });

    it("makes concurrent release retries a single terminal transition", async () => {
      const fixture = await createCapacityFixture(2);
      const hold = await createTimeSlotCapacityHold({
        ...fixture,
        quantity: 1,
        idempotencyKey: `release-race-${crypto.randomUUID()}`
      });
      const results = await Promise.all([
        releaseTimeSlotCapacityHold({
          holdId: hold.id,
          userId: fixture.userId
        }),
        releaseTimeSlotCapacityHold({ holdId: hold.id, userId: fixture.userId })
      ]);
      expect(results.every((result) => result.status === "RELEASED")).toBe(
        true
      );
      expect(
        await prisma.auditLog.count({
          where: { resourceId: hold.id, action: "vybe.time_slot_hold.released" }
        })
      ).toBe(1);
      expect(
        await prisma.outboxMessage.count({
          where: {
            aggregateId: fixture.occurrenceId,
            eventType: "vybe.time_slot_hold.released.v1"
          }
        })
      ).toBe(1);
    });

    it("allows only the hold owner to release capacity", async () => {
      const fixture = await createCapacityFixture(2);
      const other = await prisma.user.create({
        data: {
          email: `vybe-time-slot-other-${crypto.randomUUID()}@events.test`
        }
      });
      const hold = await createTimeSlotCapacityHold({
        ...fixture,
        quantity: 1,
        idempotencyKey: `owner-release-${crypto.randomUUID()}`
      });
      await expect(
        releaseTimeSlotCapacityHold({ holdId: hold.id, userId: other.id })
      ).rejects.toMatchObject({ code: "VYBE_TIME_SLOT_HOLD_FORBIDDEN" });
      const released = await releaseTimeSlotCapacityHold({
        holdId: hold.id,
        userId: fixture.userId
      });
      expect(released.status).toBe("RELEASED");
      expect(
        (await getTimeSlotCapacityAvailability(fixture.occurrenceId))
          .availableQuantity
      ).toBe(2);
    });

    it("converts capacity holds atomically and is idempotent under concurrent retries", async () => {
      const fixture = await createCapacityFixture(5);
      const hold = await createTimeSlotCapacityHold({
        ...fixture,
        quantity: 2,
        idempotencyKey: `booking-capacity-${crypto.randomUUID()}`
      });
      const reference = `free-capacity-order-${crypto.randomUUID()}`;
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
      const input = {
        sourceType: "CAPACITY_SESSION" as const,
        sourceHoldId: hold.id,
        customerUserId: fixture.userId,
        acceptedTermsSnapshot: { version: "vybe-terms-v1" }
      };
      const results = await Promise.all([
        confirmVybeBookingFromHold(input, verifier),
        confirmVybeBookingFromHold(input, verifier)
      ]);
      expect(results[0].id).toBe(results[1].id);
      expect(results[0]).toMatchObject({
        sourceType: "CAPACITY_SESSION",
        timeSlotHoldId: hold.id,
        quantity: 2,
        status: "CONFIRMED"
      });
      expect(results[0].acceptedTermsSnapshot).toMatchObject({
        cancellationPolicy: {
          policyVersion: "provider-cancellation-v1",
          customerCancellation: {
            allowed: true,
            cutoffAt: "2027-06-15T16:00:00.000Z",
            timezone: "Africa/Lagos"
          },
          acceptedAt: expect.any(String)
        }
      });
      expect(
        await prisma.vybeTimeSlotHold.findUniqueOrThrow({
          where: { id: hold.id }
        })
      ).toMatchObject({ status: "CONVERTED" });
      expect(
        await getTimeSlotCapacityAvailability(fixture.occurrenceId)
      ).toMatchObject({
        capacity: 5,
        heldQuantity: 0,
        committedQuantity: 2,
        availableQuantity: 3
      });
      expect(
        await prisma.vybeBooking.count({ where: { timeSlotHoldId: hold.id } })
      ).toBe(1);
    });

    it("releases a capacity-session commitment when its booking is cancelled", async () => {
      const fixture = await createCapacityFixture(5);
      const hold = await createTimeSlotCapacityHold({
        ...fixture,
        quantity: 2,
        idempotencyKey: `cancel-capacity-${crypto.randomUUID()}`
      });
      const reference = `cancel-capacity-${crypto.randomUUID()}`;
      const booking = await confirmVybeBookingFromHold(
        {
          sourceType: "CAPACITY_SESSION",
          sourceHoldId: hold.id,
          customerUserId: fixture.userId,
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

      const cancelled = await cancelMyVybeBooking({
        bookingId: booking.id,
        customerUserId: fixture.userId,
        idempotencyKey: `cancel-capacity-request-${crypto.randomUUID()}`,
        reason: "Schedule changed"
      });
      expect(cancelled.cancellation.decision).toBe("ACCEPTED");
      expect(cancelled.booking.status).toBe("CANCELLED");
      expect(
        await prisma.vybeTimeSlotCapacity.findUniqueOrThrow({
          where: { occurrenceId: fixture.occurrenceId }
        })
      ).toMatchObject({ committedQuantity: 0 });
      expect(
        await prisma.vybeTimeSlotHold.findUniqueOrThrow({
          where: { id: hold.id }
        })
      ).toMatchObject({ status: "CONVERTED" });
    });

    it("rejects cancellation after the immutable absolute cutoff without releasing capacity", async () => {
      const fixture = await createCapacityFixture(5, {
        cutoffMinutesBeforeService: 525600
      });
      const hold = await createTimeSlotCapacityHold({
        ...fixture,
        quantity: 2,
        idempotencyKey: `cutoff-capacity-${crypto.randomUUID()}`
      });
      const reference = `cutoff-capacity-${crypto.randomUUID()}`;
      const booking = await confirmVybeBookingFromHold(
        {
          sourceType: "CAPACITY_SESSION",
          sourceHoldId: hold.id,
          customerUserId: fixture.userId,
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

      const result = await cancelMyVybeBooking({
        bookingId: booking.id,
        customerUserId: fixture.userId,
        idempotencyKey: `cutoff-cancel-${crypto.randomUUID()}`,
        reason: "Cancellation requested too late"
      });
      expect(result.cancellation.decision).toBe("REJECTED");
      expect(result.cancellation.decisionCode).toBe(
        "VYBE_BOOKING_CANCELLATION_CUTOFF_PASSED"
      );
      expect(result.booking.status).toBe("CONFIRMED");
      expect(
        await prisma.vybeTimeSlotCapacity.findUniqueOrThrow({
          where: { occurrenceId: fixture.occurrenceId }
        })
      ).toMatchObject({ committedQuantity: 2 });
      expect(
        await prisma.vybeBookingCancellation.count({
          where: {
            bookingId: booking.id,
            decision: "REJECTED",
            decisionCode: "VYBE_BOOKING_CANCELLATION_CUTOFF_PASSED"
          }
        })
      ).toBe(1);
    });

    it("rejects customer cancellation when the accepted policy disallows it", async () => {
      const fixture = await createCapacityFixture(5, {
        allowed: false,
        cutoffMinutesBeforeService: null
      });
      const hold = await createTimeSlotCapacityHold({
        ...fixture,
        quantity: 1,
        idempotencyKey: `disallowed-capacity-${crypto.randomUUID()}`
      });
      const reference = `disallowed-capacity-${crypto.randomUUID()}`;
      const booking = await confirmVybeBookingFromHold(
        {
          sourceType: "CAPACITY_SESSION",
          sourceHoldId: hold.id,
          customerUserId: fixture.userId,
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

      const result = await cancelMyVybeBooking({
        bookingId: booking.id,
        customerUserId: fixture.userId,
        idempotencyKey: `disallowed-cancel-${crypto.randomUUID()}`,
        reason: "Customer asked to cancel"
      });
      expect(result.cancellation.decision).toBe("REJECTED");
      expect(result.cancellation.decisionCode).toBe(
        "VYBE_BOOKING_CANCELLATION_NOT_ALLOWED"
      );
      expect(result.booking.status).toBe("CONFIRMED");
      expect(
        await prisma.vybeTimeSlotCapacity.findUniqueOrThrow({
          where: { occurrenceId: fixture.occurrenceId }
        })
      ).toMatchObject({ committedQuantity: 1 });
    });

    it("does not confirm a capacity hold after expiry wins the race", async () => {
      const fixture = await createCapacityFixture(2);
      const hold = await createTimeSlotCapacityHold({
        ...fixture,
        quantity: 1,
        idempotencyKey: `booking-capacity-expiry-${crypto.randomUUID()}`
      });
      await prisma.vybeTimeSlotHold.update({
        where: { id: hold.id },
        data: { expiresAt: new Date(Date.now() - 1000) }
      });
      const verifier = {
        verify: async () => ({
          kind: "FREE_ORDER_ACCEPTED" as const,
          reference: `free-expired-${crypto.randomUUID()}`,
          verifiedAt: new Date(),
          quote: {
            quoteReference: `quote-expired-${crypto.randomUUID()}`,
            amountMinor: 0,
            currency: "NGN"
          }
        })
      };
      await expect(
        confirmVybeBookingFromHold(
          {
            sourceType: "CAPACITY_SESSION",
            sourceHoldId: hold.id,
            customerUserId: fixture.userId,
            acceptedTermsSnapshot: { version: "vybe-terms-v1" }
          },
          verifier
        )
      ).rejects.toMatchObject({ code: "VYBE_BOOKING_HOLD_EXPIRED" });
      expect(
        await prisma.vybeTimeSlotHold.findUniqueOrThrow({
          where: { id: hold.id }
        })
      ).toMatchObject({ status: "EXPIRED" });
      expect(
        await prisma.vybeTimeSlotCapacity.findUniqueOrThrow({
          where: { occurrenceId: fixture.occurrenceId }
        })
      ).toMatchObject({ committedQuantity: 0 });
    });
  }
);
