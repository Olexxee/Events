import type { RequestHandler } from "express";
import { AppError } from "../../../shared/errors/app-error.js";
import {
  uploadVerificationMaterials
} from "../verification-materials.service.js";
import {
  verificationMaterialsUploadSchema
} from "../verification-materials.validators.js";

export const processInventoryEvidenceUploadMiddleware: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    if (!req.file) {
      throw new AppError(
        "INVENTORY_EVIDENCE_FILE_REQUIRED",
        "A file is required",
        400
      );
    }
    const parsed = verificationMaterialsUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        "INVENTORY_EVIDENCE_METADATA_INVALID",
        "Inventory evidence metadata is invalid",
        422,
        parsed.error.issues
      );
    }
    if (!req.auth) {
      throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
    }
    res.locals.inventoryEvidenceAsset = await uploadVerificationMaterials({
      ...parsed.data,
      ownerUserId: req.auth.subjectId,
      purpose: "VYBE_INVENTORY_EVIDENCE",
      file: req.file
    });
    return next();
  } catch (error) {
    return next(error);
  }
};
