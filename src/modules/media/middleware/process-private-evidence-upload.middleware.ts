import type { RequestHandler } from "express";
import { AppError } from "../../../shared/errors/app-error.js";
import { uploadPrivateEvidence } from "../media.service.js";
import { privateEvidenceUploadSchema } from "../media.validators.js";

export const processPrivateEvidenceUploadMiddleware: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    if (!req.file)
      throw new AppError(
        "PRIVATE_EVIDENCE_FILE_REQUIRED",
        "An evidence file is required",
        400
      );
    const parsed = privateEvidenceUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        "PRIVATE_EVIDENCE_METADATA_INVALID",
        "Evidence upload metadata is invalid",
        422,
        parsed.error.issues
      );
    }
    if (!req.auth)
      throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
    res.locals.mediaAsset = await uploadPrivateEvidence({
      ...parsed.data,
      ownerUserId: req.auth.subjectId,
      file: req.file
    });
    return next();
  } catch (error) {
    return next(error);
  }
};
