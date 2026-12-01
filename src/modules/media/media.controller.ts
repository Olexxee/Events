import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import * as service from "./media.service.js";

function actor(req: Parameters<RequestHandler>[0]) {
  if (!req.auth) {
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  }
  return req.auth.subjectId;
}

export const createMediaUploadIntentController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const body = getValidatedRequest<{
      body: {
        organizationId: string;
        resourceType: "IMAGE" | "VIDEO";
        purpose: string;
      };
    }>(res).body;
    const upload = await service.createUploadIntent({
      ...body,
      ownerUserId: actor(req)
    });
    return successResponse(res, { upload }, 201);
  } catch (error) {
    return next(error);
  }
};

export const completeMediaUploadController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const params = getValidatedRequest<{ params: { id: string } }>(res).params;
    const asset = await service.completeUpload({
      assetId: params.id,
      ownerUserId: actor(req)
    });
    return successResponse(res, { asset });
  } catch (error) {
    return next(error);
  }
};
