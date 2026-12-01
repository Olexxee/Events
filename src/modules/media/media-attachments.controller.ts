import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import * as db from "./media-attachments.db.js";

export const replaceMediaAttachmentsController: RequestHandler = async (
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
    const params = getValidatedRequest<{
      params: {
        targetType: "events" | "vybe-offerings" | "organizations";
        targetId: string;
      };
    }>(res).params;
    const body = getValidatedRequest<{
      body: {
        attachments: {
          mediaAssetId: string;
          role: "COVER" | "GALLERY" | "BRAND_LOGO" | "BRAND_COVER";
        }[];
      };
    }>(res).body;
    const targetType =
      params.targetType === "events"
        ? "EVENT"
        : params.targetType === "vybe-offerings"
          ? "VYBE_OFFERING"
          : "ORGANIZATION";
    const attachments = await db.replaceMediaAttachments({
      targetType,
      targetId: params.targetId,
      actorUserId: req.auth.subjectId,
      attachments: body.attachments
    });
    return successResponse(res, { attachments });
  } catch (error) {
    return next(error);
  }
};

export const organizationBrandingMediaController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const { organizationId } = getValidatedRequest<{
      params: { organizationId: string };
    }>(res).params;
    const attachments = await db.getOrganizationBrandingMedia(organizationId);
    return successResponse(res, { attachments });
  } catch (error) {
    return next(error);
  }
};
