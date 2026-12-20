import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import {
  createVybeFulfilmentLocation,
  createVybeSellableVariant,
  listVybeProviderStock,
  recordVybeStockMovement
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

export const createVybeFulfilmentLocationController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const body = getValidatedRequest<{
      body: WithoutProviderActor<
        Parameters<typeof createVybeFulfilmentLocation>[0]
      >;
    }>(res).body;
    const location = await createVybeFulfilmentLocation({
      ...body,
      ...("providerProfileId" in body
        ? { providerProfileId: body.providerProfileId, principal: auth }
        : {
            organizationId: body.organizationId!,
            actorUserId: auth.subjectId
          })
    });
    return successResponse(res, { location }, 201);
  } catch (error) {
    return next(error);
  }
};

export const createVybeSellableVariantController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const body = getValidatedRequest<{
      body: WithoutProviderActor<
        Parameters<typeof createVybeSellableVariant>[0]
      >;
    }>(res).body;
    const variant = await createVybeSellableVariant({
      ...body,
      ...("providerProfileId" in body
        ? { providerProfileId: body.providerProfileId, principal: auth }
        : {
            organizationId: body.organizationId!,
            actorUserId: auth.subjectId
          })
    });
    return successResponse(res, { variant }, 201);
  } catch (error) {
    return next(error);
  }
};

export const recordVybeStockMovementController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const body = getValidatedRequest<{
      body: Omit<
        Parameters<typeof recordVybeStockMovement>[0],
        "actorUserId"
      >;
    }>(res).body;
    const result = await recordVybeStockMovement({
      ...body,
      principal: auth
    });
    return successResponse(res, result, 201);
  } catch (error) {
    return next(error);
  }
};

export const listVybeProviderStockController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const query = getValidatedRequest<{
      query: WithoutProviderActor<
        Parameters<typeof listVybeProviderStock>[0]
      >;
    }>(res).query;
    const stock = await listVybeProviderStock({
      ...query,
      ...("providerProfileId" in query
        ? { providerProfileId: query.providerProfileId, principal: auth }
        : {
            organizationId: query.organizationId!,
            actorUserId: auth.subjectId
          })
    });
    return successResponse(res, { stock });
  } catch (error) {
    return next(error);
  }
};
