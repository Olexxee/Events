import type { OrganizerApplicationStatus, Prisma } from "@prisma/client";

const AUTHORIZATION_STATUSES: OrganizerApplicationStatus[] = [
  "APPROVED",
  "SUSPENDED",
  "REVOKED"
];

/**
 * Resolve the organization's effective organizer authorization independently
 * from its latest application submission. A rejection, withdrawal or pending
 * resubmission does not revoke an existing approval; only a later explicit
 * suspension or revocation changes that authorization state.
 */
export async function getOrganizerAuthorizationState(
  tx: Prisma.TransactionClient,
  organizationId: string
) {
  return tx.organizerApplication.findFirst({
    where: {
      organizationId,
      status: { in: AUTHORIZATION_STATUSES }
    },
    orderBy: [
      { reviewedAt: { sort: "desc", nulls: "last" } },
      { submittedAt: "desc" },
      { id: "desc" }
    ],
    select: { id: true, status: true, reviewedAt: true }
  });
}
