import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import {
  listVybeProviderInventoryPools,
  listVybeProviderInventoryPoolAllocations
} from "./vybe-inventory.service.js";

function requireAuth(req: Parameters<RequestHandler>[0]) {
  if (!req.auth) {
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  }
  return req.auth;
}

export const listVybeProviderInventoryPoolsController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const query = getValidatedRequest<{
      query: Omit<
        Parameters<typeof listVybeProviderInventoryPools>[0],
        "actorUserId"
      >;
    }>(res).query;
    const result = await listVybeProviderInventoryPools({
      ...query,
      actorUserId: auth.subjectId
    });
    return successResponse(res, result);
  } catch (error) {
    return next(error);
  }
};

export const listVybeProviderInventoryPoolAllocationsController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const params = getValidatedRequest<{
        params: { poolId: string };
      }>(res).params;
      const query = getValidatedRequest<{
        query: Omit<
          Parameters<typeof listVybeProviderInventoryPoolAllocations>[0],
          "actorUserId" | "poolId"
        >;
      }>(res).query;
      const result = await listVybeProviderInventoryPoolAllocations({
        ...query,
        ...params,
        actorUserId: auth.subjectId
      });
      return successResponse(res, result);
    } catch (error) {
      return next(error);
    }
  };
