import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { successResponse } from "../../shared/responses/success-response.js";
import { getOrganizationDashboard } from "./organization-dashboard.service.js";

export const organizationDashboardController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    if (!req.auth) {
      throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
    }
    const organizationId = req.params.organizationId;
    if (typeof organizationId !== "string" || !organizationId) {
      throw new AppError(
        "ORGANIZATION_CONTEXT_REQUIRED",
        "Organization context is required",
        400
      );
    }
    const dashboard = await getOrganizationDashboard({
      organizationId,
      userId: req.auth.subjectId
    });
    return successResponse(res, { dashboard });
  } catch (error) {
    return next(error);
  }
};
