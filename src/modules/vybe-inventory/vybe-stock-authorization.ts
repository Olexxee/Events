import type { Prisma } from "@prisma/client";
import type { AuthPrincipal } from "../../shared/security/auth.types.js";
import { AppError } from "../../shared/errors/app-error.js";
import { assertOrganizationAuthority } from "../organizations/organizations.contracts.js";
import { assertVybeProviderProfileAuthority } from "../vybe-provider/vybe-provider-principal.authorization.js";
import { assertActiveVerifiedAccount } from "../identity/identity.contracts.js";

export type VybeStockPrincipal = Pick<
  AuthPrincipal,
  "subjectId" | "subjectType"
>;

export type VybeStockOwnerInput =
  | { providerProfileId: string; principal: VybeStockPrincipal }
  | { organizationId: string; actorUserId: string };

export async function resolveVybeStockProviderProfile(
  tx: Prisma.TransactionClient,
  input: VybeStockOwnerInput
) {
  if ("organizationId" in input) {
    await assertOrganizationAuthority(tx, {
      organizationId: input.organizationId,
      userId: input.actorUserId,
      allowedRoles: ["OWNER", "ADMIN"]
    });
  }

  const principal =
    "principal" in input
      ? input.principal
      : { subjectId: input.actorUserId, subjectType: "user" as const };

  const profile =
    "providerProfileId" in input
      ? await tx.vybeProviderProfile.findUnique({
          where: { id: input.providerProfileId },
          select: { id: true }
        })
      : await tx.vybeProviderProfile.findUnique({
          where: { organizationId: input.organizationId },
          select: { id: true }
        });

  if (!profile) {
    throw new AppError(
      "VYBE_PROVIDER_PROFILE_REQUIRED",
      "An active Vybe provider profile is required",
      403
    );
  }

  const authority = await assertVybeProviderProfileAuthority(tx, {
    providerProfileId: profile.id,
    principal,
    allowedEntityStatuses: ["ACTIVE"]
  });
  if (authority.kind === "PROVIDER_ENTITY") {
    await assertActiveVerifiedAccount(tx, principal.subjectId);
  }

  return tx.vybeProviderProfile.findUniqueOrThrow({
    where: { id: profile.id },
    include: {
      approvals: {
        where: {
          status: "ACTIVE",
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
        }
      }
    }
  });
}

export function stockPrincipal(input: VybeStockOwnerInput): VybeStockPrincipal {
  return "principal" in input
    ? input.principal
    : { subjectId: input.actorUserId, subjectType: "user" };
}
