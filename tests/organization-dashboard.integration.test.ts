import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { getOrganizationDashboard } from "../src/modules/organization-dashboard/organization-dashboard.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Organization dashboard PostgreSQL integration",
  () => {
    let ownerId: string;
    let organizationId: string;

    beforeAll(async () => {
      await connectDatabase();
    });

    beforeEach(async () => {
      const owner = await prisma.user.create({
        data: {
          email: `dashboard-owner-${crypto.randomUUID()}@events.test`,
          emailVerifiedAt: new Date()
        }
      });
      ownerId = owner.id;
      const organization = await prisma.organization.create({
        data: {
          name: "Dashboard Integration Organizer",
          slug: `dashboard-${crypto.randomUUID()}`,
          createdById: ownerId,
          memberships: {
            create: { userId: ownerId, role: "OWNER", status: "ACTIVE" }
          }
        }
      });
      organizationId = organization.id;
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    it("returns organization, account, application and complete event counts", async () => {
      const dashboard = await getOrganizationDashboard({
        organizationId,
        userId: ownerId
      });

      expect(dashboard.organization).toMatchObject({
        id: organizationId,
        role: "OWNER",
        status: "ACTIVE"
      });
      expect(dashboard.account.emailVerified).toBe(true);
      expect(dashboard.organizer).toMatchObject({
        applicationStatus: null,
        publishingEligible: false
      });
      expect(dashboard.organizer.blockingReasons).toContainEqual(
        expect.objectContaining({ code: "ORGANIZER_APPLICATION_REQUIRED" })
      );
      expect(dashboard.events).toEqual({
        draft: 0,
        published: 0,
        upcoming: 0
      });
      expect(Number.isNaN(Date.parse(dashboard.generatedAt))).toBe(false);
    });

    it("does not grant publishing eligibility while organizer approval is pending", async () => {
      await prisma.organizerApplication.create({
        data: {
          organizationId,
          applicantUserId: ownerId,
          applicationMessage: "We organize community events.",
          status: "UNDER_REVIEW"
        }
      });

      const dashboard = await getOrganizationDashboard({
        organizationId,
        userId: ownerId
      });

      expect(dashboard.organizer.applicationStatus).toBe("UNDER_REVIEW");
      expect(dashboard.organizer.publishingEligible).toBe(false);
      expect(dashboard.organizer.blockingReasons).toContainEqual(
        expect.objectContaining({ code: "ORGANIZER_APPLICATION_PENDING" })
      );
    });

    it("preserves effective approval when a later application is rejected", async () => {
      await prisma.organizerApplication.create({
        data: {
          organizationId,
          applicantUserId: ownerId,
          applicationMessage: "Previously approved organizer.",
          status: "APPROVED",
          submittedAt: new Date("2026-01-01T10:00:00.000Z"),
          reviewedAt: new Date("2026-01-02T10:00:00.000Z"),
          decisionReason: "Approval remains active."
        }
      });
      await prisma.organizerApplication.create({
        data: {
          organizationId,
          applicantUserId: ownerId,
          applicationMessage: "A later application.",
          status: "REJECTED",
          submittedAt: new Date("2026-02-01T10:00:00.000Z"),
          reviewedAt: new Date("2026-02-02T10:00:00.000Z"),
          decisionReason: "This submission was rejected."
        }
      });

      const dashboard = await getOrganizationDashboard({
        organizationId,
        userId: ownerId
      });

      expect(dashboard.organizer).toMatchObject({
        applicationStatus: "REJECTED",
        authorizationStatus: "APPROVED",
        publishingEligible: true,
        blockingReasons: []
      });
    });

    it("lets an explicit later suspension override an earlier approval", async () => {
      await prisma.organizerApplication.create({
        data: {
          organizationId,
          applicantUserId: ownerId,
          applicationMessage: "Previously approved organizer.",
          status: "APPROVED",
          submittedAt: new Date("2026-01-01T10:00:00.000Z"),
          reviewedAt: new Date("2026-01-02T10:00:00.000Z")
        }
      });
      await prisma.organizerApplication.create({
        data: {
          organizationId,
          applicantUserId: ownerId,
          applicationMessage: "Explicit authorization suspension.",
          status: "SUSPENDED",
          submittedAt: new Date("2026-02-01T10:00:00.000Z"),
          reviewedAt: new Date("2026-02-02T10:00:00.000Z")
        }
      });

      const dashboard = await getOrganizationDashboard({
        organizationId,
        userId: ownerId
      });

      expect(dashboard.organizer).toMatchObject({
        applicationStatus: "SUSPENDED",
        authorizationStatus: "SUSPENDED",
        publishingEligible: false
      });
      expect(dashboard.organizer.blockingReasons).toContainEqual(
        expect.objectContaining({ code: "ORGANIZER_ACCESS_SUSPENDED" })
      );
    });

    it("rejects users without active owner or admin membership", async () => {
      const member = await prisma.user.create({
        data: { email: `dashboard-member-${crypto.randomUUID()}@events.test` }
      });
      await prisma.organizationMembership.create({
        data: {
          organizationId,
          userId: member.id,
          role: "MEMBER",
          status: "ACTIVE"
        }
      });

      await expect(
        getOrganizationDashboard({ organizationId, userId: member.id })
      ).rejects.toMatchObject({ code: "ORGANIZATION_DASHBOARD_FORBIDDEN" });
    });

    it("blocks publishing eligibility for an unverified account", async () => {
      await prisma.user.update({
        where: { id: ownerId },
        data: { emailVerifiedAt: null }
      });
      await prisma.organizerApplication.create({
        data: {
          organizationId,
          applicantUserId: ownerId,
          applicationMessage: "We organize community events.",
          status: "APPROVED",
          reviewedAt: new Date(),
          decisionReason: "Approved for event publishing."
        }
      });

      const dashboard = await getOrganizationDashboard({
        organizationId,
        userId: ownerId
      });

      expect(dashboard.account.emailVerified).toBe(false);
      expect(dashboard.organizer.publishingEligible).toBe(false);
      expect(dashboard.organizer.blockingReasons).toContainEqual(
        expect.objectContaining({ code: "EMAIL_VERIFICATION_REQUIRED" })
      );
    });
  }
);
