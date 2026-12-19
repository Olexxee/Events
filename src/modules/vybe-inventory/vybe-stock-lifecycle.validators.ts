import { z } from "zod";

const uuid = z.string().uuid();
const lifecycleBody = z
  .object({
    providerProfileId: uuid.optional(),
    organizationId: uuid.optional(),
    status: z.enum(["ACTIVE", "PAUSED"]),
    expectedLifecycleVersion: z.number().int().min(1),
    reason: z.string().trim().min(15).max(1000)
  })
  .strict()
  .refine(
    (value) =>
      Boolean(value.providerProfileId) !== Boolean(value.organizationId),
    {
      message:
        "Provide exactly one provider profile or legacy organization identifier"
    }
  );

export const setVybeFulfilmentLocationStatusSchema = z.object({
  params: z.object({ locationId: uuid }).strict(),
  query: z.object({}).strict(),
  body: lifecycleBody
});

export const setVybeSellableVariantStatusSchema = z.object({
  params: z.object({ variantId: uuid }).strict(),
  query: z.object({}).strict(),
  body: lifecycleBody
});
