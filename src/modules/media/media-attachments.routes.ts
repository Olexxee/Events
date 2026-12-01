import { Router } from "express";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { validateRequest } from "../../shared/middleware/validate-request.js";
import {
  organizationBrandingMediaController,
  replaceMediaAttachmentsController
} from "./media-attachments.controller.js";
import {
  organizationBrandingMediaSchema,
  replaceMediaAttachmentsSchema
} from "./media-attachments.validators.js";

export const mediaAttachmentsRouter = Router();

mediaAttachmentsRouter.put(
  "/media/attachments/:targetType/:targetId",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(replaceMediaAttachmentsSchema),
  replaceMediaAttachmentsController
);

mediaAttachmentsRouter.get(
  "/organizations/:organizationId/branding/media",
  validateRequest(organizationBrandingMediaSchema),
  organizationBrandingMediaController
);
