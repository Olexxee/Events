import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import {
  listVybeProviderLocations,
  listVybeProviderVariants,
  listVybeStockMovements,
} from "./vybe-inventory.service.js";

type WithoutProviderActor<T> = T extends unknown
  ? Omit<T, "actorUserId" | "principal">
  : never;

function requireAuth(req: Parameters<RequestHandler>[0]) {
  if (!req.auth) {
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  }
  return req.auth;
}

export const listVybeProviderLocationsController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    const auth = requireAuth(req);
    const query = getValidatedRequest<{
      query: WithoutProviderActor<
        Parameters<typeof listVybeProviderLocations>[0]
      >;
    }>(res).query;
    const result = await listVybeProviderLocations({
      ...query,
      ...("providerProfileId" in query
        ? { providerProfileId: query.providerProfileId, principal: auth }
        : {
            organizationId: query.organizationId!,
            actorUserId: auth.subjectId,
          }),
    });
    return successResponse(res, result);
  } catch (error) {
    return next(error);
  }
};

export const listVybeProviderVariantsController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    const auth = requireAuth(req);
    const query = getValidatedRequest<{
      query: WithoutProviderActor<
        Parameters<typeof listVybeProviderVariants>[0]
      >;
    }>(res).query;
    const result = await listVybeProviderVariants({
      ...query,
      ...("providerProfileId" in query
        ? { providerProfileId: query.providerProfileId, principal: auth }
        : {
            organizationId: query.organizationId!,
            actorUserId: auth.subjectId,
          }),
    });
    return successResponse(res, result);
  } catch (error) {
    return next(error);
  }
};

export const listVybeStockMovementsController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    const auth = requireAuth(req);
    const query = getValidatedRequest<{
      query: WithoutProviderActor<
        Parameters<typeof listVybeStockMovements>[0]
      >;
    }>(res).query;
    const result = await listVybeStockMovements({
      ...query,
      ...("providerProfileId" in query
        ? { providerProfileId: query.providerProfileId, principal: auth }
        : {
            organizationId: query.organizationId!,
            actorUserId: auth.subjectId,
          }),
    });
    return successResponse(res, result);
  } catch (error) {
    return next(error);
  }
};
