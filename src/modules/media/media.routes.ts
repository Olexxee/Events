import { Router } from "express";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import {
  privateEvidenceUploadRateLimit,
  providerPortfolioUploadRateLimit,
  verificationMaterialsDownloadRateLimit,
  verificationMaterialsUploadRateLimit
} from "../../shared/middleware/database-rate-limit.js";
import {
  uploadMediaController,
  uploadPrivateEvidenceController,
  uploadProviderPortfolioMediaController
} from "./media.controller.js";
import {
  downloadVerificationMaterialController,
  uploadVerificationMaterialsController,
  uploadInventoryEvidenceController
} from "./verification-materials.controller.js";
import { processMediaMiddleware } from "./middleware/process-media.middleware.js";
import { uploadMiddleware } from "./middleware/upload.middleware.js";
import { privateEvidenceUploadMiddleware } from "./middleware/private-evidence-upload.middleware.js";
import { processPrivateEvidenceUploadMiddleware } from "./middleware/process-private-evidence-upload.middleware.js";
import { providerPortfolioUploadMiddleware } from "./middleware/provider-portfolio-upload.middleware.js";
import { processProviderPortfolioUploadMiddleware } from "./middleware/process-provider-portfolio-upload.middleware.js";
import { verificationMaterialsUploadMiddleware } from "./middleware/verification-materials-upload.middleware.js";
import { processVerificationMaterialsUploadMiddleware } from "./middleware/process-verification-materials-upload.middleware.js";
import { processInventoryEvidenceUploadMiddleware } from "./middleware/process-inventory-evidence-upload.middleware.js";

export const mediaRouter = Router();

mediaRouter.post(
  "/media/upload",
  authenticateRequest,
  requireAuthenticated,
  uploadMiddleware,
  processMediaMiddleware,
  uploadMediaController
);

// Canonical provider-scoped Verification Materials upload.
mediaRouter.post(
  "/media/verification-materials/upload",
  authenticateRequest,
  requireAuthenticated,
  verificationMaterialsUploadRateLimit,
  verificationMaterialsUploadMiddleware,
  processVerificationMaterialsUploadMiddleware,
  uploadVerificationMaterialsController
);

mediaRouter.post(
  "/media/inventory-evidence/upload",
  authenticateRequest,
  requireAuthenticated,
  verificationMaterialsUploadRateLimit,
  verificationMaterialsUploadMiddleware,
  processInventoryEvidenceUploadMiddleware,
  uploadInventoryEvidenceController
);

mediaRouter.get(
  "/media/verification-materials/:id/download",
  authenticateRequest,
  requireAuthenticated,
  verificationMaterialsDownloadRateLimit,
  downloadVerificationMaterialController
);

// Legacy Organization-only route retained temporarily for existing clients.
mediaRouter.post(
  "/media/private-evidence/upload",
  authenticateRequest,
  requireAuthenticated,
  privateEvidenceUploadRateLimit,
  privateEvidenceUploadMiddleware,
  processPrivateEvidenceUploadMiddleware,
  uploadPrivateEvidenceController
);

mediaRouter.post(
  "/vybe/provider-entities/:id/portfolio-media",
  authenticateRequest,
  requireAuthenticated,
  providerPortfolioUploadRateLimit,
  providerPortfolioUploadMiddleware,
  processProviderPortfolioUploadMiddleware,
  uploadProviderPortfolioMediaController
);
