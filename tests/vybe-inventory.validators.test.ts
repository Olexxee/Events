import { describe, expect, it } from "vitest";
import {
  adjustVybeInventoryAllocationSchema,
  createVybeInventoryPoolSchema
} from "../src/modules/vybe-inventory/vybe-inventory.validators.js";
import {
  listVybeProviderInventoryPoolAllocationsSchema,
  listVybeProviderInventoryPoolsSchema
} from "../src/modules/vybe-inventory/vybe-inventory-pool-reads.validators.js";

const organizationId = "11111111-1111-4111-8111-111111111111";
const offeringId = "22222222-2222-4222-8222-222222222222";
const mediaAssetId = "33333333-3333-4333-8333-333333333333";
const poolId = "44444444-4444-4444-8444-444444444444";

describe("Vybe quantity allocation evidence request contracts", () => {
  it("accepts a UUID private media asset for initial allocation", () => {
    expect(
      createVybeInventoryPoolSchema.safeParse({
        params: {},
        query: {},
        body: {
          organizationId,
          offeringId,
          allocatedQuantity: 4,
          reason: "Initial allocation backed by supplier record",
          mediaAssetId
        }
      }).success
    ).toBe(true);
  });

  it("accepts Provider Entity-owned initial allocation without an organization id", () => {
    expect(
      createVybeInventoryPoolSchema.safeParse({
        params: {},
        query: {},
        body: {
          offeringId,
          allocatedQuantity: 4,
          reason: "Initial Entity allocation backed by supplier record",
          mediaAssetId
        }
      }).success
    ).toBe(true);
  });

  it("rejects caller-supplied evidence references for initial allocation", () => {
    expect(
      createVybeInventoryPoolSchema.safeParse({
        params: {},
        query: {},
        body: {
          organizationId,
          offeringId,
          allocatedQuantity: 4,
          reason: "Initial allocation backed by supplier record",
          evidenceReference: "provider-register://allocation"
        }
      }).success
    ).toBe(false);
  });

  it("accepts a UUID private media asset for allocation adjustments", () => {
    expect(
      adjustVybeInventoryAllocationSchema.safeParse({
        params: { poolId },
        query: {},
        body: {
          quantityDelta: -1,
          reason: "Adjustment backed by updated supplier record",
          mediaAssetId,
          idempotencyKey: "allocation-adjustment-test-key"
        }
      }).success
    ).toBe(true);
  });

  it("rejects caller-supplied evidence references for allocation adjustments", () => {
    expect(
      adjustVybeInventoryAllocationSchema.safeParse({
        params: { poolId },
        query: {},
        body: {
          quantityDelta: -1,
          reason: "Adjustment backed by updated supplier record",
          evidenceReference: "provider-register://adjustment"
        }
      }).success
    ).toBe(false);
  });
});

describe("Vybe quantity pool provider read contracts", () => {
  it("accepts bounded organization-scoped pool pagination", () => {
    expect(
      listVybeProviderInventoryPoolsSchema.safeParse({
        params: {},
        query: { organizationId, limit: "25" },
        body: {}
      }).success
    ).toBe(true);
  });

  it("accepts Provider Entity profile scope for pool reads", () => {
    expect(
      listVybeProviderInventoryPoolsSchema.safeParse({
        params: {},
        query: { providerProfileId: organizationId, limit: "25" },
        body: {}
      }).success
    ).toBe(true);
  });

  it("rejects oversized pages and unknown query parameters", () => {
    expect(
      listVybeProviderInventoryPoolsSchema.safeParse({
        params: {},
        query: { organizationId, limit: "101" },
        body: {}
      }).success
    ).toBe(false);
    expect(
      listVybeProviderInventoryPoolsSchema.safeParse({
        params: {},
        query: { organizationId, includePrivateEvidence: "true" },
        body: {}
      }).success
    ).toBe(false);
  });

  it("requires organization scope for allocation history", () => {
    expect(
      listVybeProviderInventoryPoolAllocationsSchema.safeParse({
        params: { poolId },
        query: { limit: 20 },
        body: {}
      }).success
    ).toBe(false);
  });
});
