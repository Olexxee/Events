import { Router } from "express";
import {
  authenticateOptionalRequest,
  authenticateRequest
} from "../identity/identity.authentication.js";
import { requireAuthenticated } from "../../shared/middleware/authentication.js";
import { validateRequest } from "../../shared/middleware/validate-request.js";
import {
  adjustTicketTypeCapacityController,
  changeTicketTypeStatusController,
  createHoldController,
  createTicketTypeController,
  createTicketTypeVersionController,
  listManagedTicketHoldsController,
  listManagedTicketTypesController,
  listCustomerTicketsController,
  getCustomerTicketCredentialController,
  listTicketTypesController,
  releaseHoldController,
  updateTicketTypeSalesRulesController
} from "./ticketing.controller.js";
import {
  adjustTicketTypeCapacitySchema,
  changeTicketTypeStatusSchema,
  createTicketTypeSchema,
  createTicketTypeVersionSchema,
  eventIdSchema,
  holdIdSchema,
  holdSchema,
  listManagedTicketHoldsSchema,
  listCustomerTicketsSchema,
  customerTicketCredentialSchema,
  updateTicketTypeSalesRulesSchema
} from "./ticketing.validators.js";

export const ticketingRouter = Router();
ticketingRouter.get(
  "/events/:eventId/ticket-types",
  authenticateOptionalRequest,
  validateRequest(eventIdSchema),
  listTicketTypesController
);
ticketingRouter.post(
  "/managed/events/:eventId/ticket-types",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createTicketTypeSchema),
  createTicketTypeController
);
ticketingRouter.get(
  "/managed/events/:eventId/ticket-types",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(eventIdSchema),
  listManagedTicketTypesController
);
ticketingRouter.post(
  "/events/:eventId/ticket-holds",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(holdSchema),
  createHoldController
);
ticketingRouter.post(
  "/ticket-holds/:id/release",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(holdIdSchema),
  releaseHoldController
);
ticketingRouter.post(
  "/managed/events/:eventId/ticket-types/:ticketTypeId/versions",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(createTicketTypeVersionSchema),
  createTicketTypeVersionController
);
ticketingRouter.patch(
  "/managed/events/:eventId/ticket-types/:ticketTypeId/sales-rules",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(updateTicketTypeSalesRulesSchema),
  updateTicketTypeSalesRulesController
);
ticketingRouter.patch(
  "/managed/events/:eventId/ticket-types/:ticketTypeId/status",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(changeTicketTypeStatusSchema),
  changeTicketTypeStatusController
);
ticketingRouter.post(
  "/managed/events/:eventId/ticket-types/:ticketTypeId/capacity-adjustments",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(adjustTicketTypeCapacitySchema),
  adjustTicketTypeCapacityController
);
ticketingRouter.get(
  "/managed/events/:eventId/ticket-holds",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listManagedTicketHoldsSchema),
  listManagedTicketHoldsController
);

ticketingRouter.get(
  "/me/tickets",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(listCustomerTicketsSchema),
  listCustomerTicketsController
);
ticketingRouter.get(
  "/me/tickets/:id/credential",
  authenticateRequest,
  requireAuthenticated,
  validateRequest(customerTicketCredentialSchema),
  getCustomerTicketCredentialController
);
