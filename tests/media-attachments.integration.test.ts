import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  createDraft,
  getPublicEvent,
  publishDraft
} from "../src/modules/events/events.db.js";
import {
  getOrganizationBrandingMedia,
  replaceMediaAttachments
} from "../src/modules/media/media-attachments.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)("Domain media attachment integration", () => {
  let ownerId: string;
  let organizationId: string;
  let categoryId: string;

  beforeAll(async () => {
    await connectDatabase();
  });

  beforeEach(async () => {
    const owner = await prisma.user.create({
      data: {
        email: `media-owner-${crypto.randomUUID()}@events.test`,
        emailVerifiedAt: new Date()
      }
    });
    ownerId = owner.id;

    const organization = await prisma.organization.create({
      data: {
        name: "Media Integration Organizer",
        slug: `media-integration-${crypto.randomUUID()}`,
        createdById: ownerId,
        memberships: {
          create: { userId: ownerId, role: "OWNER", status: "ACTIVE" }
        }
      }
    });
    organizationId = organization.id;

    const category = await prisma.eventCategory.findUniqueOrThrow({
      where: { slug: "music" },
      select: { id: true }
    });
    categoryId = category.id;
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  async function createDraftEvent() {
    return createDraft({
      organizationId,
      actorUserId: ownerId,
      categoryId,
      title: "Media Integration Event",
      slug: `media-event-${crypto.randomUUID()}`,
      summary: "A draft event used to verify media attachment authorization.",
      description:
        "This event exists only to exercise organization-owned media attachments.",
      format: "IN_PERSON",
      visibility: "PUBLIC",
      accessPolicy: "OPEN",
      timezone: "Africa/Lagos",
      schedules: [
        {
          startsAt: "2027-04-10T09:00:00+01:00",
          endsAt: "2027-04-10T17:00:00+01:00"
        }
      ],
      venue: {
        displayName: "Test Venue",
        city: "Osogbo",
        state: "Osun",
        country: "Nigeria"
      }
    });
  }

  async function createAsset(
    input: {
      organizationId?: string;
      ownerUserId?: string;
      purpose?: string;
      resourceType?: "IMAGE" | "VIDEO";
    } = {}
  ) {
    return prisma.mediaAsset.create({
      data: {
        organizationId: input.organizationId ?? organizationId,
        ownerUserId: input.ownerUserId ?? ownerId,
        resourceType: input.resourceType ?? "IMAGE",
        purpose: input.purpose ?? "EVENT_COVER",
        status: "ACTIVE",
        publicId: `events/organizations/${organizationId}/test/${crypto.randomUUID()}`,
        secureUrl:
          "https://res.cloudinary.com/test/image/upload/s--signed--/test.jpg",
        format: input.resourceType === "VIDEO" ? "mp4" : "jpg",
        bytes: 1024,
        width: 1200,
        height: 800,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        uploadedAt: new Date()
      }
    });
  }

  it("attaches an owned active cover and exposes it only after publication", async () => {
    const event = await createDraftEvent();
    const asset = await createAsset();

    const attachments = await replaceMediaAttachments({
      targetType: "EVENT",
      targetId: event.id,
      actorUserId: ownerId,
      attachments: [{ mediaAssetId: asset.id, role: "COVER" }]
    });

    expect(attachments).toHaveLength(1);
    expect(attachments[0]?.role).toBe("COVER");

    await prisma.organizerApplication.create({
      data: {
        organizationId,
        applicantUserId: ownerId,
        status: "APPROVED",
        applicationMessage: "Approved media integration fixture",
        decisionReason: "Integration fixture approval",
        reviewedAt: new Date(),
        reviewedByUserId: ownerId
      }
    });
    await publishDraft(event.id, ownerId);

    const publicEvent = await getPublicEvent(event.id);
    expect(publicEvent.mediaAttachments).toHaveLength(1);
    expect(publicEvent.mediaAttachments[0]?.mediaAsset.secureUrl).toContain(
      "res.cloudinary.com"
    );
  });

  it("rejects assets owned by another organization", async () => {
    const event = await createDraftEvent();
    const otherOwner = await prisma.user.create({
      data: { email: `other-media-owner-${crypto.randomUUID()}@events.test` }
    });
    const otherOrganization = await prisma.organization.create({
      data: {
        name: "Other Media Organization",
        slug: `other-media-${crypto.randomUUID()}`,
        createdById: otherOwner.id,
        memberships: {
          create: {
            userId: otherOwner.id,
            role: "OWNER",
            status: "ACTIVE"
          }
        }
      }
    });
    const asset = await createAsset({
      organizationId: otherOrganization.id,
      ownerUserId: otherOwner.id
    });

    await expect(
      replaceMediaAttachments({
        targetType: "EVENT",
        targetId: event.id,
        actorUserId: ownerId,
        attachments: [{ mediaAssetId: asset.id, role: "COVER" }]
      })
    ).rejects.toMatchObject({
      code: "MEDIA_ASSET_NOT_ATTACHABLE",
      statusCode: 403
    });

    expect(
      await prisma.mediaAttachment.count({ where: { eventId: event.id } })
    ).toBe(0);
  });

  it("rejects purpose mismatches and video covers", async () => {
    const event = await createDraftEvent();
    const galleryAsset = await createAsset({ purpose: "EVENT_GALLERY" });
    const videoAsset = await createAsset({
      purpose: "EVENT_COVER",
      resourceType: "VIDEO"
    });

    await expect(
      replaceMediaAttachments({
        targetType: "EVENT",
        targetId: event.id,
        actorUserId: ownerId,
        attachments: [{ mediaAssetId: galleryAsset.id, role: "COVER" }]
      })
    ).rejects.toMatchObject({
      code: "MEDIA_ASSET_PURPOSE_MISMATCH",
      statusCode: 400
    });

    await expect(
      replaceMediaAttachments({
        targetType: "EVENT",
        targetId: event.id,
        actorUserId: ownerId,
        attachments: [{ mediaAssetId: videoAsset.id, role: "COVER" }]
      })
    ).rejects.toMatchObject({
      code: "MEDIA_ASSET_TYPE_MISMATCH",
      statusCode: 400
    });
  });

  it("attaches and publicly retrieves organization branding", async () => {
    const logo = await createAsset({ purpose: "ORGANIZATION_BRANDING" });
    const cover = await createAsset({ purpose: "ORGANIZATION_BRANDING" });

    await replaceMediaAttachments({
      targetType: "ORGANIZATION",
      targetId: organizationId,
      actorUserId: ownerId,
      attachments: [
        { mediaAssetId: logo.id, role: "BRAND_LOGO" },
        { mediaAssetId: cover.id, role: "BRAND_COVER" }
      ]
    });

    const branding = await getOrganizationBrandingMedia(organizationId);
    expect(branding).toHaveLength(2);
    expect(branding.map((item) => item.role)).toEqual([
      "BRAND_COVER",
      "BRAND_LOGO"
    ]);
  });

  it("replaces the attachment set atomically when an empty set is supplied", async () => {
    const event = await createDraftEvent();
    const asset = await createAsset();

    await replaceMediaAttachments({
      targetType: "EVENT",
      targetId: event.id,
      actorUserId: ownerId,
      attachments: [{ mediaAssetId: asset.id, role: "COVER" }]
    });
    const detached = await replaceMediaAttachments({
      targetType: "EVENT",
      targetId: event.id,
      actorUserId: ownerId,
      attachments: []
    });

    expect(detached).toHaveLength(0);
    expect(
      await prisma.mediaAttachment.count({ where: { eventId: event.id } })
    ).toBe(0);
  });
});
