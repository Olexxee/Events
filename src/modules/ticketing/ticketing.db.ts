import { Prisma } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import {
  allowedTicketGrantSources,
  requiresTicketAccessGrant
} from "./ticketing.access.js";

const prisma = getPrismaClient();
const fail = (code: string, message: string, status = 409): never => {
  throw new AppError(code, message, status);
};
const holdLifetimeMs = 10 * 60 * 1000;

export async function assertEventManagerAccess(
  tx: Prisma.TransactionClient,
  eventId: string,
  userId: string
) {
  const event = await tx.event.findUnique({
    where: { id: eventId },
    select: {
      id: true,
      organizationId: true,
      status: true,
      moderationStatus: true,
      organization: { select: { status: true } }
    }
  });
  if (!event) throw new AppError("EVENT_NOT_FOUND", "Event was not found", 404);
  const membership = await tx.organizationMembership.findUnique({
    where: {
      organizationId_userId: { organizationId: event.organizationId, userId }
    },
    select: { role: true, status: true }
  });
  if (
    !membership ||
    membership.status !== "ACTIVE" ||
    !["OWNER", "ADMIN"].includes(membership.role) ||
    event.organization.status !== "ACTIVE"
  )
    fail(
      "TICKETING_FORBIDDEN",
      "Active organization owners or admins may manage ticket types",
      403
    );
  const approval = await tx.organizerApplication.findFirst({
    where: { organizationId: event.organizationId, status: "APPROVED" },
    select: { id: true }
  });
  if (!approval)
    fail("ORGANIZER_APPROVAL_REQUIRED", "Organizer approval is required", 403);
  return event;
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

export async function createTicketType(input: {
  eventId: string;
  actorUserId: string;
  name: string;
  description?: string;
  admissionClass?: string;
  priceMinor: string;
  currency: "NGN";
  benefits: Prisma.InputJsonValue;
  capacity: number;
  salesStartsAt?: string;
  salesEndsAt?: string;
  minPerOrder: number;
  maxPerOrder: number;
  transferable: boolean;
}) {
  return prisma.$transaction(async (tx: { ticketType: { create: (arg0: { data: { versions: { create: { unitPriceMinor: bigint; currency: "NGN"; benefits: Prisma.InputJsonValue; transferable: boolean; createdByUserId: string; admissionClass?: string; description?: string; version: number; name: string; }; }; salesEndsAt?: Date; salesStartsAt?: Date; capacity: number; minPerOrder: number; maxPerOrder: number; admissionClass?: string; description?: string; eventId: string; createdByUserId: string; name: string; }; include: { versions: { where: { version: number; }; }; }; }) => any; }; auditLog: { create: (arg0: { data: { actorId: string; actorType: string; action: string; resourceType: string; resourceId: any; metadata: { eventId: string; capacity: number; currency: "NGN"; }; }; }) => any; }; outboxMessage: { create: (arg0: { data: { aggregateType: string; aggregateId: any; eventType: string; deduplicationKey: string; payload: { eventId: string; ticketTypeId: any; version: number; }; }; }) => any; }; }) => {
    const event = await assertEventManagerAccess(
      tx,
      input.eventId,
      input.actorUserId
    );
    if (event.status !== "PUBLISHED" || event.moderationStatus !== "CLEAR")
      fail(
        "EVENT_NOT_SELLABLE",
        "Ticket types can only be created for a published, unrestricted event"
      );
    const price = BigInt(input.priceMinor);
    if (price < 0n)
      fail("TICKET_PRICE_INVALID", "Ticket price cannot be negative", 400);
    const ticketType = await tx.ticketType.create({
      data: {
        eventId: input.eventId,
        createdByUserId: input.actorUserId,
        name: input.name,
        ...(input.description ? { description: input.description } : {}),
        ...(input.admissionClass
          ? { admissionClass: input.admissionClass }
          : {}),
        capacity: input.capacity,
        minPerOrder: input.minPerOrder,
        maxPerOrder: input.maxPerOrder,
        ...(input.salesStartsAt
          ? { salesStartsAt: new Date(input.salesStartsAt) }
          : {}),
        ...(input.salesEndsAt
          ? { salesEndsAt: new Date(input.salesEndsAt) }
          : {}),
        versions: {
          create: {
            version: 1,
            name: input.name,
            ...(input.description ? { description: input.description } : {}),
            ...(input.admissionClass
              ? { admissionClass: input.admissionClass }
              : {}),
            unitPriceMinor: price,
            currency: input.currency,
            benefits: input.benefits,
            transferable: input.transferable,
            createdByUserId: input.actorUserId
          }
        }
      },
      include: { versions: { where: { version: 1 } } }
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        actorType: "user",
        action: "ticketing.ticket_type.created",
        resourceType: "ticket_type",
        resourceId: ticketType.id,
        metadata: {
          eventId: input.eventId,
          capacity: input.capacity,
          currency: input.currency
        }
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "ticket_type",
        aggregateId: ticketType.id,
        eventType: "TicketTypeCreated",
        deduplicationKey: `ticket-type.created:${ticketType.id}`,
        payload: {
          eventId: input.eventId,
          ticketTypeId: ticketType.id,
          version: 1
        }
      }
    });
    const { versions, ...rest } = ticketType;
    return { ...rest, currentVersion: asPublicVersion(versions[0]!) };
  });
}

export async function listTicketTypes(eventId: string, userId: string | null) {
  return prisma.$transaction(async (tx: { event: { findUnique: (arg0: { where: { id: string; }; select: { id: boolean; status: boolean; visibility: boolean; accessPolicy: boolean; moderationStatus: boolean; organization: { select: { status: boolean; }; }; schedules: { select: { endsAt: boolean; }; }; accessHolds: { where: { releasedAt: null; }; take: number; }; }; }) => any; }; user: { findUnique: (arg0: { where: { id: string; }; select: { status: boolean; }; }) => any; }; eventAccessGrant: { findFirst: (arg0: { where: { source?: { in: ("INVITATION" | "PLATFORM")[]; }; eventId: string; userId: string; status: string; canCheckout: boolean; expiresAt: { gt: Date; }; }; select: { id: boolean; source: boolean; }; }) => any; }; eventAccessRequest: { findFirst: (arg0: { where: { eventId: string; requesterUserId: string; status: string; }; select: { id: boolean; }; }) => any; }; ticketType: { findMany: (arg0: { where: { eventId: string; status: string; }; include: { versions: boolean; }; orderBy: { createdAt: string; }; }) => any; }; ticketHoldLine: { groupBy: (arg0: { by: string[]; where: { ticketTypeId: { in: any; }; hold: { status: string; expiresAt: { gt: Date; }; }; }; _sum: { quantity: boolean; }; }) => any; }; }) => {
    const event = await tx.event.findUnique({
      where: { id: eventId },
      select: {
        id: true,
        status: true,
        visibility: true,
        accessPolicy: true,
        moderationStatus: true,
        organization: { select: { status: true } },
        schedules: { select: { endsAt: true } },
        accessHolds: { where: { releasedAt: null }, take: 1 }
      }
    });
    if (!event || event.status === "DRAFT")
      throw new AppError("EVENT_NOT_FOUND", "Event was not found", 404);
    if (
      !userId &&
      (event.visibility !== "PUBLIC" || event.accessPolicy !== "OPEN")
    ) {
      fail(
        "AUTHENTICATION_REQUIRED",
        "Sign in to view ticket options for this event",
        401
      );
    }
    if (
      event.status !== "PUBLISHED" ||
      event.moderationStatus !== "CLEAR" ||
      event.organization.status !== "ACTIVE" ||
      event.accessHolds.length > 0
    )
      fail("EVENT_NOT_SELLABLE", "Ticket sales are not available");
    const latestScheduleEnd = event.schedules.reduce<Date | null>(
      (latest: number, schedule: { endsAt: number; }) =>
        !latest || schedule.endsAt > latest ? schedule.endsAt : latest,
      null
    );
    if (!latestScheduleEnd || latestScheduleEnd <= new Date())
      fail("EVENT_ADMISSION_CLOSED", "The event admission window has ended");
    if (userId) {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { status: true }
      });
      if (!user || user.status !== "ACTIVE")
        fail("ACCOUNT_INACTIVE", "An active account is required", 403);
    }
    if (requiresTicketAccessGrant(event)) {
      if (userId === null) {
        throw new AppError(
          "AUTHENTICATION_REQUIRED",
          "Sign in with an approved account to view ticket options",
          401
        );
      }
      const authenticatedUserId: string = userId;
      const allowedSources = allowedTicketGrantSources(event);
      const grant = await tx.eventAccessGrant.findFirst({
        where: {
          eventId,
          userId: authenticatedUserId,
          status: "ACTIVE",
          canCheckout: true,
          expiresAt: { gt: new Date() },
          ...(allowedSources ? { source: { in: [...allowedSources] } } : {})
        },
        select: { id: true, source: true }
      });
      if (grant === null) {
        throw new AppError(
          "EVENT_CHECKOUT_ACCESS_REQUIRED",
          "Approved event access is required",
          403
        );
      }
      if (
        event.accessPolicy === "APPROVAL_REQUIRED" &&
        grant.source === "INVITATION"
      ) {
        const request = await tx.eventAccessRequest.findFirst({
          where: {
            eventId,
            requesterUserId: authenticatedUserId,
            status: "APPROVED"
          },
          select: { id: true }
        });
        if (!request)
          fail(
            "EVENT_CHECKOUT_ACCESS_REQUIRED",
            "Organizer checkout approval is required",
            403
          );
      }
    }
    const now = new Date();
    const types = await tx.ticketType.findMany({
      where: { eventId, status: "ACTIVE" },
      include: { versions: true },
      orderBy: { createdAt: "asc" }
    });
    const held = await tx.ticketHoldLine.groupBy({
      by: ["ticketTypeId"],
      where: {
        ticketTypeId: { in: types.map((type: { id: any; }) => type.id) },
        hold: { status: "ACTIVE", expiresAt: { gt: now } }
      },
      _sum: { quantity: true }
    });
    const heldByType = new Map(
      held.map((row: { ticketTypeId: any; _sum: { quantity: any; }; }) => [row.ticketTypeId, row._sum.quantity ?? 0])
    );
    return types
      .filter(
        (type: { salesStartsAt: number; salesEndsAt: number; versions: any[]; currentVersion: any; }) =>
          (!type.salesStartsAt || type.salesStartsAt <= now) &&
          (!type.salesEndsAt || type.salesEndsAt > now) &&
          type.versions.find(
            (version: { version: any; }) => version.version === type.currentVersion
          )
      )
      .map((type: { versions: any[]; currentVersion: any; capacity: number; issuedQuantity: number; id: unknown; name: any; description: any; admissionClass: any; minPerOrder: any; maxPerOrder: any; salesStartsAt: any; salesEndsAt: any; }) => {
        const version = type.versions.find(
          (item: { version: any; }) => item.version === type.currentVersion
        )!;
        const available = Math.max(
          0,
          type.capacity - type.issuedQuantity - (heldByType.get(type.id) ?? 0)
        );
        return {
          id: type.id,
          name: type.name,
          description: type.description,
          admissionClass: type.admissionClass,
          capacity: type.capacity,
          availableQuantity: available,
          minPerOrder: type.minPerOrder,
          maxPerOrder: type.maxPerOrder,
          salesStartsAt: type.salesStartsAt,
          salesEndsAt: type.salesEndsAt,
          currentVersion: asPublicVersion(version)
        };
      });
  });
}

export async function createHold(input: {
  eventId: string;
  userId: string;
  idempotencyKey: string;
  checkoutReference?: string;
  items: { ticketTypeId: string; quantity: number }[];
}) {
  return prisma.$transaction(
    async (tx: { ticketHold: { findUnique: (arg0: { where: { userId_idempotencyKey: { userId: string; idempotencyKey: string; }; }; include: { lines: boolean; }; }) => any; updateMany: (arg0: { where: { eventId: string; status: string; expiresAt: { lte: Date; }; }; data: { status: string; }; }) => any; create: (arg0: { data: { expiresAt: Date; lines: { create: { ticketTypeId: any; quantity: number; typeVersion: any; unitPriceMinor: any; currency: any; }[]; }; checkoutReference?: string; eventId: string; userId: string; idempotencyKey: string; }; include: { lines: boolean; }; }) => any; }; user: { findUnique: (arg0: { where: { id: string; }; select: { status: boolean; }; }) => any; }; $queryRaw: (arg0: any) => any; ticketType: { findMany: (arg0: { where: { id: { in: string[]; }; eventId: string; status: string; }; include: { event: { include: { organization: boolean; schedules: boolean; accessHolds: { where: { releasedAt: null; }; take: number; }; }; }; versions: boolean; }; }) => any; }; eventAccessGrant: { findFirst: (arg0: { where: { source?: { in: ("INVITATION" | "PLATFORM")[]; }; eventId: string; userId: string; status: string; canCheckout: boolean; expiresAt: { gt: Date; }; }; select: { source: boolean; }; }) => any; }; eventAccessRequest: { findFirst: (arg0: { where: { eventId: string; requesterUserId: string; status: string; }; select: { id: boolean; }; }) => any; }; ticketHoldLine: { groupBy: (arg0: { by: string[]; where: { ticketTypeId: { in: string[]; }; hold: { status: string; expiresAt: { gt: Date; }; }; }; _sum: { quantity: boolean; }; }) => any; }; auditLog: { create: (arg0: { data: { actorId: string; actorType: string; action: string; resourceType: string; resourceId: any; metadata: { eventId: string; itemCount: number; }; }; }) => any; }; outboxMessage: { create: (arg0: { data: { aggregateType: string; aggregateId: any; eventType: string; deduplicationKey: string; payload: { eventId: string; holdId: any; userId: string; expiresAt: any; }; }; }) => any; }; }) => {
      const now = new Date();
      const existing = await tx.ticketHold.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: input.userId,
            idempotencyKey: input.idempotencyKey
          }
        },
        include: { lines: true }
      });
      if (existing) {
        const same =
          existing.eventId === input.eventId &&
          existing.checkoutReference === (input.checkoutReference ?? null) &&
          existing.lines.length === input.items.length &&
          input.items.every((item) =>
            existing.lines.some(
              (line: { ticketTypeId: string; quantity: number; }) =>
                line.ticketTypeId === item.ticketTypeId &&
                line.quantity === item.quantity
            )
          );
        if (!same)
          fail(
            "IDEMPOTENCY_KEY_REUSED",
            "This idempotency key was already used for a different hold"
          );
        if (existing.status === "ACTIVE" && existing.expiresAt > now)
          return existing;
        fail(
          "HOLD_NO_LONGER_ACTIVE",
          "This idempotent hold has expired or been released"
        );
      }
      const user = await tx.user.findUnique({
        where: { id: input.userId },
        select: { status: true }
      });
      if (!user || user.status !== "ACTIVE")
        fail("ACCOUNT_INACTIVE", "An active account is required", 403);
      const ids = input.items.map((item) => item.ticketTypeId).sort();
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id FROM ticket_types WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE`
      );
      const types = await tx.ticketType.findMany({
        where: { id: { in: ids }, eventId: input.eventId, status: "ACTIVE" },
        include: {
          event: {
            include: {
              organization: true,
              schedules: true,
              accessHolds: { where: { releasedAt: null }, take: 1 }
            }
          },
          versions: true
        }
      });
      if (types.length !== ids.length)
        fail(
          "TICKET_TYPE_UNAVAILABLE",
          "One or more ticket types are unavailable",
          404
        );
      const event = types[0]!.event;
      if (
        event.status !== "PUBLISHED" ||
        event.moderationStatus !== "CLEAR" ||
        event.organization.status !== "ACTIVE" ||
        event.accessHolds.length > 0
      )
        fail("EVENT_NOT_SELLABLE", "Ticket sales are not available");
      const eventEndsAt = event.schedules.reduce<Date | null>(
        (latest: number, schedule: { endsAt: number; }) =>
          !latest || schedule.endsAt > latest ? schedule.endsAt : latest,
        null
      );
      if (!eventEndsAt || eventEndsAt <= now)
        fail("EVENT_ADMISSION_CLOSED", "The event admission window has ended");
      if (requiresTicketAccessGrant(event)) {
        const allowedSources = allowedTicketGrantSources(event);
        const grant = await tx.eventAccessGrant.findFirst({
          where: {
            eventId: input.eventId,
            userId: input.userId,
            status: "ACTIVE",
            canCheckout: true,
            expiresAt: { gt: now },
            ...(allowedSources ? { source: { in: [...allowedSources] } } : {})
          },
          select: { source: true }
        });
        if (grant === null) {
          throw new AppError(
            "EVENT_CHECKOUT_ACCESS_REQUIRED",
            "Approved event access is required",
            403
          );
        }
        if (
          event.accessPolicy === "APPROVAL_REQUIRED" &&
          grant.source === "INVITATION"
        ) {
          const request = await tx.eventAccessRequest.findFirst({
            where: {
              eventId: input.eventId,
              requesterUserId: input.userId,
              status: "APPROVED"
            },
            select: { id: true }
          });
          if (!request)
            fail(
              "EVENT_CHECKOUT_ACCESS_REQUIRED",
              "Organizer checkout approval is required",
              403
            );
        }
      }
      await tx.ticketHold.updateMany({
        where: {
          eventId: input.eventId,
          status: "ACTIVE",
          expiresAt: { lte: now }
        },
        data: { status: "EXPIRED" }
      });
      const held = await tx.ticketHoldLine.groupBy({
        by: ["ticketTypeId"],
        where: {
          ticketTypeId: { in: ids },
          hold: { status: "ACTIVE", expiresAt: { gt: now } }
        },
        _sum: { quantity: true }
      });
      const heldByType = new Map(
        held.map((row: { ticketTypeId: any; _sum: { quantity: any; }; }) => [row.ticketTypeId, row._sum.quantity ?? 0])
      );
      const lines = input.items.map((item) => {
        const type = types.find(
          (candidate: { id: string; }) => candidate.id === item.ticketTypeId
        )!;
        const version = type.versions.find(
          (candidate: { version: any; }) => candidate.version === type.currentVersion
        );
        if (version === undefined) {
          throw new AppError(
            "TICKET_VERSION_MISSING",
            "Ticket price version is unavailable",
            500
          );
        }
        if (
          (type.salesStartsAt && type.salesStartsAt > now) ||
          (type.salesEndsAt && type.salesEndsAt <= now)
        )
          fail("TICKET_SALES_CLOSED", "Ticket sales are not currently open");
        if (
          item.quantity < type.minPerOrder ||
          item.quantity > type.maxPerOrder
        )
          fail(
            "TICKET_QUANTITY_INVALID",
            "Requested quantity is outside this ticket type's per-order limits",
            400
          );
        const available =
          type.capacity - type.issuedQuantity - (heldByType.get(type.id) ?? 0);
        if (item.quantity > available)
          fail(
            "TICKET_INVENTORY_INSUFFICIENT",
            "There is not enough ticket inventory available"
          );
        return {
          ticketTypeId: type.id,
          quantity: item.quantity,
          typeVersion: version.version,
          unitPriceMinor: version.unitPriceMinor,
          currency: version.currency
        };
      });
      const hold = await tx.ticketHold.create({
        data: {
          eventId: input.eventId,
          userId: input.userId,
          idempotencyKey: input.idempotencyKey,
          ...(input.checkoutReference
            ? { checkoutReference: input.checkoutReference }
            : {}),
          expiresAt: new Date(now.getTime() + holdLifetimeMs),
          lines: { create: lines }
        },
        include: { lines: true }
      });
      await tx.auditLog.create({
        data: {
          actorId: input.userId,
          actorType: "user",
          action: "ticketing.hold.created",
          resourceType: "ticket_hold",
          resourceId: hold.id,
          metadata: { eventId: input.eventId, itemCount: lines.length }
        }
      });
      await tx.outboxMessage.create({
        data: {
          aggregateType: "ticket_hold",
          aggregateId: hold.id,
          eventType: "TicketHoldCreated",
          deduplicationKey: `ticket-hold.created:${hold.id}`,
          payload: {
            eventId: input.eventId,
            holdId: hold.id,
            userId: input.userId,
            expiresAt: hold.expiresAt.toISOString()
          }
        }
      });
      return hold;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
  );
}

export async function releaseHold(holdId: string, userId: string) {
  return prisma.$transaction(async (tx: { ticketHold: { findFirst: (arg0: { where: { id: string; userId: string; }; include: { lines: boolean; }; }) => any; updateMany: (arg0: { where: { id: any; status: string; }; data: { status: string; }; }) => any; findUnique: (arg0: { where: { id: any; }; select: { status: boolean; }; }) => any; }; auditLog: { create: (arg0: { data: { actorId: string; actorType: string; action: string; resourceType: string; resourceId: any; metadata: { status: string; }; }; }) => any; }; outboxMessage: { create: (arg0: { data: { aggregateType: string; aggregateId: any; eventType: string; deduplicationKey: string; payload: { holdId: any; status: string; }; }; }) => any; }; }) => {
    const hold = await tx.ticketHold.findFirst({
      where: { id: holdId, userId },
      include: { lines: true }
    });
    if (!hold)
      throw new AppError(
        "TICKET_HOLD_NOT_FOUND",
        "Ticket hold was not found",
        404
      );
    if (hold.status !== "ACTIVE") return { id: hold.id, status: hold.status };
    const status = hold.expiresAt <= new Date() ? "EXPIRED" : "RELEASED";
    const transition = await tx.ticketHold.updateMany({
      where: { id: hold.id, status: "ACTIVE" },
      data: { status }
    });
    if (transition.count === 0) {
      const current = await tx.ticketHold.findUnique({
        where: { id: hold.id },
        select: { status: true }
      });
      return { id: hold.id, status: current?.status ?? hold.status };
    }
    await tx.auditLog.create({
      data: {
        actorId: userId,
        actorType: "user",
        action: "ticketing.hold.released",
        resourceType: "ticket_hold",
        resourceId: hold.id,
        metadata: { status }
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "ticket_hold",
        aggregateId: hold.id,
        eventType:
          status === "EXPIRED" ? "TicketHoldExpired" : "TicketHoldReleased",
        deduplicationKey: `ticket-hold.terminal:${hold.id}`,
        payload: { holdId: hold.id, status }
      }
    });
    return { id: hold.id, status };
  });
}

export async function listManagedTicketTypes(eventId: string, userId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { organizationId: true }
  });
  if (!event) throw new AppError("EVENT_NOT_FOUND", "Event was not found", 404);
  await prisma.$transaction((tx: any) =>
    assertEventManagerAccess(tx, eventId, userId)
  );
  const types = await prisma.ticketType.findMany({
    where: { eventId },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
    orderBy: { createdAt: "asc" }
  });
  const now = new Date();
  const held = await prisma.ticketHoldLine.groupBy({
    by: ["ticketTypeId"],
    where: {
      ticketTypeId: { in: types.map((type: { id: any; }) => type.id) },
      hold: { status: "ACTIVE", expiresAt: { gt: now } }
    },
    _sum: { quantity: true }
  });
  const counts = new Map(
    held.map((item: { ticketTypeId: any; _sum: { quantity: any; }; }) => [item.ticketTypeId, item._sum.quantity ?? 0])
  );
  return types.map((type: { [x: string]: any; id?: any; capacity?: any; issuedQuantity?: any; versions?: any; }) => {
    const { versions, ...rest } = type;
    return {
      ...rest,
      heldQuantity: counts.get(type.id) ?? 0,
      availableQuantity: Math.max(
        0,
        type.capacity - type.issuedQuantity - (counts.get(type.id) ?? 0)
      ),
      currentVersion: versions[0] ? asPublicVersion(versions[0]) : null
    };
  });
}
