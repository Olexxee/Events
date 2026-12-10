import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import { decideOrganizerApplication } from "../src/modules/organizers/organizers.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)("organizer application review independence", () => {
  beforeAll(async () => {
    await connectDatabase();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  async function createApplication() {
    const applicant = await prisma.user.create({
      data: { email: `organizer-applicant-${crypto.randomUUID()}@events.test` }
    });
    const reviewer = await prisma.user.create({
      data: { email: `organizer-reviewer-${crypto.randomUUID()}@events.test` }
    });
    const organization = await prisma.organization.create({
      data: {
        name: "Organizer Review Test",
        slug: `organizer-review-${crypto.randomUUID()}`,
        createdById: applicant.id,
        memberships: {
          create: { userId: applicant.id, role: "OWNER", status: "ACTIVE" }
        }
      }
    });
    const application = await prisma.organizerApplication.create({
      data: {
        organizationId: organization.id,
        applicantUserId: applicant.id,
        applicationMessage: "We organize recurring community events."
      }
    });
    return { applicant, reviewer, application };
  }

  it("rejects an applicant attempting to review their own application", async () => {
    const { applicant, application } = await createApplication();

    await expect(
      decideOrganizerApplication({
        applicationId: application.id,
        reviewerUserId: applicant.id,
        decision: "APPROVED",
        reason: "The application meets all requirements."
      })
    ).rejects.toMatchObject({
      code: "ORGANIZER_APPLICATION_SELF_REVIEW_FORBIDDEN",
      statusCode: 403
    });

    const unchanged = await prisma.organizerApplication.findUniqueOrThrow({
      where: { id: application.id },
      select: { status: true, reviewedByUserId: true }
    });
    expect(unchanged).toMatchObject({
      status: "SUBMITTED",
      reviewedByUserId: null
    });
  });

  it("allows a different reviewer to decide an active application", async () => {
    const { reviewer, application } = await createApplication();

    const result = await decideOrganizerApplication({
      applicationId: application.id,
      reviewerUserId: reviewer.id,
      decision: "REJECTED",
      reason: "The submitted details do not meet requirements."
    });

    expect(result).toMatchObject({
      id: application.id,
      status: "REJECTED",
      reviewedByUserId: reviewer.id
    });
  });
});
