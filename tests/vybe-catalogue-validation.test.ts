import { describe, expect, it } from "vitest";
import { buildVybeCategoryActivationSnapshot } from "../src/modules/vybe-catalogue/vybe-catalogue.db.js";
import {
  activateVybeCategorySchema,
  createVybeOfferingSchema,
  listVybeCatalogueSchema,
  listManagedVybeOfferingsSchema,
  getManagedVybeOfferingSchema,
  listVybeCategoryActivationsSchema,
  publishVybeOfferingSchema
} from "../src/modules/vybe-catalogue/vybe-catalogue.validators.js";

const offeringContent = {
  title: "A quiet serviced apartment",
  description:
    "A furnished apartment close to the city centre for short stays.",
  mediaRefs: [],
  inclusions: ["Wi-Fi", "Air conditioning"],
  exclusions: ["Airport transfer"],
  location: { city: "Ile-Ife", state: "Osun", country: "Nigeria" },
  eventAssociation: "PROVIDER_WIDE",
  price: { amountMinor: "4500000", currency: "NGN", unit: "PER_NIGHT" },
  cancellationTerms:
    "Cancellation terms are disclosed before customer commitment.",
  fulfilmentTerms:
    "The provider confirms check-in instructions before arrival.",
  attributes: {
    category: "ACCOMMODATION",
    propertyType: "APARTMENT",
    roomCategory: "One-bedroom apartment",
    maxOccupancy: 2,
    checkInTime: "14:00",
    checkOutTime: "11:00"
  }
};

describe("Vybe catalogue validation", () => {
  it("accepts a category-matched accommodation draft", () => {
    const result = createVybeOfferingSchema.safeParse({
      params: {},
      query: {},
      body: {
        organizationId: "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b",
        category: "ACCOMMODATION",
        content: offeringContent
      }
    });
    expect(result.success).toBe(true);
  });

  it("rejects arbitrary media URLs in offering content", () => {
    const result = createVybeOfferingSchema.safeParse({
      params: {},
      query: {},
      body: {
        organizationId: "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b",
        category: "ACCOMMODATION",
        content: {
          ...offeringContent,
          mediaRefs: ["https://untrusted.example/image.jpg"]
        }
      }
    });

    expect(result.success).toBe(false);
  });

  it("rejects category attributes that do not match the offering category", () => {
    const result = createVybeOfferingSchema.safeParse({
      params: {},
      query: {},
      body: {
        organizationId: "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b",
        category: "DINING",
        content: offeringContent
      }
    });
    expect(result.success).toBe(false);
  });

  it("requires accommodation pricing to be per night", () => {
    const result = createVybeOfferingSchema.safeParse({
      params: {},
      query: {},
      body: {
        organizationId: "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b",
        category: "ACCOMMODATION",
        content: {
          ...offeringContent,
          price: { ...offeringContent.price, unit: "PER_PACKAGE" }
        }
      }
    });
    expect(result.success).toBe(false);
  });

  it("validates structured cancellation policy configuration", () => {
    const valid = createVybeOfferingSchema.safeParse({
      params: {},
      query: {},
      body: {
        organizationId: "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b",
        category: "ACCOMMODATION",
        content: {
          ...offeringContent,
          cancellationPolicy: {
            policyVersion: "provider-policy-v1",
            customerCancellation: {
              allowed: true,
              cutoffMinutesBeforeService: 60,
              timezone: "Africa/Lagos",
              displayText:
                "Customers may cancel up to 60 minutes before service."
            }
          }
        }
      }
    });
    expect(valid.success).toBe(true);

    const invalidTimezone = createVybeOfferingSchema.safeParse({
      params: {},
      query: {},
      body: {
        organizationId: "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b",
        category: "ACCOMMODATION",
        content: {
          ...offeringContent,
          cancellationPolicy: {
            policyVersion: "provider-policy-v1",
            customerCancellation: {
              allowed: true,
              cutoffMinutesBeforeService: null,
              timezone: "Not/A_Timezone",
              displayText: "Customers may cancel this booking at any time."
            }
          }
        }
      }
    });
    expect(invalidTimezone.success).toBe(false);

    const invalidDisallowedCutoff = createVybeOfferingSchema.safeParse({
      params: {},
      query: {},
      body: {
        organizationId: "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b",
        category: "ACCOMMODATION",
        content: {
          ...offeringContent,
          cancellationPolicy: {
            policyVersion: "provider-policy-v1",
            customerCancellation: {
              allowed: false,
              cutoffMinutesBeforeService: 60,
              timezone: "Africa/Lagos",
              displayText: "Customers cannot cancel this booking."
            }
          }
        }
      }
    });
    expect(invalidDisallowedCutoff.success).toBe(false);
  });

  it("accepts public catalogue queries and publish requests without bodies", () => {
    expect(
      listVybeCatalogueSchema.safeParse({
        params: {},
        query: { category: "ACCOMMODATION", city: "Ile-Ife" },
        body: undefined
      }).success
    ).toBe(true);
    expect(
      publishVybeOfferingSchema.safeParse({
        params: { id: "c0d32c50-7c6c-4c1c-b09c-c9e2b06e42f3" },
        query: {},
        body: undefined
      }).success
    ).toBe(true);
  });

  it("validates evidence-backed activation check entries", () => {
    expect(
      activateVybeCategorySchema.safeParse({
        params: { category: "ACCOMMODATION" },
        query: {},
        body: {
          active: true,
          reason: "Accommodation launch readiness was reviewed.",
          checks: [
            {
              key: "secured_room_category_allocation",
              completed: true,
              evidenceReference: "ops://readiness/accommodation/allocation",
              notes: "Signed room category allocation is on file."
            }
          ]
        }
      }).success
    ).toBe(true);
  });
});

describe("Vybe managed offering read validation", () => {
  it("accepts organization-scoped list filters and bounded pagination", () => {
    expect(
      listManagedVybeOfferingsSchema.safeParse({
        params: { organizationId: "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b" },
        query: { limit: "50" },
        body: undefined
      }).success
    ).toBe(true);
  });

  it("rejects invalid cursors and excessive page sizes", () => {
    const organizationId = "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b";
    expect(
      listManagedVybeOfferingsSchema.safeParse({
        params: { organizationId },
        query: { cursor: "not-a-uuid" },
        body: undefined
      }).success
    ).toBe(false);
    expect(
      listManagedVybeOfferingsSchema.safeParse({
        params: { organizationId },
        query: { limit: "101" },
        body: undefined
      }).success
    ).toBe(false);
  });

  it("requires both organization and offering identifiers for managed detail", () => {
    expect(
      getManagedVybeOfferingSchema.safeParse({
        params: {
          organizationId: "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b",
          id: "c0d32c50-7c6c-4c1c-b09c-c9e2b06e42f3"
        },
        query: {},
        body: undefined
      }).success
    ).toBe(true);
  });
});

describe("Vybe category activation reads", () => {
  it("returns every category as inactive when no activation records exist", () => {
    const categories = buildVybeCategoryActivationSnapshot([]);
    expect(categories).toHaveLength(6);
    expect(categories.every((category) => category.isActive === false)).toBe(
      true
    );
    expect(categories.map((category) => category.category)).toEqual([
      "ACCOMMODATION",
      "DINING",
      "DRINKS",
      "TABLES_LOUNGES",
      "VIP_EXPERIENCES",
      "OTHER_SERVICES"
    ]);
  });

  it("returns public activation state without internal checklist or reason fields", () => {
    const activatedAt = new Date("2026-11-30T12:00:00.000Z");
    const internalActivation = {
      category: "DINING" as const,
      isActive: true,
      activatedAt,
      checklist: [{ evidenceReference: "private-internal-reference" }],
      reason: "Internal launch review note"
    };
    const categories = buildVybeCategoryActivationSnapshot([
      internalActivation
    ]);
    const dining = categories.find(
      (category) => category.category === "DINING"
    );
    expect(dining).toEqual({ category: "DINING", isActive: true, activatedAt });
    expect(dining).not.toHaveProperty("checklist");
    expect(dining).not.toHaveProperty("reason");
    expect(
      categories.find((category) => category.category === "DRINKS")?.isActive
    ).toBe(false);
  });

  it("accepts the public activation read route's empty request shape", () => {
    expect(
      listVybeCategoryActivationsSchema.safeParse({
        params: {},
        query: {},
        body: undefined
      }).success
    ).toBe(true);
  });
});
