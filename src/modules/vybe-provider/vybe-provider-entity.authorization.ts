import type {
  Prisma,
  VybeProviderEntityStatus
} from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";

/**
 * Resolve Provider Entity authority from the entity's accountable controller.
 *
 * This deliberately does not inspect Organization memberships or platform
 * permissions. Callers must provide the statuses permitted for the operation;
 * entity ownership alone never overrides a suspended or closed state.
 *
 * The authenticated User ID must come from the trusted request principal.
 */
export async function assertProviderEntityAuthority(
  tx: Prisma.TransactionClient,
  input: {
    providerEntityId: string;
    userId: string;
    allowedStatuses: readonly VybeProviderEntityStatus[];
  }
) {
  const entity = await tx.vybeProviderEntity.findFirst({
    where: {
      id: input.providerEntityId,
      OR: [
        {
          ownershipType: "INDIVIDUAL",
          individualOwnerUserId: input.userId
        },
        {
          ownershipType: "BUSINESS",
          representativeUserId: input.userId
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
