import {
  decideOrganizerApplication as decideApplication,
  listMyOrganizerApplications,
  listOrganizationOrganizerApplications,
  listOrganizerApplications,
  submitOrganizerApplication
} from "./organizers.db.js";

export async function applyForOrganizerAccess(input: {
  organizationId: string;
  applicantUserId: string;
  applicationMessage: string;
  websiteUrl?: string;
}) {
  return submitOrganizerApplication(input);
}

export async function getMyOrganizerApplications(userId: string) {
  return listMyOrganizerApplications(userId);
}

export async function getOrganizerApplications(input: {
  limit: number;
  cursor?: string;
}) {
  return listOrganizerApplications(input);
}

export async function reviewOrganizerApplication(input: {
  applicationId: string;
  reviewerUserId: string;
  decision: "APPROVED" | "REJECTED";
  reason: string;
}) {
  return decideApplication(input);
}

export async function getOrganizationOrganizerApplications(input: {
  organizationId: string;
  actorUserId: string;
}) {
  return listOrganizationOrganizerApplications(input);
}
