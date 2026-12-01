import { describe, expect, it } from "vitest";
import {
  organizationBrandingMediaSchema,
  replaceMediaAttachmentsSchema
} from "../src/modules/media/media-attachments.validators.js";

const targetId = "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b";
const mediaAssetId = "f1d7d7f0-cb90-4f4b-8f86-4e6a0c4b0a01";

describe("domain media attachment validation", () => {
  it("accepts Event cover and gallery attachments", () => {
    const parsed = replaceMediaAttachmentsSchema.safeParse({
      params: { targetType: "events", targetId },
      query: {},
      body: {
        attachments: [
          { mediaAssetId, role: "COVER" },
          { mediaAssetId: targetId, role: "GALLERY" }
        ]
      }
    });

    expect(parsed.success).toBe(true);
  });

  it("accepts an empty replacement to detach all assets", () => {
    expect(
      replaceMediaAttachmentsSchema.safeParse({
        params: { targetType: "vybe-offerings", targetId },
        query: {},
        body: { attachments: [] }
      }).success
    ).toBe(true);
  });

  it("rejects malformed IDs, unknown target types and excessive attachment sets", () => {
    expect(
      replaceMediaAttachmentsSchema.safeParse({
        params: { targetType: "events", targetId: "bad-id" },
        query: {},
        body: { attachments: [] }
      }).success
    ).toBe(false);

    expect(
      replaceMediaAttachmentsSchema.safeParse({
        params: { targetType: "unknown", targetId },
        query: {},
        body: { attachments: [] }
      }).success
    ).toBe(false);

    expect(
      replaceMediaAttachmentsSchema.safeParse({
        params: { targetType: "events", targetId },
        query: {},
        body: {
          attachments: Array.from({ length: 13 }, () => ({
            mediaAssetId,
            role: "GALLERY"
          }))
        }
      }).success
    ).toBe(false);
  });

  it("validates public organization branding lookup IDs", () => {
    expect(
      organizationBrandingMediaSchema.safeParse({
        params: { organizationId: targetId },
        query: {},
        body: {}
      }).success
    ).toBe(true);
  });
});
