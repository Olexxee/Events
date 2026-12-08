import { Prisma } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import {
  allowedTicketGrantSources,
  requiresTicketAccessGrant
} from "./ticketing.access.js";
import { createTicketCredential } from "./ticketing.credentials.js";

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
  return prisma.$transaction(async (tx) => {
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
  return prisma.$transaction(async (tx) => {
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
      (latest, schedule) =>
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
        ticketTypeId: { in: types.map((type) => type.id) },
        hold: { status: "ACTIVE", expiresAt: { gt: now } }
      },
      _sum: { quantity: true }
    });
    const heldByType = new Map(
      held.map((row) => [row.ticketTypeId, row._sum.quantity ?? 0])
    );
    return types
      .filter(
        (type) =>
          (!type.salesStartsAt || type.salesStartsAt <= now) &&
          (!type.salesEndsAt || type.salesEndsAt > now) &&
          type.versions.find(
            (version) => version.version === type.currentVersion
          )
      )
      .map((type) => {
        const version = type.versions.find(
          (item) => item.version === type.currentVersion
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
  items: {
    ticketTypeId: string;
    quantity: number;
    expectedVersion?: number;
  }[];
}) {
  return prisma.$transaction(
    async (tx) => {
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
              (line) =>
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
        (latest, schedule) =>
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
      const held = await tx.ticketHoldLine.groupBy({
        by: ["ticketTypeId"],
        where: {
          ticketTypeId: { in: ids },
          hold: { status: "ACTIVE", expiresAt: { gt: now } }
        },
        _sum: { quantity: true }
      });
      const heldByType = new Map(
        held.map((row) => [row.ticketTypeId, row._sum.quantity ?? 0])
      );
      const lines = input.items.map((item) => {
        const type = types.find(
          (candidate) => candidate.id === item.ticketTypeId
        )!;
        const version = type.versions.find(
          (candidate) => candidate.version === type.currentVersion
        );
        if (version === undefined) {
          throw new AppError(
            "TICKET_VERSION_MISSING",
            "Ticket price version is unavailable",
            500
          );
        }
        if (
          item.expectedVersion !== undefined &&
          version.version !== item.expectedVersion
        ) {
          fail(
            "TICKET_VERSION_CHANGED",
            "Ticket pricing changed after this order was created",
            409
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

export async function expireTicketHolds(
  batchSize = 50,
  eventId?: string
): Promise<{ expired: number }> {
  const limit = Math.min(Math.max(Math.trunc(batchSize), 1), 100);
  return prisma.$transaction(async (tx) => {
    const expired = await tx.$queryRaw<
      Array<{
        id: string;
        eventId: string;
        userId: string;
        checkoutReference: string | null;
        expiresAt: Date;
      }>
    >(Prisma.sql`
      WITH candidates AS (
        SELECT id
        FROM ticket_holds
        WHERE status = 'ACTIVE'
          AND expires_at <= CURRENT_TIMESTAMP
          AND (${eventId ?? null}::uuid IS NULL
            OR event_id = ${eventId ?? null}::uuid)
        ORDER BY expires_at ASC, id ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE ticket_holds AS hold
      SET
        status = 'EXPIRED',
        updated_at = CURRENT_TIMESTAMP
      FROM candidates
      WHERE hold.id = candidates.id
        AND hold.status = 'ACTIVE'
      RETURNING
        hold.id,
        hold.event_id AS "eventId",
        hold.user_id AS "userId",
        hold.checkout_reference AS "checkoutReference",
        hold.expires_at AS "expiresAt"
    `);

    for (const hold of expired) {
      await tx.auditLog.create({
        data: {
          actorType: "system",
          action: "ticketing.hold.expired",
          resourceType: "ticket_hold",
          resourceId: hold.id,
          metadata: {
            eventId: hold.eventId,
            checkoutReference: hold.checkoutReference,
            expiresAt: hold.expiresAt.toISOString()
          }
        }
      });
      await tx.outboxMessage.create({
        data: {
          aggregateType: "ticket_hold",
          aggregateId: hold.id,
          eventType: "TicketHoldExpired",
          deduplicationKey: `ticket-hold.terminal:${hold.id}`,
          payload: {
            holdId: hold.id,
            eventId: hold.eventId,
            userId: hold.userId,
            ...(hold.checkoutReference
              ? { checkoutReference: hold.checkoutReference }
              : {}),
            expiresAt: hold.expiresAt.toISOString(),
            status: "EXPIRED"
          }
        }
      });
    }
    return { expired: expired.length };
  });
}

export async function releaseHold(holdId: string, userId: string) {
  return prisma.$transaction(async (tx) => {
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
        ...(status === "RELEASED" ? { actorId: userId } : {}),
        actorType: status === "EXPIRED" ? "system" : "user",
        action:
          status === "EXPIRED"
            ? "ticketing.hold.expired"
            : "ticketing.hold.released",
        resourceType: "ticket_hold",
        resourceId: hold.id,
        metadata: {
          eventId: hold.eventId,
          checkoutReference: hold.checkoutReference,
          status,
          expiresAt: hold.expiresAt.toISOString()
        }
      }
    });
    await tx.outboxMessage.create({
      data: {
        aggregateType: "ticket_hold",
        aggregateId: hold.id,
        eventType:
          status === "EXPIRED" ? "TicketHoldExpired" : "TicketHoldReleased",
        deduplicationKey: `ticket-hold.terminal:${hold.id}`,
        payload: {
          holdId: hold.id,
          eventId: hold.eventId,
          userId: hold.userId,
          ...(hold.checkoutReference
            ? { checkoutReference: hold.checkoutReference }
            : {}),
          expiresAt: hold.expiresAt.toISOString(),
          status
        }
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
  await prisma.$transaction((tx) =>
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
      ticketTypeId: { in: types.map((type) => type.id) },
      hold: { status: "ACTIVE", expiresAt: { gt: now } }
    },
    _sum: { quantity: true }
  });
  const counts = new Map(
    held.map((item) => [item.ticketTypeId, item._sum.quantity ?? 0])
  );
  return types.map((type) => {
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

async function assertTicketConsumptionEligibility(
  tx: Prisma.TransactionClient,
  eventId: string,
  customerUserId: string,
  now: Date
) {
  const event = await tx.event.findUnique({
    where: { id: eventId },
    select: {
      id: true,
      status: true,
      visibility: true,
      accessPolicy: true,
      moderationStatus: true,
      organization: {
        select: { status: true }
      },
      schedules: { select: { endsAt: true } },
      accessHolds: {
        where: { releasedAt: null },
        take: 1
      }
    }
  });
  if (!event) {
    throw new AppError("EVENT_NOT_FOUND", "Event was not found", 404);
  }
  if (
    !["PUBLISHED", "SALES_PAUSED", "ONGOING"].includes(event.status) ||
    event.moderationStatus !== "CLEAR" ||
    event.organization.status !== "ACTIVE" ||
    event.accessHolds.length > 0
  ) {
    fail(
      "TICKET_EVENT_ADMISSION_UNAVAILABLE",
      "Event admission is not currently available"
    );
  }

  const latestScheduleEnd = event.schedules.reduce<Date | null>(
    (latest, schedule) =>
      !latest || schedule.endsAt > latest ? schedule.endsAt : latest,
    null
  );
  if (!latestScheduleEnd || latestScheduleEnd <= now) {
    fail("EVENT_ADMISSION_CLOSED", "The event admission window has ended");
  }

  const customer = await tx.user.findUnique({
    where: { id: customerUserId },
    select: { status: true }
  });
  if (!customer || customer.status !== "ACTIVE") {
    fail("ACCOUNT_INACTIVE", "An active account is required", 403);
  }

  if (requiresTicketAccessGrant(event)) {
    const allowedSources = allowedTicketGrantSources(event);
    const grant = await tx.eventAccessGrant.findFirst({
      where: {
        eventId,
        userId: customerUserId,
        status: "ACTIVE",
        canCheckout: true,
        expiresAt: { gt: now },
        ...(allowedSources ? { source: { in: [...allowedSources] } } : {})
      },
      select: { source: true }
    });
    if (!grant) {
      fail(
        "EVENT_CHECKOUT_ACCESS_REQUIRED",
        "Approved event access is required",
        403
      );
    }
    if (
      event.accessPolicy === "APPROVAL_REQUIRED" &&
      grant?.source === "INVITATION"
    ) {
      const request = await tx.eventAccessRequest.findFirst({
        where: {
          eventId,
          requesterUserId: customerUserId,
          status: "APPROVED"
        },
        select: { id: true }
      });
      if (!request) {
        fail(
          "EVENT_CHECKOUT_ACCESS_REQUIRED",
          "Organizer checkout approval is required",
          403
        );
      }
    }
  }
}

export async function consumeAndIssueTicketHold(input: {
  holdId: string;
  customerUserId: string;
  commerceOrderReference: string;
  commerceReservationReference: string;
  items: {
    ticketTypeId: string;
    commerceOrderItemReference: string;
    quantity: number;
  }[];
}) {
  const { randomUUID } = await import("node:crypto");
  const { createTicketCredential, getActiveTicketCredentialKeyVersion } =
    await import("./ticketing.credentials.js");
  const keyVersion = getActiveTicketCredentialKeyVersion();

  if (
    input.items.length === 0 ||
    new Set(input.items.map((item) => item.ticketTypeId)).size !==
      input.items.length ||
    new Set(input.items.map((item) => item.commerceOrderItemReference)).size !==
      input.items.length ||
    input.items.some(
      (item) =>
        !Number.isSafeInteger(item.quantity) ||
        item.quantity < 1 ||
        !item.commerceOrderItemReference.trim()
    )
  ) {
    fail(
      "TICKET_ISSUANCE_REQUEST_INVALID",
      "Ticket issuance items are invalid",
      400
    );
  }

  const requestedItems = [...input.items].sort((a, b) =>
    a.ticketTypeId.localeCompare(b.ticketTypeId)
  );

  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id
        FROM ticket_holds
        WHERE id = ${input.holdId}::uuid
        FOR UPDATE
      `);

      const timeRows = await tx.$queryRaw<Array<{ now: Date }>>(
        Prisma.sql`SELECT clock_timestamp() AS "now"`
      );
      const now = timeRows[0]?.now;
      if (!now) {
        throw new AppError(
          "TICKETING_DATABASE_TIME_UNAVAILABLE",
          "Database time could not be read",
          500
        );
      }

      const existing = await tx.ticketHold.findUnique({
        where: { consumptionReference: input.commerceReservationReference },
        include: {
          lines: { include: { ticketType: { include: { versions: true } } } },
          issuedTickets: true
        }
      });

      if (existing) {
        if (
          existing.id !== input.holdId ||
          existing.userId !== input.customerUserId ||
          existing.checkoutReference !== input.commerceOrderReference ||
          existing.status !== "CONSUMED"
        ) {
          fail(
            "TICKET_CONSUMPTION_REFERENCE_CONFLICT",
            "The reservation reference is already bound to a different consumption"
          );
        }
        if (
          existing.issuedTickets.length !==
          requestedItems.reduce((total, item) => total + item.quantity, 0)
        ) {
          fail(
            "TICKET_ISSUANCE_INCONSISTENT",
            "The consumed hold has no issued tickets",
            500
          );
        }
        const replayMatches =
          existing.lines.length === requestedItems.length &&
          requestedItems.every((item) => {
            const line = existing.lines.find(
              (candidate) => candidate.ticketTypeId === item.ticketTypeId
            );
            if (!line || line.quantity !== item.quantity) return false;
            const tickets = existing.issuedTickets.filter(
              (ticket) =>
                ticket.holdLineId === line.id &&
                ticket.commerceOrderItemReference ===
                  item.commerceOrderItemReference
            );
            return (
              tickets.length === item.quantity &&
              tickets.every(
                (ticket) => ticket.ticketTypeId === item.ticketTypeId
              )
            );
          }) &&
          existing.issuedTickets.every(
            (ticket) =>
              ticket.commerceOrderReference === input.commerceOrderReference &&
              ticket.commerceReservationReference ===
                input.commerceReservationReference
          );
        if (!replayMatches) {
          fail(
            "TICKET_CONSUMPTION_REPLAY_CONFLICT",
            "The reservation was already consumed with a different issuance request"
          );
        }
        return {
          holdId: existing.id,
          status: existing.status,
          tickets: existing.issuedTickets
            .sort(
              (a, b) =>
                a.commerceOrderItemReference.localeCompare(
                  b.commerceOrderItemReference
                ) || a.unitNumber - b.unitNumber
            )
            .map((ticket) => ({
              id: ticket.id,
              publicReference: ticket.publicReference,
              eventId: ticket.eventId,
              ticketTypeId: ticket.ticketTypeId,
              unitNumber: ticket.unitNumber,
              status: ticket.status,
              credential: createTicketCredential({
                ticketId: ticket.id,
                eventId: ticket.eventId,
                ticketTypeId: ticket.ticketTypeId,
                unitNumber: ticket.unitNumber,
                keyVersion: ticket.credentialKeyVersion
              })
            }))
        };
      }

      const hold = await tx.ticketHold.findUnique({
        where: { id: input.holdId },
        include: {
          lines: { include: { ticketType: { include: { versions: true } } } }
        }
      });
      if (!hold || hold.userId !== input.customerUserId) {
        throw new AppError(
          "TICKET_HOLD_NOT_FOUND",
          "Ticket hold was not found",
          404
        );
      }
      if (hold.checkoutReference !== input.commerceOrderReference) {
        fail(
          "TICKET_ORDER_REFERENCE_MISMATCH",
          "The hold does not belong to this Commerce order"
        );
      }
      if (hold.status !== "ACTIVE" || hold.expiresAt <= now) {
        fail(
          "TICKET_HOLD_NOT_CONSUMABLE",
          "Only an active, unexpired hold can be consumed"
        );
      }
      if (hold.lines.length !== requestedItems.length) {
        fail(
          "TICKET_ISSUANCE_ITEMS_MISMATCH",
          "Issuance items must exactly match the held ticket lines"
        );
      }

      const typeIds = hold.lines.map((line) => line.ticketTypeId).sort();
      await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id
        FROM ticket_types
        WHERE id IN (${Prisma.join(typeIds.map((id) => Prisma.sql`${id}::uuid`))})
        ORDER BY id
        FOR UPDATE
      `);

      await assertTicketConsumptionEligibility(
        tx,
        hold.eventId,
        input.customerUserId,
        now
      );

      const lineByType = new Map(
        hold.lines.map((line) => [line.ticketTypeId, line])
      );
      const ticketsToCreate: Array<{
        id: string;
        publicReference: string;
        eventId: string;
        ticketTypeId: string;
        holdId: string;
        holdLineId: string;
        holderUserId: string;
        commerceOrderReference: string;
        commerceReservationReference: string;
        commerceOrderItemReference: string;
        unitNumber: number;
        ticketTypeVersion: number;
        ticketNameSnapshot: string;
        ticketDescriptionSnapshot: string | null;
        admissionClassSnapshot: string | null;
        benefitsSnapshot: Prisma.InputJsonValue;
        unitPriceMinor: bigint;
        currency: string;
        credentialKeyVersion: number;
      }> = [];

      for (const item of requestedItems) {
        const line = lineByType.get(item.ticketTypeId);
        if (!line) {
          throw new AppError(
            "TICKET_ISSUANCE_ITEMS_MISMATCH",
            "Issuance items must exactly match the held ticket lines",
            409
          );
        }
        if (
          line.quantity !== item.quantity ||
          line.ticketType.eventId !== hold.eventId
        ) {
          fail(
            "TICKET_ISSUANCE_ITEMS_MISMATCH",
            "Issuance items must exactly match the held ticket lines"
          );
        }
        const version = line.ticketType.versions.find(
          (candidate) => candidate.version === line.typeVersion
        );
        if (!version) {
          throw new AppError(
            "TICKET_VERSION_MISSING",
            "The held ticket price version is unavailable",
            500
          );
        }
        const capacityUpdate = await tx.ticketType.updateMany({
          where: {
            id: line.ticketTypeId,
            issuedQuantity: { lte: line.ticketType.capacity - line.quantity }
          },
          data: { issuedQuantity: { increment: line.quantity } }
        });
        if (capacityUpdate.count !== 1) {
          fail(
            "TICKET_INVENTORY_INVARIANT_VIOLATION",
            "Ticket issuance would exceed the ticket type capacity",
            409
          );
        }

        for (let unitNumber = 1; unitNumber <= line.quantity; unitNumber += 1) {
          ticketsToCreate.push({
            id: randomUUID(),
            publicReference: randomUUID(),
            eventId: hold.eventId,
            ticketTypeId: line.ticketTypeId,
            holdId: hold.id,
            holdLineId: line.id,
            holderUserId: hold.userId,
            commerceOrderReference: input.commerceOrderReference,
            commerceReservationReference: input.commerceReservationReference,
            commerceOrderItemReference: item.commerceOrderItemReference,
            unitNumber,
            ticketTypeVersion: version.version,
            ticketNameSnapshot: version.name,
            ticketDescriptionSnapshot: version.description,
            admissionClassSnapshot: version.admissionClass,
            benefitsSnapshot:
              version.benefits as unknown as Prisma.InputJsonValue,
            unitPriceMinor: line.unitPriceMinor,
            currency: line.currency,
            credentialKeyVersion: keyVersion
          });
        }
      }

      const transition = await tx.ticketHold.updateMany({
        where: {
          id: hold.id,
          status: "ACTIVE",
          expiresAt: { gt: now }
        },
        data: {
          status: "CONSUMED",
          consumedAt: now,
          consumptionReference: input.commerceReservationReference
        }
      });
      if (transition.count !== 1) {
        fail(
          "TICKET_HOLD_NOT_CONSUMABLE",
          "The ticket hold changed before it could be consumed"
        );
      }

      await tx.issuedTicket.createMany({ data: ticketsToCreate });
      await tx.auditLog.create({
        data: {
          actorType: "system",
          action: "ticketing.hold.consumed_and_tickets_issued",
          resourceType: "ticket_hold",
          resourceId: hold.id,
          metadata: {
            eventId: hold.eventId,
            commerceOrderReference: input.commerceOrderReference,
            commerceReservationReference: input.commerceReservationReference,
            ticketCount: ticketsToCreate.length,
            ticketIds: ticketsToCreate.map((ticket) => ticket.id)
          }
        }
      });
      await tx.outboxMessage.create({
        data: {
          aggregateType: "ticket_hold",
          aggregateId: hold.id,
          eventType: "TicketIssued",
          deduplicationKey: `ticket-issued:${hold.id}`,
          payload: {
            eventId: hold.eventId,
            holdId: hold.id,
            commerceOrderReference: input.commerceOrderReference,
            commerceReservationReference: input.commerceReservationReference,
            ticketIds: ticketsToCreate.map((ticket) => ticket.id)
          }
        }
      });

      return {
        holdId: hold.id,
        status: "CONSUMED" as const,
        tickets: ticketsToCreate.map((ticket) => ({
          id: ticket.id,
          publicReference: ticket.publicReference,
          eventId: ticket.eventId,
          ticketTypeId: ticket.ticketTypeId,
          unitNumber: ticket.unitNumber,
          status: "ACTIVE" as const,
          credential: createTicketCredential({
            ticketId: ticket.id,
            eventId: ticket.eventId,
            ticketTypeId: ticket.ticketTypeId,
            unitNumber: ticket.unitNumber,
            keyVersion
          })
        }))
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }
  );
}


type CustomerTicketCursor = {
  holderUserId: string;
  issuedAt: string;
  id: string;
};

function encodeCustomerTicketCursor(cursor: CustomerTicketCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeCustomerTicketCursor(
  value: string,
  holderUserId: string
): CustomerTicketCursor {
  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8")
    ) as Partial<CustomerTicketCursor>;
    if (
      parsed.holderUserId !== holderUserId ||
      typeof parsed.issuedAt !== "string" ||
      !Number.isFinite(Date.parse(parsed.issuedAt)) ||
      typeof parsed.id !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(parsed.id)
    ) {
      throw new Error("Invalid cursor");
    }
    return parsed as CustomerTicketCursor;
  } catch {
    throw new AppError(
      "CUSTOMER_TICKET_CURSOR_INVALID",
      "The ticket pagination cursor is invalid",
      400
    );
  }
}

export async function listCustomerTickets(input: {
  holderUserId: string;
  cursor?: string;
  limit: number;
}) {
  const cursor = input.cursor
    ? decodeCustomerTicketCursor(input.cursor, input.holderUserId)
    : null;
  const rows = await prisma.issuedTicket.findMany({
    where: {
      holderUserId: input.holderUserId,
      ...(cursor
        ? {
            OR: [
              { issuedAt: { lt: new Date(cursor.issuedAt) } },
              {
                issuedAt: new Date(cursor.issuedAt),
                id: { lt: cursor.id }
              }
            ]
          }
        : {})
    },
    select: {
      id: true,
      publicReference: true,
      eventId: true,
      ticketNameSnapshot: true,
      admissionClassSnapshot: true,
      status: true,
      issuedAt: true,
      event: {
        select: {
          title: true,
          schedules: {
            select: { startsAt: true },
            orderBy: { startsAt: "asc" },
            take: 1
          }
        }
      }
    },
    orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
    take: input.limit + 1
  });
  const hasMore = rows.length > input.limit;
  const items = hasMore ? rows.slice(0, input.limit) : rows;
  const last = items.at(-1);
  return {
    items: items.map((ticket) => ({
      id: ticket.id,
      publicReference: ticket.publicReference,
      eventId: ticket.eventId,
      eventTitle: ticket.event.title,
      eventStartsAt: ticket.event.schedules[0]?.startsAt ?? null,
      ticketName: ticket.ticketNameSnapshot,
      admissionClass: ticket.admissionClassSnapshot,
      status: ticket.status,
      issuedAt: ticket.issuedAt
    })),
    pageInfo: {
      hasMore,
      nextCursor:
        hasMore && last
          ? encodeCustomerTicketCursor({
              holderUserId: input.holderUserId,
              issuedAt: last.issuedAt.toISOString(),
              id: last.id
            })
          : null
    }
  };
}

export async function getCustomerTicketCredential(input: {
  ticketId: string;
  holderUserId: string;
}) {
  const ticket = await prisma.issuedTicket.findFirst({
    where: { id: input.ticketId, holderUserId: input.holderUserId },
    select: {
      id: true,
      publicReference: true,
      eventId: true,
      ticketTypeId: true,
      unitNumber: true,
      credentialKeyVersion: true,
      status: true
    }
  });
  if (!ticket) {
    throw new AppError("TICKET_NOT_FOUND", "Ticket was not found", 404);
  }
  if (ticket.status !== "ACTIVE") {
    throw new AppError(
      "TICKET_CREDENTIAL_UNAVAILABLE",
      "A revoked ticket cannot receive an admission credential",
      409
    );
  }
  return {
    ticketId: ticket.id,
    publicReference: ticket.publicReference,
    credential: createTicketCredential({
      ticketId: ticket.id,
      eventId: ticket.eventId,
      ticketTypeId: ticket.ticketTypeId,
      unitNumber: ticket.unitNumber,
      keyVersion: ticket.credentialKeyVersion
    })
  };
}
