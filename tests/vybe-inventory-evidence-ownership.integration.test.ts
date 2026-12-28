import { describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { resolveVybeInventoryEvidenceProviderProfile } from "../src/modules/vybe-inventory/vybe-inventory-evidence-ownership.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)("Vybe inventory evidence ownership joins", () => {
  it("resolves all nine resource types from real PostgreSQL relationships", async () => {
    await connectDatabase();
    try {
      await expect(
        prisma.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              email: `vybe-ownership-${crypto.randomUUID()}@events.test`
            }
          });
          const organization = await tx.organization.create({
            data: {
              name: "Vybe Ownership Integration",
              slug: `vybe-ownership-${crypto.randomUUID()}`,
              createdById: user.id
            }
          });
          const profile = await tx.vybeProviderProfile.create({
            data: { organizationId: organization.id }
          });

          const inventoryOffering = await tx.vybeOffering.create({
            data: {
              providerProfileId: profile.id,
              category: "OTHER_SERVICES",
              createdByUserId: user.id
            }
          });
          const pool = await tx.vybeInventoryPool.create({
            data: { offeringId: inventoryOffering.id }
          });
          const allocation = await tx.vybeInventoryAllocation.create({
            data: {
              poolId: pool.id,
              actorUserId: user.id,
              quantityDelta: 2,
              reason: "Ownership join integration"
            }
          });

          const variant = await tx.vybeSellableVariant.create({
            data: {
              offeringId: inventoryOffering.id,
              sku: `SKU-${crypto.randomUUID()}`,
              name: "Ownership test item",
              unitLabel: "item",
              createdByUserId: user.id
            }
          });
          const location = await tx.vybeFulfilmentLocation.create({
            data: {
              providerProfileId: profile.id,
              code: `LOC-${crypto.randomUUID()}`,
              name: "Ownership test location",
              city: "Lagos",
              state: "Lagos",
              country: "Nigeria",
              timezone: "Africa/Lagos",
              createdByUserId: user.id
            }
          });
          const balance = await tx.vybeStockBalance.create({
            data: { variantId: variant.id, locationId: location.id }
          });
          const movement = await tx.vybeStockMovement.create({
            data: {
              balanceId: balance.id,
              variantId: variant.id,
              locationId: location.id,
              actorUserId: user.id,
              movementType: "RECEIPT",
              quantity: 2,
              idempotencyKey: crypto.randomUUID(),
              reason: "Ownership join integration"
            }
          });

          const accommodationOffering = await tx.vybeOffering.create({
            data: {
              providerProfileId: profile.id,
              category: "ACCOMMODATION",
              createdByUserId: user.id
            }
          });
          const property = await tx.vybeAccommodationProperty.create({
            data: {
              providerProfileId: profile.id,
              providerPropertyKey: crypto.randomUUID(),
              name: "Ownership test property",
              city: "Lagos",
              state: "Lagos",
              country: "Nigeria",
              timezone: "Africa/Lagos"
            }
          });
          const capacityEvidenceId = crypto.randomUUID();
          const capacityEvidenceAsset = await tx.mediaAsset.create({
            data: {
              id: capacityEvidenceId,
              organizationId: organization.id,
              ownerUserId: user.id,
              resourceType: "DOCUMENT",
              purpose: "VYBE_INVENTORY_EVIDENCE",
              accessScope: "PRIVATE_EVIDENCE",
              scanStatus: "CLEAN",
              status: "ACTIVE",
              publicId: `vybe-evidence/${capacityEvidenceId}`,
              cloudinaryAssetId: `asset-${capacityEvidenceId}`,
              format: "pdf",
              bytes: 1024,
              expiresAt: new Date(Date.now() + 60 * 60 * 1000),
              uploadedAt: new Date()
            }
          });
          const category = await tx.vybeAccommodationRoomCategory.create({
            data: {
              providerProfileId: profile.id,
              propertyId: property.id,
              providerCategoryKey: crypto.randomUUID(),
              name: "Standard room",
              maxOccupancy: 2,
              physicalUnitCount: 2,
              offeringId: accommodationOffering.id
            }
          });
          await tx.vybeInventoryEvidence.create({
            data: {
              organizationId: organization.id,
              providerProfileId: profile.id,
              resourceType: "ACCOMMODATION_ROOM_CATEGORY",
              resourceId: category.id,
              evidencePurpose: "ACCOMMODATION_ROOM_CAPACITY",
              mediaAssetId: capacityEvidenceAsset.id,
              status: "ACTIVE",
              createdByUserId: user.id
            }
          });
          const stayDate = new Date("2030-01-15T00:00:00.000Z");
          const accommodationAllocation =
            await tx.vybeAccommodationAllocation.create({
              data: {
                roomCategoryId: category.id,
                startDate: stayDate,
                endDate: new Date("2030-01-16T00:00:00.000Z"),
                releaseCutoffAt: new Date("2030-01-14T12:00:00.000Z"),
                releaseCutoffLocal: "2030-01-14T13:00:00+01:00",
                releaseCutoffTimezone: "Africa/Lagos",
                agreementReference: "TEST-AGREEMENT",
                termsVersion: "v1",
                createdByUserId: user.id
              }
            });
          await tx.vybeAccommodationNightLock.create({
            data: { roomCategoryId: category.id, stayDate }
          });
          const allocationNight =
            await tx.vybeAccommodationAllocationNight.create({
              data: {
                allocationId: accommodationAllocation.id,
                roomCategoryId: category.id,
                stayDate,
                allocatedQuantity: 2
              }
            });
          const adjustment =
            await tx.vybeAccommodationAllocationAdjustment.create({
              data: {
                allocationNightId: allocationNight.id,
                actorUserId: user.id,
                quantityDelta: 1,
                reason: "Ownership join integration"
              }
            });

          const timeOffering = await tx.vybeOffering.create({
            data: {
              providerProfileId: profile.id,
              category: "VIP_EXPERIENCES",
              createdByUserId: user.id
            }
          });
          const resourceGroup = await tx.vybeTimeSlotResourceGroup.create({
            data: {
              providerProfileId: profile.id,
              offeringId: timeOffering.id,
              name: `Group-${crypto.randomUUID()}`
            }
          });
          const resource = await tx.vybeTimeSlotResource.create({
            data: {
              providerProfileId: profile.id,
              providerResourceKey: crypto.randomUUID(),
              name: "Ownership test resource"
            }
          });
          const groupMember = await tx.vybeTimeSlotResourceGroupMember.create({
            data: {
              resourceGroupId: resourceGroup.id,
              resourceId: resource.id
            }
          });
          const serviceStartsAt = new Date("2030-01-15T10:00:00.000Z");
          const serviceEndsAt = new Date("2030-01-15T11:00:00.000Z");
          const occurrence = await tx.vybeTimeSlotOccurrence.create({
            data: {
              offeringId: timeOffering.id,
              offeringVersion: 1,
              inventoryMode: "CAPACITY",
              timezone: "Africa/Lagos",
              serviceStartsAt,
              serviceEndsAt,
              blockedStartsAt: serviceStartsAt,
              blockedEndsAt: serviceEndsAt,
              resourceGroupId: resourceGroup.id
            }
          });

          const resourceIds = [
            ["INVENTORY_ALLOCATION", allocation.id],
            ["STOCK_MOVEMENT", movement.id],
            ["ACCOMMODATION_ROOM_CATEGORY", category.id],
            ["ACCOMMODATION_ALLOCATION", accommodationAllocation.id],
            ["ACCOMMODATION_ADJUSTMENT", adjustment.id],
            ["TIME_SLOT_OCCURRENCE", occurrence.id],
            ["TIME_SLOT_RESOURCE_GROUP", resourceGroup.id],
            ["TIME_SLOT_RESOURCE", resource.id],
            ["TIME_SLOT_RESOURCE_GROUP_MEMBER", groupMember.id]
          ] as const;

          for (const [resourceType, resourceId] of resourceIds) {
            await expect(
              resolveVybeInventoryEvidenceProviderProfile(tx, {
                resourceType,
                resourceId
              })
            ).resolves.toBe(profile.id);
          }

          throw new Error("ROLLBACK_VYBE_OWNERSHIP_FIXTURES");
        })
      ).rejects.toThrow("ROLLBACK_VYBE_OWNERSHIP_FIXTURES");
    } finally {
      await disconnectDatabase();
    }
  });
});
