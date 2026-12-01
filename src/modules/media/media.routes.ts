import { Router } from "express";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { validateRequest } from "../../shared/middleware/validate-request.js";
import {
  completeMediaUploadController,
  createMediaUploadIntentController
} from "./media.controller.js";
import {
  completeMediaUploadSchema,
  createMediaUploadIntentSchema
} from "./media.validators.js";

export const mediaRouter = Router();

mediaRouter.post(
  "/media/upload-intents",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createMediaUploadIntentSchema),
  createMediaUploadIntentController
);

mediaRouter.post(
  "/media/assets/:id/complete",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(completeMediaUploadSchema),
  completeMediaUploadController
);
