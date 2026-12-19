import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { assertVybeProviderProfileAuthority } from "../src/modules/vybe-provider/vybe-provider-principal.authorization.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)("Vybe provider principal authorization", () => {
  beforeAll(async () => {
    await connectDatabase();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  async function createUser(prefix: string) {
    return prisma.user.create({
      data: { email: `${prefix}-${crypto.randomUUID()}@events.test` }
    });
  }

  async function createOrganizationProfile(input: {
    ownerUserId: string;
    status?: "ACTIVE" | "SUSPENDED";
  }) {
    const organization = await prisma.organization.create({
      data: {
        name: `Provider organization ${crypto.randomUUID()}`,
        slug: `provider-principal-${crypto.randomUUID()}`,
        status: input.status ?? "ACTIVE",
        createdById: input.ownerUserId,
        memberships: {
          create: {
            userId: input.ownerUserId,
            role: "OWNER",
            status: "ACTIVE"
          }
        }
      }
    });

    const profile = await prisma.vybeProviderProfile.create({
      data: { organizationId: organization.id }
    });

    return { organization, profile };
  }

  async function createEntityProfile(input: {
    controllerUserId: string;
    ownershipType?: "INDIVIDUAL" | "BUSINESS";
    status?: "ACTIVE" | "SUSPENDED";
  }) {
    const ownershipType = input.ownershipType ?? "INDIVIDUAL";
    const entity = await prisma.vybeProviderEntity.create({
      data: {
        ownershipType,
        displayName: `Provider ${crypto.randomUUID()}`,
        status: input.status ?? "ACTIVE",
        ...(ownershipType === "INDIVIDUAL"
          ? { individualOwnerUserId: input.controllerUserId }
          : {
              businessLegalName: `Business ${crypto.randomUUID()}`,
              businessJurisdiction: "Nigeria",
              businessRegistrationIdentifier: `RC-${crypto.randomUUID()}`,
              representativeUserId: input.controllerUserId
            })
      }
    });
    const profile = await prisma.vybeProviderProfile.create({
      data: { providerEntityId: entity.id }
    });
    return { entity, profile };
  }

  const activeEntityStatuses = ["ACTIVE"] as const;

  it("preserves Organization OWNER and ADMIN authority while denying MEMBER", async () => {
    const owner = await createUser("provider-owner");
    const admin = await createUser("provider-admin");
    const member = await createUser("provider-member");
    const { organization, profile } = await createOrganizationProfile({
      ownerUserId: owner.id
    });

    await prisma.organizationMembership.createMany({
      data: [
        {
          organizationId: organization.id,
          userId: admin.id,
          role: "ADMIN",
          status: "ACTIVE"
        },
        {
          organizationId: organization.id,
          userId: member.id,
          role: "MEMBER",
          status: "ACTIVE"
        }
      ]
    });

    await expect(
      prisma.$transaction((tx) =>
        assertVybeProviderProfileAuthority(tx, {
          providerProfileId: profile.id,
          principal: { subjectId: owner.id, subjectType: "user" },
          allowedEntityStatuses: activeEntityStatuses
        })
      )
    ).resolves.toMatchObject({
      kind: "ORGANIZATION",
      organizationId: organization.id
    });

    await expect(
      prisma.$transaction((tx) =>
        assertVybeProviderProfileAuthority(tx, {
          providerProfileId: profile.id,
          principal: { subjectId: admin.id, subjectType: "user" },
          allowedEntityStatuses: activeEntityStatuses
        })
      )
    ).resolves.toMatchObject({ kind: "ORGANIZATION" });

    await expect(
      prisma.$transaction((tx) =>
        assertVybeProviderProfileAuthority(tx, {
          providerProfileId: profile.id,
          principal: { subjectId: member.id, subjectType: "user" },
          allowedEntityStatuses: activeEntityStatuses
        })
      )
    ).rejects.toMatchObject({ code: "ORGANIZATION_AUTHORITY_REQUIRED" });
  });

  it("resolves an individual Provider Entity through its accountable owner", async () => {
    const owner = await createUser("provider-individual");
    const { entity, profile } = await createEntityProfile({
      controllerUserId: owner.id
    });

    await expect(
      prisma.$transaction((tx) =>
        assertVybeProviderProfileAuthority(tx, {
          providerProfileId: profile.id,
          principal: { subjectId: owner.id, subjectType: "user" },
          allowedEntityStatuses: activeEntityStatuses
        })
      )
    ).resolves.toMatchObject({
      kind: "PROVIDER_ENTITY",
      providerEntityId: entity.id
    });
  });

  it("resolves a business Provider Entity through its accountable representative", async () => {
    const representative = await createUser("provider-business");
    const unrelated = await createUser("provider-business-unrelated");
    const { entity, profile } = await createEntityProfile({
      controllerUserId: representative.id,
      ownershipType: "BUSINESS"
    });

    await expect(
      prisma.$transaction((tx) =>
        assertVybeProviderProfileAuthority(tx, {
          providerProfileId: profile.id,
          principal: { subjectId: representative.id, subjectType: "user" },
          allowedEntityStatuses: activeEntityStatuses
        })
      )
    ).resolves.toMatchObject({
      kind: "PROVIDER_ENTITY",
      providerEntityId: entity.id
    });

    await expect(
      prisma.$transaction((tx) =>
        assertVybeProviderProfileAuthority(tx, {
          providerProfileId: profile.id,
          principal: { subjectId: unrelated.id, subjectType: "user" },
          allowedEntityStatuses: activeEntityStatuses
        })
      )
    ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });
  });

  it("denies suspended owners and service principals", async () => {
    const suspendedOwner = await createUser("provider-suspended");
    const { profile } = await createEntityProfile({
      controllerUserId: suspendedOwner.id,
      status: "SUSPENDED"
    });

    await expect(
      prisma.$transaction((tx) =>
        assertVybeProviderProfileAuthority(tx, {
          providerProfileId: profile.id,
          principal: { subjectId: suspendedOwner.id, subjectType: "user" },
          allowedEntityStatuses: activeEntityStatuses
        })
      )
    ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_STATUS_RESTRICTED" });

    await expect(
      prisma.$transaction((tx) =>
        assertVybeProviderProfileAuthority(tx, {
          providerProfileId: profile.id,
          principal: { subjectId: "internal-service", subjectType: "service" },
          allowedEntityStatuses: activeEntityStatuses
        })
      )
    ).rejects.toMatchObject({ code: "VYBE_PROVIDER_AUTHORITY_REQUIRED" });
  });

  it("denies access when the owning Organization is suspended", async () => {
    const owner = await createUser("provider-org-suspended");
    const { profile } = await createOrganizationProfile({
      ownerUserId: owner.id,
      status: "SUSPENDED"
    });

    await expect(
      prisma.$transaction((tx) =>
        assertVybeProviderProfileAuthority(tx, {
          providerProfileId: profile.id,
          principal: { subjectId: owner.id, subjectType: "user" },
          allowedEntityStatuses: activeEntityStatuses
        })
      )
    ).rejects.toMatchObject({ code: "ORGANIZATION_AUTHORITY_REQUIRED" });
  });
});
