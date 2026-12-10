import type { Prisma, VybeCategory } from "@prisma/client";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";
import { assertOrganizationAuthority } from "../organizations/organizations.contracts.js";

type Readiness = {
  offeringId: string;
  category: VybeCategory;
  ready: boolean;
  blockers: string[];
  checkedAt: Date;
};

function addPoolReadiness(
  blockers: string[],
  pool: {
    status: string;
    allocatedQuantity: number;
    committedQuantity: number;
    holds: { quantity: number }[];
  } | null
) {
  if (!pool || pool.status !== "ACTIVE") {
    blockers.push("ACTIVE_QUANTITY_POOL_REQUIRED");
    return;
  }
  const held = pool.holds.reduce((sum, hold) => sum + hold.quantity, 0);
  if (pool.allocatedQuantity - pool.committedQuantity - held <= 0) {
    blockers.push("QUANTITY_POOL_HAS_NO_AVAILABLE_UNITS");
  }
}

async function hasAvailableQuantityPool(
  tx: Prisma.TransactionClient,
  offeringId: string,
  now: Date
) {
  const pool = await tx.vybeInventoryPool.findUnique({
    where: { offeringId },
    include: {
      holds: {
        where: { status: "ACTIVE", expiresAt: { gt: now } },
        select: { quantity: true }
      }
    }
  });
  const blockers: string[] = [];
  addPoolReadiness(blockers, pool);
  return blockers.length === 0;
}

async function hasFutureCapacity(
  tx: Prisma.TransactionClient,
  offeringId: string,
  now: Date
) {
  const occurrences = await tx.vybeTimeSlotOccurrence.findMany({
    where: {
      offeringId,
      status: "ACTIVE",
      inventoryMode: "CAPACITY",
      serviceStartsAt: { gt: now },
      blockedStartsAt: { gt: now }
    },
    include: {
      capacity: true,
      holds: {
        where: {
          status: "ACTIVE",
          expiresAt: { gt: now },
          capacityQuantity: { not: null }
        },
        select: { capacityQuantity: true }
      }
    }
  });
  return occurrences.some((occurrence) => {
    if (!occurrence.capacity) return false;
    const held = occurrence.holds.reduce(
      (sum, hold) => sum + (hold.capacityQuantity ?? 0),
      0
    );
    return (
      occurrence.capacity.capacity -
        occurrence.capacity.committedQuantity -
        held >
      0
    );
  });
}

async function hasFutureExclusiveResource(
  tx: Prisma.TransactionClient,
  offeringId: string,
  now: Date
) {
  const occurrences = await tx.vybeTimeSlotOccurrence.findMany({
    where: {
      offeringId,
      status: "ACTIVE",
      inventoryMode: "EXCLUSIVE",
      serviceStartsAt: { gt: now },
      blockedStartsAt: { gt: now },
      resourceGroup: { is: { isActive: true } }
    },
    include: {
      resourceGroup: {
        include: {
          members: {
            include: {
              resource: {
                include: {
                  holds: {
                    where: {
                      status: "ACTIVE",
                      expiresAt: { gt: now }
                    },
                    select: { blockedStartsAt: true, blockedEndsAt: true }
                  },
                  occupancies: {
                    where: { status: { in: ["HELD", "COMMITTED"] } },
                    select: { blockedStartsAt: true, blockedEndsAt: true }
                  }
                }
              }
            }
          }
        }
      }
    }
  });
  return occurrences.some((occurrence) => {
    const group = occurrence.resourceGroup;
    if (!group?.isActive) return false;
    if (group.validFrom && group.validFrom > occurrence.blockedStartsAt) {
      return false;
    }
    if (group.validUntil && group.validUntil <= occurrence.blockedEndsAt) {
      return false;
    }
    const members = group.members;
    return members.some((member) => {
      if (!member.resource.isActive) return false;
      if (member.validFrom && member.validFrom > occurrence.blockedStartsAt) {
        return false;
      }
      if (member.validUntil && member.validUntil <= occurrence.blockedEndsAt) {
        return false;
      }
      const overlaps = (window: {
        blockedStartsAt: Date;
        blockedEndsAt: Date;
      }) =>
        window.blockedStartsAt < occurrence.blockedEndsAt &&
        window.blockedEndsAt > occurrence.blockedStartsAt;
      const held = member.resource.holds.some(overlaps);
      const occupied = member.resource.occupancies.some(overlaps);
      return !held && !occupied;
    });
  });
}

async function getSupplyBlockers(
  tx: Prisma.TransactionClient,
  offeringId: string,
  category: VybeCategory,
  now: Date
) {
  const blockers: string[] = [];

  if (category === "ACCOMMODATION") {
    const roomCategory = await tx.vybeAccommodationRoomCategory.findUnique({
      where: { offeringId },
      include: {
        property: { select: { status: true } },
        allocations: {
          where: { status: "ACTIVE", releaseCutoffAt: { gt: now } },
          include: {
            nights: {
              where: {
                stayDate: {
                  gte: new Date(
                    Date.UTC(
                      now.getUTCFullYear(),
                      now.getUTCMonth(),
                      now.getUTCDate()
                    )
                  )
                }
              },
              select: {
                id: true,
                allocatedQuantity: true,
                committedQuantity: true
              }
            }
          }
        }
      }
    });
    if (
      !roomCategory ||
      roomCategory.status !== "ACTIVE" ||
      roomCategory.property.status !== "ACTIVE"
    ) {
      blockers.push("ACTIVE_ROOM_CATEGORY_AND_PROPERTY_REQUIRED");
      return blockers;
    }
    let availableNightFound = false;
    for (const allocation of roomCategory.allocations) {
      for (const night of allocation.nights) {
        const held = await tx.vybeAccommodationHoldNight.aggregate({
          where: {
            allocationNightId: night.id,
            hold: { is: { status: "ACTIVE", expiresAt: { gt: now } } }
          },
          _sum: { quantity: true }
        });
        if (
          night.allocatedQuantity -
            night.committedQuantity -
            (held._sum.quantity ?? 0) >
          0
        ) {
          availableNightFound = true;
          break;
        }
      }
      if (availableNightFound) break;
    }
    if (!availableNightFound) {
      blockers.push("FUTURE_ROOM_NIGHT_CAPACITY_REQUIRED");
    }
    return blockers;
  }

  if (category === "DRINKS") {
    const variants = await tx.vybeSellableVariant.findMany({
      where: { offeringId, status: "ACTIVE" },
      include: {
        stockBalances: {
          include: { location: { select: { status: true } } }
        }
      }
    });
    const hasStock = variants.some((variant) =>
      variant.stockBalances.some(
        (balance) =>
          balance.location.status === "ACTIVE" &&
          balance.onHandQuantity -
            balance.quarantinedQuantity -
            balance.heldQuantity -
            balance.committedQuantity >
            0
      )
    );
    if (!hasStock) {
      blockers.push("ACTIVE_VARIANT_WITH_AVAILABLE_STOCK_REQUIRED");
    }
    return blockers;
  }

  if (category === "DINING") {
    const capacityReady = await hasFutureCapacity(tx, offeringId, now);
    const quantityReady = await hasAvailableQuantityPool(tx, offeringId, now);
    if (!capacityReady && !quantityReady) {
      blockers.push("FUTURE_SERVICE_CAPACITY_OR_PREPARED_QUANTITY_REQUIRED");
    }
    return blockers;
  }

  if (category === "TABLES_LOUNGES") {
    const resourceReady = await hasFutureExclusiveResource(tx, offeringId, now);
    const capacityReady = await hasFutureCapacity(tx, offeringId, now);
    if (!resourceReady && !capacityReady) {
      blockers.push("FUTURE_RESOURCE_OR_CAPACITY_REQUIRED");
    }
    return blockers;
  }

  const capacityReady = await hasFutureCapacity(tx, offeringId, now);
  const quantityReady = await hasAvailableQuantityPool(tx, offeringId, now);
  if (!capacityReady && !quantityReady) {
    blockers.push("FUTURE_CAPACITY_OR_QUANTITY_POOL_REQUIRED");
  }
  return blockers;
}

export async function getVybeOfferingSupplyReadiness(
  tx: Prisma.TransactionClient,
  offeringId: string
): Promise<Readiness> {
  const offering = await tx.vybeOffering.findUnique({
    where: { id: offeringId },
    select: { id: true, category: true }
  });
  if (!offering) {
    throw new AppError(
      "VYBE_OFFERING_NOT_FOUND",
      "Offering was not found",
      404
    );
  }
  const checkedAt = new Date();
  const blockers = await getSupplyBlockers(
    tx,
    offering.id,
    offering.category,
    checkedAt
  );
  return {
    offeringId: offering.id,
    category: offering.category,
    ready: blockers.length === 0,
    blockers,
    checkedAt
  };
}

export async function getManagedVybeOfferingSupplyReadiness(input: {
  organizationId: string;
  actorUserId: string;
  offeringId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await assertOrganizationAuthority(tx, {
      organizationId: input.organizationId,
      userId: input.actorUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });
    const offering = await tx.vybeOffering.findFirst({
      where: {
        id: input.offeringId,
        providerProfile: { is: { organizationId: input.organizationId } }
      },
      select: { id: true }
    });
    if (!offering) {
      throw new AppError(
        "VYBE_OFFERING_NOT_FOUND",
        "Offering was not found",
        404
      );
    }
    return getVybeOfferingSupplyReadiness(tx, offering.id);
  });
}
