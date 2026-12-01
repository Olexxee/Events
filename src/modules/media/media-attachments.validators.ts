import { z } from "zod";

const uuid = z.string().uuid();

const attachment = z
  .object({
    mediaAssetId: uuid,
    role: z.enum(["COVER", "GALLERY", "BRAND_LOGO", "BRAND_COVER"])
  })
  .strict();

export const replaceMediaAttachmentsSchema = z.object({
  params: z.object({
    targetType: z.enum(["events", "vybe-offerings", "organizations"]),
    targetId: uuid
  }),
  query: z.object({}),
  body: z
    .object({ attachments: z.array(attachment).max(12) })
    .strict()
});

export const organizationBrandingMediaSchema = z.object({
  params: z.object({ organizationId: uuid }),
  query: z.object({}),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});
