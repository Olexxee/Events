import { Router } from "express";
import {
  listVybeProviderInventoryPoolAllocationsController,
  listVybeProviderInventoryPoolsController
} from "./vybe-inventory-pool-reads.controller.js";
import {
  listVybeProviderInventoryPoolAllocationsSchema,
  listVybeProviderInventoryPoolsSchema
} from "./vybe-inventory-pool-reads.validators.js";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { validateRequest } from "../../shared/middleware/validate-request.js";
import {
  adjustVybeInventoryAllocationController,
  createVybeInventoryHoldController,
  createVybeInventoryPoolController,
  getVybeInventoryAvailabilityController,
  releaseVybeInventoryHoldController
} from "./vybe-inventory.controller.js";
import {
  adjustVybeInventoryAllocationSchema,
  createVybeInventoryHoldSchema,
  createVybeInventoryPoolSchema,
  getVybeInventoryAvailabilitySchema,
  releaseVybeInventoryHoldSchema
} from "./vybe-inventory.validators.js";

import {
  createVybeStockReservationController,
  releaseVybeStockReservationController
} from "./vybe-reservations.controller.js";
import {
  createVybeStockReservationSchema,
  releaseVybeStockReservationSchema
} from "./vybe-reservations.validators.js";
import {
  createVybeSellableVariantVersionController,
  createVybeStockQuoteController
} from "./vybe-commercial.controller.js";
import {
  createVybeSellableVariantVersionSchema,
  createVybeStockQuoteSchema
} from "./vybe-commercial.validators.js";
import {
  setVybeFulfilmentLocationStatusController,
  setVybeSellableVariantStatusController
} from "./vybe-stock-lifecycle.controller.js";
import {
  setVybeFulfilmentLocationStatusSchema,
  setVybeSellableVariantStatusSchema
} from "./vybe-stock-lifecycle.validators.js";
import {
  listVybeProviderLocationsController,
  listVybeProviderVariantsController,
  listVybeStockMovementsController
} from "./vybe-stock-reads.controller.js";
import {
  listVybeProviderLocationsSchema,
  listVybeProviderVariantsSchema,
  listVybeStockMovementsSchema
} from "./vybe-stock-reads.validators.js";
import {
  createVybeFulfilmentLocationController,
  createVybeSellableVariantController,
  listVybeProviderStockController,
  recordVybeStockMovementController
} from "./vybe-stock.controller.js";
import {
  createVybeFulfilmentLocationSchema,
  createVybeSellableVariantSchema,
  listVybeProviderStockSchema,
  recordVybeStockMovementSchema
} from "./vybe-stock.validators.js";

export const vybeInventoryRouter = Router();

vybeInventoryRouter.post(
  "/vybe/inventory/reservations",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createVybeStockReservationSchema),
  createVybeStockReservationController
);
vybeInventoryRouter.post(
  "/vybe/inventory/reservations/:reservationId/release",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(releaseVybeStockReservationSchema),
  releaseVybeStockReservationController
);
vybeInventoryRouter.post(
  "/vybe/inventory/variants/:variantId/versions",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createVybeSellableVariantVersionSchema),
  createVybeSellableVariantVersionController
);
vybeInventoryRouter.post(
  "/vybe/inventory/quotes",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createVybeStockQuoteSchema),
  createVybeStockQuoteController
);
vybeInventoryRouter.get(
  "/vybe/inventory/locations",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listVybeProviderLocationsSchema),
  listVybeProviderLocationsController
);
vybeInventoryRouter.get(
  "/vybe/inventory/variants",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listVybeProviderVariantsSchema),
  listVybeProviderVariantsController
);
vybeInventoryRouter.get(
  "/vybe/inventory/stock-movements",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listVybeStockMovementsSchema),
  listVybeStockMovementsController
);
vybeInventoryRouter.get(
  "/vybe/inventory/stock",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listVybeProviderStockSchema),
  listVybeProviderStockController
);
vybeInventoryRouter.patch(
  "/vybe/inventory/locations/:locationId/status",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(setVybeFulfilmentLocationStatusSchema),
  setVybeFulfilmentLocationStatusController
);
vybeInventoryRouter.patch(
  "/vybe/inventory/variants/:variantId/status",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(setVybeSellableVariantStatusSchema),
  setVybeSellableVariantStatusController
);
vybeInventoryRouter.post(
  "/vybe/inventory/locations",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createVybeFulfilmentLocationSchema),
  createVybeFulfilmentLocationController
);
vybeInventoryRouter.post(
  "/vybe/inventory/variants",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createVybeSellableVariantSchema),
  createVybeSellableVariantController
);
vybeInventoryRouter.post(
  "/vybe/inventory/stock-movements",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(recordVybeStockMovementSchema),
  recordVybeStockMovementController
);

vybeInventoryRouter.get(
  "/vybe/offerings/:offeringId/availability",
  validateRequest(getVybeInventoryAvailabilitySchema),
  getVybeInventoryAvailabilityController
);
vybeInventoryRouter.get(
  "/vybe/inventory/pools",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listVybeProviderInventoryPoolsSchema),
  listVybeProviderInventoryPoolsController
);
vybeInventoryRouter.get(
  "/vybe/inventory/pools/:poolId/allocations",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listVybeProviderInventoryPoolAllocationsSchema),
  listVybeProviderInventoryPoolAllocationsController
);
vybeInventoryRouter.post(
  "/vybe/inventory/pools",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createVybeInventoryPoolSchema),
  createVybeInventoryPoolController
);
vybeInventoryRouter.patch(
  "/vybe/inventory/pools/:poolId/allocation",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(adjustVybeInventoryAllocationSchema),
  adjustVybeInventoryAllocationController
);
vybeInventoryRouter.post(
  "/vybe/inventory/holds",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createVybeInventoryHoldSchema),
  createVybeInventoryHoldController
);
vybeInventoryRouter.delete(
  "/vybe/inventory/holds/:holdId",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(releaseVybeInventoryHoldSchema),
  releaseVybeInventoryHoldController
);
