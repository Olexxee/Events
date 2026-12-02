import { describe, expect, it } from "vitest";
import {
  allowedTicketGrantSources,
  isTicketGrantSourceAllowed,
  requiresTicketAccessGrant
} from "../src/modules/ticketing/ticketing.access.js";

const visibilities = ["PUBLIC", "PRIVATE", "INVITATION_ONLY"] as const;
const policies = ["OPEN", "APPROVAL_REQUIRED", "INVITATION_ONLY"] as const;
const sources = ["INVITATION", "PLATFORM", "ORGANIZER", "OTHER"] as const;

describe("ticket access eligibility", () => {
  it.each(visibilities.flatMap((visibility) =>
    policies.map((accessPolicy) => ({ visibility, accessPolicy }))
  ))("uses consistent eligibility for $visibility and $accessPolicy", (config) => {
    const requiresGrant = config.accessPolicy !== "OPEN" || config.visibility === "INVITATION_ONLY";
    const restrictsSource = config.visibility === "INVITATION_ONLY" || config.accessPolicy === "INVITATION_ONLY";

    expect(requiresTicketAccessGrant(config)).toBe(requiresGrant);
    expect(allowedTicketGrantSources(config)).toEqual(
      restrictsSource ? ["INVITATION", "PLATFORM"] : null
    );
    for (const source of sources) {
      expect(isTicketGrantSourceAllowed(config, source)).toBe(
        !restrictsSource || source === "INVITATION" || source === "PLATFORM"
      );
    }
  });
});
