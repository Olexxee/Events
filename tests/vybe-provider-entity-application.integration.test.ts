import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connectDatabase,
  disconnectDatabase,
  getPrismaClient
} from "../src/infrastructure/database/prisma.js";
import {
  getProviderEntityEvidenceForReviewerDownload,
  recordProviderEntityEvidenceDownloadOutcome
} from "../src/modules/vybe-provider/vybe-provider-entity-evidence.db.js";
import {
  reviewProviderEntityApplication,
  listProviderEntityApplications,
  listProviderEntityApplicationReviewQueue,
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

    async function createMaterial(userId: string, entityId: string) {
      await prisma.vybeProviderProfile.upsert({
        where: { providerEntityId: entityId },
        create: { providerEntityId: entityId },
        update: {},
        select: { id: true }
      });
      const suffix = crypto.randomUUID();
      return prisma.mediaAsset.create({
        data: {
          providerEntityId: entityId,
          organizationId: null,
          ownerUserId: userId,
          resourceType: "DOCUMENT",
          purpose: "VYBE_PROVIDER_EVIDENCE",
          accessScope: "PRIVATE_EVIDENCE",
          scanStatus: "CLEAN",
          status: "ACTIVE",
          publicId: `provider-verification/${suffix}`,
          cloudinaryAssetId: `asset-${suffix}`,
          secureUrl: null,
          format: "pdf",
          bytes: 1024,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          uploadedAt: new Date()
        }
      });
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

    it("attaches only clean Entity-owned Verification Materials and requires reviewer decisions before approval", async () => {
      const owner = await createUser();
      const reviewer = await createUser();
      const entity = await createEntity(owner.id);
      const material = await createMaterial(owner.id, entity.id);
      const submitted = await submitProviderEntityApplications({
        providerEntityId: entity.id,
        applicantUserId: owner.id,
        principal: { subjectId: owner.id, subjectType: "user" },
        categories: [
          {
            ...category(),
            evidence: [
              {
                evidenceType: "OPERATING_PERMIT",
                requirementReason:
                  "This category requires an applicable operating permit for the stated jurisdiction.",
                mediaAssetId: material.id
              }
            ]
          }
        ],
        supplyAuthorityAttested: true,
        termsAccepted: true
      });
      const application = submitted.applications[0];
      if (!application) throw new Error("Expected an application");
      const evidence = await prisma.vybeProviderEvidence.findFirstOrThrow({
        where: { applicationId: application.id }
      });
      expect(evidence).toMatchObject({
        mediaAssetId: material.id,
        status: "PENDING"
      });
      await expect(
        reviewProviderEntityApplication({
          applicationId: application.id,
          reviewerUserId: reviewer.id,
          decision: "APPROVED",
          reason:
            "Approval must wait until the submitted Verification Materials have been reviewed."
        })
      ).rejects.toMatchObject({
        code: "VYBE_PROVIDER_EVIDENCE_REVIEW_REQUIRED"
      });
      await reviewProviderEntityApplication({
        applicationId: application.id,
        reviewerUserId: reviewer.id,
        decision: "APPROVED",
        reason:
          "The category and its submitted Verification Materials meet the review requirements.",
        evidenceDecisions: [
          {
            evidenceId: evidence.id,
            status: "ACCEPTED",
            reason:
              "The submitted permit is valid for the declared service category and jurisdiction."
          }
        ]
      });
      const retrieved = await getProviderEntityEvidenceForReviewerDownload({
        applicationId: application.id,
        evidenceId: evidence.id,
        actorUserId: reviewer.id
      });
      expect(retrieved).toMatchObject({
        id: material.id,
        resourceType: "DOCUMENT",
        format: "pdf"
      });
      const authorizedAudit = await prisma.auditLog.findFirst({
        where: {
          actorId: reviewer.id,
          resourceId: evidence.id,
          action: "vybe.provider_entity_evidence.download"
        },
        orderBy: { occurredAt: "desc" }
      });
      expect(authorizedAudit?.outcome).toBe("authorized");
      await recordProviderEntityEvidenceDownloadOutcome({
        applicationId: application.id,
        evidenceId: evidence.id,
        actorUserId: reviewer.id,
        outcome: "success"
      });
      await recordProviderEntityEvidenceDownloadOutcome({
        applicationId: application.id,
        evidenceId: evidence.id,
        actorUserId: reviewer.id,
        outcome: "failed"
      });
      const downloadAudits = await prisma.auditLog.findMany({
        where: {
          actorId: reviewer.id,
          resourceId: evidence.id,
          action: "vybe.provider_entity_evidence.download"
        },
        orderBy: { occurredAt: "asc" },
        select: { outcome: true }
      });
      expect(downloadAudits.map((entry) => entry.outcome).sort()).toEqual([
        "authorized",
        "failed",
        "success"
      ]);
      await expect(
        getProviderEntityEvidenceForReviewerDownload({
          applicationId: application.id,
          evidenceId: evidence.id,
          actorUserId: owner.id
        })
      ).resolves.toBeNull();
    });

    it("rejects a Verification Material owned by a different Provider Entity", async () => {
      const owner = await createUser();
      const otherOwner = await createUser();
      const entity = await createEntity(owner.id);
      const otherEntity = await createEntity(otherOwner.id);
      const material = await createMaterial(otherOwner.id, otherEntity.id);
      await expect(
        submitProviderEntityApplications({
          providerEntityId: entity.id,
          applicantUserId: owner.id,
          principal: { subjectId: owner.id, subjectType: "user" },
          categories: [
            {
              ...category(),
              evidence: [
                {
                  evidenceType: "OPERATING_PERMIT",
                  requirementReason:
                    "This category requires an applicable operating permit for the stated jurisdiction.",
                  mediaAssetId: material.id
                }
              ]
            }
          ],
          supplyAuthorityAttested: true,
          termsAccepted: true
        })
      ).rejects.toMatchObject({
        code: "VYBE_PROVIDER_EVIDENCE_ASSET_INVALID"
      });
    });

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
      expect(
        result.applications.every(
          (item) =>
            item.termsVersion === "vybe-provider-v1" &&
            item.termsAcceptedAt instanceof Date
        )
      ).toBe(true);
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

    it("lists only open Provider Entity applications in stable cursor pages", async () => {
      const ownerOne = await createUser();
      const ownerTwo = await createUser();
      const ownerThree = await createUser();
      const entityOne = await createEntity(ownerOne.id);
      const entityTwo = await createEntity(ownerTwo.id);
      const entityThree = await createEntity(ownerThree.id);
      const first = await submit(ownerOne.id, entityOne.id);
      const second = await submit(ownerTwo.id, entityTwo.id);
      const third = await submit(ownerThree.id, entityThree.id);
      const firstApplication = first.applications[0];
      const secondApplication = second.applications[0];
      const thirdApplication = third.applications[0];
      if (!firstApplication || !secondApplication || !thirdApplication) {
        throw new Error("Expected submitted applications");
      }

      const pageOne = await listProviderEntityApplicationReviewQueue({ limit: 1 });
      expect(pageOne.applications).toHaveLength(1);
      expect(pageOne.nextCursor).toBe(pageOne.applications[0]?.id);

      const pageTwo = await listProviderEntityApplicationReviewQueue({
        limit: 1,
        cursor: pageOne.nextCursor ?? undefined
      });
      expect(pageTwo.applications).toHaveLength(1);
      expect(pageTwo.applications[0]?.id).not.toBe(pageOne.applications[0]?.id);

      const pageThree = await listProviderEntityApplicationReviewQueue({
        limit: 2,
        cursor: pageTwo.nextCursor ?? undefined
      });
      expect(pageThree.applications).toHaveLength(1);
      expect(pageThree.nextCursor).toBeNull();
      expect(
        new Set([
          ...pageOne.applications.map((item) => item.id),
          ...pageTwo.applications.map((item) => item.id),
          ...pageThree.applications.map((item) => item.id)
        ]).size
      ).toBe(3);

      await reviewProviderEntityApplication({
        applicationId: secondApplication.id,
        reviewerUserId: (await createUser()).id,
        decision: "REJECTED",
        reason: "This application does not meet the category requirements."
      });
      const remaining = await listProviderEntityApplicationReviewQueue({ limit: 100 });
      expect(remaining.applications.map((item) => item.id)).not.toContain(secondApplication.id);
      expect(remaining.applications.map((item) => item.id)).toContain(firstApplication.id);
      expect(remaining.applications.map((item) => item.id)).toContain(thirdApplication.id);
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
      const material = await createMaterial(owner.id, entity.id);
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
          "We can serve up to 120 guests and provide dedicated event-day operations.",
        evidence: [
          {
            evidenceType: "OPERATING_PERMIT",
            requirementReason:
              "This category requires an applicable operating permit for the stated jurisdiction.",
            mediaAssetId: material.id
          }
        ]
      });
      expect(response).toMatchObject({
        applicationId: application.id,
        authorUserId: owner.id
      });
      expect(
        await prisma.vybeProviderEvidence.findMany({
          where: { applicationId: application.id, status: "PENDING" }
        })
      ).toHaveLength(1);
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
