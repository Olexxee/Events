import type { RequestHandler } from "express";
import type { Prisma } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import { getValidatedRequest } from "../../shared/middleware/validate-request.js";
import { successResponse } from "../../shared/responses/success-response.js";
import * as service from "./ticketing.service.js";

function actor(req: Parameters<RequestHandler>[0]) {
  if (!req.auth)
    throw new AppError("UNAUTHENTICATED", "Authentication is required", 401);
  return req.auth.subjectId;
}
export const createTicketTypeController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const parsed = getValidatedRequest<{
      params: { eventId: string };
      body: Omit<
        Parameters<typeof service.createTicketType>[0],
        "eventId" | "actorUserId" | "benefits"
      > & { benefits: unknown };
    }>(res);
    const ticketType = await service.createTicketType({
      ...parsed.body,
      benefits: JSON.parse(
        JSON.stringify(parsed.body.benefits)
      ) as Prisma.InputJsonValue,
      eventId: parsed.params.eventId,
      actorUserId: actor(req)
    });
    return successResponse(res, { ticketType }, 201);
  } catch (error) {
    return next(error);
  }
};
export const listTicketTypesController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const { eventId } = getValidatedRequest<{ params: { eventId: string } }>(
      res
    ).params;
    return successResponse(res, {
      ticketTypes: await service.listTicketTypes(
        eventId,
        req.auth?.subjectId ?? null
      )
    });
  } catch (error) {
    return next(error);
  }
};
export const listManagedTicketTypesController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const { eventId } = getValidatedRequest<{ params: { eventId: string } }>(
      res
    ).params;
    return successResponse(res, {
      ticketTypes: await service.listManagedTicketTypes(eventId, actor(req))
    });
  } catch (error) {
    return next(error);
  }
};
export const createHoldController: RequestHandler = async (req, res, next) => {
  try {
    const parsed = getValidatedRequest<{
      params: { eventId: string };
      body: Parameters<typeof service.createHold>[0] extends infer T
        ? Omit<T, "eventId" | "userId">
        : never;
    }>(res);
    const hold = await service.createHold({
      ...parsed.body,
      eventId: parsed.params.eventId,
      userId: actor(req)
    });
    return successResponse(res, { hold }, 201);
  } catch (error) {
    return next(error);
  }
};
export const releaseHoldController: RequestHandler = async (req, res, next) => {
  try {
    const { id } = getValidatedRequest<{ params: { id: string } }>(res).params;
    return successResponse(res, {
      hold: await service.releaseHold(id, actor(req))
    });
  } catch (error) {
    return next(error);
  }
};

export const createTicketTypeVersionController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const parsed = getValidatedRequest<{
      params: { eventId: string; ticketTypeId: string };
      body: Omit<
        Parameters<typeof service.createTicketTypeVersion>[0],
        "eventId" | "ticketTypeId" | "actorUserId" | "benefits"
      > & { benefits?: unknown };
    }>(res);
    const { benefits, ...versionBody } = parsed.body;
    const result = await service.createTicketTypeVersion({
      ...versionBody,
      ...(benefits !== undefined
        ? {
            benefits: JSON.parse(
              JSON.stringify(benefits)
            ) as Prisma.InputJsonValue
          }
        : {}),
      eventId: parsed.params.eventId,
      ticketTypeId: parsed.params.ticketTypeId,
      actorUserId: actor(req)
    });
    return successResponse(res, { ticketType: result });
  } catch (error) {
    return next(error);
  }
};

export const updateTicketTypeSalesRulesController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const parsed = getValidatedRequest<{
      params: { eventId: string; ticketTypeId: string };
      body: Omit<
        Parameters<typeof service.updateTicketTypeSalesRules>[0],
        "eventId" | "ticketTypeId" | "actorUserId"
      >;
    }>(res);
    const ticketType = await service.updateTicketTypeSalesRules({
      ...parsed.body,
      eventId: parsed.params.eventId,
      ticketTypeId: parsed.params.ticketTypeId,
      actorUserId: actor(req)
    });
    return successResponse(res, { ticketType });
  } catch (error) {
    return next(error);
  }
};

export const changeTicketTypeStatusController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const parsed = getValidatedRequest<{
      params: { eventId: string; ticketTypeId: string };
      body: Pick<
        Parameters<typeof service.changeTicketTypeStatus>[0],
        "status"
      >;
    }>(res);
    const ticketType = await service.changeTicketTypeStatus({
      ...parsed.body,
      eventId: parsed.params.eventId,
      ticketTypeId: parsed.params.ticketTypeId,
      actorUserId: actor(req)
    });
    return successResponse(res, { ticketType });
  } catch (error) {
    return next(error);
  }
};

export const adjustTicketTypeCapacityController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const parsed = getValidatedRequest<{
      params: { eventId: string; ticketTypeId: string };
      body: Omit<
        Parameters<typeof service.adjustTicketTypeCapacity>[0],
        "eventId" | "ticketTypeId" | "actorUserId"
      >;
    }>(res);
    const ticketType = await service.adjustTicketTypeCapacity({
      ...parsed.body,
      eventId: parsed.params.eventId,
      ticketTypeId: parsed.params.ticketTypeId,
      actorUserId: actor(req)
    });
    return successResponse(res, { ticketType });
  } catch (error) {
    return next(error);
  }
};

export const listManagedTicketHoldsController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const parsed = getValidatedRequest<{
      params: { eventId: string };
      query: Omit<
        Parameters<typeof service.listManagedTicketHolds>[0],
        "eventId" | "actorUserId"
      >;
    }>(res);
    const holds = await service.listManagedTicketHolds({
      ...parsed.query,
      eventId: parsed.params.eventId,
      actorUserId: actor(req)
    });
    return successResponse(res, { holds });
  } catch (error) {
    return next(error);
  }
};


export const listCustomerTicketsController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const parsed = getValidatedRequest<{
      query: Parameters<typeof service.listCustomerTickets>[0] extends infer T
        ? Omit<T, "holderUserId">
        : never;
    }>(res);
    return successResponse(res, {
      tickets: await service.listCustomerTickets({
        ...parsed.query,
        holderUserId: actor(req)
      })
    });
  } catch (error) {
    return next(error);
  }
};

export const getCustomerTicketCredentialController: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    const { id } = getValidatedRequest<{ params: { id: string } }>(res).params;
    return successResponse(res, {
      ticket: await service.getCustomerTicketCredential({
        ticketId: id,
        holderUserId: actor(req)
      })
    });
  } catch (error) {
    return next(error);
  }
};
