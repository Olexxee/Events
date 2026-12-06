import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import * as service from "./commerce.service.js";

function customerId(req: Parameters<RequestHandler>[0]) {
  if (!req.auth) {
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  }
  return req.auth.subjectId;
}

export const createOrderController: RequestHandler = async (req, res, next) => {
  try {
    const idempotencyKey = req.get("idempotency-key")?.trim();
    if (!idempotencyKey || !/^[\x21-\x7e]{8,128}$/.test(idempotencyKey)) {
      throw new AppError(
        "IDEMPOTENCY_KEY_REQUIRED",
        "A valid Idempotency-Key header is required",
        400
      );
    }
    const body = getValidatedRequest<{
      body: Parameters<typeof service.createOrder>[0]["body"];
    }>(res).body;
    const result = await service.createOrder({
      customerUserId: customerId(req),
      idempotencyKey,
      requestId:
        typeof res.locals.requestId === "string"
          ? res.locals.requestId
          : null,
      body
    });
    return successResponse(res, result, result.replayed ? 200 : 201);
  } catch (error) {
    return next(error);
  }
};

export const listOrdersController: RequestHandler = async (req, res, next) => {
  try {
    const query = getValidatedRequest<{
      query: { limit: number; cursor?: string };
    }>(res).query;
    const result = await service.listOrders({
      customerUserId: customerId(req),
      ...query
    });
    return successResponse(res, result);
  } catch (error) {
    return next(error);
  }
};

export const getOrderController: RequestHandler = async (req, res, next) => {
  try {
    const { orderId } = getValidatedRequest<{
      params: { orderId: string };
    }>(res).params;
    return successResponse(
      res,
      await service.getOrder(orderId, customerId(req))
    );
  } catch (error) {
    return next(error);
  }
};

export const commerceCapabilitiesController: RequestHandler = (_req, res) => {
  return successResponse(res, {
    orderIntents: {
      enabled: true,
      domains: ["TICKETING"]
    },
    reservations: {
      enabled: false,
      reasonCode: "RESERVATION_SAGA_NOT_RELEASED"
    },
    fulfilment: {
      enabled: false,
      reasonCode: "DOMAIN_FULFILMENT_NOT_RELEASED"
    },
    payments: {
      enabled: false,
      reasonCode: "PAYMENTS_DEFERRED"
    }
  });
};
