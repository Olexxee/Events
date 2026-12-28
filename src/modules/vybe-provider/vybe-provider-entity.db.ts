import type { VybeProviderEntityStatus } from "@prisma/client";
import type { AuthPrincipal } from "../../shared/security/auth.types.js";
import { getPrismaClient } from "../../infrastructure/database/prisma.js";
import { AppError } from "../../shared/errors/app-error.js";
import { assertProviderEntityAuthority } from "./vybe-provider-entity.authorization.js";

type Principal = Pick<AuthPrincipal, "subjectId" | "subjectType">;

const READABLE_STATUSES: VybeProviderEntityStatus[] = [
  "DRAFT",
  "SUBMITTED",
  "ACTIVE",
  "SUSPENDED",
  "CLOSED"
];

function requireUserPrincipal(principal: Principal) {
  if (principal.subjectType !== "user") {
    throw new AppError(
      "PROVIDER_ENTITY_ACCESS_DENIED",
      "A user account is required to manage a Provider Entity",
      404
    );
  }
}

export async function createProviderEntityDraft(input: {
  principal: Principal;
  ownershipType: "INDIVIDUAL" | "BUSINESS";
  displayName: string;
  businessLegalName?: string;
  businessJurisdiction?: string;
  businessRegistrationIdentifier?: string;
}) {
  requireUserPrincipal(input.principal);
  const prisma = getPrismaClient();

  try {
    return await prisma.vybeProviderEntity.create({
      data: {
        ownershipType: input.ownershipType,
        displayName: input.displayName,
        ...(input.ownershipType === "INDIVIDUAL"
          ? { individualOwnerUserId: input.principal.subjectId }
          : {
              businessLegalName: input.businessLegalName ?? null,
              businessJurisdiction: input.businessJurisdiction ?? null,
              businessRegistrationIdentifier:
                input.businessRegistrationIdentifier ?? null,
              representativeUserId: input.principal.subjectId
            }),
        profile: { create: {} }
      },
      include: { profile: { select: { id: true } } }
    });
  } catch (error) {
    if (
      input.ownershipType === "INDIVIDUAL" &&
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new AppError(
        "PROVIDER_INDIVIDUAL_ENTITY_ALREADY_EXISTS",
        "A non-closed individual Provider Entity already exists for this account",
        409
      );
    }
    throw error;
  }
}

export async function listMyProviderEntities(principal: Principal) {
  requireUserPrincipal(principal);
  return getPrismaClient().vybeProviderEntity.findMany({
    where: {
      OR: [
        { individualOwnerUserId: principal.subjectId },
        { representativeUserId: principal.subjectId }
      ]
    },
    include: { profile: { select: { id: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }]
  });
}

export async function getMyProviderEntity(input: {
  principal: Principal;
  providerEntityId: string;
}) {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const entity = await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: input.principal,
      allowedStatuses: READABLE_STATUSES
    });
    return tx.vybeProviderEntity.findUniqueOrThrow({
      where: { id: entity.id },
      include: { profile: { select: { id: true } } }
    });
  });
}

export async function updateMyProviderEntityDraft(input: {
  principal: Principal;
  providerEntityId: string;
  expectedVersion: number;
  displayName?: string;
  businessLegalName?: string;
  businessJurisdiction?: string;
  businessRegistrationIdentifier?: string | null;
}) {
  const prisma = getPrismaClient();

  return prisma.$transaction(async (tx) => {
    const entity = await assertProviderEntityAuthority(tx, {
      providerEntityId: input.providerEntityId,
      principal: input.principal,
      allowedStatuses: ["DRAFT"]
    });

    if (
      entity.ownershipType === "INDIVIDUAL" &&
      (input.businessLegalName !== undefined ||
        input.businessJurisdiction !== undefined ||
        input.businessRegistrationIdentifier !== undefined)
    ) {
      throw new AppError(
        "PROVIDER_ENTITY_UPDATE_INVALID",
        "Business registration fields cannot be set on an individual Provider Entity",
        400
      );
    }

    const changed = await tx.vybeProviderEntity.updateMany({
      where: {
        id: entity.id,
        version: input.expectedVersion,
        status: "DRAFT"
      },
      data: {
        ...(input.displayName !== undefined
          ? { displayName: input.displayName }
          : {}),
        ...(input.businessLegalName !== undefined
          ? { businessLegalName: input.businessLegalName }
          : {}),
        ...(input.businessJurisdiction !== undefined
          ? { businessJurisdiction: input.businessJurisdiction }
          : {}),
        ...(input.businessRegistrationIdentifier !== undefined
          ? {
              businessRegistrationIdentifier:
                input.businessRegistrationIdentifier
            }
          : {}),
        version: { increment: 1 }
      }
    });

    if (changed.count !== 1) {
      throw new AppError(
        "PROVIDER_ENTITY_VERSION_CONFLICT",
        "This Provider Entity draft changed. Reload it before saving again.",
        409
      );
    }

    return tx.vybeProviderEntity.findUniqueOrThrow({
      where: { id: entity.id }
    });
  });
}
