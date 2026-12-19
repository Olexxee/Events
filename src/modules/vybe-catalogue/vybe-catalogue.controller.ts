import type { RequestHandler } from "express";
import type { VybeCategory } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import {
  createVybeOffering,
  discoverVybeOfferings,
  discoverVybeCategoryActivations,
  listManagedVybeOfferings,
  getManagedVybeOffering,
  discoverVybeOffering,
  publishVybeOffering,
  setVybeCategoryActivation,
  updateVybeOffering,
  getManagedVybeOfferingReadiness,
  createProviderEntityVybeOffering,
  listManagedProviderEntityVybeOfferings,
  getManagedProviderEntityVybeOffering,
  updateManagedProviderEntityVybeOffering
} from "./vybe-catalogue.service.js";
import type { VybeOfferingContent } from "./vybe-catalogue.validators.js";

function requireAuth(req: Parameters<RequestHandler>[0]) {
  if (!req.auth) {
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  }
  return req.auth;
}

type IdParams = { params: { id: string } };
type CategoryParams = { params: { category: VybeCategory } };

export const createVybeOfferingController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const body = getValidatedRequest<{
      body: {
        organizationId: string;
        category: VybeCategory;
        content: VybeOfferingContent;
      };
    }>(res).body;
    const offering = await createVybeOffering({
      ...body,
      actorUserId: auth.subjectId
    });
    return successResponse(res, { offering }, 201);
  } catch (error) {
    return next(error);
  }
};

export const updateVybeOfferingDraftController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { id } = getValidatedRequest<IdParams>(res).params;
    const { content } = getValidatedRequest<{
      body: { content: VybeOfferingContent };
    }>(res).body;
    const result = await updateVybeOffering({
      offeringId: id,
      actorUserId: auth.subjectId,
      content
    });
    return successResponse(res, result);
  } catch (error) {
    return next(error);
  }
};

export const publishVybeOfferingController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { id } = getValidatedRequest<IdParams>(res).params;
    const offering = await publishVybeOffering({
      offeringId: id,
      actorUserId: auth.subjectId
    });
    return successResponse(res, { offering });
  } catch (error) {
    return next(error);
  }
};

export const activateVybeCategoryController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { category } = getValidatedRequest<CategoryParams>(res).params;
    const body = getValidatedRequest<{
      body: {
        active: boolean;
        reason: string;
        checks: {
          key: string;
          completed: true;
          evidenceReference: string;
          notes: string;
        }[];
      };
    }>(res).body;
    const activation = await setVybeCategoryActivation({
      ...body,
      category,
      actorUserId: auth.subjectId
    });
    return successResponse(res, { activation });
  } catch (error) {
    return next(error);
  }
};

export const getVybeCatalogueOfferingController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const { id } = getValidatedRequest<IdParams>(res).params;
    const { eventId } = getValidatedRequest<{
      query: { eventId?: string };
    }>(res).query;
    const offering = await discoverVybeOffering({
      id,
      ...(eventId ? { eventId } : {})
    });
    if (!offering) {
      throw new AppError(
        "VYBE_OFFERING_NOT_FOUND",
        "Offering was not found",
        404
      );
    }
    return successResponse(res, { offering });
  } catch (error) {
    return next(error);
  }
};

export const listVybeCatalogueController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const query = getValidatedRequest<{
      query: {
        category?: VybeCategory;
        city?: string;
        state?: string;
        eventId?: string;
      };
    }>(res).query;
    const offerings = await discoverVybeOfferings(query);
    return successResponse(res, { offerings });
  } catch (error) {
    return next(error);
  }
};

type OrganizationOfferingListParams = {
  params: { organizationId: string };
};
type OrganizationOfferingDetailParams = {
  params: { organizationId: string; id: string };
};

type ManagedOfferingsQuery = {
  query: { limit: number; cursor?: string };
};

export const listManagedVybeOfferingsController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { organizationId } =
      getValidatedRequest<OrganizationOfferingListParams>(res).params;
    const { limit, cursor } =
      getValidatedRequest<ManagedOfferingsQuery>(res).query;
    const result = await listManagedVybeOfferings({
      organizationId,
      actorUserId: auth.subjectId,
      limit,
      ...(cursor ? { cursor } : {})
    });
    return successResponse(res, result);
  } catch (error) {
    return next(error);
  }
};

export const getManagedVybeOfferingController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { organizationId, id } =
      getValidatedRequest<OrganizationOfferingDetailParams>(res).params;
    const result = await getManagedVybeOffering({
      organizationId,
      actorUserId: auth.subjectId,
      offeringId: id
    });
    if (!result) {
      throw new AppError(
        "VYBE_OFFERING_NOT_FOUND",
        "Offering was not found",
        404
      );
    }
    return successResponse(res, result);
  } catch (error) {
    return next(error);
  }
};

export const listVybeCategoryActivationsController: RequestHandler = async (
  _req,
  res,
  next
) => {
  try {
    const categories = await discoverVybeCategoryActivations();
    return successResponse(res, { categories });
  } catch (error) {
    return next(error);
  }
};

export const getManagedVybeOfferingReadinessController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { organizationId, id } =
      getValidatedRequest<OrganizationOfferingDetailParams>(res).params;
    const readiness = await getManagedVybeOfferingReadiness({
      organizationId,
      actorUserId: auth.subjectId,
      offeringId: id
    });
    return successResponse(res, { readiness });
  } catch (error) {
    return next(error);
  }
};

type ProviderEntityOfferingListParams = {
  params: { providerEntityId: string };
};
type ProviderEntityOfferingDetailParams = {
  params: { providerEntityId: string; id: string };
};

export const createProviderEntityVybeOfferingController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const { providerEntityId } =
        getValidatedRequest<ProviderEntityOfferingListParams>(res).params;
      const body = getValidatedRequest<{
        body: { category: VybeCategory; content: VybeOfferingContent };
      }>(res).body;
      const offering = await createProviderEntityVybeOffering({
        ...body,
        providerEntityId,
        actorUserId: auth.subjectId
      });
      return successResponse(res, { offering }, 201);
    } catch (error) {
      return next(error);
    }
  };

export const listManagedProviderEntityVybeOfferingsController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const { providerEntityId } =
        getValidatedRequest<ProviderEntityOfferingListParams>(res).params;
      const { limit, cursor } =
        getValidatedRequest<ManagedOfferingsQuery>(res).query;
      const result = await listManagedProviderEntityVybeOfferings({
        providerEntityId,
        actorUserId: auth.subjectId,
        limit,
        ...(cursor ? { cursor } : {})
      });
      return successResponse(res, result);
    } catch (error) {
      return next(error);
    }
  };

export const getManagedProviderEntityVybeOfferingController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const { providerEntityId, id } =
        getValidatedRequest<ProviderEntityOfferingDetailParams>(res).params;
      const result = await getManagedProviderEntityVybeOffering({
        providerEntityId,
        actorUserId: auth.subjectId,
        offeringId: id
      });
      if (!result) {
        throw new AppError(
          "VYBE_OFFERING_NOT_FOUND",
          "Offering was not found",
          404
        );
      }
      return successResponse(res, result);
    } catch (error) {
      return next(error);
    }
  };

export const updateManagedProviderEntityVybeOfferingController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const { providerEntityId, id } =
        getValidatedRequest<ProviderEntityOfferingDetailParams>(res).params;
      const { content } = getValidatedRequest<{
        body: { content: VybeOfferingContent };
      }>(res).body;
      const result = await updateManagedProviderEntityVybeOffering({
        providerEntityId,
        offeringId: id,
        actorUserId: auth.subjectId,
        content
      });
      return successResponse(res, result);
    } catch (error) {
      return next(error);
    }
  };
