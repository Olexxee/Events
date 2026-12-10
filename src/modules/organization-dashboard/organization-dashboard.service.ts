import { getOrganizationDashboard as readDashboard } from "./organization-dashboard.db.js";

export async function getOrganizationDashboard(input: {
  organizationId: string;
  userId: string;
}) {
  return readDashboard(input);
}
