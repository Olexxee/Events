import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import {
  addVybeTimeSlotResourceGroupMember,
  createVybeTimeSlotCapacityHold,
  createVybeTimeSlotOccurrence,
  createVybeTimeSlotResource,
  createVybeTimeSlotResourceGroup,
  getVybeTimeSlotAvailability,
  discoverVybePublicTimeSlotOccurrences,
  getVybeTimeSlotResourceAvailability,
  createVybeTimeSlotResourceHold,
  releaseVybeTimeSlotHold,
  listVybeProviderTimeSlotOccurrences,
  listVybeProviderTimeSlotResourceGroups,
  listVybeProviderTimeSlotResources,
  listVybeProviderTimeSlotResourceGroupMembers,
  updateVybeProviderTimeSlotOccurrence
} from "./vybe-time-slots.service.js";

function requireAuth(req: Parameters<RequestHandler>[0]) {
  if (!req.auth)
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  return req.auth;
}
type ProviderReadQuery = {
  organizationId: string;
  cursor?: string;
  limit: number;
};

export const listVybeProviderTimeSlotOccurrencesController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req),
        query = getValidatedRequest<{ query: ProviderReadQuery }>(res).query;
      return successResponse(
        res,
        await listVybeProviderTimeSlotOccurrences({
          ...query,
          actorUserId: auth.subjectId
        })
      );
    } catch (error) {
      return next(error);
    }
  };
export const listVybeProviderTimeSlotResourceGroupsController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req),
        query = getValidatedRequest<{ query: ProviderReadQuery }>(res).query;
      return successResponse(
        res,
        await listVybeProviderTimeSlotResourceGroups({
          ...query,
          actorUserId: auth.subjectId
        })
      );
    } catch (error) {
      return next(error);
    }
  };
export const listVybeProviderTimeSlotResourcesController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req),
        query = getValidatedRequest<{ query: ProviderReadQuery }>(res).query;
      return successResponse(
        res,
        await listVybeProviderTimeSlotResources({
          ...query,
          actorUserId: auth.subjectId
        })
      );
    } catch (error) {
      return next(error);
    }
  };
export const listVybeProviderTimeSlotResourceGroupMembersController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const { groupId } = getValidatedRequest<{ params: { groupId: string } }>(
        res
      ).params;
      const query = getValidatedRequest<{ query: ProviderReadQuery }>(
        res
      ).query;
      return successResponse(
        res,
        await listVybeProviderTimeSlotResourceGroupMembers({
          ...query,
          groupId,
          actorUserId: auth.subjectId
        })
      );
    } catch (error) {
      return next(error);
    }
  };

export const createVybeTimeSlotOccurrenceController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const body = getValidatedRequest<{
      body: {
        offeringId: string;
        inventoryMode: "CAPACITY" | "EXCLUSIVE";
        timezone: string;
        serviceStartsAt: string;
        serviceEndsAt: string;
        preBufferSeconds: number;
        postBufferSeconds: number;
        capacity?: number;
        resourceGroupId?: string;
        mediaAssetId: string;
      };
    }>(res).body;
    return successResponse(
      res,
      {
        occurrence: await createVybeTimeSlotOccurrence({
          ...body,
          actorUserId: auth.subjectId
        })
      },
      201
    );
  } catch (error) {
    return next(error);
  }
};
export const createVybeTimeSlotResourceGroupController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const body = getValidatedRequest<{
      body: {
        offeringId: string;
        name: string;
        validFrom?: string;
        validUntil?: string;
        mediaAssetId: string;
      };
    }>(res).body;
    return successResponse(
      res,
      {
        resourceGroup: await createVybeTimeSlotResourceGroup({
          ...body,
          actorUserId: auth.subjectId
        })
      },
      201
    );
  } catch (error) {
    return next(error);
  }
};
export const createVybeTimeSlotResourceController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const body = getValidatedRequest<{
      body: {
        offeringId: string;
        providerResourceKey: string;
        name: string;
        mediaAssetId: string;
      };
    }>(res).body;
    return successResponse(
      res,
      {
        resource: await createVybeTimeSlotResource({
          ...body,
          actorUserId: auth.subjectId
        })
      },
      201
    );
  } catch (error) {
    return next(error);
  }
};
export const addVybeTimeSlotResourceGroupMemberController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req),
        { groupId } = getValidatedRequest<{ params: { groupId: string } }>(
          res
        ).params;
      const body = getValidatedRequest<{
        body: {
          resourceId: string;
          validFrom?: string;
          validUntil?: string;
          mediaAssetId: string;
        };
      }>(res).body;
      return successResponse(
        res,
        {
          membership: await addVybeTimeSlotResourceGroupMember({
            ...body,
            groupId,
            actorUserId: auth.subjectId
          })
        },
        201
      );
    } catch (error) {
      return next(error);
    }
  };
export const getVybeTimeSlotAvailabilityController: RequestHandler = async (
  _req,
  res,
  next
) => {
  try {
    const { occurrenceId } = getValidatedRequest<{
      params: { occurrenceId: string };
    }>(res).params;
    return successResponse(res, {
      availability: await getVybeTimeSlotAvailability(occurrenceId)
    });
  } catch (error) {
    return next(error);
  }
};
export const discoverVybePublicTimeSlotOccurrencesController: RequestHandler =
  async (_req, res, next) => {
    try {
      const { offeringId } = getValidatedRequest<{
        params: { offeringId: string };
      }>(res).params;
      const query = getValidatedRequest<{
        query: { from: string; to: string; limit: number };
      }>(res).query;
      return successResponse(
        res,
        await discoverVybePublicTimeSlotOccurrences({ offeringId, ...query })
      );
    } catch (error) {
      return next(error);
    }
  };
export const createVybeTimeSlotCapacityHoldController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req),
      body = getValidatedRequest<{
        body: {
          occurrenceId: string;
          quantity: number;
          idempotencyKey: string;
        };
      }>(res).body;
    return successResponse(
      res,
      {
        hold: await createVybeTimeSlotCapacityHold({
          ...body,
          userId: auth.subjectId
        })
      },
      201
    );
  } catch (error) {
    return next(error);
  }
};
export const getVybeTimeSlotResourceAvailabilityController: RequestHandler =
  async (_req, res, next) => {
    try {
      const { occurrenceId } = getValidatedRequest<{
        params: { occurrenceId: string };
      }>(res).params;
      return successResponse(res, {
        availability: await getVybeTimeSlotResourceAvailability(occurrenceId)
      });
    } catch (error) {
      return next(error);
    }
  };
export const createVybeTimeSlotResourceHoldController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req),
      body = getValidatedRequest<{
        body: { occurrenceId: string; idempotencyKey: string };
      }>(res).body;
    return successResponse(
      res,
      {
        hold: await createVybeTimeSlotResourceHold({
          ...body,
          userId: auth.subjectId
        })
      },
      201
    );
  } catch (error) {
    return next(error);
  }
};
export const releaseVybeTimeSlotCapacityHoldController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req),
      { holdId } = getValidatedRequest<{ params: { holdId: string } }>(
        res
      ).params;
    return successResponse(res, {
      hold: await releaseVybeTimeSlotHold({ holdId, userId: auth.subjectId })
    });
  } catch (error) {
    return next(error);
  }
};

export const updateVybeProviderTimeSlotOccurrenceController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const { occurrenceId } = getValidatedRequest<{
        params: { occurrenceId: string };
      }>(res).params;
      const body = getValidatedRequest<{
        body: {
          organizationId: string;
          expectedVersion: number;
          reason: string;
          status?: "ACTIVE" | "PAUSED";
          timezone?: string;
          serviceStartsAt?: string;
          serviceEndsAt?: string;
          preBufferSeconds?: number;
          postBufferSeconds?: number;
          capacity?: number;
        };
      }>(res).body;
      const { organizationId, ...changes } = body;
      return successResponse(res, {
        occurrence: await updateVybeProviderTimeSlotOccurrence({
          ...changes,
          occurrenceId,
          organizationId,
          actorUserId: auth.subjectId
        })
      });
    } catch (error) {
      return next(error);
    }
  };
