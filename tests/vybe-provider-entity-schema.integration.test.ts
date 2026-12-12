import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient,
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
          email:
            "provider-entity-" + crypto.randomUUID() + "@events.test",
        },
      });
    }

    async function createBusiness(representativeUserId: string) {
      const suffix = crypto.randomUUID();
      return prisma.vybeProviderEntity.create({
        data: {
          ownershipType: "BUSINESS",
          displayName: "Business provider " + suffix,
          businessLegalName: "Business Legal Name " + suffix,
          businessJurisdiction: "NG",
          representativeUserId
        },
      });
    }

    it(
      "allows one User to own an individual provider and represent multiple businesses",
      async () => {
        const user = await createUser();
        const individual = await prisma.vybeProviderEntity.create({
          data: {
            ownershipType: "INDIVIDUAL",
            displayName: "Individual provider",
            individualOwnerUserId: user.id,
          },
        });
        const businessOne = await createBusiness(user.id);
        const businessTwo = await createBusiness(user.id);

        expect(individual.individualOwnerUserId).toBe(user.id);
        expect(businessOne.representativeUserId).toBe(user.id);
        expect(businessTwo.representativeUserId).toBe(user.id);
        expect(businessOne.id).not.toBe(businessTwo.id);
      },
    );

    it(
      "prevents a second non-closed individual Provider Entity for the same User",
      async () => {
        const user = await createUser();
        await prisma.vybeProviderEntity.create({
          data: {
            ownershipType: "INDIVIDUAL",
            displayName: "First individual provider",
            individualOwnerUserId: user.id,
          },
        });

        await expect(
          prisma.vybeProviderEntity.create({
            data: {
              ownershipType: "INDIVIDUAL",
              displayName: "Second individual provider",
              individualOwnerUserId: user.id,
            }
          })
        ).rejects.toThrow();
      },
    );

    it(
      "releases the individual ownership slot only after explicit closure",
      async () => {
        const user = await createUser();
        const first = await prisma.vybeProviderEntity.create({
          data: {
            ownershipType: "INDIVIDUAL",
            displayName: "First individual provider",
            individualOwnerUserId: user.id,
          },
        });

        await prisma.vybeProviderEntity.update({
          where: { id: first.id },
          data: {
            status: "CLOSED",
            closedAt: new Date(),
            version: { increment: 1 }
          },
        });

        const second = await prisma.vybeProviderEntity.create({
          data: {
            ownershipType: "INDIVIDUAL",
            displayName: "Replacement individual provider",
            individualOwnerUserId: user.id,
          },
        });

        expect(second.individualOwnerUserId).toBe(user.id);
      },
    );

    it(
      "rejects mixed individual and business ownership columns",
      async () => {
        const user = await createUser();
        await expect(
          prisma.vybeProviderEntity.create({
            data: {
              ownershipType: "INDIVIDUAL",
              displayName: "Invalid mixed owner",
              individualOwnerUserId: user.id,
              representativeUserId: user.id,
            }
          })
        ).rejects.toThrow();
      },
    );

    it(
      "rejects business entities without a legal name and jurisdiction",
      async () => {
        const user = await createUser();
        await expect(
          prisma.vybeProviderEntity.create({
            data: {
              ownershipType: "BUSINESS",
              displayName: "Incomplete business",
              representativeUserId: user.id,
            }
          })
        ).rejects.toThrow();
      },
    );

    it(
      "enforces one-to-one Provider Entity to operational profile linkage",
      async () => {
        const user = await createUser();
        const entity = await createBusiness(user.id);
        const firstOrganization = await prisma.organization.create({
          data: {
            name: "Provider profile organization one",
            slug: "provider-profile-one-" + crypto.randomUUID(),
            createdById: user.id,
          },
        });
        const secondOrganization = await prisma.organization.create({
          data: {
            name: "Provider profile organization two",
            slug: "provider-profile-two-" + crypto.randomUUID(),
            createdById: user.id,
          },
        });

        await prisma.vybeProviderProfile.create({
          data: {
            organizationId: firstOrganization.id,
            providerEntityId: entity.id,
          },
        });

        await expect(
          prisma.vybeProviderProfile.create({
            data: {
              organizationId: secondOrganization.id,
              providerEntityId: entity.id,
            }
          })
        ).rejects.toThrow();
      },
    );
  },
);
