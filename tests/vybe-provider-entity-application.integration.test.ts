import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  reviewProviderEntityApplication,
  listProviderEntityApplications,
  respondToProviderEntityApplication,
  submitProviderEntityApplications
} from "../src/modules/vybe-provider/vybe-provider-entity-application.db.js";

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = getPrismaClient();

describe.skipIf(!enabled)(
  "Vybe Provider Entity application PostgreSQL integration",
  () => {
    beforeAll(async () => {
      await connectDatabase();
    });

    afterAll(async () => {
      await disconnectDatabase();
    });

    async function createUser(verified = true) {
      return prisma.user.create({
        data: {
          email: `provider-entity-application-${crypto.randomUUID()}@events.test`,
          ...(verified ? { emailVerifiedAt: new Date() } : {})
        }
      });
    }

    async function createEntity(userId: string) {
      return prisma.vybeProviderEntity.create({
        data: {
          ownershipType: "INDIVIDUAL",
          displayName: "Independent service provider",
          individualOwnerUserId: userId
        }
      });
    }

    function category(categoryName: "DINING" | "DRINKS" = "DINING") {
      return {
        category: categoryName,
        serviceDescription:
          "We provide curated dining and hospitality services for private events.",
        supplyAuthorityStatement:
          "I own and operate this provider business and have authority to offer these services.",
        locations: [{ city: "Ile-Ife", state: "Osun", country: "Nigeria" }]
      };
    }

    async function submit(userId: string, entityId: string) {
      return submitProviderEntityApplications({
        providerEntityId: entityId,
        applicantUserId: userId,
        principal: { subjectId: userId, subjectType: "user" },
        categories: [category()],
        supplyAuthorityAttested: true,
        termsAccepted: true
      });
    }

    it("submits multiple categories under one entity and transitions DRAFT to SUBMITTED", async () => {
      const user = await createUser();
      const entity = await createEntity(user.id);
      const result = await submitProviderEntityApplications({
        providerEntityId: entity.id,
        applicantUserId: user.id,
        principal: { subjectId: user.id, subjectType: "user" },
        categories: [category("DINING"), category("DRINKS")],
        supplyAuthorityAttested: true,
        termsAccepted: true
      });

      expect(result.applications).toHaveLength(2);
      expect(result.applications.map((item) => item.providerEntityId)).toEqual([
        entity.id,
        entity.id
      ]);
      expect(
        result.applications.every((item) => item.organizationId === null)
      ).toBe(true);
      expect(
        new Set(result.applications.map((item) => item.applicationGroupId))
      ).toEqual(new Set([result.applicationGroupId]));
      expect(
        await prisma.vybeProviderEntity.findUniqueOrThrow({
          where: { id: entity.id },
          select: { status: true }
        })
      ).toEqual({ status: "SUBMITTED" });
      expect(
        await prisma.outboxMessage.count({
          where: {
            aggregateType: "vybe_provider_application",
            aggregateId: { in: result.applications.map((item) => item.id) },
            eventType: "vybe.provider_application.submitted.v1"
          }
        })
      ).toBe(2);
    });

    it("lists applications only to the current accountable controller", async () => {
      const owner = await createUser();
      const outsider = await createUser();
      const entity = await createEntity(owner.id);
      const { applications } = await submit(owner.id, entity.id);
      expect(
        await listProviderEntityApplications({
          providerEntityId: entity.id,
          principal: { subjectId: owner.id, subjectType: "user" }
        })
      ).toHaveLength(1);

      await expect(
        listProviderEntityApplications({
          providerEntityId: entity.id,
          principal: { subjectId: outsider.id, subjectType: "user" }
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });
      expect(applications[0]?.providerEntityId).toBe(entity.id);
    });

    it("requires a verified account and the accountable entity controller", async () => {
      const owner = await createUser(false);
      const entity = await createEntity(owner.id);
      await expect(submit(owner.id, entity.id)).rejects.toMatchObject({
        code: "VERIFIED_ACTIVE_ACCOUNT_REQUIRED"
      });

      const outsider = await createUser();
      await expect(
        submitProviderEntityApplications({
          providerEntityId: entity.id,
          applicantUserId: outsider.id,
          principal: { subjectId: outsider.id, subjectType: "user" },
          categories: [category()],
          supplyAuthorityAttested: true,
          termsAccepted: true
        })
      ).rejects.toMatchObject({ code: "PROVIDER_ENTITY_ACCESS_DENIED" });
    });

    it("rejects duplicate open category applications", async () => {
      const user = await createUser();
      const entity = await createEntity(user.id);
      await submit(user.id, entity.id);
      await expect(submit(user.id, entity.id)).rejects.toMatchObject({
        code: "VYBE_PROVIDER_APPLICATION_ALREADY_OPEN"
      });
    });

    it("rejects entity controller self-review and approves independently", async () => {
      const owner = await createUser();
      const reviewer = await createUser();
      const entity = await createEntity(owner.id);
      const { applications } = await submit(owner.id, entity.id);
      const application = applications[0];
      if (!application) throw new Error("Expected an application");

      await expect(
        reviewProviderEntityApplication({
          applicationId: application.id,
          reviewerUserId: owner.id,
          decision: "APPROVED",
          reason: "Self review should never be allowed for this entity."
        })
      ).rejects.toMatchObject({ code: "VYBE_PROVIDER_SELF_REVIEW_FORBIDDEN" });

      const approved = await reviewProviderEntityApplication({
        applicationId: application.id,
        reviewerUserId: reviewer.id,
        decision: "APPROVED",
        reason:
          "The provider category and operating information are acceptable."
      });
      expect(approved).toMatchObject({
        id: application.id,
        providerEntityId: entity.id,
        status: "APPROVED"
      });

      const profile = await prisma.vybeProviderProfile.findUniqueOrThrow({
        where: { providerEntityId: entity.id },
        include: { approvals: true }
      });
      expect(profile.approvals).toHaveLength(1);
      expect(profile.approvals[0]).toMatchObject({
        category: "DINING",
        status: "ACTIVE",
        approvedByUserId: reviewer.id
      });
      expect(
        await prisma.vybeProviderEntity.findUniqueOrThrow({
          where: { id: entity.id },
          select: { status: true }
        })
      ).toEqual({ status: "ACTIVE" });
    });

    it("accepts an applicant response only after information is requested and returns the application to the review queue", async () => {
      const owner = await createUser();
      const reviewer = await createUser();
      const entity = await createEntity(owner.id);
      const { applications } = await submit(owner.id, entity.id);
      const application = applications[0];
      if (!application) throw new Error("Expected an application");

      await expect(
        respondToProviderEntityApplication({
          applicationId: application.id,
          applicantUserId: owner.id,
          principal: { subjectId: owner.id, subjectType: "user" },
          message:
            "This response should be rejected because no information was requested."
        })
      ).rejects.toMatchObject({
        code: "VYBE_PROVIDER_APPLICATION_RESPONSE_NOT_REQUESTED"
      });

      await reviewProviderEntityApplication({
        applicationId: application.id,
        reviewerUserId: reviewer.id,
        decision: "NEEDS_INFORMATION",
        reason:
          "Please clarify the service capacity and operational arrangements."
      });

      const response = await respondToProviderEntityApplication({
        applicationId: application.id,
        applicantUserId: owner.id,
        principal: { subjectId: owner.id, subjectType: "user" },
        message:
          "We can serve up to 120 guests and provide dedicated event-day operations."
      });
      expect(response).toMatchObject({
        applicationId: application.id,
        authorUserId: owner.id
      });
      expect(
        await prisma.vybeProviderApplication.findUniqueOrThrow({
          where: { id: application.id },
          select: { status: true }
        })
      ).toEqual({ status: "SUBMITTED" });
      expect(
        await prisma.vybeProviderApplicationResponse.findMany({
          where: { applicationId: application.id }
        })
      ).toHaveLength(1);
      expect(
        await prisma.outboxMessage.findFirst({
          where: {
            aggregateId: application.id,
            eventType: "vybe.provider_application.response_submitted.v1"
          }
        })
      ).not.toBeNull();
    });

    it("does not downgrade an ACTIVE entity when another category is approved", async () => {
      const owner = await createUser();
      const reviewer = await createUser();
      const entity = await createEntity(owner.id);
      const first = await submit(owner.id, entity.id);
      const firstApplication = first.applications[0];
      if (!firstApplication) throw new Error("Expected first application");

      await reviewProviderEntityApplication({
        applicationId: firstApplication.id,
        reviewerUserId: reviewer.id,
        decision: "APPROVED",
        reason:
          "The initial provider category satisfies the review requirements."
      });

      const second = await submitProviderEntityApplications({
        providerEntityId: entity.id,
        applicantUserId: owner.id,
        principal: { subjectId: owner.id, subjectType: "user" },
        categories: [category("DRINKS")],
        supplyAuthorityAttested: true,
        termsAccepted: true
      });
      const secondApplication = second.applications[0];
      if (!secondApplication) throw new Error("Expected second application");

      await reviewProviderEntityApplication({
        applicationId: secondApplication.id,
        reviewerUserId: reviewer.id,
        decision: "APPROVED",
        reason:
          "The second provider category satisfies the review requirements."
      });

      expect(
        await prisma.vybeProviderEntity.findUniqueOrThrow({
          where: { id: entity.id },
          select: { status: true }
        })
      ).toEqual({ status: "ACTIVE" });
    });
  }
);
