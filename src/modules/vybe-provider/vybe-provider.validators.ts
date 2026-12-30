import { z } from "zod";

const uuidSchema = z.string().uuid();
const categorySchema = z.enum([
  "ACCOMMODATION",
  "DINING",
  "DRINKS",
  "TABLES_LOUNGES",
  "VIP_EXPERIENCES",
  "OTHER_SERVICES"
]);

const locationSchema = z.object({
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  country: z.string().trim().min(2).max(100)
});

const evidenceSchema = z.object({
  evidenceType: z.string().trim().min(2).max(100),
  requirementReason: z.string().trim().min(10).max(1000),
  mediaAssetId: uuidSchema
});

const singleProviderApplicationBodySchema = z.object({
  organizationId: uuidSchema,
  category: categorySchema,
  serviceDescription: z.string().trim().min(20).max(1500),
  supplyAuthorityStatement: z.string().trim().min(20).max(2000),
  supplyAuthorityAttested: z.literal(true),
  termsAccepted: z.literal(true),
  locations: z.array(locationSchema).min(1).max(10),
  evidence: z.array(evidenceSchema).max(10).optional()
});

const groupedProviderApplicationBodySchema = z.object({
  organizationId: uuidSchema,
  categories: z
    .array(
      z.object({
        category: categorySchema,
        serviceDescription: z.string().trim().min(20).max(1500),
        supplyAuthorityStatement: z.string().trim().min(20).max(2000),
        locations: z.array(locationSchema).min(1).max(10),
        evidence: z.array(evidenceSchema).max(10).optional()
      })
    )
    .min(1)
    .max(3)
    .refine(
      (items) =>
        new Set(items.map((item) => item.category)).size === items.length,
      "Each category can only be selected once"
    ),
  supplyAuthorityAttested: z.literal(true),
  termsAccepted: z.literal(true)
});

export const submitVybeProviderApplicationSchema = z.object({
  body: z.union([
    singleProviderApplicationBodySchema,
    groupedProviderApplicationBodySchema
  ]),
  params: z.object({}),
  query: z.object({})
});

export const vybeProviderApplicationQueueSchema = z.object({
  params: z.object({}),
  query: z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).max(200).optional()
  }),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const reviewVybeProviderApplicationSchema = z.object({
  body: z.object({
    decision: z.enum([
      "UNDER_REVIEW",
      "NEEDS_INFORMATION",
      "APPROVED",
      "REJECTED"
    ]),
    reason: z.string().trim().min(10).max(1000),
    conditions: z.array(z.string().trim().min(2).max(500)).max(20).optional(),
    expiresAt: z.string().datetime().optional(),
    evidenceDecisions: z
      .array(
        z.object({
          evidenceId: uuidSchema,
          status: z.enum(["ACCEPTED", "REJECTED"]),
          reason: z.string().trim().min(10).max(1000)
        })
      )
      .max(10)
      .optional()
  }),
  params: z.object({ id: uuidSchema }),
  query: z.object({})
});

export const addVybeProviderEvidenceSchema = z.object({
  body: z.object({
    evidence: z.array(evidenceSchema).min(1).max(10)
  }),
  params: z.object({ id: uuidSchema }),
  query: z.object({})
});

export const changeVybeProviderApprovalStatusSchema = z.object({
  body: z.object({
    action: z.enum(["SUSPENDED", "REVOKED"]),
    reason: z.string().trim().min(10).max(1000)
  }),
  params: z.object({ id: uuidSchema }),
  query: z.object({})
});

export const organizationVybeProviderReadSchema = z.object({
  params: z.object({ organizationId: uuidSchema }),
  query: z.object({}),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const providerEvidenceDownloadSchema = z.object({
  params: z.object({
    applicationId: uuidSchema,
    evidenceId: uuidSchema,
    organizationId: uuidSchema.optional()
  }),
  query: z.object({}),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const submitProviderEntityApplicationSchema = z.object({
  params: z.object({ id: uuidSchema }),
  query: z.object({}),
  body: z.object({
    categories: z
      .array(
        z.object({
          category: categorySchema,
          serviceDescription: z.string().trim().min(20).max(1500),
          supplyAuthorityStatement: z.string().trim().min(20).max(2000),
          locations: z.array(locationSchema).min(1).max(10),
          evidence: z.array(evidenceSchema).max(10).optional()
        })
      )
      .min(1)
      .max(3)
      .refine(
        (items) =>
          new Set(items.map((item) => item.category)).size === items.length,
        "Each category can only be selected once"
      ),
    supplyAuthorityAttested: z.literal(true),
    termsAccepted: z.literal(true)
  })
});

export const providerEntityApplicationReviewQueueSchema = z.object({
  params: z.object({}),
  query: z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: uuidSchema.optional(),
    providerEntityId: uuidSchema.optional()
  }),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const reviewProviderEntityApplicationSchema = z.object({
  params: z.object({ id: uuidSchema }),
  query: z.object({}),
  body: z.object({
    decision: z.enum([
      "UNDER_REVIEW",
      "NEEDS_INFORMATION",
      "APPROVED",
      "REJECTED"
    ]),
    reason: z.string().trim().min(10).max(1000),
    conditions: z.array(z.string().trim().min(2).max(500)).max(20).optional(),
    expiresAt: z.string().datetime().optional(),
    evidenceDecisions: z
      .array(
        z.object({
          evidenceId: uuidSchema,
          status: z.enum(["ACCEPTED", "REJECTED"]),
          reason: z.string().trim().min(10).max(1000)
        })
      )
      .max(10)
      .optional()
  })
});

export const respondToProviderEntityApplicationSchema = z.object({
  params: z.object({ id: uuidSchema }),
  query: z.object({}),
  body: z.object({
    message: z.string().trim().min(20).max(3000),
    evidence: z.array(evidenceSchema).max(10).optional()
  })
});

export const providerEntityApplicationsReadSchema = z.object({
  params: z.object({ id: uuidSchema }),
  query: z.object({}),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});
