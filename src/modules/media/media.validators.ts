import { z } from "zod";

const uuid = z.string().uuid();

export const createMediaUploadIntentSchema = z.object({
  body: z.object({
    organizationId: uuid,
    resourceType: z.enum(["IMAGE", "VIDEO"]),
    purpose: z.enum([
      "EVENT_COVER",
      "EVENT_GALLERY",
      "ORGANIZATION_BRANDING",
      "VYBE_OFFERING"
    ])
  }),
  params: z.object({}),
  query: z.object({})
});

export const completeMediaUploadSchema = z.object({
  body: z.object({}),
  params: z.object({ id: uuid }),
  query: z.object({})
});
