export type TicketEventVisibility = "PUBLIC" | "PRIVATE" | "INVITATION_ONLY";
export type TicketEventAccessPolicy = "OPEN" | "APPROVAL_REQUIRED" | "INVITATION_ONLY";
export type TicketGrantSource = "INVITATION" | "PLATFORM" | "ORGANIZER" | "OTHER";

export interface TicketAccessConfiguration {
  visibility: TicketEventVisibility;
  accessPolicy: TicketEventAccessPolicy;
}

export function requiresTicketAccessGrant(config: TicketAccessConfiguration): boolean {
  return config.accessPolicy !== "OPEN" || config.visibility === "INVITATION_ONLY";
}

export function allowedTicketGrantSources(
  config: TicketAccessConfiguration
): readonly TicketGrantSource[] | null {
  return config.visibility === "INVITATION_ONLY" || config.accessPolicy === "INVITATION_ONLY"
    ? ["INVITATION", "PLATFORM"]
    : null;
}

export function isTicketGrantSourceAllowed(
  config: TicketAccessConfiguration,
  source: TicketGrantSource
): boolean {
  const allowed = allowedTicketGrantSources(config);
  return allowed === null || allowed.includes(source);
}
