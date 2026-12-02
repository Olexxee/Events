import { z } from "zod";

const uuid = z.string().uuid();
const pagination = {
  cursor: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50)
};

export const listVybeProviderLocationsSchema = z.object({
  params: z.object({}).strict(),
  query: z
    .object({
      organizationId: uuid,
      status: z.enum(["ACTIVE", "PAUSED"]).optional(),
      ...pagination
    })
    .strict(),
  body: z.object({}).strict()
});

export const listVybeProviderVariantsSchema = z.object({
  params: z.object({}).strict(),
  query: z
    .object({
      organizationId: uuid,
      status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional(),
      offeringId: uuid.optional(),
      ...pagination
    })
    .strict(),
  body: z.object({}).strict()
});

export const listVybeStockMovementsSchema = z.object({
  params: z.object({}).strict(),
  query: z
    .object({
      organizationId: uuid,
      variantId: uuid.optional(),
      locationId: uuid.optional(),
      movementType: z
        .enum([
          "RECEIPT",
          "ADJUSTMENT_IN",
          "ADJUSTMENT_OUT",
          "QUARANTINE",
          "RELEASE_QUARANTINE",
          "WASTE"
        ])
        .optional(),
      ...pagination
    })
    .strict(),
  body: z.object({}).strict()
});
