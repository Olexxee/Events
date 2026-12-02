import { describe, expect, it } from "vitest";
import {
  listVybeProviderLocationsSchema,
  listVybeProviderVariantsSchema,
  listVybeStockMovementsSchema
} from "../src/modules/vybe-inventory/vybe-stock-reads.validators.js";

const organizationId = "2f8a3a65-18d1-4a67-9e72-c41d6db71e01";
const variantId = "a6a06b64-3a0c-4df4-8d0c-4e2d51a4d719";
const locationId = "f9d6e6d0-81df-47a7-bd25-37e8cc1d1021";

describe("Vybe provider stock read contracts", () => {
  it("accepts bounded location pagination and status filters", () => {
    const result = listVybeProviderLocationsSchema.safeParse({
      params: {},
      query: { organizationId, status: "ACTIVE", limit: "25" },
      body: {}
    });
    expect(result.success).toBe(true);
  });

  it("rejects a variant cursor with an invalid identifier", () => {
    const result = listVybeProviderVariantsSchema.safeParse({
      params: {},
      query: { organizationId, cursor: "not-a-uuid" },
      body: {}
    });
    expect(result.success).toBe(false);
  });

  it("rejects unbounded or oversized movement history requests", () => {
    const result = listVybeStockMovementsSchema.safeParse({
      params: {},
      query: {
        organizationId,
        variantId,
        locationId,
        limit: "1000"
      },
      body: {}
    });
    expect(result.success).toBe(false);
  });

  it("supports movement type filters without accepting client-supplied organization data in the body", () => {
    const result = listVybeStockMovementsSchema.safeParse({
      params: {},
      query: {
        organizationId,
        variantId,
        locationId,
        movementType: "RECEIPT"
      },
      body: { organizationId }
    });
    expect(result.success).toBe(false);
  });
});
