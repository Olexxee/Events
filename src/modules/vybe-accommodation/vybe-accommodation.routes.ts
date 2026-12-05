import { Router } from "express";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { validateRequest } from "../../shared/middleware/validate-request.js";
import {
  adjustVybeAccommodationAllocationNightController,
  createVybeAccommodationAllocationController,
  createVybeAccommodationHoldController,
  getMyVybeAccommodationHoldController,
  getVybeAccommodationAvailabilityController,
  discoverVybeAccommodationRoomCategoryController,
  releaseMyVybeAccommodationHoldController,
  createVybeAccommodationPropertyController,
  createVybeAccommodationRoomCategoryController,
  listMyVybeAccommodationPropertiesController,
  releaseVybeAccommodationAllocationController,
  updateVybeAccommodationCapacityController,
  listVybeProviderAccommodationPropertiesController,
  listVybeProviderAccommodationRoomCategoriesController,
  listVybeProviderAccommodationAllocationsController,
  listVybeProviderAccommodationAllocationAdjustmentsController,
  updateVybeAccommodationPropertyStatusController,
  updateVybeAccommodationRoomCategoryStatusController,
  updateVybeAccommodationAllocationStatusController
} from "./vybe-accommodation.controller.js";
import {
  adjustAccommodationAllocationNightSchema,
  createAccommodationAllocationSchema,
  createAccommodationHoldSchema,
  accommodationHoldIdSchema,
  getAccommodationAvailabilitySchema,
  discoverAccommodationRoomCategorySchema,
  createAccommodationPropertySchema,
  createAccommodationRoomCategorySchema,
  releaseAccommodationAllocationSchema,
  updateAccommodationCapacitySchema,
  listProviderAccommodationPropertiesSchema,
  listProviderAccommodationRoomCategoriesSchema,
  listProviderAccommodationAllocationsSchema,
  listProviderAccommodationAllocationAdjustmentsSchema,
  updateAccommodationPropertyStatusSchema,
  updateAccommodationRoomCategoryStatusSchema,
  updateAccommodationAllocationStatusSchema
} from "./vybe-accommodation.validators.js";

export const vybeAccommodationRouter = Router();

vybeAccommodationRouter.get(
  "/vybe/provider/accommodation/properties",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listProviderAccommodationPropertiesSchema),
  listVybeProviderAccommodationPropertiesController
);

vybeAccommodationRouter.get(
  "/vybe/provider/accommodation/properties/:propertyId/room-categories",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listProviderAccommodationRoomCategoriesSchema),
  listVybeProviderAccommodationRoomCategoriesController
);

vybeAccommodationRouter.get(
  "/vybe/provider/accommodation/room-categories/:roomCategoryId/allocations",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listProviderAccommodationAllocationsSchema),
  listVybeProviderAccommodationAllocationsController
);

vybeAccommodationRouter.get(
  "/vybe/provider/accommodation/allocations/:allocationId/adjustments",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listProviderAccommodationAllocationAdjustmentsSchema),
  listVybeProviderAccommodationAllocationAdjustmentsController
);

vybeAccommodationRouter.post(
  "/vybe/accommodation/properties",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createAccommodationPropertySchema),
  createVybeAccommodationPropertyController
);

vybeAccommodationRouter.get(
  "/vybe/accommodation/properties/mine",
  authenticateRequest,
  requireAuthenticated,
  listMyVybeAccommodationPropertiesController
);

vybeAccommodationRouter.post(
  "/vybe/accommodation/properties/:propertyId/room-categories",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createAccommodationRoomCategorySchema),
  createVybeAccommodationRoomCategoryController
);

vybeAccommodationRouter.patch(
  "/vybe/accommodation/room-categories/:roomCategoryId/capacity",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(updateAccommodationCapacitySchema),
  updateVybeAccommodationCapacityController
);

vybeAccommodationRouter.post(
  "/vybe/accommodation/room-categories/:roomCategoryId/allocations",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createAccommodationAllocationSchema),
  createVybeAccommodationAllocationController
);

vybeAccommodationRouter.patch(
  "/vybe/accommodation/allocation-nights/:allocationNightId/adjustments",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(adjustAccommodationAllocationNightSchema),
  adjustVybeAccommodationAllocationNightController
);

vybeAccommodationRouter.post(
  "/vybe/accommodation/allocations/:allocationId/release",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(releaseAccommodationAllocationSchema),
  releaseVybeAccommodationAllocationController
);

vybeAccommodationRouter.get(
  "/vybe/accommodation/offerings/:offeringId/room-category",
  validateRequest(discoverAccommodationRoomCategorySchema),
  discoverVybeAccommodationRoomCategoryController
);

vybeAccommodationRouter.get(
  "/vybe/accommodation/room-categories/:roomCategoryId/availability",
  validateRequest(getAccommodationAvailabilitySchema),
  getVybeAccommodationAvailabilityController
);

vybeAccommodationRouter.post(
  "/vybe/accommodation/holds",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createAccommodationHoldSchema),
  createVybeAccommodationHoldController
);

vybeAccommodationRouter.get(
  "/vybe/accommodation/holds/:holdId",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(accommodationHoldIdSchema),
  getMyVybeAccommodationHoldController
);

vybeAccommodationRouter.delete(
  "/vybe/accommodation/holds/:holdId",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(accommodationHoldIdSchema),
  releaseMyVybeAccommodationHoldController
);

vybeAccommodationRouter.patch(
  "/vybe/provider/accommodation/properties/:propertyId/status",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(updateAccommodationPropertyStatusSchema),
  updateVybeAccommodationPropertyStatusController
);
vybeAccommodationRouter.patch(
  "/vybe/provider/accommodation/room-categories/:roomCategoryId/status",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(updateAccommodationRoomCategoryStatusSchema),
  updateVybeAccommodationRoomCategoryStatusController
);
vybeAccommodationRouter.patch(
  "/vybe/provider/accommodation/allocations/:allocationId/status",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(updateAccommodationAllocationStatusSchema),
  updateVybeAccommodationAllocationStatusController
);
