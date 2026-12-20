import { describe, expect, it } from "vitest";
import {
  createVybeFulfilmentLocationSchema,
  createVybeSellableVariantSchema,
  recordVybeStockMovementSchema,
  listVybeProviderStockSchema
} from "../src/modules/vybe-inventory/vybe-stock.validators.js";
import {
  createVybeStockReservationSchema,
  releaseVybeStockReservationSchema
} from "../src/modules/vybe-inventory/vybe-reservations.validators.js";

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

  it("accepts a private media asset ID and rejects legacy evidence references", () => {
    const valid = {
      params: {},
      query: {},
      body: {
        variantId: "2f8a3a65-18d1-4a67-9e72-c41d6db71e01",
        locationId: "a6a06b64-3a0c-4df4-8d0c-4e2d51a4d719",
        movementType: "RECEIPT",
        quantity: 2,
        idempotencyKey: "stock-movement-evidence-001",
        reason: "Supplier receipt supported by an attached file",
        mediaAssetId: "0f5a3a65-18d1-4a67-9e72-c41d6db71e01"
      }
    };
    expect(recordVybeStockMovementSchema.safeParse(valid).success).toBe(true);
    expect(
      recordVybeStockMovementSchema.safeParse({
        ...valid,
        body: {
          ...valid.body,
          mediaAssetId: undefined,
          evidenceReference: "https://untrusted.example/document.pdf"
        }
      }).success
    ).toBe(false);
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

  it("accepts Provider Entity profile scope for stock balance reads", () => {
    const result = listVybeProviderStockSchema.safeParse({
      params: {},
      query: {
        providerProfileId: "5a8b3d6f-1c4e-4f90-8d21-7a6b5c4d3e2f"
      },
      body: {}
    });
    expect(result.success).toBe(true);
  });

  it("rejects missing or conflicting provider owner scope for stock balance reads", () => {
    const missingOwner = listVybeProviderStockSchema.safeParse({
      params: {},
      query: {},
      body: {}
    });
    const conflictingOwners = listVybeProviderStockSchema.safeParse({
      params: {},
      query: {
        organizationId: "2f8a3a65-18d1-4a67-9e72-c41d6db71e01",
        providerProfileId: "5a8b3d6f-1c4e-4f90-8d21-7a6b5c4d3e2f"
      },
      body: {}
    });
    expect(missingOwner.success).toBe(false);
    expect(conflictingOwners.success).toBe(false);
  });

  it("requires a server-issued quote reference for stock reservation", () => {
    const valid = {
      params: {},
      query: {},
      body: {
        quoteReference: "VYQ-0123456789ABCDEF01234567",
        idempotencyKey: "stock-reservation-idempotency-001"
      }
    };
    expect(createVybeStockReservationSchema.safeParse(valid).success).toBe(
      true
    );
    expect(
      createVybeStockReservationSchema.safeParse({
        ...valid,
        body: { ...valid.body, amountMinor: "1" }
      }).success
    ).toBe(false);
  });

  it("requires a reservation identifier for customer release", () => {
    const result = releaseVybeStockReservationSchema.safeParse({
      params: {
        reservationId: "2f8a3a65-18d1-4a67-9e72-c41d6db71e01"
      },
      query: {},
      body: {}
    });
    expect(result.success).toBe(true);
  });
});
