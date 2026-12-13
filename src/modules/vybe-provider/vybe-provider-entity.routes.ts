import { Router } from "express";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { validateRequest } from "../../shared/middleware/validate-request.js";
import {
  createProviderEntityDraftController,
  getMyProviderEntityController,
  listMyProviderEntitiesController,
  updateMyProviderEntityDraftController
} from "./vybe-provider-entity.controller.js";
import {
  createProviderEntityDraftSchema,
  providerEntityIdSchema,
  updateProviderEntityDraftSchema
} from "./vybe-provider-entity.validators.js";

export const vybeProviderEntityRouter = Router();

vybeProviderEntityRouter.post(
  "/vybe/provider-entities",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createProviderEntityDraftSchema),
  createProviderEntityDraftController
);

vybeProviderEntityRouter.get(
  "/vybe/provider-entities/mine",
  authenticateRequest,
  requireAuthenticated,
  listMyProviderEntitiesController
);

vybeProviderEntityRouter.get(
  "/vybe/provider-entities/:id",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(providerEntityIdSchema),
  getMyProviderEntityController
);

vybeProviderEntityRouter.patch(
  "/vybe/provider-entities/:id",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(updateProviderEntityDraftSchema),
  updateMyProviderEntityDraftController
);
