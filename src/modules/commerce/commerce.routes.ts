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
import {
  createOrderSchema,
  listOrdersSchema,
  orderIdSchema
} from "./commerce.validators.js";

export const commerceRouter = Router();

commerceRouter.use(authenticateRequest, requireAuthenticated);

commerceRouter.get("/commerce/capabilities", commerceCapabilitiesController);

commerceRouter.post(
  "/orders",
  validateRequest(createOrderSchema),
  createOrderController
);
commerceRouter.get(
  "/orders",
  validateRequest(listOrdersSchema),
  listOrdersController
);
commerceRouter.get(
  "/orders/:orderId",
  validateRequest(orderIdSchema),
  getOrderController
);
