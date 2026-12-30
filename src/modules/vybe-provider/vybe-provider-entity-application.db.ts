import { randomUUID } from "node:crypto";
import type {
  Prisma,
  VybeCategory,
  VybeProviderApplicationStatus
} from "@prisma/client";
import type { AuthPrincipal } from "../../shared/security/auth.types.js";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { assertActiveVerifiedAccount } from "../identity/identity.contracts.js";
import { AppError } from "../../shared/errors/app-error.js";
import { enqueueOutboxMessage } from "../../shared/outbox/outbox.repository.js";
import { assertProviderEntityAuthority } from "./vybe-provider-entity.authorization.js";
import {
  assertProviderEntityApplicationEvidenceAssets,
  type ProviderEntityApplicationEvidenceInput
} from "./vybe-provider-entity-evidence.db.js";

const TERMS_VERSION = "vybe-provider-v1";
const OPEN_STATUSES: VybeProviderApplicationStatus[] = [
  "SUBMITTED",
  "UNDER_REVIEW",
  "NEEDS_INFORMATION"
];

type CategorySubmission = {
  category: VybeCategory;
  serviceDescription: string;
  supplyAuthorityStatement: string;
  locations: { city: string; state: string; country: string }[];
  evidence?: ProviderEntityApplicationEvidenceInput[];
};

export async function submitProviderEntityApplications(input: {
  providerEntityId: string;
  applicantUserId: string;
  principal: Pick<AuthPrincipal, "subjectId" | "subjectType">;
  categories: CategorySubmission[];
  supplyAuthorityAttested: true;
  termsAccepted: true;
}) {
  if (
    !input.supplyAuthorityAttested ||
    !input.termsAccepted ||
    input.categories.length < 1 ||
    input.categories.length > 3 ||
    new Set(input.categories.map((item) => item.category)).size !==
      input.categories.length ||
    input.categories.some(
      (item) => item.locations.length < 1 || item.locations.length > 10
    )
  ) {
    throw new AppError(
      "VYBE_PROVIDER_CATEGORY_SELECTION_INVALID",
      "Accept the provider terms and supply-authority declaration, then select one to three distinct categories with one to ten service locations each",
      400
    );
  }

  const prisma = getPrismaClient();
  const applicationGroupId = randomUUID();

  try {
    const applications = await prisma.$transaction(async (tx) => {
      await assertActiveVerifiedAccount(tx, input.applicantUserId);
      const entity = await assertProviderEntityAuthority(tx, {
        providerEntityId: input.providerEntityId,
        principal: input.principal,
        allowedStatuses: ["DRAFT", "SUBMITTED", "ACTIVE"]
      });

      const profile = await tx.vybeProviderProfile.upsert({
        where: { providerEntityId: entity.id },
        create: { providerEntityId: entity.id },
        update: {},
        select: { id: true }
      });
      const created = [];

      const submittedAssetIds = input.categories.flatMap((item) =>
        (item.evidence ?? []).map((entry) => entry.mediaAssetId)
      );
      if (new Set(submittedAssetIds).size !== submittedAssetIds.length) {
        throw new AppError(
          "VYBE_PROVIDER_EVIDENCE_ASSET_REUSED",
          "Each Verification Material can only be attached once",
          409
        );
      }
      for (const item of input.categories) {
        await assertProviderEntityApplicationEvidenceAssets(tx, {
          providerEntityId: entity.id,
          applicantUserId: input.applicantUserId,
          evidence: item.evidence ?? []
        });
        if (profile) {
          await tx.vybeProviderApproval.updateMany({
            where: {
              providerProfileId: profile.id,
              category: item.category,
              status: "ACTIVE",
              expiresAt: { lte: new Date() }
            },
            data: { status: "EXPIRED" }
          });
        }

        const approval = profile
          ? await tx.vybeProviderApproval.findFirst({
              where: {
                providerProfileId: profile.id,
                category: item.category,
                status: { in: ["ACTIVE", "SUSPENDED", "REVOKED"] }
              },
              select: { status: true }
            })
          : null;

        if (approval) {
          throw new AppError(
            approval.status === "ACTIVE"
              ? "VYBE_PROVIDER_CATEGORY_ALREADY_APPROVED"
              : "VYBE_PROVIDER_CATEGORY_RESTRICTED",
            "This Provider Entity already has an active, suspended, or revoked approval for the selected category",
            409
          );
        }

        const application = await tx.vybeProviderApplication.create({
          data: {
            providerEntityId: entity.id,
            applicantUserId: input.applicantUserId,
            applicationGroupId,
            category: item.category,
            serviceDescription: item.serviceDescription,
            supplyAuthorityStatement: item.supplyAuthorityStatement,
            supplyAuthorityAttested: true,
            termsVersion: TERMS_VERSION,
            termsAcceptedAt: new Date(),
            locations: { create: item.locations },
            ...(item.evidence?.length
              ? { evidence: { create: item.evidence } }
              : {})
          },
          include: {
            locations: true,
            evidence: {
              select: {
                id: true,
                evidenceType: true,
                requirementReason: true,
                mediaAssetId: true,
                status: true,
                reviewedAt: true,
                reviewReason: true,
                createdAt: true
              }
            }
          }
        });

        await tx.auditLog.create({
          data: {
            actorId: input.applicantUserId,
            actorType: "user",
            action: "vybe.provider_entity_application.submitted",
            resourceType: "vybe_provider_application",
            resourceId: application.id,
            metadata: {
              applicationGroupId,
              providerEntityId: entity.id,
              category: item.category,
              locationCount: item.locations.length
            }
          }
        });

        await enqueueOutboxMessage(tx, {
          aggregateType: "vybe_provider_application",
          aggregateId: application.id,
          eventType: "vybe.provider_application.submitted.v1",
          deduplicationKey: `vybe.provider_application:${application.id}:submitted`,
          payload: {
            applicationId: application.id,
            applicationGroupId,
            providerEntityId: entity.id,
            category: item.category
          }
        });
        created.push(application);
      }

      if (entity.status === "DRAFT") {
        const changed = await tx.vybeProviderEntity.updateMany({
          where: { id: entity.id, status: "DRAFT" },
          data: { status: "SUBMITTED", version: { increment: 1 } }
        });
        if (changed.count !== 1) {
          const current = await tx.vybeProviderEntity.findUnique({
            where: { id: entity.id },
            select: { status: true }
          });
          if (!current || !["SUBMITTED", "ACTIVE"].includes(current.status)) {
            throw new AppError(
              "PROVIDER_ENTITY_STATUS_CONFLICT",
              "The Provider Entity changed while the application was being submitted",
              409
            );
          }
        }
      }
      return created;
    });
    return { applicationGroupId, applications };
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new AppError(
        "VYBE_PROVIDER_APPLICATION_ALREADY_OPEN",
        "An application for one or more selected categories is already being processed",
        409
      );
    }
    throw error;
  }
}

export async function listProviderEntityApplicationReviewQueue(input: {
  limit: number;
  cursor?: string;
  providerEntityId?: string;
}) {
  const prisma = getPrismaClient();
  const rows = await prisma.vybeProviderApplication.findMany({
    where: {
      providerEntityId: input.providerEntityId ?? { not: null },
      status: { in: OPEN_STATUSES }
    },
    include: {
      providerEntity: {
        select: {
          id: true,
          ownershipType: true,
          displayName: true,
          status: true
        }
      },
      locations: true,
      evidence: {
        select: {
          id: true,
          evidenceType: true,
          requirementReason: true,
          mediaAssetId: true,
          status: true,
          reviewedAt: true,
          reviewReason: true,
          createdAt: true
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }]
      },
      reviews: {
        select: {
          reviewerUserId: true,
          action: true,
          reason: true,
          createdAt: true
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }]
      },
      responses: {
        select: {
          id: true,
          authorUserId: true,
          message: true,
          createdAt: true
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }]
      }
    },
    orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
    take: input.limit + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {})
  });
  const hasMore = rows.length > input.limit;
  const applications = hasMore ? rows.slice(0, input.limit) : rows;
  return {
    applications,
    nextCursor: hasMore ? (applications.at(-1)?.id ?? null) : null
  };
}

export async function reviewProviderEntityApplication(input: {
  applicationId: string;
  reviewerUserId: string;
  decision: "UNDER_REVIEW" | "NEEDS_INFORMATION" | "APPROVED" | "REJECTED";
  reason: string;
  conditions?: string[];
  expiresAt?: string;
  evidenceDecisions?: {
    evidenceId: string;
    status: "ACCEPTED" | "REJECTED";
    reason: string;
  }[];
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const application = await tx.vybeProviderApplication.findUnique({
      where: { id: input.applicationId },
      include: { locations: true, providerEntity: true }
    });
    if (
      !application ||
      !application.providerEntityId ||
      !application.providerEntity
    ) {
      throw new AppError(
        "VYBE_PROVIDER_APPLICATION_NOT_FOUND",
        "Provider Entity application was not found",
        404
      );
    }
    const entity = application.providerEntity;
    if (!["SUBMITTED", "ACTIVE"].includes(entity.status)) {
      throw new AppError(
        "PROVIDER_ENTITY_STATUS_RESTRICTED",
        "A suspended or closed Provider Entity cannot receive an application decision",
        409
      );
    }
    const entityLock = await tx.vybeProviderEntity.updateMany({
      where: {
        id: entity.id,
        status: { in: ["SUBMITTED", "ACTIVE"] }
      },
      data: { version: { increment: 1 } }
    });
    if (entityLock.count !== 1) {
      throw new AppError(
        "PROVIDER_ENTITY_STATUS_RESTRICTED",
        "The Provider Entity changed state while the application was being reviewed",
        409
      );
    }
    if (
      application.applicantUserId === input.reviewerUserId ||
      entity.individualOwnerUserId === input.reviewerUserId ||
      entity.representativeUserId === input.reviewerUserId
    ) {
      throw new AppError(
        "VYBE_PROVIDER_SELF_REVIEW_FORBIDDEN",
        "The applicant and Provider Entity controller cannot review this application",
        403
      );
    }
    if (!OPEN_STATUSES.includes(application.status)) {
      throw new AppError(
        "VYBE_PROVIDER_APPLICATION_NOT_REVIEWABLE",
        "This Provider Entity application is already final",
        409
      );
    }
    for (const decision of input.evidenceDecisions ?? []) {
      const changedEvidence = await tx.vybeProviderEvidence.updateMany({
        where: {
          id: decision.evidenceId,
          applicationId: application.id,
          status: "PENDING"
        },
        data: {
          status: decision.status,
          reviewedByUserId: input.reviewerUserId,
          reviewedAt: new Date(),
          reviewReason: decision.reason
        }
      });
      if (changedEvidence.count !== 1) {
        throw new AppError(
          "VYBE_PROVIDER_EVIDENCE_NOT_REVIEWABLE",
          "One or more Verification Materials are missing, already reviewed, or do not belong to this application",
          409
        );
      }
    }
    if (
      input.decision === "APPROVED" &&
      input.expiresAt &&
      new Date(input.expiresAt).getTime() <= Date.now()
    ) {
      throw new AppError(
        "VYBE_PROVIDER_APPROVAL_EXPIRY_INVALID",
        "Approval expiry must be in the future",
        400
      );
    }

    const changed = await tx.vybeProviderApplication.updateMany({
      where: {
        id: application.id,
        providerEntityId: entity.id,
        status: { in: OPEN_STATUSES }
      },
      data: {
        status: input.decision,
        reviewedAt: new Date(),
        decisionReason: input.reason
      }
    });
    if (changed.count !== 1) {
      throw new AppError(
        "VYBE_PROVIDER_APPLICATION_REVIEW_CONFLICT",
        "This application changed while the review decision was being saved",
        409
      );
    }

    let approvalId: string | undefined;
    if (input.decision === "APPROVED") {
      const evidenceRows = await tx.vybeProviderEvidence.findMany({
        where: {
          applicationId: application.id,
          status: { not: "SUPERSEDED" }
        },
        select: { status: true }
      });
      if (evidenceRows.some((item) => item.status !== "ACCEPTED")) {
        throw new AppError(
          "VYBE_PROVIDER_EVIDENCE_REVIEW_REQUIRED",
          "All submitted Verification Materials must be accepted before approval",
          409
        );
      }
      const profile = await tx.vybeProviderProfile.upsert({
        where: { providerEntityId: entity.id },
        create: { providerEntityId: entity.id },
        update: {}
      });
      const prior = await tx.vybeProviderApproval.findFirst({
        where: {
          providerProfileId: profile.id,
          category: application.category,
          status: { in: ["ACTIVE", "SUSPENDED", "REVOKED"] }
        },
        select: { id: true }
      });
      if (prior) {
        throw new AppError(
          "VYBE_PROVIDER_CATEGORY_RESTRICTED",
          "An existing approval prevents this application from being approved",
          409
        );
      }
      const approval = await tx.vybeProviderApproval.create({
        data: {
          applicationId: application.id,
          providerProfileId: profile.id,
          category: application.category,
          locations: application.locations.map(({ city, state, country }) => ({
            city,
            state,
            country
          })) as Prisma.InputJsonValue,
          conditions: (input.conditions ?? []) as Prisma.InputJsonValue,
          approvedByUserId: input.reviewerUserId,
          ...(input.expiresAt ? { expiresAt: new Date(input.expiresAt) } : {})
        }
      });
      approvalId = approval.id;
      if (entity.status === "SUBMITTED") {
        await tx.vybeProviderEntity.updateMany({
          where: { id: entity.id, status: "SUBMITTED" },
          data: { status: "ACTIVE", version: { increment: 1 } }
        });
      }
    }

    const action =
      input.decision === "UNDER_REVIEW"
        ? "REVIEW_STARTED"
        : input.decision === "NEEDS_INFORMATION"
          ? "INFORMATION_REQUESTED"
          : input.decision;
    const review = await tx.vybeProviderReview.create({
      data: {
        applicationId: application.id,
        reviewerUserId: input.reviewerUserId,
        action,
        reason: input.reason
      }
    });
    await enqueueOutboxMessage(tx, {
      aggregateType: "vybe_provider_application",
      aggregateId: application.id,
      eventType: "vybe.provider_application.reviewed.v1",
      deduplicationKey: `vybe.provider_application:${application.id}:review:${review.id}`,
      payload: {
        applicationId: application.id,
        providerEntityId: entity.id,
        category: application.category,
        decision: input.decision,
        reviewId: review.id
      }
    });
    if (approvalId) {
      await enqueueOutboxMessage(tx, {
        aggregateType: "vybe_provider_approval",
        aggregateId: approvalId,
        eventType: "vybe.provider_approval.granted.v1",
        deduplicationKey: `vybe.provider_approval:${approvalId}:granted`,
        payload: {
          approvalId,
          applicationId: application.id,
          providerEntityId: entity.id,
          category: application.category
        }
      });
    }
    await tx.auditLog.create({
      data: {
        actorId: input.reviewerUserId,
        actorType: "user",
        action: `vybe.provider_entity_application.${input.decision.toLowerCase()}`,
        resourceType: "vybe_provider_application",
        resourceId: application.id,
        metadata: {
          providerEntityId: entity.id,
          category: application.category,
          reason: input.reason
        }
      }
    });
    return tx.vybeProviderApplication.findUniqueOrThrow({
      where: { id: application.id },
      select: {
        id: true,
        providerEntityId: true,
        category: true,
        status: true,
        reviewedAt: true,
        decisionReason: true
      }
    });
  });
}

export async function respondToProviderEntityApplication(input: {
  applicationId: string;
  applicantUserId: string;
  principal: Pick<AuthPrincipal, "subjectId" | "subjectType">;
  message: string;
  evidence?: ProviderEntityApplicationEvidenceInput[];
}) {
  const message = input.message.trim();
  if (message.length < 20 || message.length > 3000) {
    throw new AppError(
      "VYBE_PROVIDER_APPLICATION_RESPONSE_INVALID",
      "The response must contain between 20 and 3000 characters",
      400
    );
  }

  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const application = await tx.vybeProviderApplication.findUnique({
      where: { id: input.applicationId },
      select: {
        id: true,
        applicantUserId: true,
        providerEntityId: true,
        status: true
      }
    });
    if (!application || !application.providerEntityId) {
      throw new AppError(
        "VYBE_PROVIDER_APPLICATION_NOT_FOUND",
        "Provider Entity application was not found",
        404
      );
    }
    if (application.applicantUserId !== input.applicantUserId) {
      throw new AppError(
        "VYBE_PROVIDER_APPLICATION_FORBIDDEN",
        "Only the applicant may respond to this Provider Entity application",
        403
      );
    }
    if (application.status !== "NEEDS_INFORMATION") {
      throw new AppError(
        "VYBE_PROVIDER_APPLICATION_RESPONSE_NOT_REQUESTED",
        "A response can only be submitted after the review team requests information",
        409
      );
    }

    await assertActiveVerifiedAccount(tx, input.applicantUserId);
    await assertProviderEntityAuthority(tx, {
      providerEntityId: application.providerEntityId,
      principal: input.principal,
      allowedStatuses: ["SUBMITTED", "ACTIVE"]
    });

    await assertProviderEntityApplicationEvidenceAssets(tx, {
      providerEntityId: application.providerEntityId,
      applicantUserId: input.applicantUserId,
      evidence: input.evidence ?? []
    });
    for (const item of input.evidence ?? []) {
      await tx.vybeProviderEvidence.updateMany({
        where: {
          applicationId: application.id,
          evidenceType: item.evidenceType,
          status: {
            in: ["PENDING", "ACCEPTED", "REJECTED", "REUPLOAD_REQUIRED"]
          }
        },
        data: { status: "SUPERSEDED" }
      });
    }
    if (input.evidence?.length) {
      await tx.vybeProviderEvidence.createMany({
        data: input.evidence.map((item) => ({
          applicationId: application.id,
          ...item
        }))
      });
    }

    const changed = await tx.vybeProviderApplication.updateMany({
      where: {
        id: application.id,
        providerEntityId: application.providerEntityId,
        applicantUserId: input.applicantUserId,
        status: "NEEDS_INFORMATION"
      },
      data: { status: "SUBMITTED" }
    });
    if (changed.count !== 1) {
      throw new AppError(
        "VYBE_PROVIDER_APPLICATION_RESPONSE_CONFLICT",
        "This application changed while the response was being submitted",
        409
      );
    }

    const response = await tx.vybeProviderApplicationResponse.create({
      data: {
        applicationId: application.id,
        authorUserId: input.applicantUserId,
        message
      },
      select: {
        id: true,
        applicationId: true,
        authorUserId: true,
        message: true,
        createdAt: true
      }
    });
    await tx.auditLog.create({
      data: {
        actorId: input.applicantUserId,
        actorType: "user",
        action: "vybe.provider_entity_application.response_submitted",
        resourceType: "vybe_provider_application",
        resourceId: application.id,
        metadata: {
          providerEntityId: application.providerEntityId,
          evidenceCount: input.evidence?.length ?? 0
        }
      }
    });
    await enqueueOutboxMessage(tx, {
      aggregateType: "vybe_provider_application",
      aggregateId: application.id,
      eventType: "vybe.provider_application.response_submitted.v1",
      deduplicationKey: `vybe.provider_application:${application.id}:response:${response.id}`,
      payload: {
        applicationId: application.id,
        providerEntityId: application.providerEntityId,
        responseId: response.id,
        evidenceCount: input.evidence?.length ?? 0
      }
    });
    return response;
  });
}

export async function listProviderEntityApplications(input: {
  providerEntityId: string;
  principal: Pick<AuthPrincipal, "subjectId" | "subjectType">;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const entity = await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: input.principal,
      allowedStatuses: ["DRAFT", "SUBMITTED", "ACTIVE", "SUSPENDED", "CLOSED"]
    });
    return tx.vybeProviderApplication.findMany({
      where: { providerEntityId: entity.id },
      include: {
        locations: true,
        evidence: {
          select: {
            id: true,
            evidenceType: true,
            requirementReason: true,
            mediaAssetId: true,
            status: true,
            reviewedAt: true,
            reviewReason: true,
            createdAt: true
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }]
        },
        reviews: {
          select: {
            reviewerUserId: true,
            action: true,
            reason: true,
            createdAt: true
          },
          orderBy: { createdAt: "asc" }
        },
        responses: {
          select: {
            id: true,
            authorUserId: true,
            message: true,
            createdAt: true
          },
          orderBy: { createdAt: "asc" }
        }
      },
      orderBy: [{ submittedAt: "desc" }, { id: "asc" }]
    });
  });
}
