import { Router } from "express";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { organizationDashboardController } from "./organization-dashboard.controller.js";

export const organizationDashboardRouter = Router();

organizationDashboardRouter.get(
  "/organizations/:organizationId/dashboard",
  authenticateRequest,
  requireAuthenticated,
  organizationDashboardController
);
