import { Router } from "express";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { requirePermission } from "../../shared/middleware/authorization.js";
import { validateRequest } from "../../shared/middleware/validate-request.js";
import {
  decideOrganizerApplicationController,
  myOrganizerApplicationsController,
  organizationOrganizerApplicationsController,
  organizerApplicationsQueueController,
  submitOrganizerApplicationController
} from "./organizers.controller.js";
import {
  decideOrganizerApplicationSchema,
  organizationOrganizerApplicationReadSchema,
  organizerApplicationsQueueSchema,
  submitOrganizerApplicationSchema
} from "./organizers.validators.js";

export const organizersRouter = Router();

organizersRouter.post(
  "/organizer-applications",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(submitOrganizerApplicationSchema),
  submitOrganizerApplicationController
);
organizersRouter.get(
  "/organizer-applications/mine",
  authenticateRequest,
  requireAuthenticated,
  myOrganizerApplicationsController
);
organizersRouter.get(
  "/organizations/:organizationId/organizer-applications",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(organizationOrganizerApplicationReadSchema),
  organizationOrganizerApplicationsController
);
organizersRouter.get(
  "/organizer-applications",
  authenticateRequest,
  requireAuthenticated,
  requirePermission("platform:organizers:review"),
  validateRequest(organizerApplicationsQueueSchema),
  organizerApplicationsQueueController
);
organizersRouter.patch(
  "/organizer-applications/:id/decision",
  authenticateRequest,
  requireAuthenticated,
  requirePermission("platform:organizers:review"),
  validateRequest(decideOrganizerApplicationSchema),
  decideOrganizerApplicationController
);
