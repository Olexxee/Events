import type {
  OrganizationMembershipRole,
  Prisma,
  VybeProviderEntityStatus,
} from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import type { AuthPrincipal } from "../../shared/security/auth.types.js";
import { assertOrganizationAuthority } from "../organizations/organizations.contracts.js";
import { assertProviderEntityAuthority } from "./vybe-provider-entity.authorization.js";

type ProviderPrincipal = Pick<AuthPrincipal, "subjectId" | "subjectType">;

type OrganizationProviderAuthority = {
  kind: "ORGANIZATION";
  providerProfileId: string;
  organizationId: string;
};

type EntityProviderAuthority = {
  kind: "PROVIDER_ENTITY";
  providerProfileId: string;
  providerEntityId: string;
  entity: Awaited<ReturnType<typeof assertProviderEntityAuthority>>;
};

export type VybeProviderProfileAuthority =
  | OrganizationProviderAuthority
  | EntityProviderAuthority;

/**
 * Resolves one provider profile to its authoritative owner and verifies that
 * the authenticated principal may manage it.
 *
 * A provider profile must have exactly one owner. Organization-backed profiles
 * retain the existing OWNER/ADMIN membership policy; Provider Entity profiles
 * use the accountable controller policy. Service principals are not accepted
 * by this user-management contract.
 */
export async function assertVybeProviderProfileAuthority(
  tx: Prisma.TransactionClient,
  input: {
    providerProfileId: string;
    principal: ProviderPrincipal;
    allowedEntityStatuses: readonly VybeProviderEntityStatus[];
    allowedOrganizationRoles?: OrganizationMembershipRole[];
  }
): Promise<VybeProviderProfileAuthority> {
  if (input.principal.subjectType !== "user") {
    throw new AppError(
      "VYBE_PROVIDER_AUTHORITY_REQUIRED",
      "An authenticated provider controller is required",
      403
    );
  }

  const profile = await tx.vybeProviderProfile.findUnique({
    where: { id: input.providerProfileId },
    select: {
      id: true,
      organizationId: true,
      providerEntityId: true,
    },
  });

  if (!profile) {
    throw new AppError(
      "VYBE_PROVIDER_PROFILE_NOT_FOUND",
      "Provider profile was not found",
      404
    );
  }

  const hasOrganizationOwner = Boolean(profile.organizationId);
  const hasEntityOwner = Boolean(profile.providerEntityId);

  if (hasOrganizationOwner === hasEntityOwner) {
    throw new AppError(
      "VYBE_PROVIDER_PROFILE_OWNERSHIP_INVALID",
      "Provider profile must belong to exactly one provider owner",
      409
    );
  }

  if (profile.organizationId) {
    await assertOrganizationAuthority(tx, {
      organizationId: profile.organizationId,
      userId: input.principal.subjectId,
      allowedRoles: input.allowedOrganizationRoles ?? ["OWNER", "ADMIN"],
    });

    return {
      kind: "ORGANIZATION",
      providerProfileId: profile.id,
      organizationId: profile.organizationId,
    };
  }

  const entity = await assertProviderEntityAuthority(tx, {
    providerEntityId: profile.providerEntityId!,
    principal: input.principal,
    allowedStatuses: input.allowedEntityStatuses,
  });

  return {
    kind: "PROVIDER_ENTITY",
    providerProfileId: profile.id,
    providerEntityId: entity.id,
    entity,
  };
}
