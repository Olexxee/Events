import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Prisma } from "@prisma/client";
import type { VybeOfferingContent } from "../src/modules/vybe-catalogue/vybe-catalogue.validators.js";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  createOfferingDraft,
  getOrganizationVybeOffering,
  listOrganizationVybeOfferings,
  updateOfferingDraft
} from "../src/modules/vybe-catalogue/vybe-catalogue.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

const contentDraft = {
  title: "Draft dining experience",
  description: "A managed draft experience for integration testing.",
  location: { city: "Ibadan", state: "Oyo", country: "Nigeria" },
  price: { amountMinor: "250000", currency: "NGN", unit: "PER_PERSON" },
  attributes: { category: "DINING", cuisine: "Nigerian" }
};

describe.skipIf(!enabled)("Vybe managed offering reads", () => {
  beforeAll(async () => {
    await connectDatabase();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  async function createOrganization() {
    const user = await prisma.user.create({
      data: { email: `vybe-managed-owner-${crypto.randomUUID()}@events.test` }
    });
    const organization = await prisma.organization.create({
      data: {
        name: "Managed Vybe Test",
        slug: `vybe-managed-${crypto.randomUUID()}`,
        createdById: user.id,
        memberships: {
          create: { userId: user.id, role: "OWNER", status: "ACTIVE" }
        }
      }
    });
    const profile = await prisma.vybeProviderProfile.create({
      data: { organizationId: organization.id }
    });
    return { user, organization, profile };
  }

  async function createOffering(
    profileId: string,
    userId: string,
    title = "Draft dining experience"
  ) {
    return prisma.vybeOffering.create({
      data: {
        providerProfileId: profileId,
        category: "DINING",
        status: "PUBLISHED",
        currentPublishedVersion: 1,
        createdByUserId: userId,
        versions: {
          create: [
            {
              version: 1,
              status: "PUBLISHED",
              content: {
                ...contentDraft,
                title: "Published dining experience"
              } as Prisma.InputJsonValue,
              createdByUserId: userId,
              publishedAt: new Date()
            },
            {
              version: 2,
              status: "DRAFT",
              content: { ...contentDraft, title } as Prisma.InputJsonValue,
              createdByUserId: userId
            }
          ]
        }
      },
      include: { versions: true }
    });
  }

  it("lists only the organization's offerings with current draft and published versions", async () => {
    const { user, organization, profile } = await createOrganization();
    const offering = await createOffering(profile.id, user.id);

    const result = await listOrganizationVybeOfferings({
      organizationId: organization.id,
      actorUserId: user.id,
      limit: 20
    });

    expect(result.offerings).toHaveLength(1);
    expect(result.nextCursor).toBeNull();
    expect(result.offerings[0]).toMatchObject({
      id: offering.id,
      category: "DINING",
      currentPublishedVersion: 1,
      draftVersion: { version: 2, status: "DRAFT" },
      publishedVersion: { version: 1, status: "PUBLISHED" }
    });
  });

  it("returns the current draft with its active relational media attachments", async () => {
    const { user, organization, profile } = await createOrganization();
    const offering = await createOffering(profile.id, user.id);
    const draft = offering.versions.find(
      (version) => version.status === "DRAFT"
    );
    if (!draft) throw new Error("Expected a draft version");

    const media = await prisma.mediaAsset.create({
      data: {
        organizationId: organization.id,
        ownerUserId: user.id,
        resourceType: "IMAGE",
        purpose: "VYBE_OFFERING",
        status: "ACTIVE",
        publicId: `vybe-test/${crypto.randomUUID()}`,
        cloudinaryAssetId: `vybe-cloudinary-${crypto.randomUUID()}`,
        secureUrl: "https://res.cloudinary.com/test/image/upload/v1/vybe.jpg",
        format: "jpg",
        bytes: 12000,
        width: 1200,
        height: 800,
        expiresAt: new Date(Date.now() + 60_000),
        uploadedAt: new Date()
      }
    });
    await prisma.mediaAttachment.create({
      data: {
        mediaAssetId: media.id,
        offeringVersionId: draft.id,
        role: "GALLERY",
        sortOrder: 0
      }
    });

    const result = await getOrganizationVybeOffering({
      organizationId: organization.id,
      actorUserId: user.id,
      offeringId: offering.id
    });

    expect(result?.offering.id).toBe(offering.id);
    expect(result?.draftVersion).toMatchObject({
      id: draft.id,
      version: 2,
      status: "DRAFT",
      content: { title: "Draft dining experience" },
      mediaAttachments: [
        {
          role: "GALLERY",
          sortOrder: 0,
          mediaAsset: { id: media.id, secureUrl: media.secureUrl }
        }
      ]
    });
    expect(result?.publishedVersion).toMatchObject({
      version: 1,
      status: "PUBLISHED"
    });
  });

  it("inherits active published media when the first new draft version is created", async () => {
    const { user, organization, profile } = await createOrganization();
    const application = await prisma.vybeProviderApplication.create({
      data: {
        organizationId: organization.id,
        applicantUserId: user.id,
        category: "DINING",
        serviceDescription:
          "Provide managed dining experiences for local events.",
        supplyAuthorityStatement:
          "The organization operates and controls this dining service.",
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
            content: {
              ...contentDraft,
              title: "Published dining experience",
              attributes: {
                category: "DINING",
                cuisine: "Nigerian",
                servicePeriods: ["DINNER"],
                minPartySize: 1,
                maxPartySize: 20,
                reservationDurationMinutes: 90
              }
            } as Prisma.InputJsonValue,
            createdByUserId: user.id,
            publishedAt: new Date()
          }
        }
      },
      include: { versions: true }
    });
    const publishedVersion = offering.versions[0];
    if (!publishedVersion) throw new Error("Expected a published version");

    const activeMedia = await prisma.mediaAsset.create({
      data: {
        organizationId: organization.id,
        ownerUserId: user.id,
        resourceType: "IMAGE",
        purpose: "VYBE_OFFERING",
        status: "ACTIVE",
        publicId: `vybe-inherit/${crypto.randomUUID()}`,
        cloudinaryAssetId: `vybe-inherit-active-${crypto.randomUUID()}`,
        secureUrl: "https://res.cloudinary.com/test/image/upload/v1/active.jpg",
        format: "jpg",
        bytes: 12000,
        width: 1200,
        height: 800,
        expiresAt: new Date(Date.now() + 60_000),
        uploadedAt: new Date()
      }
    });
    const expiredMedia = await prisma.mediaAsset.create({
      data: {
        organizationId: organization.id,
        ownerUserId: user.id,
        resourceType: "IMAGE",
        purpose: "VYBE_OFFERING",
        status: "EXPIRED",
        publicId: `vybe-inherit/${crypto.randomUUID()}`,
        cloudinaryAssetId: `vybe-inherit-expired-${crypto.randomUUID()}`,
        secureUrl:
          "https://res.cloudinary.com/test/image/upload/v1/expired.jpg",
        format: "jpg",
        bytes: 12000,
        width: 1200,
        height: 800,
        expiresAt: new Date(Date.now() - 60_000),
        uploadedAt: new Date(Date.now() - 120_000)
      }
    });
    await prisma.mediaAttachment.createMany({
      data: [
        {
          mediaAssetId: activeMedia.id,
          offeringVersionId: publishedVersion.id,
          role: "GALLERY",
          sortOrder: 0
        },
        {
          mediaAssetId: expiredMedia.id,
          offeringVersionId: publishedVersion.id,
          role: "GALLERY",
          sortOrder: 1
        }
      ]
    });

    const nextContent: VybeOfferingContent = {
      title: "Updated dining draft",
      description: "A complete updated dining draft for the provider editor.",
      mediaRefs: [],
      inclusions: [],
      exclusions: [],
      location: { city: "Ibadan", state: "Oyo", country: "Nigeria" },
      eventAssociation: "PROVIDER_WIDE",
      price: { amountMinor: "250000", currency: "NGN", unit: "PER_PERSON" },
      cancellationTerms:
        "Customer cancellation terms are shown before booking.",
      fulfilmentTerms:
        "The provider fulfils the dining experience as described.",
      attributes: {
        category: "DINING",
        cuisine: "Nigerian",
        servicePeriods: ["DINNER"],
        minPartySize: 1,
        maxPartySize: 20,
        reservationDurationMinutes: 90
      }
    };
    await updateOfferingDraft({
      offeringId: offering.id,
      actorUserId: user.id,
      content: nextContent
    });

    const result = await getOrganizationVybeOffering({
      organizationId: organization.id,
      actorUserId: user.id,
      offeringId: offering.id
    });
    expect(result?.draftVersion?.mediaAttachments).toHaveLength(1);
    expect(result?.draftVersion?.mediaAttachments[0]?.mediaAsset.id).toBe(
      activeMedia.id
    );
    await expect(
      prisma.mediaAttachment.count({
        where: { offeringVersionId: publishedVersion.id }
      })
    ).resolves.toBe(2);
  });

  it("paginates with an organization-scoped cursor", async () => {
    const { user, organization, profile } = await createOrganization();
    await createOffering(profile.id, user.id, "First draft");
    await createOffering(profile.id, user.id, "Second draft");

    const first = await listOrganizationVybeOfferings({
      organizationId: organization.id,
      actorUserId: user.id,
      limit: 1
    });
    expect(first.offerings).toHaveLength(1);
    expect(first.nextCursor).toBeTruthy();

    const second = await listOrganizationVybeOfferings({
      organizationId: organization.id,
      actorUserId: user.id,
      limit: 1,
      cursor: first.nextCursor ?? undefined
    });
    expect(second.offerings).toHaveLength(1);
    expect(second.offerings[0]?.id).not.toBe(first.offerings[0]?.id);
    expect(second.nextCursor).toBeNull();
  });

  it("does not disclose another organization's offering and rejects invalid cursors", async () => {
    const first = await createOrganization();
    const second = await createOrganization();
    const offering = await createOffering(first.profile.id, first.user.id);

    await expect(
      getOrganizationVybeOffering({
        organizationId: second.organization.id,
        actorUserId: second.user.id,
        offeringId: offering.id
      })
    ).resolves.toBeNull();

    await expect(
      listOrganizationVybeOfferings({
        organizationId: second.organization.id,
        actorUserId: second.user.id,
        limit: 20,
        cursor: offering.id
      })
    ).rejects.toMatchObject({ code: "VYBE_OFFERING_CURSOR_INVALID" });
  });

  it("rejects event associations outside the provider organization on create and update", async () => {
    const provider = await createOrganization();
    const foreignOwner = await prisma.user.create({
      data: {
        email: `vybe-event-owner-${crypto.randomUUID()}@events.test`
      }
    });
    const foreignOrganization = await prisma.organization.create({
      data: {
        name: "Foreign Event Organization",
        slug: `vybe-event-foreign-${crypto.randomUUID()}`,
        createdById: foreignOwner.id,
        memberships: {
          create: {
            userId: foreignOwner.id,
            role: "OWNER",
            status: "ACTIVE"
          }
        }
      }
    });
    const category = await prisma.eventCategory.findUniqueOrThrow({
      where: { slug: "music" },
      select: { id: true }
    });
    const foreignEvent = await prisma.event.create({
      data: {
        organizationId: foreignOrganization.id,
        categoryId: category.id,
        title: "Foreign organization event",
        slug: `foreign-event-${crypto.randomUUID()}`,
        summary: "An event owned by a different organization",
        description: "This event must not be attachable to another provider.",
        format: "IN_PERSON",
        timezone: "Africa/Lagos"
      }
    });
    const application = await prisma.vybeProviderApplication.create({
      data: {
        organizationId: provider.organization.id,
        applicantUserId: provider.user.id,
        category: "DINING",
        serviceDescription:
          "Provide managed dining experiences for local events.",
        supplyAuthorityStatement:
          "The organization operates and controls this dining service.",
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
        providerProfileId: provider.profile.id,
        category: "DINING",
        status: "ACTIVE",
        locations: [{ city: "Ibadan", state: "Oyo", country: "Nigeria" }],
        conditions: [],
        approvedByUserId: provider.user.id
      }
    });

    const providerWideContent: VybeOfferingContent = {
      title: "Provider-wide dining experience",
      description: "A complete provider-wide dining experience for testing.",
      mediaRefs: [],
      inclusions: [],
      exclusions: [],
      location: { city: "Ibadan", state: "Oyo", country: "Nigeria" },
      eventAssociation: "PROVIDER_WIDE",
      price: { amountMinor: "250000", currency: "NGN", unit: "PER_PERSON" },
      cancellationTerms:
        "Customer cancellation terms are shown before booking.",
      fulfilmentTerms:
        "The provider fulfils the dining experience as described.",
      attributes: {
        category: "DINING",
        cuisine: "Nigerian",
        servicePeriods: ["DINNER"],
        minPartySize: 1,
        maxPartySize: 20,
        reservationDurationMinutes: 90
      }
    };
    const foreignEventContent: VybeOfferingContent = {
      ...providerWideContent,
      title: "Foreign event dining experience",
      eventAssociation: "EVENT_ASSOCIATED",
      eventId: foreignEvent.id
    };

    await expect(
      createOfferingDraft({
        organizationId: provider.organization.id,
        actorUserId: provider.user.id,
        category: "DINING",
        content: foreignEventContent
      })
    ).rejects.toMatchObject({
      code: "VYBE_EVENT_ASSOCIATION_INVALID",
      statusCode: 404
    });

    const existingOffering = await prisma.vybeOffering.create({
      data: {
        providerProfileId: provider.profile.id,
        category: "DINING",
        createdByUserId: provider.user.id,
        versions: {
          create: {
            version: 1,
            content: providerWideContent as Prisma.InputJsonValue,
            createdByUserId: provider.user.id
          }
        }
      }
    });
    await expect(
      updateOfferingDraft({
        offeringId: existingOffering.id,
        actorUserId: provider.user.id,
        content: foreignEventContent
      })
    ).rejects.toMatchObject({
      code: "VYBE_EVENT_ASSOCIATION_INVALID",
      statusCode: 404
    });

    const unchanged = await prisma.vybeOfferingVersion.findFirstOrThrow({
      where: { offeringId: existingOffering.id }
    });
    expect(unchanged.content).toMatchObject({
      eventAssociation: "PROVIDER_WIDE"
    });
  });

  it("requires active organization owner/admin authority", async () => {
    const { user, organization, profile } = await createOrganization();
    const outsider = await prisma.user.create({
      data: {
        email: `vybe-managed-outsider-${crypto.randomUUID()}@events.test`
      }
    });
    await createOffering(profile.id, user.id);

    await expect(
      listOrganizationVybeOfferings({
        organizationId: organization.id,
        actorUserId: outsider.id,
        limit: 20
      })
    ).rejects.toMatchObject({ code: "ORGANIZATION_AUTHORITY_REQUIRED" });
  });
});
