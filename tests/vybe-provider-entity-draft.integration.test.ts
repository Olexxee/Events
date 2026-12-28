import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  createProviderEntityDraft,
  getMyProviderEntity,
  updateMyProviderEntityDraft
} from "../src/modules/vybe-provider/vybe-provider-entity.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Vybe Provider Entity draft PostgreSQL integration",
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
          email: `provider-entity-draft-${crypto.randomUUID()}@events.test`
        }
      });
    }

    it("creates and retrieves an individual draft only for its owner", async () => {
      const owner = await createUser();
      const unrelated = await createUser();
      const entity = await createProviderEntityDraft({
        principal: { subjectId: owner.id, subjectType: "user" },
        ownershipType: "INDIVIDUAL",
        displayName: "Independent host"
      });

      expect(entity.status).toBe("DRAFT");
      expect(entity.individualOwnerUserId).toBe(owner.id);
      expect(entity.profile?.id).toEqual(expect.any(String));
      await expect(
        prisma.vybeProviderProfile.findUnique({
          where: { providerEntityId: entity.id },
          select: { id: true, providerEntityId: true, organizationId: true }
        })
      ).resolves.toMatchObject({
        id: entity.profile?.id,
        providerEntityId: entity.id,
        organizationId: null
      });

      await expect(
        getMyProviderEntity({
          principal: { subjectId: unrelated.id, subjectType: "user" },
          providerEntityId: entity.id
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });

      await expect(
        getMyProviderEntity({
          principal: { subjectId: owner.id, subjectType: "user" },
          providerEntityId: entity.id
        })
      ).resolves.toMatchObject({ id: entity.id, status: "DRAFT" });
    });

    it("creates business drafts with the authenticated user as representative", async () => {
      const representative = await createUser();
      const entity = await createProviderEntityDraft({
        principal: { subjectId: representative.id, subjectType: "user" },
        ownershipType: "BUSINESS",
        displayName: "The Garden",
        businessLegalName: "The Garden Hospitality Limited",
        businessJurisdiction: "NG"
      });

      expect(entity.representativeUserId).toBe(representative.id);
      expect(entity.businessLegalName).toBe("The Garden Hospitality Limited");
      expect(entity.businessRegistrationIdentifier).toBeNull();
    });

    it("updates a draft with optimistic version checking", async () => {
      const owner = await createUser();
      const entity = await createProviderEntityDraft({
        principal: { subjectId: owner.id, subjectType: "user" },
        ownershipType: "INDIVIDUAL",
        displayName: "Original name"
      });

      const updated = await updateMyProviderEntityDraft({
        principal: { subjectId: owner.id, subjectType: "user" },
        providerEntityId: entity.id,
        expectedVersion: 1,
        displayName: "Updated name"
      });

      expect(updated.displayName).toBe("Updated name");
      expect(updated.version).toBe(2);

      await expect(
        updateMyProviderEntityDraft({
          principal: { subjectId: owner.id, subjectType: "user" },
          providerEntityId: entity.id,
          expectedVersion: 1,
          displayName: "Stale write"
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_VERSION_CONFLICT" });
    });

    it("does not permit edits after the entity leaves DRAFT", async () => {
      const owner = await createUser();
      const entity = await createProviderEntityDraft({
        principal: { subjectId: owner.id, subjectType: "user" },
        ownershipType: "INDIVIDUAL",
        displayName: "Submitted provider"
      });
      await prisma.vybeProviderEntity.update({
        where: { id: entity.id },
        data: { status: "SUBMITTED" }
      });

      await expect(
        updateMyProviderEntityDraft({
          principal: { subjectId: owner.id, subjectType: "user" },
          providerEntityId: entity.id,
          expectedVersion: 1,
          displayName: "Late edit"
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_STATUS_RESTRICTED" });
    });

    it("rejects service principals", async () => {
      await expect(
        createProviderEntityDraft({
          principal: { subjectId: crypto.randomUUID(), subjectType: "service" },
          ownershipType: "INDIVIDUAL",
          displayName: "Service-owned provider"
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });
    });
  }
);
