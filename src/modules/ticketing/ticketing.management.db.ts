import { randomUUID } from "node:crypto";
import {
  Prisma,
  type TicketHoldStatus,
  type TicketTypeStatus
} from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { assertEventManagerAccess } from "./ticketing.db.js";

const prisma = getPrismaClient();

function fail(code: string, message: string, status = 409): never {
  throw new AppError(code, message, status);
}

function asManagedTicketType<
  T extends {
    versions: {
      version: number;
      name: string;
      description: string | null;
      admissionClass: string | null;
      unitPriceMinor: bigint;
      currency: string;
      benefits: Prisma.JsonValue;
      transferable: boolean;
    }[];
    currentVersion: number;
  }
>(ticketType: T) {
  const { versions, ...rest } = ticketType;
  const version = versions.find(
    (item) => item.version === ticketType.currentVersion
  );
  return {
    ...rest,
    currentVersion: version ? asPublicVersion(version) : null
  };
}

function asPublicVersion(version: {
  version: number;
  name: string;
  description: string | null;
  admissionClass: string | null;
  unitPriceMinor: bigint;
  currency: string;
  benefits: Prisma.JsonValue;
  transferable: boolean;
}) {
  return { ...version, unitPriceMinor: version.unitPriceMinor.toString() };
}

async function lockTicketType(
  tx: Prisma.TransactionClient,
  eventId: string,
  ticketTypeId: string
) {
  await tx.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT id FROM ticket_types
      WHERE id = ${ticketTypeId}::uuid AND event_id = ${eventId}::uuid
      FOR UPDATE`
  );
  const ticketType = await tx.ticketType.findFirst({
    where: { id: ticketTypeId, eventId },
    include: { versions: true }
  });
  if (!ticketType) {
    throw new AppError(
      "TICKET_TYPE_NOT_FOUND",
      "Ticket type was not found for this event",
      404
    );
  }
  return ticketType;
}

function assertEditableEvent(
  event: Awaited<ReturnType<typeof assertEventManagerAccess>>
) {
  if (
    !["PUBLISHED", "SALES_PAUSED"].includes(event.status) ||
    event.moderationStatus !== "CLEAR"
  ) {
    fail(
      "TICKET_MANAGEMENT_LOCKED",
      "Ticket configuration can only be changed for a published or sales-paused unrestricted event"
    );
  }
}

async function writeMutation(input: {
  tx: Prisma.TransactionClient;
  eventId: string;
  ticketTypeId: string;
  actorUserId: string;
  action: string;
  eventType: string;
  metadata: Prisma.InputJsonObject;
}) {
  await input.tx.auditLog.create({
    data: {
      actorId: input.actorUserId,
      actorType: "user",
      action: input.action,
      resourceType: "ticket_type",
      resourceId: input.ticketTypeId,
      metadata: { eventId: input.eventId, ...input.metadata }
    }
  });
  await input.tx.outboxMessage.create({
    data: {
      aggregateType: "ticket_type",
      aggregateId: input.ticketTypeId,
      eventType: input.eventType,
      deduplicationKey: `ticket-type.management:${input.ticketTypeId}:${randomUUID()}`,
      payload: {
        eventId: input.eventId,
        ticketTypeId: input.ticketTypeId,
        ...input.metadata
      }
    }
  });
}

export async function createTicketTypeVersion(input: {
  eventId: string;
  ticketTypeId: string;
  actorUserId: string;
  expectedCurrentVersion: number;
  name: string;
  description?: string | null;
  admissionClass?: string | null;
  priceMinor: string;
  currency: "NGN";
  benefits?: Prisma.InputJsonValue;
  transferable?: boolean;
}) {
  return prisma.$transaction(async (tx) => {
    const event = await assertEventManagerAccess(
      tx,
      input.eventId,
      input.actorUserId
    );
    assertEditableEvent(event);
    const ticketType = await lockTicketType(
      tx,
      input.eventId,
      input.ticketTypeId
    );
    if (ticketType.status === "ARCHIVED") {
      fail("TICKET_TYPE_ARCHIVED", "Archived ticket types cannot be changed");
    }
    if (ticketType.currentVersion !== input.expectedCurrentVersion) {
      fail(
        "TICKET_VERSION_CONFLICT",
        "The ticket type has changed; reload it before creating another version"
      );
    }

    const previous = ticketType.versions.find(
      (version) => version.version === ticketType.currentVersion
    );
    if (!previous) {
      throw new AppError(
        "TICKET_VERSION_MISSING",
        "The current ticket version could not be found",
        500
      );
    }

    const versionNumber = ticketType.currentVersion + 1;
    const price = BigInt(input.priceMinor);
    const description =
      input.description === undefined
        ? previous.description
        : input.description;
    const admissionClass =
      input.admissionClass === undefined
        ? previous.admissionClass
        : input.admissionClass;
    const benefits =
      input.benefits ?? (previous.benefits as Prisma.InputJsonValue);
    const transferable = input.transferable ?? previous.transferable;
    const version = await tx.ticketTypeVersion.create({
      data: {
        ticketTypeId: ticketType.id,
        version: versionNumber,
        name: input.name,
        description,
        admissionClass,
        unitPriceMinor: price,
        currency: input.currency,
        benefits,
        transferable,
        createdByUserId: input.actorUserId
      }
    });
    await tx.ticketType.update({
      where: { id: ticketType.id },
      data: {
        name: input.name,
        description,
        admissionClass,
        currentVersion: versionNumber
      }
    });
    await writeMutation({
      tx,
      eventId: input.eventId,
      ticketTypeId: ticketType.id,
      actorUserId: input.actorUserId,
      action: "ticketing.ticket_type.version_created",
      eventType: "TicketTypeVersionCreated",
      metadata: {
        previousVersion: ticketType.currentVersion,
        version: versionNumber,
        previousPriceMinor: previous.unitPriceMinor.toString(),
        unitPriceMinor: price.toString(),
        currency: input.currency,
        transferable
      }
    });
    return {
      id: ticketType.id,
      currentVersion: asPublicVersion(version)
    };
  });
}

export async function updateTicketTypeSalesRules(input: {
  eventId: string;
  ticketTypeId: string;
  actorUserId: string;
  salesStartsAt?: string | null;
  salesEndsAt?: string | null;
  minPerOrder?: number;
  maxPerOrder?: number;
}) {
  return prisma.$transaction(async (tx) => {
    const event = await assertEventManagerAccess(
      tx,
      input.eventId,
      input.actorUserId
    );
    assertEditableEvent(event);
    const ticketType = await lockTicketType(
      tx,
      input.eventId,
      input.ticketTypeId
    );
    if (ticketType.status === "ARCHIVED") {
      fail("TICKET_TYPE_ARCHIVED", "Archived ticket types cannot be changed");
    }

    const salesStartsAt =
      input.salesStartsAt === undefined
        ? ticketType.salesStartsAt
        : input.salesStartsAt === null
          ? null
          : new Date(input.salesStartsAt);
    const salesEndsAt =
      input.salesEndsAt === undefined
        ? ticketType.salesEndsAt
        : input.salesEndsAt === null
          ? null
          : new Date(input.salesEndsAt);
    const minPerOrder = input.minPerOrder ?? ticketType.minPerOrder;
    const maxPerOrder = input.maxPerOrder ?? ticketType.maxPerOrder;

    if (maxPerOrder < minPerOrder) {
      fail(
        "TICKET_ORDER_LIMITS_INVALID",
        "Maximum per order must be greater than or equal to minimum per order",
        400
      );
    }
    if (salesStartsAt && salesEndsAt && salesEndsAt <= salesStartsAt) {
      fail(
        "TICKET_SALES_WINDOW_INVALID",
        "Sales end must be after sales start",
        400
      );
    }

    if (
      salesStartsAt?.getTime() === ticketType.salesStartsAt?.getTime() &&
      salesEndsAt?.getTime() === ticketType.salesEndsAt?.getTime() &&
      minPerOrder === ticketType.minPerOrder &&
      maxPerOrder === ticketType.maxPerOrder
    ) {
      return asManagedTicketType(ticketType);
    }

    const updated = await tx.ticketType.update({
      where: { id: ticketType.id },
      data: { salesStartsAt, salesEndsAt, minPerOrder, maxPerOrder }
    });
    await writeMutation({
      tx,
      eventId: input.eventId,
      ticketTypeId: ticketType.id,
      actorUserId: input.actorUserId,
      action: "ticketing.ticket_type.sales_rules_updated",
      eventType: "TicketTypeSalesRulesUpdated",
      metadata: {
        salesStartsAt: salesStartsAt?.toISOString() ?? null,
        salesEndsAt: salesEndsAt?.toISOString() ?? null,
        minPerOrder,
        maxPerOrder
      }
    });
    return asManagedTicketType({ ...ticketType, ...updated });
  });
}

export async function changeTicketTypeStatus(input: {
  eventId: string;
  ticketTypeId: string;
  actorUserId: string;
  status: TicketTypeStatus;
}) {
  return prisma.$transaction(async (tx) => {
    const event = await assertEventManagerAccess(
      tx,
      input.eventId,
      input.actorUserId
    );
    const ticketType = await lockTicketType(
      tx,
      input.eventId,
      input.ticketTypeId
    );
    if (ticketType.status === input.status)
      return asManagedTicketType(ticketType);
    if (ticketType.status === "ARCHIVED") {
      fail(
        "TICKET_TYPE_ARCHIVED",
        "Archived ticket types cannot be reactivated"
      );
    }

    if (input.status === "ACTIVE") {
      if (
        ticketType.status !== "PAUSED" ||
        !["PUBLISHED", "SALES_PAUSED"].includes(event.status) ||
        event.moderationStatus !== "CLEAR"
      ) {
        fail(
          "TICKET_TYPE_RESUME_NOT_ALLOWED",
          "This ticket type cannot be resumed in the current event state"
        );
      }
    } else if (input.status === "PAUSED") {
      if (ticketType.status !== "ACTIVE") {
        fail(
          "TICKET_TYPE_TRANSITION_INVALID",
          "Only an active ticket type can be paused"
        );
      }
    } else if (input.status === "ARCHIVED") {
      const now = new Date();
      const activeHolds = await tx.ticketHoldLine.aggregate({
        where: {
          ticketTypeId: ticketType.id,
          hold: { status: "ACTIVE", expiresAt: { gt: now } }
        },
        _sum: { quantity: true }
      });
      if ((activeHolds._sum.quantity ?? 0) > 0) {
        fail(
          "TICKET_TYPE_HAS_ACTIVE_HOLDS",
          "Release or wait for active holds before archiving this ticket type"
        );
      }
    }

    const updated = await tx.ticketType.update({
      where: { id: ticketType.id },
      data: { status: input.status }
    });
    await writeMutation({
      tx,
      eventId: input.eventId,
      ticketTypeId: ticketType.id,
      actorUserId: input.actorUserId,
      action: "ticketing.ticket_type.status_changed",
      eventType: "TicketTypeStatusChanged",
      metadata: { previousStatus: ticketType.status, status: input.status }
    });
    return asManagedTicketType({ ...ticketType, ...updated });
  });
}

export async function adjustTicketTypeCapacity(input: {
  eventId: string;
  ticketTypeId: string;
  actorUserId: string;
  expectedCapacity: number;
  newCapacity: number;
  reason: string;
}) {
  return prisma.$transaction(async (tx) => {
    const event = await assertEventManagerAccess(
      tx,
      input.eventId,
      input.actorUserId
    );
    const ticketType = await lockTicketType(
      tx,
      input.eventId,
      input.ticketTypeId
    );
    if (ticketType.capacity !== input.expectedCapacity) {
      fail(
        "TICKET_CAPACITY_CONFLICT",
        "Ticket capacity has changed; reload inventory before adjusting it"
      );
    }
    if (ticketType.capacity === input.newCapacity)
      return asManagedTicketType(ticketType);
    if (input.newCapacity > ticketType.capacity) {
      if (
        ticketType.status === "ARCHIVED" ||
        !["PUBLISHED", "SALES_PAUSED"].includes(event.status) ||
        event.moderationStatus !== "CLEAR"
      ) {
        fail(
          "TICKET_CAPACITY_INCREASE_NOT_ALLOWED",
          "Capacity can only be increased for an active event with clear moderation"
        );
      }
    }

    const now = new Date();
    const activeHolds = await tx.ticketHoldLine.aggregate({
      where: {
        ticketTypeId: ticketType.id,
        hold: { status: "ACTIVE", expiresAt: { gt: now } }
      },
      _sum: { quantity: true }
    });
    const heldQuantity = activeHolds._sum.quantity ?? 0;
    const committedQuantity = ticketType.issuedQuantity + heldQuantity;
    if (input.newCapacity < committedQuantity) {
      fail(
        "TICKET_CAPACITY_BELOW_COMMITTED",
        "Capacity cannot be reduced below issued tickets plus active unexpired holds"
      );
    }

    const updated = await tx.ticketType.update({
      where: { id: ticketType.id },
      data: { capacity: input.newCapacity }
    });
    await writeMutation({
      tx,
      eventId: input.eventId,
      ticketTypeId: ticketType.id,
      actorUserId: input.actorUserId,
      action: "ticketing.ticket_type.capacity_adjusted",
      eventType: "TicketTypeCapacityAdjusted",
      metadata: {
        previousCapacity: ticketType.capacity,
        newCapacity: input.newCapacity,
        issuedQuantity: ticketType.issuedQuantity,
        activeHeldQuantity: heldQuantity,
        reason: input.reason
      }
    });
    return asManagedTicketType({ ...ticketType, ...updated });
  });
}

interface HoldCursor {
  eventId: string;
  createdAt: string;
  id: string;
}

function encodeHoldCursor(cursor: HoldCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeHoldCursor(value: string, eventId: string): HoldCursor {
  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8")
    ) as Partial<HoldCursor>;
    if (
      parsed.eventId !== eventId ||
      typeof parsed.createdAt !== "string" ||
      !Number.isFinite(Date.parse(parsed.createdAt)) ||
      typeof parsed.id !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(parsed.id)
    ) {
      throw new Error("Invalid cursor");
    }
    return parsed as HoldCursor;
  } catch {
    throw new AppError(
      "TICKET_HOLD_CURSOR_INVALID",
      "The hold pagination cursor is invalid",
      400
    );
  }
}

export async function listManagedTicketHolds(input: {
  eventId: string;
  actorUserId: string;
  status?: TicketHoldStatus;
  cursor?: string;
  limit: number;
}) {
  return prisma.$transaction(async (tx) => {
    await assertEventManagerAccess(tx, input.eventId, input.actorUserId);
    const cursor = input.cursor
      ? decodeHoldCursor(input.cursor, input.eventId)
      : null;
    const rows = await tx.ticketHold.findMany({
      where: {
        eventId: input.eventId,
        ...(input.status ? { status: input.status } : {}),
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: new Date(cursor.createdAt) } },
                {
                  createdAt: new Date(cursor.createdAt),
                  id: { lt: cursor.id }
                }
              ]
            }
          : {})
      },
      include: {
        lines: {
          include: { ticketType: { select: { id: true, name: true } } },
          orderBy: { createdAt: "asc" }
        }
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1
    });
    const hasMore = rows.length > input.limit;
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows;
    const last = pageRows.at(-1);
    return {
      items: pageRows.map((hold) => ({
        id: hold.id,
        status: hold.status,
        createdAt: hold.createdAt,
        expiresAt: hold.expiresAt,
        lines: hold.lines.map((line) => ({
          ticketTypeId: line.ticketTypeId,
          ticketTypeName: line.ticketType.name,
          quantity: line.quantity,
          typeVersion: line.typeVersion,
          unitPriceMinor: line.unitPriceMinor.toString(),
          currency: line.currency
        }))
      })),
      pageInfo: {
        hasMore,
        nextCursor:
          hasMore && last
            ? encodeHoldCursor({
                eventId: input.eventId,
                createdAt: last.createdAt.toISOString(),
                id: last.id
              })
            : null
      }
    };
  });
}
