import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import * as recovery from "./commerce.recovery.service.js";

export const listDeadLetterReleasesController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    if (!req.auth) {
      throw new AppError(
        "UNAUTHENTICATED",
        "Authentication is required",
        401
      );
    }
    const { limit } = getValidatedRequest<{
      query: { limit: number };
    }>(res).query;
    return successResponse(
      res,
      await recovery.listDeadLetterReleases({ limit })
    );
  } catch (error) {
    return next(error);
  }
};

export const retryDeadLetterReleaseController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    if (!req.auth) {
      throw new AppError(
        "UNAUTHENTICATED",
        "Authentication is required",
        401
      );
    }
    const { commandId } = getValidatedRequest<{
      params: { commandId: string };
      body: { reason: string };
    }>(res).params;
    const { reason } = getValidatedRequest<{
      body: { reason: string };
    }>(res).body;
    const result = await recovery.retryDeadLetterRelease({
      commandId,
      actorUserId: req.auth.subjectId,
      requestId:
        typeof res.locals.requestId === "string" ? res.locals.requestId : null,
      reason
    });
    return successResponse(res, result);
  } catch (error) {
    return next(error);
  }
};
