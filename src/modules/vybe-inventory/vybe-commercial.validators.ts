import { z } from "zod";

const uuid = z.string().uuid();

export const createVybeSellableVariantVersionSchema = z.object({
  params: z.object({ variantId: uuid }),
  query: z.object({}),
  body: z
    .object({
      organizationId: uuid,
      name: z.string().trim().min(1).max(160),
      unitLabel: z.string().trim().min(1).max(40),
      unitsPerSellable: z.number().int().min(1).max(10000),
      amountMinor: z.string().regex(/^[0-9]{1,18}$/),
      currency: z.literal("NGN"),
      idempotencyKey: z.string().trim().min(16).max(128)
    })
    .strict()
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
