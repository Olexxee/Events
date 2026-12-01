import { describe, expect, it } from "vitest";
import { getVybeCatalogueOfferingSchema } from "../src/modules/vybe-catalogue/vybe-catalogue.validators.js";

describe("public Vybe offering detail validation", () => {
  it("accepts a UUID offering identifier", () => {
    const result = getVybeCatalogueOfferingSchema.safeParse({
      params: { id: "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b" },
      query: {},
      body: {}
    });
    expect(result.success).toBe(true);
  });

  it("rejects malformed offering identifiers", () => {
    const result = getVybeCatalogueOfferingSchema.safeParse({
      params: { id: "not-an-id" },
      query: {},
      body: {}
    });
    expect(result.success).toBe(false);
  });
});
