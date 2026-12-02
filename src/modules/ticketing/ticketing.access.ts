export type TicketEventVisibility =
  | "PUBLIC"
  | "UNLISTED"
  | "INVITATION_ONLY";
export type TicketEventAccessPolicy =
  | "OPEN"
  | "APPROVAL_REQUIRED"
  | "INVITATION_ONLY";

export interface TicketAccessConfiguration {
  visibility: TicketEventVisibility;
  accessPolicy: TicketEventAccessPolicy;
}

export function requiresTicketAccessGrant(
  config: TicketAccessConfiguration
): boolean {
  return (
    config.accessPolicy !== "OPEN" ||
    config.visibility === "INVITATION_ONLY"
  );
}

export function allowedTicketGrantSources(
  config: TicketAccessConfiguration
): readonly ("INVITATION" | "PLATFORM")[] | null {
  return config.visibility === "INVITATION_ONLY" ||
    config.accessPolicy === "INVITATION_ONLY"
    ? ["INVITATION", "PLATFORM"]
    : null;
}
