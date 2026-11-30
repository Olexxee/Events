import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  createDraft,
  publishDraft
} from "../src/modules/events/events.db.js";
import {
  submitRequest,
  withdrawRequest
} from "../src/modules/event-access/event-access.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)("Event Access request concurrency", () => {
  let ownerId: string;
  let requesterId: string;
  let eventId: string;

  beforeAll(async () => {
    await connectDatabase();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it(
    "allows one pending request per user and event, including concurrent submissions",
    async () => {
      const owner = await prisma.user.create({
        data: { email: `access-owner-${crypto.randomUUID()}@events.test` }
      });
      ownerId = owner.id;
      const requester = await prisma.user.create({
        data: { email: `access-requester-${crypto.randomUUID()}@events.test` }
      });
      requesterId = requester.id;

      const organization = await prisma.organization.create({
        data: {
          name: "Event Access Integration Organizer",
          slug: `access-${crypto.randomUUID()}`,
          createdById: ownerId,
          memberships: {
            create: { userId: ownerId, role: "OWNER", status: "ACTIVE" }
          }
        }
      });

      const categoryId = (
        await prisma.eventCategory.findUniqueOrThrow({
          where: { slug: "music" },
          select: { id: true }
        })
      ).id;

      const event = await createDraft({
        organizationId: organization.id,
        actorUserId: ownerId,
        categoryId,
        title: "Event Access Request Test",
        slug: `access-request-${crypto.randomUUID()}`,
        summary: "An integration event for access request concurrency.",
        description:
          "A PostgreSQL-backed event for access request concurrency checks.",
        format: "ONLINE",
        visibility: "PUBLIC",
        accessPolicy: "APPROVAL_REQUIRED",
        timezone: "Africa/Lagos",
        schedules: [
          {
            startsAt: "2027-04-10T09:00:00Z",
            endsAt: "2027-04-10T17:00:00Z"
          }
        ]
      });
      eventId = event.id;

      await prisma.organizerApplication.create({
        data: {
          organizationId: organization.id,
          applicantUserId: ownerId,
          status: "APPROVED",
          applicationMessage: "Integration fixture approval",
          decisionReason: "Integration fixture approval",
          reviewedAt: new Date(),
          reviewedByUserId: ownerId
        }
      });
      await publishDraft(eventId, ownerId);

      const attempts = await Promise.allSettled([
        submitRequest(
          eventId,
          requesterId,
          "Please approve my access request."
        ),
        submitRequest(
          eventId,
          requesterId,
          "Duplicate concurrent access request."
        )
      ]);
      const successful = attempts.filter(
        (item) => item.status === "fulfilled"
      );
      const rejected = attempts.filter((item) => item.status === "rejected");
      expect(successful).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      if (rejected[0]?.status === "rejected") {
        expect(rejected[0].reason).toMatchObject({
          code: "ACCESS_REQUEST_ALREADY_PENDING"
        });
      }

      if (successful[0]?.status !== "fulfilled") {
        throw new Error("Expected one successful access request");
      }
      const firstSuccess = successful[0];
      const pending = await prisma.eventAccessRequest.findMany({
        where: {
          eventId,
          requesterUserId: requesterId,
          status: "SUBMITTED"
        }
      });
      expect(pending).toHaveLength(1);

      await withdrawRequest(firstSuccess.value.id, requesterId);

      const retry = await submitRequest(
        eventId,
        requesterId,
        "I would like to request access again."
      );
      expect(retry.status).toBe("SUBMITTED");
      expect(retry.id).not.toBe(firstSuccess.value.id);
    }
  );
});
