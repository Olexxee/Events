import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import {
  createVybeStockReservation,
  releaseVybeStockReservation
} from "./vybe-inventory.service.js";

function requireAuth(req: Parameters<RequestHandler>[0]) {
  if (!req.auth) {
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  }
  return req.auth;
}

export const createVybeStockReservationController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const body = getValidatedRequest<{
      body: Omit<
        Parameters<typeof createVybeStockReservation>[0],
        "customerUserId"
      >;
    }>(res).body;
    const result = await createVybeStockReservation({
      ...body,
      customerUserId: auth.subjectId
    });
    return successResponse(res, result, 201);
  } catch (error) {
    return next(error);
  }
};

export const releaseVybeStockReservationController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { reservationId } = getValidatedRequest<{
      params: { reservationId: string };
    }>(res).params;
    const result = await releaseVybeStockReservation({
      reservationId,
      customerUserId: auth.subjectId
    });
    return successResponse(res, result);
  } catch (error) {
    return next(error);
  }
};
