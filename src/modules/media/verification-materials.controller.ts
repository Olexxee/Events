import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { successResponse } from "../../shared/responses/success-response.js";
import * as db from "./verification-materials.db.js";
import { streamVerificationMaterial } from "./verification-materials.service.js";
import { verificationMaterialsDownloadParamsSchema } from "./verification-materials.validators.js";

export const uploadVerificationMaterialsController: RequestHandler = (
  _req,
  res,
  next
) => {
  try {
    const asset = res.locals.verificationMaterial;
    if (
      !asset ||
      asset.accessScope !== "PRIVATE_EVIDENCE" ||
      asset.purpose !== "VYBE_PROVIDER_EVIDENCE"
    ) {
      throw new AppError(
        "VERIFICATION_MATERIAL_UPLOAD_NOT_PROCESSED",
        "Verification Materials upload was not finalized",
        500
      );
    }
    return successResponse(
      res,
      {
        verificationMaterial: {
          id: asset.id,
          status: asset.status,
          resourceType: asset.resourceType,
          format: asset.format,
          bytes: asset.bytes,
          scanStatus: asset.scanStatus,
          uploadedAt: asset.uploadedAt
        }
      },
      201
    );
  } catch (error) {
    return next(error);
  }
};

export const downloadVerificationMaterialController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const parsed = verificationMaterialsDownloadParamsSchema.safeParse(
      req.params
    );
    if (!parsed.success) {
      throw new AppError(
        "VERIFICATION_MATERIAL_ID_INVALID",
        "A valid Verification Materials identifier is required",
        400
      );
    }
    if (!req.auth) {
      throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
    }
    const asset = await db.findAuthorizedVerificationMaterial(
      parsed.data.id,
      req.auth.subjectId
    );
    if (!asset) {
      throw new AppError(
        "VERIFICATION_MATERIAL_NOT_FOUND",
        "Verification Materials file was not found",
        404
      );
    }
    await streamVerificationMaterial(asset, res);
  } catch (error) {
    return next(error);
  }
};

export const uploadInventoryEvidenceController: RequestHandler = (
  _req,
  res,
  next
) => {
  try {
    const asset = res.locals.inventoryEvidenceAsset;
    if (
      !asset ||
      asset.accessScope !== "PRIVATE_EVIDENCE" ||
      asset.purpose !== "VYBE_INVENTORY_EVIDENCE"
    ) {
      throw new AppError(
        "INVENTORY_EVIDENCE_UPLOAD_NOT_PROCESSED",
        "Inventory evidence upload was not finalized",
        500
      );
    }
    return successResponse(
      res,
      {
        inventoryEvidenceFile: {
          id: asset.id,
          status: asset.status,
          resourceType: asset.resourceType,
          format: asset.format,
          bytes: asset.bytes,
          scanStatus: asset.scanStatus,
          uploadedAt: asset.uploadedAt
        }
      },
      201
    );
  } catch (error) {
    return next(error);
  }
};
