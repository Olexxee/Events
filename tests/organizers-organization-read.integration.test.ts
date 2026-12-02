import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  listOrganizationOrganizerApplications
} from "../src/modules/organizers/organizers.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "organization-scoped organizer application reads",
  () => {
    beforeAll(async () => {
      await connectDatabase();
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    async function createOrganization(
      role: "OWNER" | "ADMIN" | "MEMBER" = "OWNER"
    ) {
      const user = await prisma.user.create({
        data: { email: `organizer-read-${crypto.randomUUID()}@events.test` }
      });
      const organization = await prisma.organization.create({
        data: {
          name: "Organizer Read Test",
          slug: `organizer-read-${crypto.randomUUID()}`,
          createdById: user.id,
          memberships: {
            create: { userId: user.id, role, status: "ACTIVE" }
          }
        }
      });
      return { user, organization };
    }

    it(
      "allows active owners and admins to read organization application history",
      async () => {
        const { user, organization } = await createOrganization();
        const admin = await prisma.user.create({
          data: { email: `organizer-admin-${crypto.randomUUID()}@events.test` }
        });
        await prisma.organizationMembership.create({
          data: {
            organizationId: organization.id,
            userId: admin.id,
            role: "ADMIN",
            status: "ACTIVE"
          }
        });
        const application = await prisma.organizerApplication.create({
          data: {
            organizationId: organization.id,
            applicantUserId: user.id,
            applicationMessage:
              "We organize recurring community and cultural events."
          }
        });

        const [ownerResults, adminResults] = await Promise.all([
          listOrganizationOrganizerApplications({
            organizationId: organization.id,
            actorUserId: user.id
          }),
          listOrganizationOrganizerApplications({
            organizationId: organization.id,
            actorUserId: admin.id
          })
        ]);

        expect(ownerResults).toHaveLength(1);
        expect(adminResults).toHaveLength(1);
        expect(ownerResults[0]).toMatchObject({
          id: application.id,
          organizationId: organization.id,
          status: "SUBMITTED"
        });
        expect(ownerResults[0]).not.toHaveProperty("applicationMessage");
        expect(ownerResults[0]).not.toHaveProperty("applicantUserId");
      }
    );

    it("rejects active members without owner or admin authority", async () => {
      const { organization } = await createOrganization();
      const member = await prisma.user.create({
        data: { email: `organizer-member-${crypto.randomUUID()}@events.test` }
      });
      await prisma.organizationMembership.create({
        data: {
          organizationId: organization.id,
          userId: member.id,
          role: "MEMBER",
          status: "ACTIVE"
        }
      });

      await expect(
        listOrganizationOrganizerApplications({
          organizationId: organization.id,
          actorUserId: member.id
        })
      ).rejects.toMatchObject({ code: "ORGANIZATION_AUTHORITY_REQUIRED" });
    });

    it("rejects former organization members", async () => {
      const { user, organization } = await createOrganization();
      await prisma.organizationMembership.update({
        where: {
          organizationId_userId: {
            organizationId: organization.id,
            userId: user.id
          }
        },
        data: { status: "REMOVED" }
      });

      await expect(
        listOrganizationOrganizerApplications({
          organizationId: organization.id,
          actorUserId: user.id
        })
      ).rejects.toMatchObject({ code: "ORGANIZATION_AUTHORITY_REQUIRED" });
    });
  }
);
