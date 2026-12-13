import { Router } from "express";
import { vybeProviderEntityRouter } from "./vybe-provider-entity.routes.js";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { requirePermission } from "../../shared/middleware/authorization.js";
import { validateRequest } from "../../shared/middleware/validate-request.js";
import { privateEvidenceDownloadRateLimit } from "../../shared/middleware/database-rate-limit.js";
import {
  addVybeProviderEvidenceController,
  changeVybeProviderApprovalStatusController,
  myVybeProviderApplicationsController,
  organizationVybeProviderApplicationsController,
  organizationVybeProviderApprovalsController,
  reviewVybeProviderApplicationController,
  submitVybeProviderApplicationController,
  vybeProviderApplicationQueueController,
  downloadVybeProviderEvidenceForOrganizationController,
  downloadVybeProviderEvidenceForReviewerController
} from "./vybe-provider.controller.js";
import {
  addVybeProviderEvidenceSchema,
  organizationVybeProviderReadSchema,
  changeVybeProviderApprovalStatusSchema,
  reviewVybeProviderApplicationSchema,
  submitVybeProviderApplicationSchema,
  providerEvidenceDownloadSchema,
  vybeProviderApplicationQueueSchema
} from "./vybe-provider.validators.js";

export const vybeProviderRouter = Router();

vybeProviderRouter.post(
  "/vybe/provider-applications",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(submitVybeProviderApplicationSchema),
  submitVybeProviderApplicationController
);

vybeProviderRouter.get(
  "/organizations/:organizationId/vybe/provider-applications",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(organizationVybeProviderReadSchema),
  organizationVybeProviderApplicationsController
);

vybeProviderRouter.get(
  "/organizations/:organizationId/vybe/provider-approvals",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(organizationVybeProviderReadSchema),
  organizationVybeProviderApprovalsController
);

vybeProviderRouter.get(
  "/vybe/provider-applications/mine",
  authenticateRequest,
  requireAuthenticated,
  myVybeProviderApplicationsController
);

vybeProviderRouter.get(
  "/vybe/provider-applications",
  authenticateRequest,
  requireAuthenticated,
  requirePermission("platform:vybe:providers:review"),
  validateRequest(vybeProviderApplicationQueueSchema),
  vybeProviderApplicationQueueController
);

vybeProviderRouter.patch(
  "/vybe/provider-applications/:id/review",
  authenticateRequest,
  requireAuthenticated,
  requirePermission("platform:vybe:providers:review"),
  validateRequest(reviewVybeProviderApplicationSchema),
  reviewVybeProviderApplicationController
);

vybeProviderRouter.post(
  "/vybe/provider-applications/:id/evidence",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(addVybeProviderEvidenceSchema),
  addVybeProviderEvidenceController
);

vybeProviderRouter.patch(
  "/vybe/provider-approvals/:id/status",
  authenticateRequest,
  requireAuthenticated,
  requirePermission("platform:vybe:providers:review"),
  validateRequest(changeVybeProviderApprovalStatusSchema),
  changeVybeProviderApprovalStatusController
);

vybeProviderRouter.get(
  "/organizations/:organizationId/vybe/provider-applications/:applicationId/evidence/:evidenceId/content",
  authenticateRequest,
  requireAuthenticated,
  privateEvidenceDownloadRateLimit,
  validateRequest(providerEvidenceDownloadSchema),
  downloadVybeProviderEvidenceForOrganizationController
);

vybeProviderRouter.get(
  "/vybe/provider-applications/:applicationId/evidence/:evidenceId/content",
  authenticateRequest,
  requireAuthenticated,
  privateEvidenceDownloadRateLimit,
  validateRequest(providerEvidenceDownloadSchema),
  downloadVybeProviderEvidenceForReviewerController
);

vybeProviderRouter.use(vybeProviderEntityRouter);
