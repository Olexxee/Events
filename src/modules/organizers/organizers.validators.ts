import { z } from "zod";

const uuidSchema = z.string().uuid();

export const submitOrganizerApplicationSchema = z.object({
  body: z.object({
    organizationId: uuidSchema,
    applicationMessage: z.string().trim().min(20).max(2000),
    websiteUrl: z
      .string()
      .trim()
      .url()
      .max(500)
      .refine(
        (value) => value.startsWith("https://") || value.startsWith("http://"),
        "Website URL must use HTTP or HTTPS"
      )
      .optional()
  }),
  params: z.object({}),
  query: z.object({})
});

export const organizationOrganizerApplicationReadSchema = z.object({
  params: z.object({ organizationId: uuidSchema }),
  query: z.object({}),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const organizerApplicationsQueueSchema = z.object({
  params: z.object({}),
  query: z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).max(200).optional()
  }),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const decideOrganizerApplicationSchema = z.object({
  body: z.object({
    decision: z.enum(["APPROVED", "REJECTED"]),
    reason: z.string().trim().min(10).max(1000)
  }),
  params: z.object({ id: uuidSchema }),
  query: z.object({})
});
