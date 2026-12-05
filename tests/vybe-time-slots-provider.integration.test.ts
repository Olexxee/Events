import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  addTimeSlotResourceGroupMember,
  createTimeSlotOccurrence,
  createTimeSlotResource,
  createTimeSlotResourceGroup,
  listProviderTimeSlotOccurrences,
  listProviderTimeSlotResourceGroups,
  listProviderTimeSlotResources,
  listProviderTimeSlotResourceGroupMembers,
  updateProviderTimeSlotOccurrence,
  createTimeSlotCapacityHold
} from "../src/modules/vybe-time-slots/vybe-time-slots.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

async function createPrivateEvidenceAsset(
  organizationId: string,
  ownerUserId: string,
  purpose = "VYBE_INVENTORY_EVIDENCE"
) {
  const now = new Date();
  const asset = await prisma.mediaAsset.create({
    data: {
      organizationId,
      ownerUserId,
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

describe.skipIf(!enabled)(
  "Vybe time-slot provider setup PostgreSQL integration",
  () => {
    beforeAll(async () => {
      await connectDatabase();
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    async function createProviderFixture(label: string) {
      const user = await prisma.user.create({
        data: {
          email: `vybe-time-slots-${label}-${crypto.randomUUID()}@events.test`
        }
      });
      const organization = await prisma.organization.create({
        data: {
          name: `Vybe Time Slot Provider ${label}`,
          slug: `vybe-time-slots-${label}-${crypto.randomUUID()}`,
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
          category: "DRINKS",
          serviceDescription: "Approved time-slot provider integration fixture",
          supplyAuthorityStatement:
            "The provider controls the physical resources and service supply.",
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
          approvedByUserId: user.id
        }
      });
      await prisma.vybeCategoryActivation.upsert({
        where: { category: "DRINKS" },
        create: {
          category: "DRINKS",
          isActive: true,
          checklist: [],
          reason: "Time-slot provider integration fixture"
        },
        update: {
          isActive: true,
          checklist: [],
          reason: "Time-slot provider integration fixture"
        }
      });
      const offering = await prisma.vybeOffering.create({
        data: {
          providerProfileId: profile.id,
          category: "DRINKS",
          status: "PUBLISHED",
          currentPublishedVersion: 1,
          createdByUserId: user.id,
          versions: {
            create: {
              version: 1,
              status: "PUBLISHED",
              content: {
                title: "Private drinks service",
                location: { city: "Lagos", state: "Lagos", country: "Nigeria" },
                attributes: { category: "DRINKS" }
              },
              createdByUserId: user.id,
              publishedAt: new Date()
            }
          }
        }
      });
      return {
        userId: user.id,
        organizationId: organization.id,
        profileId: profile.id,
        offeringId: offering.id
      };
    }

    it("rejects non-inventory evidence and rolls back the occurrence", async () => {
      const provider = await createProviderFixture("invalid-evidence");
      const mediaAssetId = await createPrivateEvidenceAsset(
        provider.organizationId,
        provider.userId,
        "VYBE_PROVIDER_EVIDENCE"
      );
      const before = await prisma.vybeTimeSlotOccurrence.count({
        where: { offeringId: provider.offeringId }
      });

      await expect(
        createTimeSlotOccurrence({
          offeringId: provider.offeringId,
          actorUserId: provider.userId,
          inventoryMode: "CAPACITY",
          timezone: "Africa/Lagos",
          serviceStartsAt: "2027-01-15T18:00:00+01:00",
          serviceEndsAt: "2027-01-15T19:00:00+01:00",
          preBufferSeconds: 0,
          postBufferSeconds: 0,
          capacity: 4,
          mediaAssetId
        })
      ).rejects.toMatchObject({
        code: "VYBE_INVENTORY_EVIDENCE_ASSET_INVALID"
      });

      expect(
        await prisma.vybeTimeSlotOccurrence.count({
          where: { offeringId: provider.offeringId }
        })
      ).toBe(before);
    });

    it("creates capacity occurrences with immutable offering and interval snapshots", async () => {
      const provider = await createProviderFixture("capacity");
      const occurrence = await createTimeSlotOccurrence({
        offeringId: provider.offeringId,
        actorUserId: provider.userId,
        inventoryMode: "CAPACITY",
        timezone: "Africa/Lagos",
        serviceStartsAt: "2027-01-15T18:00:00+01:00",
        serviceEndsAt: "2027-01-15T19:00:00+01:00",
        preBufferSeconds: 900,
        postBufferSeconds: 600,
        capacity: 24,
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });

      expect(occurrence).toMatchObject({
        offeringId: provider.offeringId,
        offeringVersion: 1,
        inventoryMode: "CAPACITY",
        timezone: "Africa/Lagos",
        preBufferSeconds: 900,
        postBufferSeconds: 600,
        capacity: { capacity: 24, committedQuantity: 0 },
        resourceGroupId: null
      });
      expect(occurrence.blockedStartsAt.toISOString()).toBe(
        "2027-01-15T16:45:00.000Z"
      );
      expect(occurrence.blockedEndsAt.toISOString()).toBe(
        "2027-01-15T18:10:00.000Z"
      );
      const evidence = await prisma.vybeInventoryEvidence.findFirst({
        where: {
          resourceType: "TIME_SLOT_OCCURRENCE",
          resourceId: occurrence.id,
          evidencePurpose: "TIME_SLOT_SUPPLY",
          status: "ACTIVE",
          mediaAssetId: { not: null }
        }
      });
      expect(evidence).not.toBeNull();
      expect(
        await prisma.auditLog.findFirst({
          where: {
            resourceId: occurrence.id,
            action: "vybe.time_slot_occurrence.created",
            metadata: { path: ["inventoryEvidenceId"], equals: evidence?.id }
          }
        })
      ).not.toBeNull();
    });

    it("creates exclusive occurrences only against a same-offering group with provider resources", async () => {
      const provider = await createProviderFixture("exclusive");
      const group = await createTimeSlotResourceGroup({
        offeringId: provider.offeringId,
        actorUserId: provider.userId,
        name: "Main lounge",
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });
      const resource = await createTimeSlotResource({
        offeringId: provider.offeringId,
        actorUserId: provider.userId,
        providerResourceKey: `lounge-${crypto.randomUUID()}`,
        name: "Lounge A",
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });
      const member = await addTimeSlotResourceGroupMember({
        groupId: group.id,
        resourceId: resource.id,
        actorUserId: provider.userId,
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });
      const occurrence = await createTimeSlotOccurrence({
        offeringId: provider.offeringId,
        actorUserId: provider.userId,
        inventoryMode: "EXCLUSIVE",
        timezone: "Africa/Lagos",
        serviceStartsAt: "2027-02-01T20:00:00+01:00",
        serviceEndsAt: "2027-02-01T22:00:00+01:00",
        preBufferSeconds: 300,
        postBufferSeconds: 900,
        resourceGroupId: group.id,
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });

      expect(member.resourceId).toBe(resource.id);
      expect(occurrence).toMatchObject({
        inventoryMode: "EXCLUSIVE",
        resourceGroupId: group.id,
        capacity: null
      });
    });

    it("rejects timestamps whose explicit offset conflicts with the IANA timezone", async () => {
      const provider = await createProviderFixture("timezone");
      await expect(
        createTimeSlotOccurrence({
          offeringId: provider.offeringId,
          actorUserId: provider.userId,
          inventoryMode: "CAPACITY",
          timezone: "Africa/Lagos",
          serviceStartsAt: "2027-01-15T18:00:00Z",
          serviceEndsAt: "2027-01-15T19:00:00Z",
          preBufferSeconds: 0,
          postBufferSeconds: 0,
          capacity: 4,
          mediaAssetId: await createPrivateEvidenceAsset(
            provider.organizationId,
            provider.userId
          )
        })
      ).rejects.toMatchObject({
        code: "VYBE_TIME_SLOT_TIMEZONE_OFFSET_MISMATCH"
      });
    });

    it("rejects resources owned by another provider", async () => {
      const first = await createProviderFixture("owner-a");
      const second = await createProviderFixture("owner-b");
      const group = await createTimeSlotResourceGroup({
        offeringId: first.offeringId,
        actorUserId: first.userId,
        name: "Provider A group",
        mediaAssetId: await createPrivateEvidenceAsset(
          first.organizationId,
          first.userId
        )
      });
      const resource = await createTimeSlotResource({
        offeringId: second.offeringId,
        actorUserId: second.userId,
        providerResourceKey: `provider-b-resource-${crypto.randomUUID()}`,
        name: "Provider B asset",
        mediaAssetId: await createPrivateEvidenceAsset(
          second.organizationId,
          second.userId
        )
      });

      await expect(
        addTimeSlotResourceGroupMember({
          groupId: group.id,
          resourceId: resource.id,
          actorUserId: first.userId,
          mediaAssetId: await createPrivateEvidenceAsset(
            first.organizationId,
            first.userId
          )
        })
      ).rejects.toMatchObject({
        code: "VYBE_TIME_SLOT_RESOURCE_SCOPE_INVALID"
      });
    });

    it("prevents one physical resource from being allocated to overlapping groups", async () => {
      const provider = await createProviderFixture("overlap");
      const firstGroup = await createTimeSlotResourceGroup({
        offeringId: provider.offeringId,
        actorUserId: provider.userId,
        name: "Group one",
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });
      const secondGroup = await createTimeSlotResourceGroup({
        offeringId: provider.offeringId,
        actorUserId: provider.userId,
        name: "Group two",
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });
      const resource = await createTimeSlotResource({
        offeringId: provider.offeringId,
        actorUserId: provider.userId,
        providerResourceKey: `shared-resource-${crypto.randomUUID()}`,
        name: "Shared physical table",
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });
      await addTimeSlotResourceGroupMember({
        groupId: firstGroup.id,
        resourceId: resource.id,
        actorUserId: provider.userId,
        validFrom: "2027-03-01T00:00:00Z",
        validUntil: "2027-03-02T00:00:00Z",
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });

      await expect(
        addTimeSlotResourceGroupMember({
          groupId: secondGroup.id,
          resourceId: resource.id,
          actorUserId: provider.userId,
          validFrom: "2027-03-01T12:00:00Z",
          validUntil: "2027-03-03T00:00:00Z",
          mediaAssetId: await createPrivateEvidenceAsset(
            provider.organizationId,
            provider.userId
          )
        })
      ).rejects.toMatchObject({
        code: "VYBE_TIME_SLOT_RESOURCE_MEMBERSHIP_OVERLAP"
      });
    });

    it("returns provider-scoped time-slot collections with private evidence projected to safe metadata", async () => {
      const provider = await createProviderFixture("provider-reads");
      const group = await createTimeSlotResourceGroup({
        offeringId: provider.offeringId,
        actorUserId: provider.userId,
        name: "Read group",
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });
      const resource = await createTimeSlotResource({
        offeringId: provider.offeringId,
        actorUserId: provider.userId,
        providerResourceKey: `read-${crypto.randomUUID()}`,
        name: "Read resource",
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });
      const member = await addTimeSlotResourceGroupMember({
        groupId: group.id,
        resourceId: resource.id,
        actorUserId: provider.userId,
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });
      const occurrence = await createTimeSlotOccurrence({
        offeringId: provider.offeringId,
        actorUserId: provider.userId,
        inventoryMode: "CAPACITY",
        timezone: "Africa/Lagos",
        serviceStartsAt: "2027-04-15T18:00:00+01:00",
        serviceEndsAt: "2027-04-15T19:00:00+01:00",
        preBufferSeconds: 0,
        postBufferSeconds: 0,
        capacity: 8,
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });
      const query = {
        organizationId: provider.organizationId,
        actorUserId: provider.userId,
        limit: 10
      };
      const [occurrences, groups, resources, members] = await Promise.all([
        listProviderTimeSlotOccurrences(query),
        listProviderTimeSlotResourceGroups(query),
        listProviderTimeSlotResources(query),
        listProviderTimeSlotResourceGroupMembers({
          ...query,
          groupId: group.id
        })
      ]);
      expect(occurrences.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: occurrence.id,
            heldQuantity: 0,
            availableQuantity: 8,
            evidence: expect.objectContaining({
              purpose: "TIME_SLOT_SUPPLY",
              status: "ACTIVE"
            })
          })
        ])
      );
      expect(groups.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: group.id,
            evidence: expect.objectContaining({ purpose: "TIME_SLOT_SUPPLY" })
          })
        ])
      );
      expect(resources.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: resource.id,
            evidence: expect.objectContaining({ purpose: "TIME_SLOT_SUPPLY" })
          })
        ])
      );
      expect(members.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: member.id,
            evidence: expect.objectContaining({ purpose: "TIME_SLOT_SUPPLY" })
          })
        ])
      );
      const payload = JSON.stringify({
        occurrences,
        groups,
        resources,
        members
      });
      for (const forbidden of [
        "cloudinaryAssetId",
        "secureUrl",
        "mediaAssetId",
        "publicId"
      ]) {
        expect(payload).not.toContain(forbidden);
      }
    });

    it("updates an occurrence with expected-version protection and an audit trail", async () => {
      const provider = await createProviderFixture("lifecycle-update");
      const occurrence = await createTimeSlotOccurrence({
        offeringId: provider.offeringId,
        actorUserId: provider.userId,
        inventoryMode: "CAPACITY",
        timezone: "Africa/Lagos",
        serviceStartsAt: "2027-05-15T18:00:00+01:00",
        serviceEndsAt: "2027-05-15T19:00:00+01:00",
        preBufferSeconds: 0,
        postBufferSeconds: 0,
        capacity: 8,
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });
      const updated = await updateProviderTimeSlotOccurrence({
        occurrenceId: occurrence.id,
        organizationId: provider.organizationId,
        actorUserId: provider.userId,
        expectedVersion: 1,
        reason: "Pause while provider updates the schedule",
        status: "PAUSED"
      });
      expect(updated).toMatchObject({ status: "PAUSED", version: 2 });
      await expect(
        updateProviderTimeSlotOccurrence({
          occurrenceId: occurrence.id,
          organizationId: provider.organizationId,
          actorUserId: provider.userId,
          expectedVersion: 1,
          reason: "Stale provider update",
          status: "ACTIVE"
        })
      ).rejects.toMatchObject({ code: "VYBE_TIME_SLOT_VERSION_CONFLICT" });
      const auditEntry = await prisma.auditLog.findFirst({
        where: {
          resourceId: occurrence.id,
          action: "vybe.time_slot_occurrence.updated",
          metadata: { path: ["afterVersion"], equals: 2 }
        }
      });
      expect(auditEntry).not.toBeNull();
    });

    it("rejects lifecycle changes while active customer holds exist", async () => {
      const provider = await createProviderFixture("lifecycle-held");
      const customer = await prisma.user.create({
        data: {
          email: `vybe-time-slots-customer-${crypto.randomUUID()}@events.test`
        }
      });
      const occurrence = await createTimeSlotOccurrence({
        offeringId: provider.offeringId,
        actorUserId: provider.userId,
        inventoryMode: "CAPACITY",
        timezone: "Africa/Lagos",
        serviceStartsAt: "2027-06-15T18:00:00+01:00",
        serviceEndsAt: "2027-06-15T19:00:00+01:00",
        preBufferSeconds: 0,
        postBufferSeconds: 0,
        capacity: 8,
        mediaAssetId: await createPrivateEvidenceAsset(
          provider.organizationId,
          provider.userId
        )
      });
      await createTimeSlotCapacityHold({
        occurrenceId: occurrence.id,
        userId: customer.id,
        quantity: 1,
        idempotencyKey: `hold-${crypto.randomUUID()}-key`
      });
      await expect(
        updateProviderTimeSlotOccurrence({
          occurrenceId: occurrence.id,
          organizationId: provider.organizationId,
          actorUserId: provider.userId,
          expectedVersion: 1,
          reason: "Attempt to pause with a live customer hold",
          status: "PAUSED"
        })
      ).rejects.toMatchObject({ code: "VYBE_TIME_SLOT_ACTIVE_HOLDS" });
      const unchanged = await prisma.vybeTimeSlotOccurrence.findUniqueOrThrow({
        where: { id: occurrence.id }
      });
      expect(unchanged.version).toBe(1);
    });

    it("rejects cross-organization resource-group lookups and cursors", async () => {
      const first = await createProviderFixture("read-scope-a");
      const second = await createProviderFixture("read-scope-b");
      const foreignGroup = await createTimeSlotResourceGroup({
        offeringId: second.offeringId,
        actorUserId: second.userId,
        name: "Foreign group",
        mediaAssetId: await createPrivateEvidenceAsset(
          second.organizationId,
          second.userId
        )
      });
      await expect(
        listProviderTimeSlotResourceGroupMembers({
          organizationId: first.organizationId,
          actorUserId: first.userId,
          groupId: foreignGroup.id,
          limit: 10
        })
      ).rejects.toMatchObject({
        code: "VYBE_TIME_SLOT_RESOURCE_GROUP_NOT_FOUND"
      });
      await expect(
        listProviderTimeSlotResourceGroups({
          organizationId: first.organizationId,
          actorUserId: first.userId,
          cursor: foreignGroup.id,
          limit: 10
        })
      ).rejects.toMatchObject({ code: "INVALID_CURSOR" });
    });
  }
);
