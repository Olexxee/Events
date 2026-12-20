import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { createVybeInventoryEvidence } from "../src/modules/vybe-inventory/vybe-inventory-evidence.db.js";
import { createPendingVerificationMaterialAsset } from "../src/modules/media/verification-materials.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();
const userIds: string[] = [];
const entityIds: string[] = [];
const profileIds: string[] = [];
const mediaAssetIds: string[] = [];

async function createEntityFixture() {
  const user = await prisma.user.create({
    data: {
      email: `vybe-entity-inventory-${randomUUID()}@events.test`,
      emailVerifiedAt: new Date()
    }
  });
  userIds.push(user.id);
  const entity = await prisma.vybeProviderEntity.create({
    data: {
      ownershipType: "INDIVIDUAL",
      displayName: "Inventory evidence provider " + randomUUID(),
      status: "ACTIVE",
      individualOwnerUserId: user.id
    }
  });
  entityIds.push(entity.id);
  const profile = await prisma.vybeProviderProfile.create({
    data: { providerEntityId: entity.id }
  });
  profileIds.push(profile.id);
  return { userId: user.id, entityId: entity.id, profileId: profile.id };
}

async function createEntityInventoryAsset(input: {
  entityId: string;
  ownerUserId: string;
  purpose?: string;
}) {
  const now = new Date();
  const asset = await prisma.mediaAsset.create({
    data: {
      organizationId: null,
      providerEntityId: input.entityId,
      ownerUserId: input.ownerUserId,
      resourceType: "IMAGE",
      purpose: input.purpose ?? "VYBE_INVENTORY_EVIDENCE",
      accessScope: "PRIVATE_EVIDENCE",
      scanStatus: "CLEAN",
      status: "ACTIVE",
      publicId: `events/provider-entities/${input.entityId}/inventory/${randomUUID()}`,
      cloudinaryAssetId: `test-${randomUUID()}`,
      secureUrl: null,
      format: "png",
      bytes: 1024,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      uploadedAt: now
    }
  });
  mediaAssetIds.push(asset.id);
  return asset;
}

describe.skipIf(!enabled)(
  "Provider Entity inventory evidence ownership",
  () => {
    beforeAll(async () => {
      await connectDatabase();
    });

    afterEach(async () => {
      if (profileIds.length > 0) {
        await prisma.vybeInventoryEvidence.deleteMany({
          where: { providerProfileId: { in: profileIds } }
        });
      }
      if (mediaAssetIds.length > 0) {
        await prisma.mediaAsset.deleteMany({
          where: { id: { in: mediaAssetIds } }
        });
      }
      if (profileIds.length > 0) {
        await prisma.vybeProviderProfile.deleteMany({
          where: { id: { in: profileIds } }
        });
      }
      if (entityIds.length > 0) {
        await prisma.vybeProviderEntity.deleteMany({
          where: { id: { in: entityIds } }
        });
      }
      if (userIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
      profileIds.length = 0;
      mediaAssetIds.length = 0;
      entityIds.length = 0;
      userIds.length = 0;
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    it("creates an inventory upload asset under the Provider Entity owner", async () => {
      const fixture = await createEntityFixture();
      const asset = await createPendingVerificationMaterialAsset({
        id: randomUUID(),
        providerProfileId: fixture.profileId,
        ownerUserId: fixture.userId,
        resourceType: "IMAGE",
        purpose: "VYBE_INVENTORY_EVIDENCE",
        publicId: `events/provider-profiles/${fixture.profileId}/inventory-evidence/${randomUUID()}`,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000)
      });
      mediaAssetIds.push(asset.id);

      expect(asset).toMatchObject({
        organizationId: null,
        providerEntityId: fixture.entityId,
        purpose: "VYBE_INVENTORY_EVIDENCE",
        accessScope: "PRIVATE_EVIDENCE",
        status: "PENDING_UPLOAD",
        scanStatus: "PENDING"
      });
    });

    it("attaches a clean Entity-owned inventory file to a provider-profile evidence record", async () => {
      const fixture = await createEntityFixture();
      const asset = await createEntityInventoryAsset({
        entityId: fixture.entityId,
        ownerUserId: fixture.userId
      });

      const evidence = await prisma.$transaction((tx) =>
        createVybeInventoryEvidence(tx, {
          providerProfileId: fixture.profileId,
          actorUserId: fixture.userId,
          resourceType: "INVENTORY_ALLOCATION",
          resourceId: randomUUID(),
          evidencePurpose: "INVENTORY_ALLOCATION",
          mediaAssetId: asset.id
        })
      );

      expect(evidence).toMatchObject({
        organizationId: null,
        providerProfileId: fixture.profileId,
        mediaAssetId: asset.id,
        status: "ACTIVE"
      });
    });

    it("rejects a file owned by a different Provider Entity", async () => {
      const fixture = await createEntityFixture();
      const other = await createEntityFixture();
      const asset = await createEntityInventoryAsset({
        entityId: other.entityId,
        ownerUserId: other.userId
      });

      await expect(
        prisma.$transaction((tx) =>
          createVybeInventoryEvidence(tx, {
            providerProfileId: fixture.profileId,
            actorUserId: fixture.userId,
            resourceType: "INVENTORY_ALLOCATION",
            resourceId: randomUUID(),
            evidencePurpose: "INVENTORY_ALLOCATION",
            mediaAssetId: asset.id
          })
        )
      ).rejects.toMatchObject({
        code: "VYBE_INVENTORY_EVIDENCE_ASSET_INVALID"
      });
    });

    it("rejects a provider application file for inventory evidence", async () => {
      const fixture = await createEntityFixture();
      const asset = await createEntityInventoryAsset({
        entityId: fixture.entityId,
        ownerUserId: fixture.userId,
        purpose: "VYBE_PROVIDER_EVIDENCE"
      });

      await expect(
        prisma.$transaction((tx) =>
          createVybeInventoryEvidence(tx, {
            providerProfileId: fixture.profileId,
            actorUserId: fixture.userId,
            resourceType: "INVENTORY_ALLOCATION",
            resourceId: randomUUID(),
            evidencePurpose: "INVENTORY_ALLOCATION",
            mediaAssetId: asset.id
          })
        )
      ).rejects.toMatchObject({
        code: "VYBE_INVENTORY_EVIDENCE_ASSET_INVALID"
      });
    });
  }
);
