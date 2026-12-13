import { z } from "zod";

const uuidSchema = z.string().uuid();

const individualDraftSchema = z.object({
  ownershipType: z.literal("INDIVIDUAL"),
  displayName: z.string().trim().min(2).max(160)
});

const businessDraftSchema = z.object({
  ownershipType: z.literal("BUSINESS"),
  displayName: z.string().trim().min(2).max(160),
  businessLegalName: z.string().trim().min(2).max(200),
  businessJurisdiction: z.string().trim().min(2).max(100),
  businessRegistrationIdentifier: z.string().trim().min(1).max(120).optional()
});

export const createProviderEntityDraftSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z.discriminatedUnion("ownershipType", [
    individualDraftSchema,
    businessDraftSchema
  ])
});

export const providerEntityIdSchema = z.object({
  params: z.object({ id: uuidSchema }),
  query: z.object({}),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const updateProviderEntityDraftSchema = z.object({
  params: z.object({ id: uuidSchema }),
  query: z.object({}),
  body: z
    .object({
      expectedVersion: z.number().int().min(1),
      displayName: z.string().trim().min(2).max(160).optional(),
      businessLegalName: z.string().trim().min(2).max(200).optional(),
      businessJurisdiction: z.string().trim().min(2).max(100).optional(),
      businessRegistrationIdentifier: z
        .string()
        .trim()
        .min(1)
        .max(120)
        .nullable()
        .optional()
    })
    .refine(
      (body) =>
        body.displayName !== undefined ||
        body.businessLegalName !== undefined ||
        body.businessJurisdiction !== undefined ||
        body.businessRegistrationIdentifier !== undefined,
      "Provide at least one field to update"
    )
});
