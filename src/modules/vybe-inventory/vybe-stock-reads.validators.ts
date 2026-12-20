import { z } from "zod";

const uuid = z.string().uuid();
const pagination = {
  cursor: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
};

export const listVybeProviderLocationsSchema = z.object({
  params: z.object({}).strict(),
  query: z
    .object({
      providerProfileId: uuid.optional(),
      organizationId: uuid.optional(),
      status: z.enum(["ACTIVE", "PAUSED"]).optional(),
      ...pagination,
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
  body: z.object({}).strict(),
});

export const listVybeProviderVariantsSchema = z.object({
  params: z.object({}).strict(),
  query: z
    .object({
      providerProfileId: uuid.optional(),
      organizationId: uuid.optional(),
      status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional(),
      offeringId: uuid.optional(),
      ...pagination,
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
  body: z.object({}).strict(),
});

export const listVybeStockMovementsSchema = z.object({
  params: z.object({}).strict(),
  query: z
    .object({
      organizationId: uuid.optional(),
      providerProfileId: uuid.optional(),
      variantId: uuid.optional(),
      locationId: uuid.optional(),
      movementType: z
        .enum([
          "RECEIPT",
          "ADJUSTMENT_IN",
          "ADJUSTMENT_OUT",
          "QUARANTINE",
          "RELEASE_QUARANTINE",
          "WASTE",
        ])
        .optional(),
      ...pagination,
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
  body: z.object({}).strict(),
});
