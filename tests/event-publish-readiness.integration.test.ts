import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { createDraft } from "../src/modules/events/events.db.js";
import { getEventPublishReadiness } from "../src/modules/events/events.publish-readiness.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Event publish readiness PostgreSQL integration",
  () => {
    let ownerId: string;
    let memberId: string;
    let organizationId: string;
    let categoryId: string;

    beforeAll(async () => {
      await connectDatabase();
    });

    beforeEach(async () => {
      const owner = await prisma.user.create({
        data: {
          email: `readiness-owner-${crypto.randomUUID()}@events.test`,
          emailVerifiedAt: new Date()
        }
      });
      const member = await prisma.user.create({
        data: { email: `readiness-member-${crypto.randomUUID()}@events.test` }
      });
      ownerId = owner.id;
      memberId = member.id;

      const organization = await prisma.organization.create({
        data: {
          name: "Readiness Integration Organizer",
          slug: `readiness-${crypto.randomUUID()}`,
          createdById: ownerId,
          memberships: {
            create: [
              { userId: ownerId, role: "OWNER", status: "ACTIVE" },
              { userId: memberId, role: "MEMBER", status: "ACTIVE" }
            ]
          }
        }
      });
      organizationId = organization.id;
      categoryId = (
        await prisma.eventCategory.findUniqueOrThrow({
          where: { slug: "music" },
          select: { id: true }
        })
      ).id;
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    async function createReadinessDraft(
      format: "IN_PERSON" | "ONLINE" = "IN_PERSON"
    ) {
      return createDraft({
        organizationId,
        actorUserId: ownerId,
        categoryId,
        title: "Publish Readiness Integration Event",
        slug: `readiness-event-${crypto.randomUUID()}`,
        summary: "An integration event for readiness contract verification.",
        description:
          "This draft verifies that readiness checks mirror publish rules.",
        format,
        visibility: "PUBLIC",
        accessPolicy: "OPEN",
        timezone: "Africa/Lagos",
        schedules: [
          {
            startsAt: "2027-04-10T09:00:00+01:00",
            endsAt: "2027-04-10T17:00:00+01:00"
          }
        ],
        ...(format === "IN_PERSON"
          ? {
              venue: {
                displayName: "Readiness Test Venue",
                city: "Ibadan",
                state: "Oyo",
                country: "Nigeria"
              }
            }
          : {})
      });
    }

    async function approveOrganization() {
      return prisma.organizerApplication.create({
        data: {
          organizationId,
          applicantUserId: ownerId,
          status: "APPROVED",
          applicationMessage: "Readiness integration approval",
          decisionReason: "Approved for integration test",
          reviewedAt: new Date(),
          reviewedByUserId: ownerId
        }
      });
    }

    it("reports every publish gate and becomes ready when all backend requirements are met", async () => {
      const draft = await createReadinessDraft();
      const blocked = await getEventPublishReadiness(draft.id, ownerId);
      expect(blocked.canPublish).toBe(false);
      expect(blocked.checks.map((check) => check.code)).toEqual([
        "EMAIL_VERIFICATION_REQUIRED",
        "EVENT_NOT_PUBLISHABLE",
        "ORGANIZER_APPROVAL_REQUIRED",
        "EVENT_MODERATION_BLOCKED",
        "EVENT_SCHEDULE_INVALID",
        "EVENT_VENUE_REQUIRED"
      ]);
      expect(
        blocked.checks.find(
          (check) => check.code === "ORGANIZER_APPROVAL_REQUIRED"
        )?.ready
      ).toBe(false);

      await approveOrganization();
      const ready = await getEventPublishReadiness(draft.id, ownerId);
      expect(ready.canPublish).toBe(true);
      expect(ready.checks.every((check) => check.ready)).toBe(true);
      expect(ready.eventId).toBe(draft.id);
      expect(Number.isNaN(Date.parse(ready.generatedAt))).toBe(false);
    });

    it("matches publish behavior when an older approved application exists alongside a newer rejection", async () => {
      const draft = await createReadinessDraft();
      await approveOrganization();
      await prisma.organizerApplication.create({
        data: {
          organizationId,
          applicantUserId: ownerId,
          status: "REJECTED",
          applicationMessage: "Later application record",
          decisionReason: "A later rejection record",
          reviewedAt: new Date(Date.now() + 1000),
          reviewedByUserId: ownerId
        }
      });

      const readiness = await getEventPublishReadiness(draft.id, ownerId);
      expect(
        readiness.checks.find(
          (check) => check.code === "ORGANIZER_APPROVAL_REQUIRED"
        )?.ready
      ).toBe(true);
    });

    it("does not require a venue for online events", async () => {
      const draft = await createReadinessDraft("ONLINE");
      const readiness = await getEventPublishReadiness(draft.id, ownerId);
      expect(
        readiness.checks.find((check) => check.code === "EVENT_VENUE_REQUIRED")
          ?.ready
      ).toBe(true);
    });

    it("rejects readiness checks from a non-manager organization member", async () => {
      const draft = await createReadinessDraft();
      await expect(
        getEventPublishReadiness(draft.id, memberId)
      ).rejects.toMatchObject({
        code: "EVENT_FORBIDDEN",
        statusCode: 403
      });
    });
  }
);
