import { describe, expect, it } from "vitest";
import { createVybeSellableVariantVersionSchema } from "../src/modules/vybe-inventory/vybe-commercial.validators.js";

const organizationId = "2f8a3a65-18d1-4a67-9e72-c41d6db71e01";
const providerProfileId = "5a8b3d6f-1c4e-4f90-8d21-7a6b5c4d3e2f";
const variantId = "a6a06b64-3a0c-4df4-8d0c-4e2d51a4d719";

describe("Vybe commercial variant version contracts", () => {
  const base = {
    params: { variantId },
    query: {},
    body: {
      name: "Cola 330ml",
      unitLabel: "can",
      unitsPerSellable: 1,
      amountMinor: "2000",
      currency: "NGN" as const,
      idempotencyKey: "variant-version-contract-001"
    }
  };

  it("accepts Provider Entity profile ownership", () => {
    const result = createVybeSellableVariantVersionSchema.safeParse({
      ...base,
      body: { ...base.body, providerProfileId }
    });
    expect(result.success).toBe(true);
  });

  it("preserves legacy Organization ownership", () => {
    const result = createVybeSellableVariantVersionSchema.safeParse({
      ...base,
      body: { ...base.body, organizationId }
    });
    expect(result.success).toBe(true);
  });

  it("rejects missing or conflicting provider ownership", () => {
    const missingOwner = createVybeSellableVariantVersionSchema.safeParse(base);
    const conflictingOwners = createVybeSellableVariantVersionSchema.safeParse({
      ...base,
      body: { ...base.body, organizationId, providerProfileId }
    });
    expect(missingOwner.success).toBe(false);
    expect(conflictingOwners.success).toBe(false);
  });
});
