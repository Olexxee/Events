import { Router } from "express";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { privateEvidenceUploadRateLimit } from "../../shared/middleware/database-rate-limit.js";
import {
  uploadMediaController,
  uploadPrivateEvidenceController
} from "./media.controller.js";
import { processMediaMiddleware } from "./middleware/process-media.middleware.js";
import { uploadMiddleware } from "./middleware/upload.middleware.js";
import { privateEvidenceUploadMiddleware } from "./middleware/private-evidence-upload.middleware.js";
import { processPrivateEvidenceUploadMiddleware } from "./middleware/process-private-evidence-upload.middleware.js";

export const mediaRouter = Router();

mediaRouter.post(
  "/media/upload",
  authenticateRequest,
  requireAuthenticated,
  uploadMiddleware,
  processMediaMiddleware,
  uploadMediaController
);

mediaRouter.post(
  "/media/private-evidence/upload",
  authenticateRequest,
  requireAuthenticated,
  privateEvidenceUploadRateLimit,
  privateEvidenceUploadMiddleware,
  processPrivateEvidenceUploadMiddleware,
  uploadPrivateEvidenceController
);
