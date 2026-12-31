import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import { streamProviderPortfolioMedia } from "../media/media.service.js";
import * as db from "./vybe-provider-portfolio.db.js";

function requireAuth(req: Parameters<RequestHandler>[0]) {
  if (!req.auth) {
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  }
  return req.auth;
}

export const listMyProviderPortfolioController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { id } = getValidatedRequest<{ params: { id: string } }>(res).params;
    const portfolio = await db.listMyProviderPortfolio({
      providerEntityId: id,
      actorUserId: auth.subjectId
    });
    return successResponse(res, { portfolio });
  } catch (error) {
    return next(error);
  }
};

export const withdrawMyProviderPortfolioMediaController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const params = getValidatedRequest<{
        params: { id: string; portfolioMediaId: string };
      }>(res).params;
      const portfolioMedia = await db.withdrawMyProviderPortfolioMedia({
        providerEntityId: params.id,
        portfolioMediaId: params.portfolioMediaId,
        actorUserId: auth.subjectId
      });
      return successResponse(res, { portfolioMedia });
    } catch (error) {
      return next(error);
    }
  };

export const setMyProviderPortfolioPublicationController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const params = getValidatedRequest<{
        params: { id: string; portfolioMediaId: string };
      }>(res).params;
      const body = getValidatedRequest<{
        body: { action: "PUBLISH" | "UNPUBLISH" };
      }>(res).body;
      const portfolioMedia = await db.setMyProviderPortfolioPublication({
        providerEntityId: params.id,
        portfolioMediaId: params.portfolioMediaId,
        actorUserId: auth.subjectId,
        action: body.action
      });
      return successResponse(res, { portfolioMedia });
    } catch (error) {
      return next(error);
    }
  };

export const providerPortfolioModerationQueueController: RequestHandler =
  async (_req, res, next) => {
    try {
      const query = getValidatedRequest<{
        query: {
          moderationStatus?: "PENDING_REVIEW" | "APPROVED" | "REJECTED";
          limit: number;
        };
      }>(res).query;
      const portfolio = await db.listProviderPortfolioModerationQueue(query);
      return successResponse(res, { portfolio });
    } catch (error) {
      return next(error);
    }
  };

export const moderateProviderPortfolioMediaController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const params = getValidatedRequest<{
      params: { portfolioMediaId: string };
    }>(res).params;
    const body = getValidatedRequest<{
      body: {
        decision: "APPROVE" | "REJECT" | "TAKE_DOWN";
        reason?: string;
      };
    }>(res).body;
    const portfolioMedia = await db.moderateProviderPortfolioMedia({
      portfolioMediaId: params.portfolioMediaId,
      reviewerUserId: auth.subjectId,
      ...body
    });
    return successResponse(res, { portfolioMedia });
  } catch (error) {
    return next(error);
  }
};

export const reviewerProviderPortfolioContentController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const { portfolioMediaId } = getValidatedRequest<{
        params: { portfolioMediaId: string };
      }>(res).params;

      if (!auth.permissions.includes("platform:vybe:providers:review")) {
        await db.recordProviderPortfolioMediaReviewAccessOutcome({
          portfolioMediaId,
          reviewerUserId: auth.subjectId,
          outcome: "denied",
          reason: "missing_review_permission"
        });
        throw new AppError(
          "FORBIDDEN",
          "You do not have permission to review Provider Showcase media",
          403
        );
      }

      const asset = await db.getProviderPortfolioMediaForReviewerDownload({
        portfolioMediaId,
        reviewerUserId: auth.subjectId
      });
      if (!asset || !asset.format) {
        throw new AppError(
          "PROVIDER_PORTFOLIO_MEDIA_NOT_FOUND",
          "Provider Showcase media was not found or is not available for review",
          404
        );
      }

      try {
        await streamProviderPortfolioMedia(asset, res);
      } catch (error) {
        await db.recordProviderPortfolioMediaReviewAccessOutcome({
          portfolioMediaId,
          reviewerUserId: auth.subjectId,
          outcome: "failed"
        });
        throw error;
      }

      await db.recordProviderPortfolioMediaReviewAccessOutcome({
        portfolioMediaId,
        reviewerUserId: auth.subjectId,
        outcome: "success"
      });
    } catch (error) {
      return next(error);
    }
  };

export const publicProviderPortfolioController: RequestHandler = async (
  _req,
  res,
  next
) => {
  try {
    const params = getValidatedRequest<{
      params: { providerEntityId: string };
    }>(res).params;
    const query = getValidatedRequest<{
      query: {
        category?:
          | "ACCOMMODATION"
          | "DINING"
          | "DRINKS"
          | "TABLES_LOUNGES"
          | "VIP_EXPERIENCES"
          | "OTHER_SERVICES";
      };
    }>(res).query;
    const portfolio = await db.listPublishedProviderPortfolio({
      providerEntityId: params.providerEntityId,
      ...(query.category !== undefined ? { category: query.category } : {})
    });
    return successResponse(res, { portfolio });
  } catch (error) {
    return next(error);
  }
};

export const publishedProviderPortfolioContentController: RequestHandler =
  async (req, res, next) => {
    try {
      const { portfolioMediaId } = getValidatedRequest<{
        params: { portfolioMediaId: string };
      }>(res).params;
      const asset =
        await db.getPublishedProviderPortfolioMediaForDelivery(
          portfolioMediaId
        );
      if (!asset) {
        throw new AppError(
          "PROVIDER_PORTFOLIO_MEDIA_NOT_FOUND",
          "Provider portfolio media was not found",
          404
        );
      }
      await streamProviderPortfolioMedia(asset, res);
    } catch (error) {
      return next(error);
    }
  };

export const reorderMyProviderPortfolioController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const { id } = getValidatedRequest<{ params: { id: string } }>(res).params;
    const body = getValidatedRequest<{
      body: { orderedPortfolioMediaIds: string[] };
    }>(res).body;
    const portfolio = await db.reorderMyProviderPortfolio({
      providerEntityId: id,
      actorUserId: auth.subjectId,
      orderedPortfolioMediaIds: body.orderedPortfolioMediaIds
    });
    return successResponse(res, { portfolio });
  } catch (error) {
    return next(error);
  }
};

export const setMyProviderPortfolioCoverController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const params = getValidatedRequest<{
      params: { id: string; portfolioMediaId: string };
    }>(res).params;
    const body = getValidatedRequest<{
      body: { action: "SET" | "CLEAR" };
    }>(res).body;
    const portfolioMedia = await db.setMyProviderPortfolioCover({
      providerEntityId: params.id,
      portfolioMediaId: params.portfolioMediaId,
      actorUserId: auth.subjectId,
      action: body.action
    });
    return successResponse(res, { portfolioMedia });
  } catch (error) {
    return next(error);
  }
};
