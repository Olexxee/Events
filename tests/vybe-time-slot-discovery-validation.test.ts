import { describe, expect, it } from "vitest";
import { discoverPublicVybeTimeSlotOccurrencesSchema } from "../src/modules/vybe-time-slots/vybe-time-slots.validators.js";

const offeringId = "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b";

describe("public Vybe time-slot discovery validation", () => {
  it("accepts a bounded explicit-offset date window", () => {
    const result = discoverPublicVybeTimeSlotOccurrencesSchema.safeParse({
      params: { offeringId },
      query: {
        from: "2026-12-01T00:00:00+00:00",
        to: "2026-12-15T00:00:00+00:00"
      },
      body: {}
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.query.limit).toBe(50);
  });

  it("rejects malformed offering identifiers", () => {
    const result = discoverPublicVybeTimeSlotOccurrencesSchema.safeParse({
      params: { offeringId: "bad-id" },
      query: {
        from: "2026-12-01T00:00:00Z",
        to: "2026-12-02T00:00:00Z"
      },
      body: {}
    });
    expect(result.success).toBe(false);
  });

  it("rejects reversed and overlong windows", () => {
    const reversed = discoverPublicVybeTimeSlotOccurrencesSchema.safeParse({
      params: { offeringId },
      query: {
        from: "2026-12-03T00:00:00Z",
        to: "2026-12-02T00:00:00Z"
      },
      body: {}
    });
    const overlong = discoverPublicVybeTimeSlotOccurrencesSchema.safeParse({
      params: { offeringId },
      query: {
        from: "2026-12-01T00:00:00Z",
        to: "2027-02-01T00:00:00Z"
      },
      body: {}
    });
    expect(reversed.success).toBe(false);
    expect(overlong.success).toBe(false);
  });

  it("rejects invalid timestamps and caps result limits", () => {
    const invalidDate = discoverPublicVybeTimeSlotOccurrencesSchema.safeParse({
      params: { offeringId },
      query: {
        from: "2026-99-99T00:00:00Z",
        to: "2026-12-02T00:00:00Z"
      },
      body: {}
    });
    const excessiveLimit =
      discoverPublicVybeTimeSlotOccurrencesSchema.safeParse({
        params: { offeringId },
        query: {
          from: "2026-12-01T00:00:00Z",
          to: "2026-12-02T00:00:00Z",
          limit: "101"
        },
        body: {}
      });
    expect(invalidDate.success).toBe(false);
    expect(excessiveLimit.success).toBe(false);
  });
});
