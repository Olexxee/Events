import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import {
  createProviderEntityDraft,
  getMyProviderEntity,
  listMyProviderEntities,
  updateMyProviderEntityDraft
} from "./vybe-provider-entity.db.js";

function requireAuth(req: Parameters<RequestHandler>[0]) {
  if (!req.auth) {
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  }
  return req.auth;
}

export const createProviderEntityDraftController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const principal = requireAuth(req);
    const body = getValidatedRequest<{
      body: {
        ownershipType: "INDIVIDUAL" | "BUSINESS";
        displayName: string;
        businessLegalName?: string;
        businessJurisdiction?: string;
        businessRegistrationIdentifier?: string;
      };
    }>(res).body;
    const entity = await createProviderEntityDraft({ principal, ...body });
    return successResponse(res, { entity }, 201);
  } catch (error) {
    return next(error);
  }
};

export const listMyProviderEntitiesController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const principal = requireAuth(req);
    const entities = await listMyProviderEntities(principal);
    return successResponse(res, { entities });
  } catch (error) {
    return next(error);
  }
};

export const getMyProviderEntityController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const principal = requireAuth(req);
    const { id } = getValidatedRequest<{ params: { id: string } }>(res).params;
    const entity = await getMyProviderEntity({
      principal,
      providerEntityId: id
    });
    return successResponse(res, { entity });
  } catch (error) {
    return next(error);
  }
};

export const updateMyProviderEntityDraftController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const principal = requireAuth(req);
    const { id } = getValidatedRequest<{ params: { id: string } }>(res).params;
    const body = getValidatedRequest<{
      body: {
        expectedVersion: number;
        displayName?: string;
        businessLegalName?: string;
        businessJurisdiction?: string;
        businessRegistrationIdentifier?: string | null;
      };
    }>(res).body;
    const entity = await updateMyProviderEntityDraft({
      principal,
      providerEntityId: id,
      ...body
    });
    return successResponse(res, { entity });
  } catch (error) {
    return next(error);
  }
};
