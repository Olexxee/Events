import type { RequestHandler } from "express";
import { AppError } from "../../../shared/errors/app-error.js";
import { uploadProviderPortfolioMedia } from "../media.service.js";
import {
  providerPortfolioUploadParamsSchema,
  providerPortfolioUploadSchema
} from "../media.validators.js";

export const processProviderPortfolioUploadMiddleware: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    if (!req.file) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_IMAGE_REQUIRED",
        "A portfolio image is required",
        400
      );
    }
    const parsedParams = providerPortfolioUploadParamsSchema.safeParse({
      params: req.params,
      query: {},
      body: {}
    });
    if (!parsedParams.success) {
      throw new AppError(
        "PROVIDER_ENTITY_ID_INVALID",
        "A valid Provider Entity identifier is required",
        400
      );
    }
    const providerEntityId = parsedParams.data.params.id;
    const parsed = providerPortfolioUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        "PROVIDER_PORTFOLIO_METADATA_INVALID",
        "Provider portfolio metadata is invalid",
        422,
        parsed.error.issues
      );
    }
    if (!req.auth) {
      throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
    }
    res.locals.providerPortfolioMedia = await uploadProviderPortfolioMedia({
      ...parsed.data,
      providerEntityId,
      ownerUserId: req.auth.subjectId,
      file: req.file
    });
    return next();
  } catch (error) {
    return next(error);
  }
};
