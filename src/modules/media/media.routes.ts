import { Router } from "express";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { uploadMediaController } from "./media.controller.js";
import { processMediaMiddleware } from "./middleware/process-media.middleware.js";
import { uploadMiddleware } from "./middleware/upload.middleware.js";

export const mediaRouter = Router();

mediaRouter.post(
  "/media/upload",
  authenticateRequest,
  requireAuthenticated,
  uploadMiddleware,
  processMediaMiddleware,
  uploadMediaController
);
