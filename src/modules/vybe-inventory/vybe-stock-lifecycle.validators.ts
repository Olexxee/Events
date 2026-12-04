import { z } from "zod";

const uuid = z.string().uuid();
const lifecycleBody = z
  .object({
    organizationId: uuid,
    status: z.enum(["ACTIVE", "PAUSED"]),
    expectedLifecycleVersion: z.number().int().min(1),
    reason: z.string().trim().min(15).max(1000)
  })
  .strict();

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
