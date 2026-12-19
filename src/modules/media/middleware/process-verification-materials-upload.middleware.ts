import type { RequestHandler } from "express";
import { AppError } from "../../../shared/errors/app-error.js";
import { uploadVerificationMaterials } from "../verification-materials.service.js";
import { verificationMaterialsUploadSchema } from "../verification-materials.validators.js";

export const processVerificationMaterialsUploadMiddleware: RequestHandler =
  async (req, res, next) => {
    try {
      if (!req.file) {
        throw new AppError(
          "VERIFICATION_MATERIAL_FILE_REQUIRED",
          "A file is required",
          400
        );
      }
      const parsed = verificationMaterialsUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          "VERIFICATION_MATERIAL_METADATA_INVALID",
          "Verification Materials metadata is invalid",
          422,
          parsed.error.issues
        );
      }
      if (!req.auth) {
        throw new AppError(
          "UNAUTHENTICATED",
          "Authentication is required",
          401
        );
      }
      res.locals.verificationMaterial = await uploadVerificationMaterials({
        ...parsed.data,
        ownerUserId: req.auth.subjectId,
        file: req.file
      });
      return next();
    } catch (error) {
      return next(error);
    }
  };
