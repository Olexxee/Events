import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  createProviderEntityOfferingDraft,
  getProviderEntityOffering,
  listProviderEntityOfferings,
  updateProviderEntityOfferingDraft
} from "../src/modules/vybe-catalogue/vybe-provider-entity-catalogue.db.js";
import type { VybeOfferingContent } from "../src/modules/vybe-catalogue/vybe-catalogue.validators.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

const content: VybeOfferingContent = {
  title: "Independent dining experience",
  description:
    "A complete independent dining service description for integration testing.",
  mediaRefs: [],
  inclusions: ["Set menu"],
  exclusions: [],
  location: { city: "Ibadan", state: "Oyo", country: "Nigeria" },
  eventAssociation: "PROVIDER_WIDE",
  price: { amountMinor: "250000", currency: "NGN", unit: "PER_PERSON" },
  cancellationTerms:
    "Customers may cancel according to the published cancellation policy.",
  fulfilmentTerms:
    "The provider fulfils the dining service at the approved location.",
  attributes: {
    category: "DINING",
    cuisine: "Nigerian",
    servicePeriods: ["DINNER"],
    minPartySize: 1,
    maxPartySize: 20,
    reservationDurationMinutes: 90
  }
};

describe.skipIf(!enabled)("Vybe Provider Entity offering workspace", () => {
  beforeAll(async () => {
    await connectDatabase();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  async function createProvider(status: "ACTIVE" | "SUSPENDED" = "ACTIVE") {
    const user = await prisma.user.create({
      data: {
        email: `provider-entity-offering-${crypto.randomUUID()}@events.test`
      }
    });
    const entity = await prisma.vybeProviderEntity.create({
      data: {
        ownershipType: "INDIVIDUAL",
        displayName: `Independent provider ${crypto.randomUUID()}`,
        individualOwnerUserId: user.id,
        status
      }
    });
    const profile = await prisma.vybeProviderProfile.create({
      data: { providerEntityId: entity.id }
    });
    if (status === "ACTIVE") {
      const application = await prisma.vybeProviderApplication.create({
        data: {
          providerEntityId: entity.id,
          applicantUserId: user.id,
          category: "DINING",
          serviceDescription: "Independent dining services for customers.",
          supplyAuthorityStatement:
            "The provider owns and controls the dining service.",
          supplyAuthorityAttested: true,
          termsVersion: "vybe-provider-v1",
          termsAcceptedAt: new Date(),
          status: "APPROVED",
          reviewedAt: new Date(),
          locations: {
            create: [{ city: "Ibadan", state: "Oyo", country: "Nigeria" }]
          }
        }
      });
      await prisma.vybeProviderApproval.create({
        data: {
          applicationId: application.id,
          providerProfileId: profile.id,
          category: "DINING",
          status: "ACTIVE",
          locations: [{ city: "Ibadan", state: "Oyo", country: "Nigeria" }],
          conditions: [],
          approvedByUserId: user.id
        }
      });
    }
    return { user, entity, profile };
  }

  it("creates and lists an offering for an approved active Provider Entity", async () => {
    const { user, entity } = await createProvider();
    const created = await createProviderEntityOfferingDraft({
      providerEntityId: entity.id,
      actorUserId: user.id,
      category: "DINING",
      content
    });

    const listed = await listProviderEntityOfferings({
      providerEntityId: entity.id,
      actorUserId: user.id,
      limit: 20
    });
    expect(listed.offerings).toHaveLength(1);
    expect(listed.offerings[0]?.id).toBe(created.id);
    expect(listed.offerings[0]?.draftVersion).toMatchObject({
      version: 1,
      status: "DRAFT"
    });
  });

  it("does not allow an unrelated user to read or create offerings", async () => {
    const owner = await createProvider();
    const unrelated = await createProvider();

    await expect(
      getProviderEntityOffering({
        providerEntityId: owner.entity.id,
        actorUserId: unrelated.user.id,
        offeringId: crypto.randomUUID()
      })
    ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });

    await expect(
      createProviderEntityOfferingDraft({
        providerEntityId: owner.entity.id,
        actorUserId: unrelated.user.id,
        category: "DINING",
        content
      })
    ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });
  });

  it("does not allow an Organizer member to access an unrelated Provider Entity", async () => {
    const owner = await createProvider();
    const organizer = await prisma.user.create({
      data: {
        email: `provider-entity-organizer-${crypto.randomUUID()}@events.test`
      }
    });
    await prisma.organization.create({
      data: {
        name: "Unrelated Organizer",
        slug: `provider-entity-organizer-${crypto.randomUUID()}`,
        createdById: organizer.id,
        memberships: {
          create: { userId: organizer.id, role: "OWNER", status: "ACTIVE" }
        }
      }
    });

    await expect(
      listProviderEntityOfferings({
        providerEntityId: owner.entity.id,
        actorUserId: organizer.id,
        limit: 20
      })
    ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });
  });

  it("blocks offering creation when the Provider Entity is suspended", async () => {
    const { user, entity } = await createProvider("SUSPENDED");
    await expect(
      createProviderEntityOfferingDraft({
        providerEntityId: entity.id,
        actorUserId: user.id,
        category: "DINING",
        content
      })
    ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_STATUS_RESTRICTED" });
  });

  it("creates a new draft version without mutating the published version", async () => {
    const { user, entity, profile } = await createProvider();
    const publishedContent = {
      ...content,
      title: "Published entity offering"
    };
    const offering = await prisma.vybeOffering.create({
      data: {
        providerProfileId: profile.id,
        category: "DINING",
        status: "PUBLISHED",
        currentPublishedVersion: 1,
        createdByUserId: user.id,
        versions: {
          create: {
            version: 1,
            status: "PUBLISHED",
            content: publishedContent,
            createdByUserId: user.id,
            publishedAt: new Date()
          }
        }
      }
    });

    const updatedContent = {
      ...content,
      title: "Revised entity offering draft"
    };
    const result = await updateProviderEntityOfferingDraft({
      providerEntityId: entity.id,
      offeringId: offering.id,
      actorUserId: user.id,
      content: updatedContent
    });

    expect(result.version).toMatchObject({
      version: 2,
      status: "DRAFT",
      content: { title: "Revised entity offering draft" }
    });
    const original = await prisma.vybeOfferingVersion.findFirstOrThrow({
      where: { offeringId: offering.id, version: 1 }
    });
    expect(original.content).toMatchObject({
      title: "Published entity offering"
    });
  });

  it("does not return another Provider Entity's offering when IDs are substituted", async () => {
    const first = await createProvider();
    const second = await createProvider();
    const offering = await createProviderEntityOfferingDraft({
      providerEntityId: first.entity.id,
      actorUserId: first.user.id,
      category: "DINING",
      content
    });

    await expect(
      getProviderEntityOffering({
        providerEntityId: second.entity.id,
        actorUserId: second.user.id,
        offeringId: offering.id
      })
    ).resolves.toBeNull();
  });
});
