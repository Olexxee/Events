import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { successResponse } from "../../shared/responses/success-response.js";

export const uploadMediaController: RequestHandler = (_req, res, next) => {
  try {
    if (!res.locals.mediaAsset) {
      throw new AppError(
        "MEDIA_UPLOAD_NOT_PROCESSED",
        "Media upload was not processed",
        500
      );
    }
    return successResponse(res, { asset: res.locals.mediaAsset }, 201);
  } catch (error) {
    return next(error);
  }
};
