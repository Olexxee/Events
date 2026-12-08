import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import * as service from "./commerce.reservations.service.js";

export const initiateReservationsController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    if (!req.auth) {
      throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
    }
    const { orderId } = getValidatedRequest<{
      params: { orderId: string };
    }>(res).params;
    const result = await service.initiateReservations({
      orderId,
      customerUserId: req.auth.subjectId,
      requestId:
        typeof res.locals.requestId === "string" ? res.locals.requestId : null
    });
    return successResponse(res, result);
  } catch (error) {
    return next(error);
  }
};


export const acceptZeroValueOrderController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    if (!req.auth) {
      throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
    }
    const { orderId } = getValidatedRequest<{
      params: { orderId: string };
    }>(res).params;
    const result = await service.acceptZeroValue({
      orderId,
      customerUserId: req.auth.subjectId,
      requestId:
        typeof res.locals.requestId === "string" ? res.locals.requestId : null
    });
    return successResponse(res, result);
  } catch (error) {
    return next(error);
  }
};
