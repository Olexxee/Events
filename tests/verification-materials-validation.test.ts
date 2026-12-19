import { describe, expect, it } from "vitest";
import {
  verificationMaterialsDownloadParamsSchema,
  verificationMaterialsUploadSchema
} from "../src/modules/media/verification-materials.validators.js";

const providerProfileId = "7a7dbf1e-1b23-4f45-9f30-cc68a0d6f23b";

describe("Verification Materials request validation", () => {
  it("accepts a valid provider profile for upload", () => {
    expect(
      verificationMaterialsUploadSchema.safeParse({ providerProfileId }).success
    ).toBe(true);
  });

  it("rejects missing, malformed, or unexpected upload metadata", () => {
    expect(verificationMaterialsUploadSchema.safeParse({}).success).toBe(false);
    expect(
      verificationMaterialsUploadSchema.safeParse({
        providerProfileId: "not-a-uuid"
      }).success
    ).toBe(false);
    expect(
      verificationMaterialsUploadSchema.safeParse({
        providerProfileId,
        organizationId: providerProfileId
      }).success
    ).toBe(false);
  });

  it("accepts only UUID download identifiers", () => {
    expect(
      verificationMaterialsDownloadParamsSchema.safeParse({
        id: providerProfileId
      }).success
    ).toBe(true);
    expect(
      verificationMaterialsDownloadParamsSchema.safeParse({ id: "invalid" })
        .success
    ).toBe(false);
  });
});
