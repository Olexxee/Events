import { describe, expect, it } from "vitest";
import { discoverAccommodationRoomCategorySchema } from "../src/modules/vybe-accommodation/vybe-accommodation.validators.js";

const offeringId = "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b";

describe("public Vybe accommodation discovery validation", () => {
  it("accepts an offering-scoped room-category lookup", () => {
    const result = discoverAccommodationRoomCategorySchema.safeParse({
      params: { offeringId },
      query: {},
      body: {}
    });
    expect(result.success).toBe(true);
  });

  it("rejects malformed offering identifiers", () => {
    const result = discoverAccommodationRoomCategorySchema.safeParse({
      params: { offeringId: "not-a-uuid" },
      query: {},
      body: {}
    });
    expect(result.success).toBe(false);
  });

  it("rejects unsupported query parameters", () => {
    const result = discoverAccommodationRoomCategorySchema.safeParse({
      params: { offeringId },
      query: { checkInDate: "2027-06-10" },
      body: {}
    });
    expect(result.success).toBe(false);
  });
});
