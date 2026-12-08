import { Router } from "express";
import { authenticateRequest } from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { validateRequest } from "../../shared/middleware/validate-request.js";
import {
  commerceCapabilitiesController,
  createOrderController,
  getOrderController,
  listOrdersController
} from "./commerce.controller.js";
import { initiateReservationsController } from "./commerce.reservations.controller.js";
import { initiateReservationsSchema } from "./commerce.reservations.validators.js";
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
commerceRouter.get(
  "/orders/:orderId",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(orderIdSchema),
  getOrderController
);
