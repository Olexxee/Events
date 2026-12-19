import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import {
  setVybeFulfilmentLocationStatus,
  setVybeSellableVariantStatus
} from "./vybe-inventory.service.js";

type WithoutProviderActor<T, K extends PropertyKey = never> = T extends unknown
  ? Omit<T, "actorUserId" | "principal" | K>
  : never;

function requireAuth(req: Parameters<RequestHandler>[0]) {
  if (!req.auth) {
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  }
  return req.auth;
}

export const setVybeFulfilmentLocationStatusController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const params = getValidatedRequest<{
      params: { locationId: string };
    }>(res).params;
    const body = getValidatedRequest<{
      body: WithoutProviderActor<
        Parameters<typeof setVybeFulfilmentLocationStatus>[0],
        "locationId"
      >;
    }>(res).body;
    const result = await setVybeFulfilmentLocationStatus({
      ...body,
      ...params,
      ...("providerProfileId" in body && body.providerProfileId
        ? { providerProfileId: body.providerProfileId, principal: auth }
        : { organizationId: body.organizationId!, actorUserId: auth.subjectId })
    });
    return successResponse(res, { location: result });
  } catch (error) {
    return next(error);
  }
};

export const setVybeSellableVariantStatusController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const params = getValidatedRequest<{
      params: { variantId: string };
    }>(res).params;
    const body = getValidatedRequest<{
      body: WithoutProviderActor<
        Parameters<typeof setVybeSellableVariantStatus>[0],
        "variantId"
      >;
    }>(res).body;
    const result = await setVybeSellableVariantStatus({
      ...body,
      ...params,
      ...("providerProfileId" in body && body.providerProfileId
        ? { providerProfileId: body.providerProfileId, principal: auth }
        : { organizationId: body.organizationId!, actorUserId: auth.subjectId })
    });
    return successResponse(res, { variant: result });
  } catch (error) {
    return next(error);
  }
};
