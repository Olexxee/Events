import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  createPendingVerificationMaterialAsset,
  findAuthorizedVerificationMaterial
} from "../src/modules/media/verification-materials.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)("Verification Materials provider ownership", () => {
  beforeAll(async () => {
    await connectDatabase();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  async function createVerifiedUser(prefix: string) {
    return prisma.user.create({
      data: {
        email: prefix + "-" + randomUUID() + "@events.test",
        emailVerifiedAt: new Date()
      }
    });
  }

  it("keeps Organization ownership and permits current admins to access files", async () => {
    const owner = await createVerifiedUser("verification-owner");
    const admin = await createVerifiedUser("verification-admin");
    const outsider = await createVerifiedUser("verification-outsider");
    const organization = await prisma.organization.create({
      data: {
        name: "Verification organization " + randomUUID(),
        slug: "verification-" + randomUUID(),
        createdById: owner.id,
        memberships: {
          create: {
            userId: owner.id,
            role: "OWNER",
            status: "ACTIVE"
          }
        }
      }
    });
    await prisma.organizationMembership.create({
      data: {
        organizationId: organization.id,
        userId: admin.id,
        role: "ADMIN",
        status: "ACTIVE"
      }
    });
    const profile = await prisma.vybeProviderProfile.create({
      data: { organizationId: organization.id }
    });

    const pending = await createPendingVerificationMaterialAsset({
      id: randomUUID(),
      providerProfileId: profile.id,
      ownerUserId: owner.id,
      resourceType: "IMAGE",
      publicId: "verification-materials/" + randomUUID(),
      expiresAt: new Date(Date.now() + 15 * 60 * 1000)
    });
    expect(pending.organizationId).toBe(organization.id);
    expect(pending.providerEntityId).toBeNull();

    const active = await prisma.mediaAsset.update({
      where: { id: pending.id },
      data: {
        status: "ACTIVE",
        scanStatus: "CLEAN",
        cloudinaryAssetId: "cloudinary-" + randomUUID(),
        secureUrl: null,
        format: "png",
        bytes: 16,
        uploadedAt: new Date()
      }
    });

    await expect(
      findAuthorizedVerificationMaterial(active.id, admin.id)
    ).resolves.toMatchObject({
      id: active.id,
      publicId: active.publicId,
      resourceType: "IMAGE",
      format: "png"
    });
    await expect(
      findAuthorizedVerificationMaterial(active.id, outsider.id)
    ).rejects.toMatchObject({ code: "ORGANIZATION_AUTHORITY_REQUIRED" });
  });

  it("binds Provider Entity materials to the Entity and rejects unrelated users", async () => {
    const representative = await createVerifiedUser(
      "verification-representative"
    );
    const unrelated = await createVerifiedUser("verification-unrelated");
    const entity = await prisma.vybeProviderEntity.create({
      data: {
        ownershipType: "BUSINESS",
        displayName: "Verification provider " + randomUUID(),
        status: "ACTIVE",
        businessLegalName: "Verification business " + randomUUID(),
        businessJurisdiction: "Nigeria",
        businessRegistrationIdentifier: "RC-" + randomUUID(),
        representativeUserId: representative.id
      }
    });
    const profile = await prisma.vybeProviderProfile.create({
      data: { providerEntityId: entity.id }
    });

    const pending = await createPendingVerificationMaterialAsset({
      id: randomUUID(),
      providerProfileId: profile.id,
      ownerUserId: representative.id,
      resourceType: "DOCUMENT",
      publicId: "verification-materials/" + randomUUID(),
      expiresAt: new Date(Date.now() + 15 * 60 * 1000)
    });
    expect(pending.organizationId).toBeNull();
    expect(pending.providerEntityId).toBe(entity.id);

    await expect(
      createPendingVerificationMaterialAsset({
        id: randomUUID(),
        providerProfileId: profile.id,
        ownerUserId: unrelated.id,
        resourceType: "DOCUMENT",
        publicId: "verification-materials/" + randomUUID(),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000)
      })
    ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });
  });
});
