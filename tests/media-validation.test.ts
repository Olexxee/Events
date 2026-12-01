import { describe, expect, it } from "vitest";
import {
  completeMediaUploadSchema,
  createMediaUploadIntentSchema
} from "../src/modules/media/media.validators.js";

const organizationId = "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b";
const assetId = "1b6e9f2d-6e7f-4d62-8e42-3c95c2d4e911";

describe("shared media upload validation", () => {
  it("accepts an image upload intent for a Vybe offering", () => {
    expect(
      createMediaUploadIntentSchema.safeParse({
        body: {
          organizationId,
          resourceType: "IMAGE",
          purpose: "VYBE_OFFERING"
        },
        params: {},
        query: {}
      }).success
    ).toBe(true);
  });

  it("accepts a video upload intent for an event gallery", () => {
    expect(
      createMediaUploadIntentSchema.safeParse({
        body: {
          organizationId,
          resourceType: "VIDEO",
          purpose: "EVENT_GALLERY"
        },
        params: {},
        query: {}
      }).success
    ).toBe(true);
  });

  it("rejects invalid organizations and unsupported media purposes", () => {
    expect(
      createMediaUploadIntentSchema.safeParse({
        body: {
          organizationId: "not-a-uuid",
          resourceType: "IMAGE",
          purpose: "UNKNOWN"
        },
        params: {},
        query: {}
      }).success
    ).toBe(false);
  });

  it("rejects unsupported resource types", () => {
    expect(
      createMediaUploadIntentSchema.safeParse({
        body: {
          organizationId,
          resourceType: "RAW",
          purpose: "EVENT_COVER"
        },
        params: {},
        query: {}
      }).success
    ).toBe(false);
  });

  it("accepts an asset completion request", () => {
    expect(
      completeMediaUploadSchema.safeParse({
        body: {},
        params: { id: assetId },
        query: {}
      }).success
    ).toBe(true);
  });

  it("rejects malformed asset IDs", () => {
    expect(
      completeMediaUploadSchema.safeParse({
        body: {},
        params: { id: "not-a-uuid" },
        query: {}
      }).success
    ).toBe(false);
  });
});
