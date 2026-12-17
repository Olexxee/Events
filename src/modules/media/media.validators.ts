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

export const privateEvidenceUploadSchema = z.object({
  organizationId: uuid
});

export const providerPortfolioUploadParamsSchema = z.object({
  params: z.object({ id: uuid }),
  query: z.object({}),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const providerPortfolioUploadSchema = z
  .object({
    category: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z
        .enum([
          "ACCOMMODATION",
          "DINING",
          "DRINKS",
          "TABLES_LOUNGES",
          "VIP_EXPERIENCES",
          "OTHER_SERVICES"
        ])
        .optional()
    ),
    caption: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.string().trim().max(500).optional()
    ),
    altText: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.string().trim().max(250).optional()
    ),
    rightsAttested: z
      .union([z.literal("true"), z.literal(true)])
      .transform(() => true)
  })
  .strict();
