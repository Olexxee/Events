import { describe, expect, it } from "vitest";
import {
  setVybeFulfilmentLocationStatusSchema,
  setVybeSellableVariantStatusSchema
} from "../src/modules/vybe-inventory/vybe-stock-lifecycle.validators.js";

const id = "2f8a3a65-18d1-4a67-9e72-c41d6db71e01";

describe("Vybe stock lifecycle request contracts", () => {
  it("accepts a version-checked location pause", () => {
    const result = setVybeFulfilmentLocationStatusSchema.safeParse({
      params: { locationId: id },
      query: {},
      body: {
        organizationId: id,
        status: "PAUSED",
        expectedLifecycleVersion: 1,
        reason: "Pause location for validator coverage"
      }
    });
    expect(result.success).toBe(true);
  });

  it("rejects missing concurrency versions and unsupported lifecycle states", () => {
    const result = setVybeSellableVariantStatusSchema.safeParse({
      params: { variantId: id },
      query: {},
      body: { organizationId: id, status: "ARCHIVED" }
    });
    expect(result.success).toBe(false);
  });

  it("rejects unknown mutation fields", () => {
    const result = setVybeFulfilmentLocationStatusSchema.safeParse({
      params: { locationId: id },
      query: {},
      body: {
        organizationId: id,
        status: "PAUSED",
        expectedLifecycleVersion: 1,
        actorUserId: id
      }
    });
    expect(result.success).toBe(false);
  });
});
