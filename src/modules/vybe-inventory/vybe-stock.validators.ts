import { z } from "zod";

const uuid = z.string().uuid();
const shortText = (max: number) => z.string().trim().min(1).max(max);

export const createVybeFulfilmentLocationSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z
    .object({
      providerProfileId: uuid.optional(),
      organizationId: uuid.optional(),
      code: shortText(80),
      name: shortText(160),
      addressLine: z.string().trim().max(300).optional(),
      city: shortText(100),
      state: shortText(100),
      country: shortText(100),
      timezone: shortText(80),
      fulfilmentMode: z.enum(["PICKUP", "ONSITE_SERVICE"]).default("PICKUP"),
    })
    .strict()
    .refine(
      (value) =>
        Boolean(value.providerProfileId) !== Boolean(value.organizationId),
      {
        message:
          "Provide exactly one provider profile or legacy organization identifier",
      },
    ),
});

export const createVybeSellableVariantSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z
    .object({
      providerProfileId: uuid.optional(),
      organizationId: uuid.optional(),
      offeringId: uuid,
      sku: shortText(80),
      name: shortText(160),
      unitLabel: shortText(40),
      unitsPerSellable: z.number().int().min(1).max(10000).default(1),
      amountMinor: z.string().regex(/^[0-9]{1,18}$/),
      currency: z.literal("NGN"),
    })
    .strict()
    .refine(
      (value) =>
        Boolean(value.providerProfileId) !== Boolean(value.organizationId),
      {
        message:
          "Provide exactly one provider profile or legacy organization identifier",
      },
    ),
});

export const recordVybeStockMovementSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z
    .object({
      variantId: uuid,
      locationId: uuid,
      movementType: z.enum([
        "RECEIPT",
        "ADJUSTMENT_IN",
        "ADJUSTMENT_OUT",
        "QUARANTINE",
        "RELEASE_QUARANTINE",
        "WASTE",
      ]),
      quantity: z.number().int().min(1).max(100000),
      idempotencyKey: z.string().trim().min(16).max(128),
      reason: z.string().trim().min(15).max(1000),
      mediaAssetId: uuid.optional(),
    })
    .strict(),
});

export const listVybeProviderStockSchema = z.object({
  params: z.object({}),
  query: z
    .object({
      organizationId: uuid.optional(),
      providerProfileId: uuid.optional(),
    })
    .strict()
    .refine(
      (value) =>
        Boolean(value.organizationId) !== Boolean(value.providerProfileId),
      {
        message:
          "Provide exactly one provider profile or legacy organization identifier",
      },
    ),
  body: z.preprocess((value) => value ?? {}, z.object({})),
});
