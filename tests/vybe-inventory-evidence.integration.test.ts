import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { createVybeInventoryEvidence } from "../src/modules/vybe-inventory/vybe-inventory-evidence.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();
const organizationIds: string[] = [];
const userIds: string[] = [];
const providerProfileIds: string[] = [];
const offeringIds: string[] = [];
const inventoryPoolIds: string[] = [];
const inventoryAllocationIds: string[] = [];
const mediaAssetIds: string[] = [];

async function createOrganizationFixture() {
  const user = await prisma.user.create({
    data: {
      email: `vybe-inventory-evidence-${crypto.randomUUID()}@events.test`
    }
  });
  userIds.push(user.id);
  const organization = await prisma.organization.create({
    data: {
      name: "Vybe Inventory Evidence Test",
      slug: `vybe-inventory-evidence-${crypto.randomUUID()}`,
      createdById: user.id
    }
  });
  organizationIds.push(organization.id);
  await prisma.organizationMembership.create({
    data: {
      organizationId: organization.id,
      userId: user.id,
      role: "OWNER",
      status: "ACTIVE"
    }
  });
  const providerProfile = await prisma.vybeProviderProfile.create({
    data: { organizationId: organization.id }
  });
  providerProfileIds.push(providerProfile.id);
  const offering = await prisma.vybeOffering.create({
    data: {
      providerProfileId: providerProfile.id,
      category: "OTHER_SERVICES",
      createdByUserId: user.id
    }
  });
  offeringIds.push(offering.id);
  const pool = await prisma.vybeInventoryPool.create({
    data: { offeringId: offering.id }
  });
  inventoryPoolIds.push(pool.id);
  const allocation = await prisma.vybeInventoryAllocation.create({
    data: {
      poolId: pool.id,
      actorUserId: user.id,
      quantityDelta: 1,
      reason: "Ownership integration fixture"
    }
  });
  inventoryAllocationIds.push(allocation.id);
  return {
    organizationId: organization.id,
    ownerUserId: user.id,
    resourceId: allocation.id
  };
}

async function createPrivateAsset(input: {
  organizationId: string;
  ownerUserId: string;
  purpose?: string;
}) {
  const now = new Date();
  const asset = await prisma.mediaAsset.create({
    data: {
      organizationId: input.organizationId,
      ownerUserId: input.ownerUserId,
      resourceType: "DOCUMENT",
      purpose: input.purpose ?? "VYBE_INVENTORY_EVIDENCE",
      accessScope: "PRIVATE_EVIDENCE",
      scanStatus: "CLEAN",
      status: "ACTIVE",
      publicId: `events/organizations/${input.organizationId}/vybe/private-evidence/${crypto.randomUUID()}`,
      cloudinaryAssetId: `test-${crypto.randomUUID()}`,
      secureUrl: null,
      format: "pdf",
      bytes: 1024,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      uploadedAt: now
    }
  });
  mediaAssetIds.push(asset.id);
  return asset;
}

describe.skipIf(!enabled)("Vybe inventory evidence ledger", () => {
  beforeAll(async () => {
    await connectDatabase();
  });

  afterEach(async () => {
    if (organizationIds.length > 0) {
      await prisma.vybeInventoryEvidence.deleteMany({
        where: { organizationId: { in: organizationIds } }
      });
      await prisma.mediaAsset.deleteMany({
        where: { id: { in: mediaAssetIds } }
      });
      await prisma.vybeInventoryAllocation.deleteMany({
        where: { id: { in: inventoryAllocationIds } }
      });
      await prisma.vybeInventoryPool.deleteMany({
        where: { id: { in: inventoryPoolIds } }
      });
      await prisma.vybeOffering.deleteMany({
        where: { id: { in: offeringIds } }
      });
      await prisma.vybeProviderProfile.deleteMany({
        where: { id: { in: providerProfileIds } }
      });
      await prisma.organizationMembership.deleteMany({
        where: { organizationId: { in: organizationIds } }
      });
      await prisma.organization.deleteMany({
        where: { id: { in: organizationIds } }
      });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      organizationIds.length = 0;
      userIds.length = 0;
      mediaAssetIds.length = 0;
      inventoryAllocationIds.length = 0;
      inventoryPoolIds.length = 0;
      offeringIds.length = 0;
      providerProfileIds.length = 0;
    }
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it("attaches one verified private asset to one inventory evidence record", async () => {
    const { organizationId, ownerUserId, resourceId } =
      await createOrganizationFixture();
    const asset = await createPrivateAsset({ organizationId, ownerUserId });

    const evidence = await prisma.$transaction((tx) =>
      createVybeInventoryEvidence(tx, {
        organizationId,
        actorUserId: ownerUserId,
        resourceType: "INVENTORY_ALLOCATION",
        resourceId,
        evidencePurpose: "INVENTORY_ALLOCATION",
        mediaAssetId: asset.id
      })
    );

    expect(evidence).toMatchObject({
      organizationId,
      resourceId,
      mediaAssetId: asset.id,
      status: "ACTIVE",
      legacyReference: null
    });
  });

  it("rejects a provider-application asset for inventory evidence", async () => {
    const { organizationId, ownerUserId, resourceId } =
      await createOrganizationFixture();
    const asset = await createPrivateAsset({
      organizationId,
      ownerUserId,
      purpose: "VYBE_PROVIDER_EVIDENCE"
    });

    await expect(
      prisma.$transaction((tx) =>
        createVybeInventoryEvidence(tx, {
          organizationId,
          actorUserId: ownerUserId,
          resourceType: "INVENTORY_ALLOCATION",
          resourceId,
          evidencePurpose: "INVENTORY_ALLOCATION",
          mediaAssetId: asset.id
        })
      )
    ).rejects.toMatchObject({
      code: "VYBE_INVENTORY_EVIDENCE_ASSET_INVALID"
    });
  });

  it("rejects assets uploaded by a user without active owner/admin membership", async () => {
    const { organizationId, resourceId } = await createOrganizationFixture();
    const outsider = await prisma.user.create({
      data: {
        email: `vybe-inventory-outsider-${crypto.randomUUID()}@events.test`
      }
    });
    userIds.push(outsider.id);
    const asset = await createPrivateAsset({
      organizationId,
      ownerUserId: outsider.id
    });

    await expect(
      prisma.$transaction((tx) =>
        createVybeInventoryEvidence(tx, {
          organizationId,
          actorUserId: outsider.id,
          resourceType: "INVENTORY_ALLOCATION",
          resourceId,
          evidencePurpose: "INVENTORY_ALLOCATION",
          mediaAssetId: asset.id
        })
      )
    ).rejects.toMatchObject({
      code: "VYBE_INVENTORY_EVIDENCE_UPLOADER_INVALID"
    });
  });

  it("prevents asset reuse and supersedes prior evidence for the same resource", async () => {
    const { organizationId, ownerUserId, resourceId } =
      await createOrganizationFixture();
    const firstAsset = await createPrivateAsset({
      organizationId,
      ownerUserId
    });
    const secondAsset = await createPrivateAsset({
      organizationId,
      ownerUserId
    });
    const first = await prisma.$transaction((tx) =>
      createVybeInventoryEvidence(tx, {
        organizationId,
        actorUserId: ownerUserId,
        resourceType: "INVENTORY_ALLOCATION",
        resourceId,
        evidencePurpose: "INVENTORY_ALLOCATION",
        mediaAssetId: firstAsset.id
      })
    );

    await expect(
      prisma.$transaction((tx) =>
        createVybeInventoryEvidence(tx, {
          organizationId,
          actorUserId: ownerUserId,
          resourceType: "INVENTORY_ALLOCATION",
          resourceId,
          evidencePurpose: "INVENTORY_ALLOCATION",
          mediaAssetId: firstAsset.id
        })
      )
    ).rejects.toMatchObject({
      code: "VYBE_INVENTORY_EVIDENCE_ASSET_ALREADY_ATTACHED"
    });

    const second = await prisma.$transaction((tx) =>
      createVybeInventoryEvidence(tx, {
        organizationId,
        actorUserId: ownerUserId,
        resourceType: "INVENTORY_ALLOCATION",
        resourceId,
        evidencePurpose: "INVENTORY_ALLOCATION",
        mediaAssetId: secondAsset.id
      })
    );
    const current = await prisma.vybeInventoryEvidence.findMany({
      where: {
        organizationId,
        resourceType: "INVENTORY_ALLOCATION",
        resourceId,
        evidencePurpose: "INVENTORY_ALLOCATION",
        status: "ACTIVE"
      }
    });
    const superseded = await prisma.vybeInventoryEvidence.findUniqueOrThrow({
      where: { id: first.id }
    });

    expect(second.status).toBe("ACTIVE");
    expect(current).toHaveLength(1);
    expect(current[0].id).toBe(second.id);
    expect(superseded.status).toBe("SUPERSEDED");
    expect(superseded.supersededAt).not.toBeNull();
  });

  it("serializes concurrent evidence replacement for one resource", async () => {
    const { organizationId, ownerUserId, resourceId } =
      await createOrganizationFixture();
    const firstAsset = await createPrivateAsset({
      organizationId,
      ownerUserId
    });
    const secondAsset = await createPrivateAsset({
      organizationId,
      ownerUserId
    });

    const created = await Promise.all([
      prisma.$transaction((tx) =>
        createVybeInventoryEvidence(tx, {
          organizationId,
          actorUserId: ownerUserId,
          resourceType: "INVENTORY_ALLOCATION",
          resourceId,
          evidencePurpose: "INVENTORY_ALLOCATION",
          mediaAssetId: firstAsset.id
        })
      ),
      prisma.$transaction((tx) =>
        createVybeInventoryEvidence(tx, {
          organizationId,
          actorUserId: ownerUserId,
          resourceType: "INVENTORY_ALLOCATION",
          resourceId,
          evidencePurpose: "INVENTORY_ALLOCATION",
          mediaAssetId: secondAsset.id
        })
      )
    ]);

    const current = await prisma.vybeInventoryEvidence.findMany({
      where: {
        organizationId,
        resourceType: "INVENTORY_ALLOCATION",
        resourceId,
        evidencePurpose: "INVENTORY_ALLOCATION",
        status: "ACTIVE"
      }
    });
    const superseded = await prisma.vybeInventoryEvidence.findMany({
      where: {
        organizationId,
        resourceType: "INVENTORY_ALLOCATION",
        resourceId,
        evidencePurpose: "INVENTORY_ALLOCATION",
        status: "SUPERSEDED"
      }
    });

    expect(created).toHaveLength(2);
    expect(current).toHaveLength(1);
    expect(superseded).toHaveLength(1);
  });
});
