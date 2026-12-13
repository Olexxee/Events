import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { assertProviderEntityAuthority } from "../src/modules/vybe-provider/vybe-provider-entity.authorization.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();
const operationalStatuses = ["DRAFT", "SUBMITTED", "ACTIVE"] as const;

describe.skipIf(!enabled)(
  "Vybe Provider Entity authorization PostgreSQL integration",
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
          email: `provider-authorization-${crypto.randomUUID()}@events.test`
        }
      });
    }

    async function createIndividual(userId: string) {
      return prisma.vybeProviderEntity.create({
        data: {
          ownershipType: "INDIVIDUAL",
          displayName: `Individual provider ${crypto.randomUUID()}`,
          individualOwnerUserId: userId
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

    it("authorizes the accountable individual owner only", async () => {
      const owner = await createUser();
      const unrelatedUser = await createUser();
      const entity = await createIndividual(owner.id);

      const authorized = await prisma.$transaction((tx) =>
        assertProviderEntityAuthority(tx, {
          providerEntityId: entity.id,
          principal: { subjectId: owner.id, subjectType: "user" },
          allowedStatuses: operationalStatuses
        })
      );

      expect(authorized.id).toBe(entity.id);
      await expect(
        prisma.$transaction((tx) =>
          assertProviderEntityAuthority(tx, {
            providerEntityId: entity.id,
            principal: { subjectId: unrelatedUser.id, subjectType: "user" },
            allowedStatuses: operationalStatuses
          })
        )
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });
    });

    it("authorizes the business representative and rejects unrelated users", async () => {
      const representative = await createUser();
      const unrelatedUser = await createUser();
      const entity = await createBusiness(representative.id);

      const authorized = await prisma.$transaction((tx) =>
        assertProviderEntityAuthority(tx, {
          providerEntityId: entity.id,
          principal: { subjectId: representative.id, subjectType: "user" },
          allowedStatuses: operationalStatuses
        })
      );

      expect(authorized.id).toBe(entity.id);
      await expect(
        prisma.$transaction((tx) =>
          assertProviderEntityAuthority(tx, {
            providerEntityId: entity.id,
            principal: { subjectId: unrelatedUser.id, subjectType: "user" },
            allowedStatuses: operationalStatuses
          })
        )
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });
    });

    it("does not grant Provider authority through Organizer membership", async () => {
      const organizer = await createUser();
      const entityOwner = await createUser();
      const organization = await prisma.organization.create({
        data: {
          name: "Independent organizer authorization test",
          slug: `provider-auth-organizer-${crypto.randomUUID()}`,
          createdById: organizer.id,
          memberships: {
            create: {
              principal: { subjectId: organizer.id, subjectType: "user" },
              role: "OWNER",
              status: "ACTIVE"
            }
          }
        }
      });
      const entity = await createBusiness(entityOwner.id);

      expect(organization.id).not.toBe(entity.id);
      await expect(
        prisma.$transaction((tx) =>
          assertProviderEntityAuthority(tx, {
            providerEntityId: entity.id,
            principal: { subjectId: organizer.id, subjectType: "user" },
            allowedStatuses: operationalStatuses
          })
        )
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });
    });

    it("keeps Organizer and Provider authority independent for the same User", async () => {
      const user = await createUser();
      const organization = await prisma.organization.create({
        data: {
          name: "Dual role authorization test",
          slug: `provider-auth-dual-role-${crypto.randomUUID()}`,
          createdById: user.id,
          memberships: {
            create: {
              principal: { subjectId: user.id, subjectType: "user" },
              role: "OWNER",
              status: "ACTIVE"
            }
          }
        }
      });
      const entity = await createIndividual(user.id);

      const authorized = await prisma.$transaction((tx) =>
        assertProviderEntityAuthority(tx, {
          providerEntityId: entity.id,
          principal: { subjectId: user.id, subjectType: "user" },
          allowedStatuses: operationalStatuses
        })
      );

      expect(authorized.individualOwnerUserId).toBe(user.id);
      expect(organization.createdById).toBe(user.id);
    });

    it("rejects suspended and closed entities even when the caller is the owner", async () => {
      const owner = await createUser();
      const suspended = await createIndividual(owner.id);
      const closed = await createBusiness(owner.id);

      await prisma.vybeProviderEntity.update({
        where: { id: suspended.id },
        data: { status: "SUSPENDED" }
      });
      await prisma.vybeProviderEntity.update({
        where: { id: closed.id },
        data: { status: "CLOSED", closedAt: new Date() }
      });

      for (const entity of [suspended, closed]) {
        await expect(
          prisma.$transaction((tx) =>
            assertProviderEntityAuthority(tx, {
              providerEntityId: entity.id,
              principal: { subjectId: owner.id, subjectType: "user" },
              allowedStatuses: operationalStatuses
            })
          )
        ).rejects.toMatchObject({
          code: "PROVIDER_ENTITY_STATUS_RESTRICTED"
        });
      }
    });

    it("rejects service principals even when their subject ID matches an owner", async () => {
      const owner = await createUser();
      const entity = await createIndividual(owner.id);

      await expect(
        prisma.$transaction((tx) =>
          assertProviderEntityAuthority(tx, {
            providerEntityId: entity.id,
            principal: { subjectId: owner.id, subjectType: "service" },
            allowedStatuses: operationalStatuses
          })
        )
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });
    });

    it("does not reveal whether an entity exists to an unrelated caller", async () => {
      const owner = await createUser();
      const unrelatedUser = await createUser();
      const entity = await createIndividual(owner.id);

      async function attempt(providerEntityId: string) {
        try {
          await prisma.$transaction((tx) =>
            assertProviderEntityAuthority(tx, {
              providerEntityId,
              principal: { subjectId: unrelatedUser.id, subjectType: "user" },
              allowedStatuses: operationalStatuses
            })
          );
          return null;
        } catch (error) {
          return error;
        }
      }

      const existingEntityError = await attempt(entity.id);
      const missingEntityError = await attempt(crypto.randomUUID());

      expect(existingEntityError).toMatchObject({
        code: "PROVIDER_ENTITY_ACCESS_DENIED"
      });
      expect(missingEntityError).toMatchObject({
        code: "PROVIDER_ENTITY_ACCESS_DENIED"
      });
    });
  }
);
