import { z } from "zod";

const uuid = z.string().uuid();

export const providerPortfolioEntityReadSchema = z.object({
  params: z.object({ id: uuid }),
  query: z.object({}),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const providerPortfolioPublicationSchema = z.object({
  params: z.object({
    id: uuid,
    portfolioMediaId: uuid
  }),
  query: z.object({}),
  body: z
    .object({
      action: z.enum(["PUBLISH", "UNPUBLISH"])
    })
    .strict()
});

export const providerPortfolioWithdrawSchema = z.object({
  params: z.object({
    id: uuid,
    portfolioMediaId: uuid
  }),
  query: z.object({}),
  body: z.preprocess((value) => value ?? {}, z.object({}).strict())
});

export const providerPortfolioModerationQueueSchema = z.object({
  params: z.object({}),
  query: z.object({
    moderationStatus: z
      .enum(["PENDING_REVIEW", "APPROVED", "REJECTED"])
      .optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50)
  }),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const providerPortfolioModerationSchema = z.object({
  params: z.object({ portfolioMediaId: uuid }),
  query: z.object({}),
  body: z
    .object({
      decision: z.enum(["APPROVE", "REJECT", "TAKE_DOWN"]),
      reason: z.string().trim().min(3).max(1000).optional()
    })
    .strict()
    .superRefine((value, context) => {
      if (value.decision !== "APPROVE" && !value.reason) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["reason"],
          message: "A reason is required for rejection or takedown"
        });
      }
    })
});

export const publicProviderPortfolioSchema = z.object({
  params: z.object({ providerEntityId: uuid }),
  query: z.object({
    category: z
      .enum([
        "ACCOMMODATION",
        "DINING",
        "DRINKS",
        "TABLES_LOUNGES",
        "VIP_EXPERIENCES",
        "OTHER_SERVICES"
      ])
      .optional()
  }),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const providerPortfolioReviewerContentSchema = z.object({
  params: z.object({ portfolioMediaId: uuid }),
  query: z.object({}),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const providerPortfolioContentSchema = z.object({
  params: z.object({ portfolioMediaId: uuid }),
  query: z.object({}),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

export const providerPortfolioOrderSchema = z.object({
  params: z.object({ id: uuid }),
  query: z.object({}),
  body: z
    .object({
      orderedPortfolioMediaIds: z.array(uuid).min(1).max(100)
    })
    .strict()
    .superRefine((value, context) => {
      if (
        new Set(value.orderedPortfolioMediaIds).size !==
        value.orderedPortfolioMediaIds.length
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["orderedPortfolioMediaIds"],
          message: "Portfolio media IDs must be unique"
        });
      }
    })
});

export const providerPortfolioCoverSchema = z.object({
  params: z.object({ id: uuid, portfolioMediaId: uuid }),
  query: z.object({}),
  body: z.object({ action: z.enum(["SET", "CLEAR"]) }).strict()
});
