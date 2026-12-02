import { describe, expect, it } from "vitest";
import {
  createVybeFulfilmentLocationSchema,
  createVybeSellableVariantSchema,
  recordVybeStockMovementSchema
} from "../src/modules/vybe-inventory/vybe-stock.validators.js";

describe("Vybe food and beverage stock request contracts", () => {
  it("requires an explicit approved-location identity and supported fulfilment mode", () => {
    const result = createVybeFulfilmentLocationSchema.safeParse({
      params: {},
      query: {},
      body: {
        organizationId: "2f8a3a65-18d1-4a67-9e72-c41d6db71e01",
        code: "lagos-pickup",
        name: "Lagos Pickup",
        city: "Lagos",
        state: "Lagos",
        country: "Nigeria",
        timezone: "Africa/Lagos",
        fulfilmentMode: "DELIVERY"
      }
    });
    expect(result.success).toBe(false);
  });

  it("rejects fractional or non-positive stock quantities", () => {
    const base = {
      params: {},
      query: {},
      body: {
        variantId: "2f8a3a65-18d1-4a67-9e72-c41d6db71e01",
        locationId: "a6a06b64-3a0c-4df4-8d0c-4e2d51a4d719",
        movementType: "RECEIPT",
        quantity: 0.5,
        idempotencyKey: "stock-movement-idempotency-001",
        reason: "Initial stock receipt from provider"
      }
    };
    expect(recordVybeStockMovementSchema.safeParse(base).success).toBe(false);
  });

  it("requires discrete variant units and rejects unknown payload fields", () => {
    const result = createVybeSellableVariantSchema.safeParse({
      params: {},
      query: {},
      body: {
        organizationId: "2f8a3a65-18d1-4a67-9e72-c41d6db71e01",
        offeringId: "a6a06b64-3a0c-4df4-8d0c-4e2d51a4d719",
        sku: "COLA-330",
        name: "Cola 330ml",
        unitLabel: "can",
        unitsPerSellable: 1,
        amountMinor: "1500",
        currency: "NGN",
        price: 1000
      }
    });
    expect(result.success).toBe(false);
  });
});
