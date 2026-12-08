import { Router } from "express";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { requirePermission } from "../../shared/middleware/authorization.js";
import { validateRequest } from "../../shared/middleware/validate-request.js";
import {
  commerceCapabilitiesController,
  createOrderController,
  getOrderController,
  listOrdersController
} from "./commerce.controller.js";
import {
  acceptZeroValueOrderController,
  initiateReservationsController
} from "./commerce.reservations.controller.js";
import {
  listDeadLetterReleasesController,
  retryDeadLetterReleaseController
} from "./commerce.recovery.controller.js";
import {
  listDeadLetterReleasesSchema,
  retryDeadLetterReleaseSchema
} from "./commerce.recovery.validators.js";
import {
  acceptZeroValueOrderSchema,
  initiateReservationsSchema
} from "./commerce.reservations.validators.js";
import {
  createOrderSchema,
  listOrdersSchema,
  orderIdSchema
} from "./commerce.validators.js";

export const commerceRouter = Router();

commerceRouter.get(
  "/commerce/capabilities",
  authenticateRequest,
  requireAuthenticated,
  commerceCapabilitiesController
);

commerceRouter.post(
  "/orders",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createOrderSchema),
  createOrderController
);
commerceRouter.get(
  "/orders",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listOrdersSchema),
  listOrdersController
);
commerceRouter.post(
  "/orders/:orderId/reservations",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(initiateReservationsSchema),
  initiateReservationsController
);
commerceRouter.post(
  "/orders/:orderId/accept-zero-value",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(acceptZeroValueOrderSchema),
  acceptZeroValueOrderController
);
commerceRouter.get(
  "/orders/:orderId",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(orderIdSchema),
  getOrderController
);

commerceRouter.get(
  "/platform/commerce/reservation-recovery/dead-letters",
  authenticateRequest,
  requireAuthenticated,
  requirePermission("platform:commerce:reservation-recover"),
  validateRequest(listDeadLetterReleasesSchema),
  listDeadLetterReleasesController
);
commerceRouter.post(
  "/platform/commerce/reservation-recovery/:commandId/retry",
  authenticateRequest,
  requireAuthenticated,
  requirePermission("platform:commerce:reservation-recover"),
  validateRequest(retryDeadLetterReleaseSchema),
  retryDeadLetterReleaseController
);
