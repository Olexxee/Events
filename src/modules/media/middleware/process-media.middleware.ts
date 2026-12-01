import type { RequestHandler } from "express";
import { AppError } from "../../../shared/errors/app-error.js";
import { uploadMedia } from "../media.service.js";
import { multipartMediaUploadSchema } from "../media.validators.js";

export const processMediaMiddleware: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    if (!req.file) {
      throw new AppError("MEDIA_FILE_REQUIRED", "A file is required", 400);
    }

    const parsed = multipartMediaUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        "MEDIA_METADATA_INVALID",
        "Upload metadata is invalid",
        422,
        parsed.error.issues
      );
    }

    if (!req.auth) {
      throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
    }

    res.locals.mediaAsset = await uploadMedia({
      ...parsed.data,
      ownerUserId: req.auth.subjectId,
      file: req.file
    });
    return next();
  } catch (error) {
    return next(error);
  }
};
