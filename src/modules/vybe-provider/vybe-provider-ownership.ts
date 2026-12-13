import { AppError } from "../../shared/errors/app-error.js";

export function requireOrganizationScope(
  organizationId: string | null | undefined
): string {
  if (!organizationId) {
    throw new AppError(
      "ORGANIZATION_SCOPE_REQUIRED",
      "This workflow only supports Organization-owned records; Provider Entity authorization has not been enabled here yet.",
      409
    );
  }
  return organizationId;
}
