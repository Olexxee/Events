import { z } from "zod";

const uuid = z.string().uuid();

export const createVybeSellableVariantVersionSchema = z.object({
  params: z.object({ variantId: uuid }),
  query: z.object({}),
  body: z
    .object({
      organizationId: uuid.optional(),
      providerProfileId: uuid.optional(),
      name: z.string().trim().min(1).max(160),
      unitLabel: z.string().trim().min(1).max(40),
      unitsPerSellable: z.number().int().min(1).max(10000),
      amountMinor: z.string().regex(/^[0-9]{1,18}$/),
      currency: z.literal("NGN"),
      idempotencyKey: z.string().trim().min(16).max(128)
    })
    .strict()
    .refine(
      (value) =>
        Boolean(value.organizationId) !== Boolean(value.providerProfileId),
      {
        message:
          "Provide exactly one provider profile or legacy organization identifier"
      }
    )
});

export const createVybeStockQuoteSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z
    .object({
      variantId: uuid,
      locationId: uuid,
      quantity: z.number().int().min(1).max(10000),
      idempotencyKey: z.string().trim().min(16).max(128)
    })
    .strict()
});
