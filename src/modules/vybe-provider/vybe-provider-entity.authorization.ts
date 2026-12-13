import type {
  Prisma,
  VybeProviderEntityStatus
} from "@prisma/client";
import type { AuthPrincipal } from "../../shared/security/auth.types.js";
import { AppError } from "../../shared/errors/app-error.js";

/**
 * Resolve Provider Entity authority from the entity's accountable controller.
 *
 * This deliberately does not inspect Organization memberships or platform
 * permissions. Callers must provide the statuses permitted for the operation;
 * entity ownership alone never overrides a suspended or closed state.
 */
export async function assertProviderEntityAuthority(
  tx: Prisma.TransactionClient,
  input: {
    providerEntityId: string;
    principal: Pick<AuthPrincipal, "subjectId" | "subjectType">;
    allowedStatuses: readonly VybeProviderEntityStatus[];
  }
) {
  if (input.principal.subjectType !== "user") {
    throw new AppError(
      "PROVIDER_ENTITY_ACCESS_DENIED",
      "You do not have authority to access this Provider Entity",
      404
    );
  }

  const entity = await tx.vybeProviderEntity.findFirst({
    where: {
      id: input.providerEntityId,
      OR: [
        {
          ownershipType: "INDIVIDUAL",
          individualOwnerUserId: input.principal.subjectId
        },
        {
          ownershipType: "BUSINESS",
          representativeUserId: input.principal.subjectId
        }
      ]
    }
  });

  // Return the same response for an unknown entity and an entity controlled
  // by another User to avoid exposing Provider Entity existence.
  if (!entity) {
    throw new AppError(
      "PROVIDER_ENTITY_ACCESS_DENIED",
      "You do not have authority to access this Provider Entity",
      404
    );
  }

  if (!input.allowedStatuses.includes(entity.status)) {
    throw new AppError(
      "PROVIDER_ENTITY_STATUS_RESTRICTED",
      "This Provider Entity is not in a state that permits this operation",
      409
    );
  }

  return entity;
}
