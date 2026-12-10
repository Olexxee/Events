import { describe, expect, it } from "vitest";
import {
  isPublicOfferingVisibleForEventAssociation,
} from "../src/modules/vybe-catalogue/vybe-catalogue.db.js";

describe("Vybe public event association visibility", () => {
  const eventId = "8f6a9b4c-31d2-4a1f-a5d8-1b4a0c4c8e21";

  it("shows provider-wide offerings in general discovery only", () => {
    const content = {
      eventAssociation: "PROVIDER_WIDE"
    };

    expect(isPublicOfferingVisibleForEventAssociation(content)).toBe(true);
    expect(
      isPublicOfferingVisibleForEventAssociation(content, eventId)
    ).toBe(false);
  });

  it(
    "shows event-associated offerings in general discovery and their linked event",
    () => {
      const content = {
        eventAssociation: "EVENT_ASSOCIATED",
        eventId
      };

      expect(isPublicOfferingVisibleForEventAssociation(content)).toBe(true);
      expect(
        isPublicOfferingVisibleForEventAssociation(content, eventId)
      ).toBe(true);
      expect(
        isPublicOfferingVisibleForEventAssociation(content, "another-event")
      ).toBe(false);
    }
  );

  it("keeps event-specific offerings out of general discovery", () => {
    const content = {
      eventAssociation: "EVENT_SPECIFIC",
      eventId
    };

    expect(isPublicOfferingVisibleForEventAssociation(content)).toBe(false);
    expect(
      isPublicOfferingVisibleForEventAssociation(content, eventId)
    ).toBe(true);
    expect(
      isPublicOfferingVisibleForEventAssociation(content, "another-event")
    ).toBe(false);
  });
});
