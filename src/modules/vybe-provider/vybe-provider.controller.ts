import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import { streamPrivateMediaAsset } from "../media/media.service.js";
import {
  getProviderEntityEvidenceForReviewerDownload,
  recordProviderEntityEvidenceAccessDenied,
  recordProviderEntityEvidenceDownloadOutcome
} from "./vybe-provider-entity-evidence.db.js";
import {
  applyToBecomeVybeProvider,
  applyToBecomeVybeProviders,
  applyToBecomeVybeProviderEntity,
  decideVybeProviderApplication,
  decideVybeProviderEntityApplication,
  respondToVybeProviderEntityApplication,
  getProviderEntityApplications,
  getProviderEntityApplicationReviewQueue,
  getMyVybeProviderApplications,
  getOrganizationVybeProviderApplications,
  getOrganizationVybeProviderApprovals,
  getVybeProviderApplicationQueue,
  getProviderEvidenceForApplicantDownload,
  getProviderEvidenceForReviewerDownload,
  recordProviderEvidenceAccessDenied,
  submitAdditionalVybeProviderEvidence,
  updateVybeProviderApprovalStatus
} from "./vybe-provider.service.js";

type ApplicationIdParams = {
  params: { id: string };
};

type ProviderCategory =
  | "ACCOMMODATION"
  | "DINING"
  | "DRINKS"
  | "TABLES_LOUNGES"
  | "VIP_EXPERIENCES"
  | "OTHER_SERVICES";
type ProviderEvidenceInput = {
  evidenceType: string;
  requirementReason: string;
  mediaAssetId: string;
};
type SubmitApplicationBody =
  | {
      organizationId: string;
      category: ProviderCategory;
      serviceDescription: string;
      supplyAuthorityStatement: string;
      supplyAuthorityAttested: true;
      termsAccepted: true;
      locations: { city: string; state: string; country: string }[];
      evidence?: ProviderEvidenceInput[];
    }
  | {
      organizationId: string;
      categories: {
        category: ProviderCategory;
        serviceDescription: string;
        supplyAuthorityStatement: string;
        locations: { city: string; state: string; country: string }[];
        evidence?: ProviderEvidenceInput[];
      }[];
      supplyAuthorityAttested: true;
      termsAccepted: true;
    };

type ReviewApplicationBody = {
  decision: "UNDER_REVIEW" | "NEEDS_INFORMATION" | "APPROVED" | "REJECTED";
  reason: string;
  conditions?: string[];
  expiresAt?: string;
  evidenceDecisions?: {
    evidenceId: string;
    status: "ACCEPTED" | "REJECTED";
    reason: string;
  }[];
};

type AddEvidenceBody = {
  evidence: {
    evidenceType: string;
    requirementReason: string;
    mediaAssetId: string;
  }[];
};

type ChangeApprovalStatusBody = {
  action: "SUSPENDED" | "REVOKED";
  reason: string;
};

function requireAuth(req: Parameters<RequestHandler>[0]) {
  if (!req.auth) {
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  }
  return req.auth;
}

export const submitVybeProviderApplicationController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const input = getValidatedRequest<{ body: SubmitApplicationBody }>(
      res
    ).body;
    if ("categories" in input) {
      const submission = await applyToBecomeVybeProviders({
        ...input,
        applicantUserId: auth.subjectId
      });
      return successResponse(res, submission, 201);
    }
    const application = await applyToBecomeVybeProvider({
      ...input,
      applicantUserId: auth.subjectId
    });
    return successResponse(res, { application }, 201);
  } catch (error) {
    return next(error);
  }
};

export const myVybeProviderApplicationsController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const applications = await getMyVybeProviderApplications(auth.subjectId);
    return successResponse(res, { applications });
  } catch (error) {
    return next(error);
  }
};

export const vybeProviderApplicationQueueController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const query = getValidatedRequest<{
      query: { limit: number; cursor?: string; providerEntityId?: string };
    }>(res).query;
    const page = await getVybeProviderApplicationQueue(query);
    return successResponse(res, page);
  } catch (error) {
    return next(error);
  }
};

export const reviewVybeProviderApplicationController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { id } = getValidatedRequest<ApplicationIdParams>(res).params;
    const input = getValidatedRequest<{ body: ReviewApplicationBody }>(
      res
    ).body;
    const application = await decideVybeProviderApplication({
      applicationId: id,
      reviewerUserId: auth.subjectId,
      ...input
    });
    return successResponse(res, { application });
  } catch (error) {
    return next(error);
  }
};

export const addVybeProviderEvidenceController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { id } = getValidatedRequest<ApplicationIdParams>(res).params;
    const { evidence } = getValidatedRequest<{ body: AddEvidenceBody }>(
      res
    ).body;
    const records = await submitAdditionalVybeProviderEvidence({
      applicationId: id,
      applicantUserId: auth.subjectId,
      evidence
    });
    return successResponse(res, { evidence: records }, 201);
  } catch (error) {
    return next(error);
  }
};

export const changeVybeProviderApprovalStatusController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const { id } = getValidatedRequest<ApplicationIdParams>(res).params;
      const input = getValidatedRequest<{
        body: ChangeApprovalStatusBody;
      }>(res).body;
      const approval = await updateVybeProviderApprovalStatus({
        approvalId: id,
        reviewerUserId: auth.subjectId,
        ...input
      });
      return successResponse(res, { approval });
    } catch (error) {
      return next(error);
    }
  };

type OrganizationParams = {
  params: { organizationId: string };
};

export const organizationVybeProviderApplicationsController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const { organizationId } =
        getValidatedRequest<OrganizationParams>(res).params;
      const applications = await getOrganizationVybeProviderApplications({
        organizationId,
        actorUserId: auth.subjectId
      });
      return successResponse(res, { applications });
    } catch (error) {
      return next(error);
    }
  };

export const organizationVybeProviderApprovalsController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const { organizationId } =
        getValidatedRequest<OrganizationParams>(res).params;
      const approvals = await getOrganizationVybeProviderApprovals({
        organizationId,
        actorUserId: auth.subjectId
      });
      return successResponse(res, { approvals });
    } catch (error) {
      return next(error);
    }
  };

type ProviderEvidenceDownloadParams = {
  params: {
    applicationId: string;
    evidenceId: string;
    organizationId?: string;
  };
};

export const downloadVybeProviderEvidenceForOrganizationController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const params =
        getValidatedRequest<ProviderEvidenceDownloadParams>(res).params;
      const asset = await getProviderEvidenceForApplicantDownload({
        applicationId: params.applicationId,
        evidenceId: params.evidenceId,
        organizationId: params.organizationId ?? "",
        actorUserId: auth.subjectId
      });
      await streamPrivateMediaAsset(asset, res);
    } catch (error) {
      return next(error);
    }
  };

export const downloadVybeProviderEvidenceForReviewerController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const params =
        getValidatedRequest<ProviderEvidenceDownloadParams>(res).params;
      if (!auth.permissions.includes("platform:vybe:providers:review")) {
        await recordProviderEvidenceAccessDenied({
          applicationId: params.applicationId,
          evidenceId: params.evidenceId,
          actorUserId: auth.subjectId,
          reason: "missing_review_permission"
        });
        throw new AppError(
          "FORBIDDEN",
          "You do not have permission to review provider evidence",
          403
        );
      }
      const asset = await getProviderEvidenceForReviewerDownload({
        applicationId: params.applicationId,
        evidenceId: params.evidenceId,
        actorUserId: auth.subjectId
      });
      await streamPrivateMediaAsset(asset, res);
    } catch (error) {
      return next(error);
    }
  };

type SubmitProviderEntityApplicationBody = {
  categories: {
    category: ProviderCategory;
    serviceDescription: string;
    supplyAuthorityStatement: string;
    locations: { city: string; state: string; country: string }[];
    evidence?: ProviderEvidenceInput[];
  }[];
  supplyAuthorityAttested: true;
  termsAccepted: true;
};

export const submitProviderEntityApplicationController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { id } = getValidatedRequest<ApplicationIdParams>(res).params;
    const input = getValidatedRequest<{
      body: SubmitProviderEntityApplicationBody;
    }>(res).body;
    const submission = await applyToBecomeVybeProviderEntity({
      ...input,
      providerEntityId: id,
      applicantUserId: auth.subjectId,
      principal: {
        subjectId: auth.subjectId,
        subjectType: auth.subjectType
      }
    });
    return successResponse(res, submission, 201);
  } catch (error) {
    return next(error);
  }
};

type ReviewProviderEntityApplicationBody = {
  decision: "UNDER_REVIEW" | "NEEDS_INFORMATION" | "APPROVED" | "REJECTED";
  reason: string;
  conditions?: string[];
  expiresAt?: string;
};

export const providerEntityApplicationReviewQueueController: RequestHandler =
  async (req, res, next) => {
    try {
      const query = getValidatedRequest<{
        query: { limit: number; cursor?: string };
      }>(res).query;
      const page = await getProviderEntityApplicationReviewQueue(query);
      return successResponse(res, page);
    } catch (error) {
      return next(error);
    }
  };

export const reviewProviderEntityApplicationController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { id } = getValidatedRequest<ApplicationIdParams>(res).params;
    const input = getValidatedRequest<{
      body: ReviewProviderEntityApplicationBody;
    }>(res).body;
    const application = await decideVybeProviderEntityApplication({
      applicationId: id,
      reviewerUserId: auth.subjectId,
      ...input
    });
    return successResponse(res, { application });
  } catch (error) {
    return next(error);
  }
};

export const respondToProviderEntityApplicationController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const { id } = getValidatedRequest<ApplicationIdParams>(res).params;
      const { message, evidence } = getValidatedRequest<{
        body: { message: string; evidence?: ProviderEvidenceInput[] };
      }>(res).body;
      const response = await respondToVybeProviderEntityApplication({
        applicationId: id,
        applicantUserId: auth.subjectId,
        principal: {
          subjectId: auth.subjectId,
          subjectType: auth.subjectType
        },
        message,
        ...(evidence ? { evidence } : {})
      });
      return successResponse(res, { response }, 201);
    } catch (error) {
      return next(error);
    }
  };

export const listProviderEntityApplicationsController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { id } = getValidatedRequest<ApplicationIdParams>(res).params;
    const applications = await getProviderEntityApplications({
      providerEntityId: id,
      principal: {
        subjectId: auth.subjectId,
        subjectType: auth.subjectType
      }
    });
    return successResponse(res, { applications });
  } catch (error) {
    return next(error);
  }
};

export const downloadVybeProviderEntityEvidenceForReviewerController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const params =
        getValidatedRequest<ProviderEvidenceDownloadParams>(res).params;
      if (!auth.permissions.includes("platform:vybe:providers:review")) {
        await recordProviderEntityEvidenceAccessDenied({
          applicationId: params.applicationId,
          evidenceId: params.evidenceId,
          actorUserId: auth.subjectId,
          reason: "missing_review_permission"
        });
        throw new AppError(
          "FORBIDDEN",
          "You do not have permission to review provider Verification Materials",
          403
        );
      }
      const asset = await getProviderEntityEvidenceForReviewerDownload({
        applicationId: params.applicationId,
        evidenceId: params.evidenceId,
        actorUserId: auth.subjectId
      });
      if (!asset) {
        throw new AppError(
          "VYBE_PROVIDER_EVIDENCE_NOT_FOUND",
          "Provider Verification Materials were not found",
          404
        );
      }
      try {
        await streamPrivateMediaAsset(asset, res);
      } catch (error) {
        await recordProviderEntityEvidenceDownloadOutcome({
          applicationId: params.applicationId,
          evidenceId: params.evidenceId,
          actorUserId: auth.subjectId,
          outcome: "failed"
        });
        throw error;
      }
      await recordProviderEntityEvidenceDownloadOutcome({
        applicationId: params.applicationId,
        evidenceId: params.evidenceId,
        actorUserId: auth.subjectId,
        outcome: "success"
      });
    } catch (error) {
      return next(error);
    }
  };
