import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Vybe Provider Entity ownership schema PostgreSQL integration",
  () => {
    beforeAll(async () => {
      await connectDatabase();
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    async function createUser() {
      return prisma.user.create({
        data: {
          email: `provider-entity-${crypto.randomUUID()}@events.test`
        }
      });
    }

    async function createBusiness(representativeUserId: string) {
      const suffix = crypto.randomUUID();
      return prisma.vybeProviderEntity.create({
        data: {
          ownershipType: "BUSINESS",
          displayName: `Business provider ${suffix}`,
          businessLegalName: `Business Legal Name ${suffix}`,
          businessJurisdiction: "NG",
          representativeUserId
        }
      });
    }

    it("allows one User to own an individual provider and represent multiple businesses", async () => {
      const user = await createUser();
      const individual = await prisma.vybeProviderEntity.create({
        data: {
          ownershipType: "INDIVIDUAL",
          displayName: "Individual provider",
          individualOwnerUserId: user.id
        }
      });
      const businessOne = await createBusiness(user.id);
      const businessTwo = await createBusiness(user.id);

      expect(individual.individualOwnerUserId).toBe(user.id);
      expect(businessOne.representativeUserId).toBe(user.id);
      expect(businessTwo.representativeUserId).toBe(user.id);
      expect(businessOne.id).not.toBe(businessTwo.id);
    });

    it("prevents a second non-closed individual Provider Entity for the same User", async () => {
      const user = await createUser();
      await prisma.vybeProviderEntity.create({
        data: {
          ownershipType: "INDIVIDUAL",
          displayName: "First individual provider",
          individualOwnerUserId: user.id
        }
      });

      await expect(
        prisma.vybeProviderEntity.create({
          data: {
            ownershipType: "INDIVIDUAL",
            displayName: "Second individual provider",
            individualOwnerUserId: user.id
          }
        })
      ).rejects.toThrow();
    });

    it("releases the individual ownership slot only after explicit closure", async () => {
      const user = await createUser();
      const first = await prisma.vybeProviderEntity.create({
        data: {
          ownershipType: "INDIVIDUAL",
          displayName: "First individual provider",
          individualOwnerUserId: user.id
        }
      });

      await prisma.vybeProviderEntity.update({
        where: { id: first.id },
        data: {
          status: "CLOSED",
          closedAt: new Date(),
          version: { increment: 1 }
        }
      });

      const second = await prisma.vybeProviderEntity.create({
        data: {
          ownershipType: "INDIVIDUAL",
          displayName: "Replacement individual provider",
          individualOwnerUserId: user.id
        }
      });

      expect(second.individualOwnerUserId).toBe(user.id);
    });

    it("rejects mixed individual and business ownership columns", async () => {
      const user = await createUser();
      await expect(
        prisma.vybeProviderEntity.create({
          data: {
            ownershipType: "INDIVIDUAL",
            displayName: "Invalid mixed owner",
            individualOwnerUserId: user.id,
            representativeUserId: user.id
          }
        })
      ).rejects.toThrow();
    });

    it("rejects business entities without a legal name and jurisdiction", async () => {
      const user = await createUser();
      await expect(
        prisma.vybeProviderEntity.create({
          data: {
            ownershipType: "BUSINESS",
            displayName: "Incomplete business",
            representativeUserId: user.id
          }
        })
      ).rejects.toThrow();
    });

    it("supports legacy Organization-rooted and independent Provider Entity profiles", async () => {
      const user = await createUser();
      const entity = await createBusiness(user.id);
      const organization = await prisma.organization.create({
        data: {
          name: "Legacy provider profile organization",
          slug: `provider-profile-legacy-${crypto.randomUUID()}`,
          createdById: user.id
        }
      });

      const legacyProfile = await prisma.vybeProviderProfile.create({
        data: { organizationId: organization.id }
      });
      const entityProfile = await prisma.vybeProviderProfile.create({
        data: { providerEntityId: entity.id }
      });

      expect(legacyProfile.organizationId).toBe(organization.id);
      expect(legacyProfile.providerEntityId).toBeNull();
      expect(entityProfile.organizationId).toBeNull();
      expect(entityProfile.providerEntityId).toBe(entity.id);
    });

    it("rejects profiles with both owner roots or neither owner root", async () => {
      const user = await createUser();
      const entity = await createBusiness(user.id);
      const organization = await prisma.organization.create({
        data: {
          name: "Invalid profile organization",
          slug: `provider-profile-invalid-${crypto.randomUUID()}`,
          createdById: user.id
        }
      });

      await expect(
        prisma.vybeProviderProfile.create({ data: {} })
      ).rejects.toThrow();
      await expect(
        prisma.vybeProviderProfile.create({
          data: { organizationId: organization.id, providerEntityId: entity.id }
        })
      ).rejects.toThrow();
    });

    it("supports independent Provider Entity applications and rejects invalid owner shapes", async () => {
      const user = await createUser();
      const entity = await createBusiness(user.id);
      const organization = await prisma.organization.create({
        data: {
          name: "Application owner organization",
          slug: `provider-application-owner-${crypto.randomUUID()}`,
          createdById: user.id
        }
      });
      const applicationData = {
        applicantUserId: user.id,
        category: "DINING" as const,
        serviceDescription: "Food and dining services",
        supplyAuthorityStatement:
          "I confirm authority to provide these services",
        supplyAuthorityAttested: true,
        termsVersion: "provider-v1",
        termsAcceptedAt: new Date()
      };

      const legacyApplication = await prisma.vybeProviderApplication.create({
        data: { ...applicationData, organizationId: organization.id }
      });
      const entityApplication = await prisma.vybeProviderApplication.create({
        data: { ...applicationData, providerEntityId: entity.id }
      });

      expect(legacyApplication.organizationId).toBe(organization.id);
      expect(legacyApplication.providerEntityId).toBeNull();
      expect(entityApplication.organizationId).toBeNull();
      expect(entityApplication.providerEntityId).toBe(entity.id);

      await expect(
        prisma.vybeProviderApplication.create({ data: applicationData })
      ).rejects.toThrow();
      await expect(
        prisma.vybeProviderApplication.create({
          data: {
            ...applicationData,
            organizationId: organization.id,
            providerEntityId: entity.id
          }
        })
      ).rejects.toThrow();
    });

    it("supports Provider Entity-owned media assets and rejects invalid owner shapes", async () => {
      const user = await createUser();
      const entity = await createBusiness(user.id);
      const organization = await prisma.organization.create({
        data: {
          name: "Media owner organization",
          slug: `provider-media-owner-${crypto.randomUUID()}`,
          createdById: user.id
        }
      });
      const assetData = {
        ownerUserId: user.id,
        resourceType: "IMAGE" as const,
        purpose: "VYBE_PROVIDER_EVIDENCE",
        accessScope: "PRIVATE_EVIDENCE" as const,
        scanStatus: "CLEAN" as const,
        status: "ACTIVE" as const,
        publicId: `providers/${entity.id}/evidence/${crypto.randomUUID()}`,
        secureUrl: null,
        format: "jpg",
        bytes: 1024,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        uploadedAt: new Date()
      };

      const legacyAsset = await prisma.mediaAsset.create({
        data: {
          ...assetData,
          organizationId: organization.id,
          cloudinaryAssetId: `cloudinary-legacy-${crypto.randomUUID()}`
        }
      });
      const entityAsset = await prisma.mediaAsset.create({
        data: {
          ...assetData,
          providerEntityId: entity.id,
          cloudinaryAssetId: `cloudinary-entity-${crypto.randomUUID()}`,
          publicId: `providers/${entity.id}/evidence/${crypto.randomUUID()}`
        }
      });

      expect(legacyAsset.organizationId).toBe(organization.id);
      expect(legacyAsset.providerEntityId).toBeNull();
      expect(entityAsset.organizationId).toBeNull();
      expect(entityAsset.providerEntityId).toBe(entity.id);

      await expect(
        prisma.mediaAsset.create({
          data: {
            ...assetData,
            cloudinaryAssetId: `cloudinary-invalid-none-${crypto.randomUUID()}`,
            publicId: `providers/invalid/${crypto.randomUUID()}`
          }
        })
      ).rejects.toThrow();
      await expect(
        prisma.mediaAsset.create({
          data: {
            ...assetData,
            organizationId: organization.id,
            providerEntityId: entity.id,
            cloudinaryAssetId: `cloudinary-invalid-both-${crypto.randomUUID()}`,
            publicId: `providers/invalid-both/${crypto.randomUUID()}`
          }
        })
      ).rejects.toThrow();
    });
  }
);
