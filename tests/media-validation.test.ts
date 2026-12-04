import { describe, expect, it } from "vitest";
import {
  multipartMediaUploadSchema,
  privateEvidenceUploadSchema
} from "../src/modules/media/media.validators.js";
import { detectMediaFormat } from "../src/modules/media/media.utils.js";

const organizationId = "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b";

describe("shared media upload validation", () => {
  it("accepts supported image and video purposes", () => {
    expect(
      multipartMediaUploadSchema.safeParse({
        organizationId,
        resourceType: "IMAGE",
        purpose: "VYBE_OFFERING"
      }).success
    ).toBe(true);
    expect(
      multipartMediaUploadSchema.safeParse({
        organizationId,
        resourceType: "VIDEO",
        purpose: "EVENT_GALLERY"
      }).success
    ).toBe(true);
  });

  it("accepts private evidence metadata with only an organization identifier", () => {
    expect(
      privateEvidenceUploadSchema.safeParse({ organizationId }).success
    ).toBe(true);
    expect(
      privateEvidenceUploadSchema.safeParse({ organizationId: "bad" }).success
    ).toBe(false);
  });

  it("rejects invalid organization IDs, resource types and purposes", () => {
    expect(
      multipartMediaUploadSchema.safeParse({
        organizationId: "not-a-uuid",
        resourceType: "IMAGE",
        purpose: "UNKNOWN"
      }).success
    ).toBe(false);
    expect(
      multipartMediaUploadSchema.safeParse({
        organizationId,
        resourceType: "RAW",
        purpose: "EVENT_COVER"
      }).success
    ).toBe(false);
  });
});

describe("media file signature detection", () => {
  it("detects PDF documents by signature", () => {
    expect(detectMediaFormat(Buffer.from("%PDF-1.7", "ascii"))).toEqual({
      resourceType: "DOCUMENT",
      format: "pdf"
    });
  });

  it("detects JPEG content independently of the filename or MIME header", () => {
    expect(detectMediaFormat(Buffer.from([0xff, 0xd8, 0xff, 0xdb]))).toEqual({
      resourceType: "IMAGE",
      format: "jpg"
    });
  });

  it("detects PNG content", () => {
    expect(
      detectMediaFormat(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      )
    ).toEqual({ resourceType: "IMAGE", format: "png" });
  });

  it("detects WebP content", () => {
    expect(detectMediaFormat(Buffer.from("RIFF0000WEBP", "ascii"))).toEqual({
      resourceType: "IMAGE",
      format: "webp"
    });
  });

  it("detects MP4 and QuickTime containers", () => {
    expect(detectMediaFormat(Buffer.from("0000ftypisom", "ascii"))).toEqual({
      resourceType: "VIDEO",
      format: "mp4"
    });
    expect(detectMediaFormat(Buffer.from("0000ftypqt  ", "ascii"))).toEqual({
      resourceType: "VIDEO",
      format: "mov"
    });
  });

  it("rejects unrecognized or empty content", () => {
    expect(detectMediaFormat(Buffer.from("not media"))).toBeNull();
    expect(detectMediaFormat(Buffer.alloc(0))).toBeNull();
  });
});
