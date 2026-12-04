import { z } from "zod";

const uuid = z.string().uuid();

export const multipartMediaUploadSchema = z.object({
  organizationId: uuid,
  resourceType: z.enum(["IMAGE", "VIDEO"]),
  purpose: z.enum([
    "EVENT_COVER",
    "EVENT_GALLERY",
    "ORGANIZATION_BRANDING",
    "VYBE_OFFERING"
  ])
});

export const privateEvidenceUploadSchema = z
  .object({
    organizationId: uuid,
    purpose: z
      .enum(["VYBE_PROVIDER_EVIDENCE", "VYBE_INVENTORY_EVIDENCE"])
      .default("VYBE_PROVIDER_EVIDENCE")
  })
  .strict();
