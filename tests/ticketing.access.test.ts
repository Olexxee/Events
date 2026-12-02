import { describe, expect, it } from "vitest";
import {
  allowedTicketGrantSources,
  requiresTicketAccessGrant
} from "../src/modules/ticketing/ticketing.access.js";

const visibilities = ["PUBLIC", "UNLISTED", "INVITATION_ONLY"] as const;
const policies = ["OPEN", "APPROVAL_REQUIRED", "INVITATION_ONLY"] as const;
const grantSources = ["INVITATION", "PLATFORM", "ACCESS_REQUEST"] as const;

describe("ticket access eligibility", () => {
  it.each(
    visibilities.flatMap((visibility) =>
      policies.map((accessPolicy) => ({ visibility, accessPolicy }))
    )
  )(
    "uses consistent eligibility for $visibility and $accessPolicy",
    (config) => {
      const requiresGrant =
        config.accessPolicy !== "OPEN" ||
        config.visibility === "INVITATION_ONLY";
      const restrictsSource =
        config.visibility === "INVITATION_ONLY" ||
        config.accessPolicy === "INVITATION_ONLY";
      const allowedSources = allowedTicketGrantSources(config);

      expect(requiresTicketAccessGrant(config)).toBe(requiresGrant);
      expect(allowedSources).toEqual(
        restrictsSource ? ["INVITATION", "PLATFORM"] : null
      );

      for (const source of grantSources) {
        expect(
          allowedSources === null ||
            allowedSources.includes(source as "INVITATION" | "PLATFORM")
        ).toBe(
          !restrictsSource || source === "INVITATION" || source === "PLATFORM"
        );
      }
    }
  );
});
