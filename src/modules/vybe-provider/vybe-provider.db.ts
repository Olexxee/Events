import { randomUUID } from "node:crypto";
import { requireOrganizationScope } from "./vybe-provider-ownership.js";
import type {
  Prisma,
  VybeCategory,
  VybeProviderApplicationStatus
} from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { assertPrivateEvidenceAssets } from "../media/media.db.js";
import { assertActiveVerifiedAccount } from "../identity/identity.contracts.js";
import {
  assertIndependentOrganizationReviewer,
  assertOrganizationAuthority
} from "../organizations/organizations.contracts.js";
import { AppError } from "../../shared/errors/app-error.js";
import { enqueueOutboxMessage } from "../../shared/outbox/outbox.repository.js";

const CURRENT_PROVIDER_TERMS_VERSION = "vybe-provider-v1";

const OPEN_APPLICATION_STATUSES: VybeProviderApplicationStatus[] = [
  "SUBMITTED",
  "UNDER_REVIEW",
  "NEEDS_INFORMATION"
];

export async function submitProviderApplications(input: {
  organizationId: string;
  applicantUserId: string;
  categories: {
    category: VybeCategory;
    serviceDescription: string;
    supplyAuthorityStatement: string;
    locations: { city: string; state: string; country: string }[];
    evidence?: {
      evidenceType: string;
      requirementReason: string;
      mediaAssetId: string;
    }[];
  }[];
  supplyAuthorityAttested: true;
  termsAccepted: true;
}) {
  if (!input.supplyAuthorityAttested || !input.termsAccepted) {
    throw new AppError(
      "VYBE_PROVIDER_ATTESTATION_REQUIRED",
      "Supply authority and provider terms must be explicitly accepted",
      400
    );
  }

  if (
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
      "Select one to three distinct categories and provide one to ten locations per category",
      400
    );
  }

  const prisma = getPrismaClient();
  const applicationGroupId = randomUUID();
  const allEvidence = input.categories.flatMap((item) => item.evidence ?? []);

  try {
    const applications = await prisma.$transaction(async (tx) => {
      await assertActiveVerifiedAccount(tx, input.applicantUserId);
      await assertOrganizationAuthority(tx, {
        organizationId: input.organizationId,
        userId: input.applicantUserId,
        allowedRoles: ["OWNER", "ADMIN"]
      });
      await assertPrivateEvidenceAssets(
        tx,
        input.organizationId,
        allEvidence,
        "VYBE_PROVIDER_EVIDENCE"
      );

      const providerProfile = await tx.vybeProviderProfile.findUnique({
        where: { organizationId: input.organizationId },
        select: { id: true }
      });
      const createdApplications = [];

      for (const service of input.categories) {
        if (providerProfile) {
          await tx.vybeProviderApproval.updateMany({
            where: {
              providerProfileId: providerProfile.id,
              category: service.category,
              status: "ACTIVE",
              expiresAt: { lte: new Date() }
            },
            data: { status: "EXPIRED" }
          });
        }

        const existingApproval = providerProfile
          ? await tx.vybeProviderApproval.findFirst({
              where: {
                providerProfileId: providerProfile.id,
                category: service.category,
                status: { in: ["ACTIVE", "SUSPENDED", "REVOKED"] }
              },
              select: { status: true }
            })
          : null;

        if (existingApproval) {
          throw new AppError(
            existingApproval.status === "ACTIVE"
              ? "VYBE_PROVIDER_CATEGORY_ALREADY_APPROVED"
              : "VYBE_PROVIDER_CATEGORY_RESTRICTED",
            existingApproval.status === "ACTIVE"
              ? "This organization is already approved for the selected Vybe category"
              : "This category is suspended or revoked and cannot be reapplied for without an administrative resolution",
            409
          );
        }

        const existingApplication = await tx.vybeProviderApplication.findFirst({
          where: {
            organizationId: input.organizationId,
            category: service.category,
            status: { in: OPEN_APPLICATION_STATUSES }
          },
          select: { id: true }
        });

        if (existingApplication) {
          throw new AppError(
            "VYBE_PROVIDER_APPLICATION_ALREADY_OPEN",
            "An application for this category is already being processed",
            409
          );
        }

        const application = await tx.vybeProviderApplication.create({
          data: {
            organizationId: input.organizationId,
            applicantUserId: input.applicantUserId,
            applicationGroupId,
            category: service.category,
            serviceDescription: service.serviceDescription,
            supplyAuthorityStatement: service.supplyAuthorityStatement,
            supplyAuthorityAttested: input.supplyAuthorityAttested,
            termsVersion: CURRENT_PROVIDER_TERMS_VERSION,
            termsAcceptedAt: new Date(),
            locations: { create: service.locations },
            ...(service.evidence?.length
              ? { evidence: { create: service.evidence } }
              : {})
          },
          include: {
            locations: true,
            evidence: {
              select: {
                id: true,
                evidenceType: true,
                requirementReason: true,
                status: true,
                createdAt: true
              }
            }
          }
        });

        await tx.auditLog.create({
          data: {
            actorId: input.applicantUserId,
            actorType: "user",
            action: "vybe.provider_application.submitted",
            resourceType: "vybe_provider_application",
            resourceId: application.id,
            metadata: {
              applicationGroupId,
              organizationId: input.organizationId,
              category: service.category,
              locationCount: service.locations.length,
              evidenceCount: service.evidence?.length ?? 0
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
            organizationId: requireOrganizationScope(
              application.organizationId
            ),
            category: application.category
          }
        });

        createdApplications.push(application);
      }

      return createdApplications;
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

export async function submitProviderApplication(input: {
  organizationId: string;
  applicantUserId: string;
  category: VybeCategory;
  serviceDescription: string;
  supplyAuthorityStatement: string;
  supplyAuthorityAttested: true;
  termsAccepted: true;
  locations: { city: string; state: string; country: string }[];
  evidence?: {
    evidenceType: string;
    requirementReason: string;
    mediaAssetId: string;
  }[];
}) {
  const result = await submitProviderApplications({
    organizationId: input.organizationId,
    applicantUserId: input.applicantUserId,
    categories: [
      {
        category: input.category,
        serviceDescription: input.serviceDescription,
        supplyAuthorityStatement: input.supplyAuthorityStatement,
        locations: input.locations,
        ...(input.evidence ? { evidence: input.evidence } : {})
      }
    ],
    supplyAuthorityAttested: input.supplyAuthorityAttested,
    termsAccepted: input.termsAccepted
  });
  return result.applications[0]!;
}

export async function listMyProviderApplications(userId: string) {
  return getPrismaClient().vybeProviderApplication.findMany({
    where: { applicantUserId: userId },
    include: {
      locations: true,
      evidence: {
        select: {
          id: true,
          evidenceType: true,
          requirementReason: true,
          status: true,
          reviewReason: true,
          createdAt: true
        }
      },
      reviews: {
        select: { action: true, reason: true, createdAt: true },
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
      },
      providerEntity: {
        select: {
          id: true,
          ownershipType: true,
          displayName: true,
          status: true
        }
      }
    },
    orderBy: { submittedAt: "desc" }
  });
}

export async function listProviderApplications(input: {
  limit: number;
  cursor?: string;
}) {
  const rows = await getPrismaClient().vybeProviderApplication.findMany({
    where: { status: { in: OPEN_APPLICATION_STATUSES } },
    include: {
      locations: true,
      evidence: {
        select: {
          id: true,
          evidenceType: true,
          requirementReason: true,
          status: true,
          reviewReason: true,
          createdAt: true
        }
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
      },
      providerEntity: {
        select: {
          id: true,
          ownershipType: true,
          displayName: true,
          status: true
        }
      },
      organization: { select: { id: true, name: true } }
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

export async function reviewProviderApplication(input: {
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
      include: { locations: true, evidence: true }
    });

    if (!application) {
      throw new AppError(
        "VYBE_PROVIDER_APPLICATION_NOT_FOUND",
        "Vybe provider application was not found",
        404
      );
    }

    if (application.applicantUserId === input.reviewerUserId) {
      throw new AppError(
        "VYBE_PROVIDER_SELF_REVIEW_FORBIDDEN",
        "Applicants cannot review or approve their own provider application",
        403
      );
    }

    await assertIndependentOrganizationReviewer(tx, {
      organizationId: requireOrganizationScope(application.organizationId),
      reviewerUserId: input.reviewerUserId
    });

    if (!OPEN_APPLICATION_STATUSES.includes(application.status)) {
      throw new AppError(
        "VYBE_PROVIDER_APPLICATION_NOT_REVIEWABLE",
        "This provider application is already final",
        409
      );
    }

    for (const evidenceDecision of input.evidenceDecisions ?? []) {
      const changed = await tx.vybeProviderEvidence.updateMany({
        where: {
          id: evidenceDecision.evidenceId,
          applicationId: application.id,
          status: "PENDING"
        },
        data: {
          status: evidenceDecision.status,
          reviewedByUserId: input.reviewerUserId,
          reviewedAt: new Date(),
          reviewReason: evidenceDecision.reason
        }
      });

      if (changed.count !== 1) {
        throw new AppError(
          "VYBE_PROVIDER_EVIDENCE_NOT_REVIEWABLE",
          "One or more evidence records are missing, already reviewed, or do not belong to this application",
          409
        );
      }
    }

    let approvedId: string | undefined;

    if (input.decision === "APPROVED") {
      if (
        input.expiresAt &&
        new Date(input.expiresAt).getTime() <= Date.now()
      ) {
        throw new AppError(
          "VYBE_PROVIDER_APPROVAL_EXPIRY_INVALID",
          "Approval expiry must be in the future",
          400
        );
      }

      const evidence = await tx.vybeProviderEvidence.findMany({
        where: {
          applicationId: application.id,
          status: { not: "SUPERSEDED" }
        },
        select: { status: true }
      });

      if (evidence.some((item) => item.status !== "ACCEPTED")) {
        throw new AppError(
          "VYBE_PROVIDER_EVIDENCE_REVIEW_REQUIRED",
          "All submitted evidence must be accepted before approval",
          409
        );
      }

      const profile = await tx.vybeProviderProfile.upsert({
        where: {
          organizationId: requireOrganizationScope(application.organizationId)
        },
        create: {
          organizationId: requireOrganizationScope(application.organizationId)
        },
        update: {}
      });

      await tx.vybeProviderApproval.updateMany({
        where: {
          providerProfileId: profile.id,
          category: application.category,
          status: "ACTIVE",
          expiresAt: { lte: new Date() }
        },
        data: { status: "EXPIRED" }
      });

      const existingRestrictedApproval =
        await tx.vybeProviderApproval.findFirst({
          where: {
            providerProfileId: profile.id,
            category: application.category,
            status: { in: ["ACTIVE", "SUSPENDED", "REVOKED"] }
          },
          select: { status: true }
        });

      if (existingRestrictedApproval) {
        throw new AppError(
          "VYBE_PROVIDER_CATEGORY_RESTRICTED",
          "An existing active, suspended, or revoked approval prevents this application from being approved",
          409
        );
      }

      const locations = application.locations.map(
        ({ city, state, country }) => ({
          city,
          state,
          country
        })
      );

      const approval = await tx.vybeProviderApproval.create({
        data: {
          applicationId: application.id,
          providerProfileId: profile.id,
          category: application.category,
          locations: locations as Prisma.InputJsonValue,
          conditions: (input.conditions ?? []) as Prisma.InputJsonValue,
          approvedByUserId: input.reviewerUserId,
          ...(input.expiresAt ? { expiresAt: new Date(input.expiresAt) } : {})
        }
      });
      approvedId = approval.id;
    }

    const status: VybeProviderApplicationStatus = input.decision;
    const updated = await tx.vybeProviderApplication.update({
      where: { id: application.id },
      data: {
        status,
        reviewedAt: new Date(),
        decisionReason: input.reason
      },
      select: {
        id: true,
        organizationId: true,
        category: true,
        status: true,
        reviewedAt: true,
        decisionReason: true
      }
    });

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
        organizationId: requireOrganizationScope(application.organizationId),
        category: application.category,
        decision: input.decision,
        reviewId: review.id
      }
    });

    if (approvedId) {
      await enqueueOutboxMessage(tx, {
        aggregateType: "vybe_provider_approval",
        aggregateId: approvedId,
        eventType: "vybe.provider_approval.granted.v1",
        deduplicationKey: `vybe.provider_approval:${approvedId}:granted`,
        payload: {
          approvalId: approvedId,
          applicationId: application.id,
          organizationId: requireOrganizationScope(application.organizationId),
          category: application.category
        }
      });
    }

    await tx.auditLog.create({
      data: {
        actorId: input.reviewerUserId,
        actorType: "user",
        action: `vybe.provider_application.${input.decision.toLowerCase()}`,
        resourceType: "vybe_provider_application",
        resourceId: application.id,
        metadata: {
          organizationId: requireOrganizationScope(application.organizationId),
          category: application.category,
          reason: input.reason,
          evidenceDecisions: (input.evidenceDecisions ?? []).map((item) => ({
            evidenceId: item.evidenceId,
            status: item.status
          }))
        }
      }
    });

    return updated;
  });
}

export async function addProviderApplicationEvidence(input: {
  applicationId: string;
  applicantUserId: string;
  evidence: {
    evidenceType: string;
    requirementReason: string;
    mediaAssetId: string;
  }[];
}) {
  const prisma = getPrismaClient();

  return prisma.$transaction(async (tx) => {
    const application = await tx.vybeProviderApplication.findUnique({
      where: { id: input.applicationId },
      select: {
        id: true,
        organizationId: true,
        applicantUserId: true,
        status: true
      }
    });

    if (!application) {
      throw new AppError(
        "VYBE_PROVIDER_APPLICATION_NOT_FOUND",
        "Vybe provider application was not found",
        404
      );
    }

    if (application.applicantUserId !== input.applicantUserId) {
      throw new AppError(
        "VYBE_PROVIDER_APPLICATION_FORBIDDEN",
        "Only the applicant may add evidence",
        403
      );
    }

    if (application.status !== "NEEDS_INFORMATION") {
      throw new AppError(
        "VYBE_PROVIDER_EVIDENCE_NOT_REQUESTED",
        "Additional evidence can only be submitted after the review team requests information",
        409
      );
    }

    await assertOrganizationAuthority(tx, {
      organizationId: requireOrganizationScope(application.organizationId),
      userId: input.applicantUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });
    await assertPrivateEvidenceAssets(
      tx,
      requireOrganizationScope(application.organizationId),
      input.evidence,
      "VYBE_PROVIDER_EVIDENCE"
    );

    for (const item of input.evidence) {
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

    const created = await tx.vybeProviderEvidence.createMany({
      data: input.evidence.map((item) => ({
        applicationId: application.id,
        ...item
      }))
    });

    await tx.vybeProviderApplication.update({
      where: { id: application.id },
      data: {
        status: "SUBMITTED",
        reviewedAt: null,
        decisionReason: null
      }
    });

    await tx.auditLog.create({
      data: {
        actorId: input.applicantUserId,
        actorType: "user",
        action: "vybe.provider_application.evidence_submitted",
        resourceType: "vybe_provider_application",
        resourceId: application.id,
        metadata: { evidenceCount: created.count }
      }
    });

    await enqueueOutboxMessage(tx, {
      aggregateType: "vybe_provider_application",
      aggregateId: application.id,
      eventType: "vybe.provider_application.evidence_submitted.v1",
      deduplicationKey: `vybe.provider_application:${application.id}:evidence:${randomUUID()}`,
      payload: {
        applicationId: application.id,
        organizationId: requireOrganizationScope(application.organizationId),
        evidenceCount: created.count
      }
    });

    return tx.vybeProviderEvidence.findMany({
      where: { applicationId: application.id, status: "PENDING" },
      select: {
        id: true,
        evidenceType: true,
        requirementReason: true,
        status: true,
        createdAt: true
      },
      orderBy: { createdAt: "desc" }
    });
  });
}

export async function changeProviderApprovalStatus(input: {
  approvalId: string;
  reviewerUserId: string;
  action: "SUSPENDED" | "REVOKED";
  reason: string;
}) {
  const prisma = getPrismaClient();

  return prisma.$transaction(async (tx) => {
    const approval = await tx.vybeProviderApproval.findUnique({
      where: { id: input.approvalId },
      include: {
        application: {
          select: {
            id: true,
            applicantUserId: true,
            organizationId: true,
            category: true
          }
        }
      }
    });

    if (!approval) {
      throw new AppError(
        "VYBE_PROVIDER_APPROVAL_NOT_FOUND",
        "Vybe provider approval was not found",
        404
      );
    }

    if (approval.application.applicantUserId === input.reviewerUserId) {
      throw new AppError(
        "VYBE_PROVIDER_SELF_REVIEW_FORBIDDEN",
        "Applicants cannot change their own provider approval",
        403
      );
    }

    await assertIndependentOrganizationReviewer(tx, {
      organizationId: requireOrganizationScope(
        approval.application.organizationId
      ),
      reviewerUserId: input.reviewerUserId
    });

    if (input.action === "SUSPENDED" && approval.status !== "ACTIVE") {
      throw new AppError(
        "VYBE_PROVIDER_APPROVAL_NOT_SUSPENDABLE",
        "Only an active approval can be suspended",
        409
      );
    }

    if (
      input.action === "REVOKED" &&
      !["ACTIVE", "SUSPENDED"].includes(approval.status)
    ) {
      throw new AppError(
        "VYBE_PROVIDER_APPROVAL_NOT_REVOCABLE",
        "Only an active or suspended approval can be revoked",
        409
      );
    }

    const updated = await tx.vybeProviderApproval.update({
      where: { id: approval.id },
      data:
        input.action === "SUSPENDED"
          ? {
              status: "SUSPENDED",
              suspendedAt: new Date(),
              suspendedByUserId: input.reviewerUserId,
              suspensionReason: input.reason
            }
          : {
              status: "REVOKED",
              revokedAt: new Date(),
              revokedByUserId: input.reviewerUserId,
              revocationReason: input.reason
            }
    });

    const review = await tx.vybeProviderReview.create({
      data: {
        applicationId: approval.applicationId,
        reviewerUserId: input.reviewerUserId,
        action: input.action,
        reason: input.reason
      }
    });

    await enqueueOutboxMessage(tx, {
      aggregateType: "vybe_provider_approval",
      aggregateId: approval.id,
      eventType: `vybe.provider_approval.${input.action.toLowerCase()}.v1`,
      deduplicationKey: `vybe.provider_approval:${approval.id}:review:${review.id}`,
      payload: {
        approvalId: approval.id,
        applicationId: approval.applicationId,
        organizationId: requireOrganizationScope(
          approval.application.organizationId
        ),
        category: approval.category,
        action: input.action,
        reviewId: review.id
      }
    });

    await tx.auditLog.create({
      data: {
        actorId: input.reviewerUserId,
        actorType: "user",
        action: `vybe.provider_approval.${input.action.toLowerCase()}`,
        resourceType: "vybe_provider_approval",
        resourceId: approval.id,
        metadata: {
          applicationId: approval.applicationId,
          organizationId: requireOrganizationScope(
            approval.application.organizationId
          ),
          category: approval.category,
          reason: input.reason
        }
      }
    });

    return updated;
  });
}

export async function listOrganizationProviderApplications(input: {
  organizationId: string;
  actorUserId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertOrganizationAuthority(tx, {
      organizationId: input.organizationId,
      userId: input.actorUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });

    return tx.vybeProviderApplication.findMany({
      where: { organizationId: input.organizationId },
      include: {
        locations: {
          select: { id: true, city: true, state: true, country: true }
        },
        evidence: {
          select: {
            id: true,
            evidenceType: true,
            requirementReason: true,
            status: true,
            reviewReason: true,
            createdAt: true
          },
          orderBy: { createdAt: "asc" }
        },
        reviews: {
          select: { action: true, reason: true, createdAt: true },
          orderBy: { createdAt: "asc" }
        }
      },
      orderBy: [{ submittedAt: "desc" }, { id: "desc" }]
    });
  });
}

export async function listOrganizationProviderApprovals(input: {
  organizationId: string;
  actorUserId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertOrganizationAuthority(tx, {
      organizationId: input.organizationId,
      userId: input.actorUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });

    const profile = await tx.vybeProviderProfile.findUnique({
      where: { organizationId: input.organizationId },
      select: { id: true }
    });
    if (!profile) return [];

    const approvals = await tx.vybeProviderApproval.findMany({
      where: { providerProfileId: profile.id },
      select: {
        id: true,
        applicationId: true,
        category: true,
        status: true,
        locations: true,
        conditions: true,
        approvedAt: true,
        expiresAt: true,
        suspendedAt: true,
        suspensionReason: true,
        revokedAt: true,
        revocationReason: true
      },
      orderBy: [{ approvedAt: "desc" }, { id: "desc" }]
    });

    const now = new Date();
    return approvals.map((approval) => ({
      ...approval,
      effectiveStatus:
        approval.status === "ACTIVE" &&
        approval.expiresAt !== null &&
        approval.expiresAt <= now
          ? "EXPIRED"
          : approval.status
    }));
  });
}

type ProviderEvidenceAccessAsset = {
  id: string;
  publicId: string;
  resourceType: "IMAGE" | "DOCUMENT";
  format: string;
  bytes: number | null;
  cloudinaryAssetId: string;
  uploadedAt: Date;
};

async function getProviderEvidenceForDownload(input: {
  applicationId: string;
  evidenceId: string;
  actorUserId: string;
  accessMode: "APPLICANT" | "REVIEWER";
  organizationId?: string;
}): Promise<ProviderEvidenceAccessAsset> {
  const result = await getPrismaClient().$transaction(async (tx) => {
    const evidence = await tx.vybeProviderEvidence.findUnique({
      where: { id: input.evidenceId },
      include: {
        application: {
          select: { id: true, organizationId: true, applicantUserId: true }
        }
      }
    });
    let deniedReason: string | null = null;
    if (!evidence || evidence.applicationId !== input.applicationId) {
      deniedReason = "evidence_not_found";
    } else if (
      input.organizationId &&
      requireOrganizationScope(evidence.application.organizationId) !==
        input.organizationId
    ) {
      deniedReason = "organization_scope_mismatch";
    } else if (!["PENDING", "ACCEPTED", "REJECTED"].includes(evidence.status)) {
      deniedReason = "evidence_not_available";
    } else if (input.accessMode === "APPLICANT") {
      try {
        await assertOrganizationAuthority(tx, {
          organizationId: requireOrganizationScope(
            evidence.application.organizationId
          ),
          userId: input.actorUserId,
          allowedRoles: ["OWNER", "ADMIN"]
        });
      } catch {
        deniedReason = "organization_authority_required";
      }
    } else if (evidence.application.applicantUserId === input.actorUserId) {
      deniedReason = "self_review_forbidden";
    } else {
      try {
        await assertIndependentOrganizationReviewer(tx, {
          organizationId: requireOrganizationScope(
            evidence.application.organizationId
          ),
          reviewerUserId: input.actorUserId
        });
      } catch {
        deniedReason = "conflicted_reviewer";
      }
    }

    const asset = evidence?.mediaAssetId
      ? await tx.mediaAsset.findFirst({
          where: {
            id: evidence.mediaAssetId,
            organizationId: requireOrganizationScope(
              evidence.application.organizationId
            ),
            accessScope: "PRIVATE_EVIDENCE",
            purpose: "VYBE_PROVIDER_EVIDENCE",
            status: "ACTIVE",
            scanStatus: "CLEAN"
          },
          select: {
            id: true,
            publicId: true,
            cloudinaryAssetId: true,
            uploadedAt: true,
            resourceType: true,
            format: true,
            bytes: true
          }
        })
      : null;
    if (
      (!asset || !asset.cloudinaryAssetId || !asset.uploadedAt) &&
      !deniedReason
    ) {
      deniedReason = "verified_private_asset_missing";
    }

    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "user",
        action: "vybe.provider_evidence.download",
        resourceType: "vybe_provider_evidence",
        resourceId: input.evidenceId,
        outcome: deniedReason ? "denied" : "success",
        metadata: {
          applicationId: input.applicationId,
          accessMode: input.accessMode,
          ...(deniedReason ? { reason: deniedReason } : {})
        }
      }
    });

    return deniedReason ? { deniedReason } : { asset };
  });

  if ("deniedReason" in result) {
    const notFound = result.deniedReason === "evidence_not_found";
    throw new AppError(
      notFound
        ? "VYBE_PROVIDER_EVIDENCE_NOT_FOUND"
        : "VYBE_PROVIDER_EVIDENCE_ACCESS_DENIED",
      notFound
        ? "Provider evidence was not found"
        : "You are not authorized to access this evidence",
      notFound ? 404 : 403
    );
  }
  if (
    !result.asset ||
    !["IMAGE", "DOCUMENT"].includes(result.asset.resourceType) ||
    !result.asset.format
  ) {
    throw new AppError(
      "VYBE_PROVIDER_EVIDENCE_UNAVAILABLE",
      "Provider evidence is unavailable",
      404
    );
  }
  return result.asset as ProviderEvidenceAccessAsset;
}

export async function getProviderEvidenceForApplicantDownload(input: {
  applicationId: string;
  evidenceId: string;
  actorUserId: string;
  organizationId: string;
}) {
  return getProviderEvidenceForDownload({ ...input, accessMode: "APPLICANT" });
}

export async function getProviderEvidenceForReviewerDownload(input: {
  applicationId: string;
  evidenceId: string;
  actorUserId: string;
}) {
  return getProviderEvidenceForDownload({ ...input, accessMode: "REVIEWER" });
}

export async function recordProviderEvidenceAccessDenied(input: {
  applicationId: string;
  evidenceId: string;
  actorUserId: string;
  reason: string;
}) {
  await getPrismaClient().auditLog.create({
    data: {
      actorId: input.actorUserId,
      actorType: "user",
      action: "vybe.provider_evidence.download",
      resourceType: "vybe_provider_evidence",
      resourceId: input.evidenceId,
      outcome: "denied",
      metadata: {
        applicationId: input.applicationId,
        accessMode: "REVIEWER",
        reason: input.reason
      }
    }
  });
}
