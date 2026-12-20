import type { RequestHandler } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import {
  createVybeSellableVariantVersion,
  createVybeStockQuote
} from "./vybe-inventory.service.js";

type WithoutProviderActor<T> = T extends unknown
  ? Omit<T, "actorUserId" | "principal" | "variantId">
  : never;

function requireAuth(req: Parameters<RequestHandler>[0]) {
  if (!req.auth) {
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  }
  return req.auth;
}

export const createVybeSellableVariantVersionController: RequestHandler =
  async (req, res, next) => {
    try {
      const auth = requireAuth(req);
      const { variantId } = getValidatedRequest<{
        params: { variantId: string };
      }>(res).params;
      const body = getValidatedRequest<{
        body: WithoutProviderActor<
          Parameters<typeof createVybeSellableVariantVersion>[0]
        >;
      }>(res).body;
      const version = await createVybeSellableVariantVersion({
        ...body,
        variantId,
        ...("providerProfileId" in body
          ? {
              providerProfileId: body.providerProfileId,
              principal: auth
            }
          : {
              organizationId: body.organizationId!,
              actorUserId: auth.subjectId
            })
      });
      return successResponse(res, { version }, 201);
    } catch (error) {
      return next(error);
    }
  };

export const createVybeStockQuoteController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const auth = requireAuth(req);
    const body = getValidatedRequest<{
      body: Omit<Parameters<typeof createVybeStockQuote>[0], "customerUserId">;
    }>(res).body;
    const quote = await createVybeStockQuote({
      ...body,
      customerUserId: auth.subjectId
    });
    return successResponse(res, { quote }, 201);
  } catch (error) {
    return next(error);
  }
};
