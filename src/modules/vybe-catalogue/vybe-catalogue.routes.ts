import { Router } from "express";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { requirePermission } from "../../shared/middleware/authorization.js";
import { validateRequest } from "../../shared/middleware/validate-request.js";
import {
  activateVybeCategoryController,
  createVybeOfferingController,
  listVybeCatalogueController,
  listVybeCategoryActivationsController,
  getVybeCatalogueOfferingController,
  listManagedVybeOfferingsController,
  getManagedVybeOfferingController,
  getManagedVybeOfferingReadinessController,
  publishVybeOfferingController,
  updateVybeOfferingDraftController,
  createProviderEntityVybeOfferingController,
  listManagedProviderEntityVybeOfferingsController,
  getManagedProviderEntityVybeOfferingController,
  updateManagedProviderEntityVybeOfferingController
} from "./vybe-catalogue.controller.js";
import {
  activateVybeCategorySchema,
  createVybeOfferingSchema,
  listVybeCatalogueSchema,
  listVybeCategoryActivationsSchema,
  getVybeCatalogueOfferingSchema,
  listManagedVybeOfferingsSchema,
  getManagedVybeOfferingSchema,
  getManagedVybeOfferingReadinessSchema,
  publishVybeOfferingSchema,
  updateVybeOfferingDraftSchema,
  createProviderEntityVybeOfferingSchema,
  listProviderEntityVybeOfferingsSchema,
  getProviderEntityVybeOfferingSchema,
  updateProviderEntityVybeOfferingSchema
} from "./vybe-catalogue.validators.js";

export const vybeCatalogueRouter = Router();


vybeCatalogueRouter.get(
  "/vybe/provider-entities/:providerEntityId/offerings",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listProviderEntityVybeOfferingsSchema),
  listManagedProviderEntityVybeOfferingsController
);

vybeCatalogueRouter.get(
  "/vybe/provider-entities/:providerEntityId/offerings/:id",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(getProviderEntityVybeOfferingSchema),
  getManagedProviderEntityVybeOfferingController
);


vybeCatalogueRouter.patch(
  "/vybe/provider-entities/:providerEntityId/offerings/:id/draft",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(updateProviderEntityVybeOfferingSchema),
  updateManagedProviderEntityVybeOfferingController
);

vybeCatalogueRouter.post(
  "/vybe/provider-entities/:providerEntityId/offerings",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createProviderEntityVybeOfferingSchema),
  createProviderEntityVybeOfferingController
);


vybeCatalogueRouter.get(
  "/organizations/:organizationId/vybe/offerings",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listManagedVybeOfferingsSchema),
  listManagedVybeOfferingsController
);

vybeCatalogueRouter.get(
  "/organizations/:organizationId/vybe/offerings/:id/readiness",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(getManagedVybeOfferingReadinessSchema),
  getManagedVybeOfferingReadinessController
);

vybeCatalogueRouter.get(
  "/organizations/:organizationId/vybe/offerings/:id",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(getManagedVybeOfferingSchema),
  getManagedVybeOfferingController
);

vybeCatalogueRouter.get(
  "/vybe/catalogue/categories/activation",
  validateRequest(listVybeCategoryActivationsSchema),
  listVybeCategoryActivationsController
);

vybeCatalogueRouter.get(
  "/vybe/catalogue/:id",
  validateRequest(getVybeCatalogueOfferingSchema),
  getVybeCatalogueOfferingController
);

vybeCatalogueRouter.get(
  "/vybe/catalogue",
  validateRequest(listVybeCatalogueSchema),
  listVybeCatalogueController
);

vybeCatalogueRouter.post(
  "/vybe/offerings",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createVybeOfferingSchema),
  createVybeOfferingController
);

vybeCatalogueRouter.patch(
  "/vybe/offerings/:id/draft",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(updateVybeOfferingDraftSchema),
  updateVybeOfferingDraftController
);

vybeCatalogueRouter.post(
  "/vybe/offerings/:id/publish",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(publishVybeOfferingSchema),
  publishVybeOfferingController
);

vybeCatalogueRouter.patch(
  "/vybe/catalogue/categories/:category/activation",
  authenticateRequest,
  requireAuthenticated,
  requirePermission("platform:vybe:catalogue:manage"),
  validateRequest(activateVybeCategorySchema),
  activateVybeCategoryController
);
