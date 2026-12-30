import {
  submitProviderEntityApplications as submitProviderEntityApplicationsDb,
  reviewProviderEntityApplication as reviewProviderEntityApplicationDb,
  respondToProviderEntityApplication as respondToProviderEntityApplicationDb,
  listProviderEntityApplications as listProviderEntityApplicationsDb,
  listProviderEntityApplicationReviewQueue as listProviderEntityApplicationReviewQueueDb
} from "./vybe-provider-entity-application.db.js";
import {
  addProviderApplicationEvidence,
  changeProviderApprovalStatus,
  listMyProviderApplications,
  listOrganizationProviderApplications,
  listOrganizationProviderApprovals,
  listProviderApplications,
  getProviderEvidenceForApplicantDownload as getProviderEvidenceForApplicantDownloadDb,
  getProviderEvidenceForReviewerDownload as getProviderEvidenceForReviewerDownloadDb,
  recordProviderEvidenceAccessDenied as recordProviderEvidenceAccessDeniedDb,
  reviewProviderApplication,
  submitProviderApplication,
  submitProviderApplications
} from "./vybe-provider.db.js";

export async function applyToBecomeVybeProvider(
  input: Parameters<typeof submitProviderApplication>[0]
) {
  return submitProviderApplication(input);
}

export async function applyToBecomeVybeProviders(
  input: Parameters<typeof submitProviderApplications>[0]
) {
  return submitProviderApplications(input);
}

export async function getMyVybeProviderApplications(userId: string) {
  return listMyProviderApplications(userId);
}

export async function getVybeProviderApplicationQueue(input: {
  limit: number;
  cursor?: string;
}) {
  return listProviderApplications(input);
}

export async function decideVybeProviderApplication(
  input: Parameters<typeof reviewProviderApplication>[0]
) {
  return reviewProviderApplication(input);
}

export async function submitAdditionalVybeProviderEvidence(
  input: Parameters<typeof addProviderApplicationEvidence>[0]
) {
  return addProviderApplicationEvidence(input);
}

export async function updateVybeProviderApprovalStatus(
  input: Parameters<typeof changeProviderApprovalStatus>[0]
) {
  return changeProviderApprovalStatus(input);
}

export async function getOrganizationVybeProviderApplications(input: {
  organizationId: string;
  actorUserId: string;
}) {
  return listOrganizationProviderApplications(input);
}

export async function getOrganizationVybeProviderApprovals(input: {
  organizationId: string;
  actorUserId: string;
}) {
  return listOrganizationProviderApprovals(input);
}

export async function getProviderEvidenceForApplicantDownload(
  input: Parameters<typeof getProviderEvidenceForApplicantDownloadDb>[0]
) {
  return getProviderEvidenceForApplicantDownloadDb(input);
}

export async function getProviderEvidenceForReviewerDownload(
  input: Parameters<typeof getProviderEvidenceForReviewerDownloadDb>[0]
) {
  return getProviderEvidenceForReviewerDownloadDb(input);
}

export async function recordProviderEvidenceAccessDenied(
  input: Parameters<typeof recordProviderEvidenceAccessDeniedDb>[0]
) {
  return recordProviderEvidenceAccessDeniedDb(input);
}

export async function applyToBecomeVybeProviderEntity(
  input: Parameters<typeof submitProviderEntityApplicationsDb>[0]
) {
  return submitProviderEntityApplicationsDb(input);
}

export async function decideVybeProviderEntityApplication(
  input: Parameters<typeof reviewProviderEntityApplicationDb>[0]
) {
  return reviewProviderEntityApplicationDb(input);
}

export async function respondToVybeProviderEntityApplication(
  input: Parameters<typeof respondToProviderEntityApplicationDb>[0]
) {
  return respondToProviderEntityApplicationDb(input);
}

export async function getProviderEntityApplicationReviewQueue(input: {
  limit: number;
  cursor?: string;
  providerEntityId?: string;
}) {
  return listProviderEntityApplicationReviewQueueDb(input);
}

export async function getProviderEntityApplications(
  input: Parameters<typeof listProviderEntityApplicationsDb>[0]
) {
  return listProviderEntityApplicationsDb(input);
}
