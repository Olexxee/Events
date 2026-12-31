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
  submitProviderEntityApplicationController,
  reviewProviderEntityApplicationController,
  providerEntityApplicationReviewQueueController,
  respondToProviderEntityApplicationController,
  listProviderEntityApplicationsController,
  vybeProviderApplicationQueueController,
  downloadVybeProviderEvidenceForOrganizationController,
  downloadVybeProviderEvidenceForReviewerController,
  downloadVybeProviderEntityEvidenceForReviewerController
} from "./vybe-provider.controller.js";
import {
  addVybeProviderEvidenceSchema,
  organizationVybeProviderReadSchema,
  changeVybeProviderApprovalStatusSchema,
  reviewVybeProviderApplicationSchema,
  submitVybeProviderApplicationSchema,
  submitProviderEntityApplicationSchema,
  reviewProviderEntityApplicationSchema,
  providerEntityApplicationReviewQueueSchema,
  respondToProviderEntityApplicationSchema,
  providerEntityApplicationsReadSchema,
  providerEvidenceDownloadSchema,
  vybeProviderApplicationQueueSchema
} from "./vybe-provider.validators.js";
import {
  listMyProviderPortfolioController,
  moderateProviderPortfolioMediaController,
  providerPortfolioModerationQueueController,
  publicProviderPortfolioController,
  publishedProviderPortfolioContentController,
  reviewerProviderPortfolioContentController,
  setMyProviderPortfolioPublicationController,
  withdrawMyProviderPortfolioMediaController,
  reorderMyProviderPortfolioController,
  setMyProviderPortfolioCoverController
} from "./vybe-provider-portfolio.controller.js";
import {
  providerPortfolioEntityReadSchema,
  providerPortfolioModerationQueueSchema,
  providerPortfolioModerationSchema,
  providerPortfolioPublicationSchema,
  providerPortfolioContentSchema,
  providerPortfolioReviewerContentSchema,
  providerPortfolioWithdrawSchema,
  providerPortfolioOrderSchema,
  providerPortfolioCoverSchema,
  publicProviderPortfolioSchema
} from "./vybe-provider-portfolio.validators.js";

export const vybeProviderRouter = Router();

vybeProviderRouter.get(
  "/vybe/provider-entities/:id/applications",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(providerEntityApplicationsReadSchema),
  listProviderEntityApplicationsController
);

vybeProviderRouter.post(
  "/vybe/provider-entities/:id/applications",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(submitProviderEntityApplicationSchema),
  submitProviderEntityApplicationController
);

vybeProviderRouter.post(
  "/vybe/provider-entity-applications/:id/responses",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(respondToProviderEntityApplicationSchema),
  respondToProviderEntityApplicationController
);

vybeProviderRouter.get(
  "/vybe/provider-entity-applications",
  authenticateRequest,
  requireAuthenticated,
  requirePermission("platform:vybe:providers:review"),
  validateRequest(providerEntityApplicationReviewQueueSchema),
  providerEntityApplicationReviewQueueController
);

vybeProviderRouter.patch(
  "/vybe/provider-entity-applications/:id/review",
  authenticateRequest,
  requireAuthenticated,
  requirePermission("platform:vybe:providers:review"),
  validateRequest(reviewProviderEntityApplicationSchema),
  reviewProviderEntityApplicationController
);

vybeProviderRouter.get(
  "/vybe/provider-entity-applications/:applicationId/evidence/:evidenceId/content",
  authenticateRequest,
  requireAuthenticated,
  privateEvidenceDownloadRateLimit,
  validateRequest(providerEvidenceDownloadSchema),
  downloadVybeProviderEntityEvidenceForReviewerController
);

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

vybeProviderRouter.get(
  "/vybe/provider-entities/:id/portfolio",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(providerPortfolioEntityReadSchema),
  listMyProviderPortfolioController
);

vybeProviderRouter.put(
  "/vybe/provider-entities/:id/portfolio/order",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(providerPortfolioOrderSchema),
  reorderMyProviderPortfolioController
);

vybeProviderRouter.patch(
  "/vybe/provider-entities/:id/portfolio/:portfolioMediaId/cover",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(providerPortfolioCoverSchema),
  setMyProviderPortfolioCoverController
);

vybeProviderRouter.delete(
  "/vybe/provider-entities/:id/portfolio/:portfolioMediaId",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(providerPortfolioWithdrawSchema),
  withdrawMyProviderPortfolioMediaController
);

vybeProviderRouter.patch(
  "/vybe/provider-entities/:id/portfolio/:portfolioMediaId/publication",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(providerPortfolioPublicationSchema),
  setMyProviderPortfolioPublicationController
);

vybeProviderRouter.get(
  "/vybe/provider-portfolio/moderation-queue",
  authenticateRequest,
  requireAuthenticated,
  requirePermission("platform:vybe:providers:review"),
  validateRequest(providerPortfolioModerationQueueSchema),
  providerPortfolioModerationQueueController
);

vybeProviderRouter.patch(
  "/vybe/provider-portfolio/:portfolioMediaId/moderation",
  authenticateRequest,
  requireAuthenticated,
  requirePermission("platform:vybe:providers:review"),
  validateRequest(providerPortfolioModerationSchema),
  moderateProviderPortfolioMediaController
);

vybeProviderRouter.get(
  "/vybe/provider-portfolio/:portfolioMediaId/reviewer-content",
  authenticateRequest,
  requireAuthenticated,
  privateEvidenceDownloadRateLimit,
  validateRequest(providerPortfolioReviewerContentSchema),
  reviewerProviderPortfolioContentController
);

vybeProviderRouter.get(
  "/vybe/provider-entities/:providerEntityId/portfolio/public",
  validateRequest(publicProviderPortfolioSchema),
  publicProviderPortfolioController
);

vybeProviderRouter.get(
  "/media/provider-portfolio/:portfolioMediaId/content",
  validateRequest(providerPortfolioContentSchema),
  publishedProviderPortfolioContentController
);

vybeProviderRouter.use(vybeProviderEntityRouter);
