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

export const uploadPrivateEvidenceController: RequestHandler = (
  _req,
  res,
  next
) => {
  try {
    const asset = res.locals.mediaAsset;
    if (!asset || asset.accessScope !== "PRIVATE_EVIDENCE") {
      throw new AppError(
        "PRIVATE_EVIDENCE_UPLOAD_NOT_PROCESSED",
        "Private evidence upload was not processed",
        500
      );
    }
    return successResponse(
      res,
      {
        asset: {
          id: asset.id,
          status: asset.status,
          resourceType: asset.resourceType,
          purpose: asset.purpose,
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


export const uploadProviderPortfolioMediaController: RequestHandler = (
  _req,
  res,
  next
) => {
  try {
    const item = res.locals.providerPortfolioMedia;
    if (!item || item.moderationStatus !== "PENDING_REVIEW") {
      throw new AppError(
        "PROVIDER_PORTFOLIO_UPLOAD_NOT_PROCESSED",
        "The provider portfolio upload was not finalized",
        500
      );
    }
    return successResponse(
      res,
      {
        portfolioMedia: {
          id: item.id,
          providerEntityId: item.providerEntityId,
          mediaAssetId: item.mediaAssetId,
          category: item.category,
          caption: item.caption,
          altText: item.altText,
          moderationStatus: item.moderationStatus,
          publicationStatus: item.publicationStatus,
          createdAt: item.createdAt,
          media: item.mediaAsset
            ? {
                id: item.mediaAsset.id,
                resourceType: item.mediaAsset.resourceType,
                format: item.mediaAsset.format,
                bytes: item.mediaAsset.bytes,
                width: item.mediaAsset.width,
                height: item.mediaAsset.height,
                uploadedAt: item.mediaAsset.uploadedAt
              }
            : null
        }
      },
      201
    );
  } catch (error) {
    return next(error);
  }
};
