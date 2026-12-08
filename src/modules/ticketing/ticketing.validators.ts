import { z } from "zod";

const uuid = z.string().uuid();
const benefitSchema = z.object({
  code: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(160),
  quantity: z.number().int().min(1).max(1000),
  validForMinutes: z.number().int().min(1).max(10080).optional()
});
export const createTicketTypeSchema = z.object({
  params: z.object({ eventId: uuid }),
  body: z
    .object({
      name: z.string().trim().min(2).max(120),
      description: z.string().trim().max(2000).optional(),
      admissionClass: z.string().trim().max(120).optional(),
      priceMinor: z.string().regex(/^\d{1,18}$/),
      currency: z.literal("NGN").default("NGN"),
      benefits: z.array(benefitSchema).max(30).default([]),
      capacity: z.number().int().min(1).max(1000000),
      salesStartsAt: z.string().datetime({ offset: true }).optional(),
      salesEndsAt: z.string().datetime({ offset: true }).optional(),
      minPerOrder: z.number().int().min(1).max(100).default(1),
      maxPerOrder: z.number().int().min(1).max(100).default(10),
      transferable: z.boolean().default(false)
    })
    .refine((value) => value.maxPerOrder >= value.minPerOrder, {
      message:
        "Maximum per order must be greater than or equal to minimum per order",
      path: ["maxPerOrder"]
    })
    .refine(
      (value) =>
        !value.salesStartsAt ||
        !value.salesEndsAt ||
        Date.parse(value.salesEndsAt) > Date.parse(value.salesStartsAt),
      {
        message: "Sales end must be after sales start",
        path: ["salesEndsAt"]
      }
    )
});
export const eventIdSchema = z.object({ params: z.object({ eventId: uuid }) });
export const holdSchema = z.object({
  params: z.object({ eventId: uuid }),
  body: z.object({
    idempotencyKey: z.string().trim().min(16).max(128),
    checkoutReference: z.string().trim().min(1).max(160).optional(),
    items: z
      .array(
        z.object({
          ticketTypeId: uuid,
          quantity: z.number().int().min(1).max(100)
        })
      )
      .min(1)
      .max(20)
      .superRefine((items, ctx) => {
        const ids = items.map((item) => item.ticketTypeId);
        if (new Set(ids).size !== ids.length) {
          ctx.addIssue({
            code: "custom",
            message: "A ticket type may appear only once per hold"
          });
        }
      })
  })
});
export const holdIdSchema = z.object({ params: z.object({ id: uuid }) });

const ticketTypeStatusSchema = z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]);
export const ticketTypeManagementParamsSchema = z.object({
  params: z.object({ eventId: uuid, ticketTypeId: uuid })
});

export const createTicketTypeVersionSchema = z.object({
  params: z.object({ eventId: uuid, ticketTypeId: uuid }),
  body: z.object({
    expectedCurrentVersion: z.number().int().min(1),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(2000).nullable().optional(),
    admissionClass: z.string().trim().max(120).nullable().optional(),
    priceMinor: z.string().regex(/^\d{1,18}$/),
    currency: z.literal("NGN").default("NGN"),
    benefits: z.array(benefitSchema).max(30).optional(),
    transferable: z.boolean().optional()
  })
});

export const updateTicketTypeSalesRulesSchema = z.object({
  params: z.object({ eventId: uuid, ticketTypeId: uuid }),
  body: z
    .object({
      salesStartsAt: z
        .string()
        .datetime({ offset: true })
        .nullable()
        .optional(),
      salesEndsAt: z.string().datetime({ offset: true }).nullable().optional(),
      minPerOrder: z.number().int().min(1).max(100).optional(),
      maxPerOrder: z.number().int().min(1).max(100).optional()
    })
    .refine(
      (value) => Object.values(value).some((item) => item !== undefined),
      {
        message: "At least one sales rule must be supplied"
      }
    )
    .refine(
      (value) =>
        !value.salesStartsAt ||
        !value.salesEndsAt ||
        Date.parse(value.salesEndsAt) > Date.parse(value.salesStartsAt),
      {
        message: "Sales end must be after sales start",
        path: ["salesEndsAt"]
      }
    )
    .refine(
      (value) =>
        value.minPerOrder === undefined ||
        value.maxPerOrder === undefined ||
        value.maxPerOrder >= value.minPerOrder,
      {
        message:
          "Maximum per order must be greater than or equal to minimum per order",
        path: ["maxPerOrder"]
      }
    )
});

export const changeTicketTypeStatusSchema = z.object({
  params: z.object({ eventId: uuid, ticketTypeId: uuid }),
  body: z.object({ status: ticketTypeStatusSchema })
});

export const adjustTicketTypeCapacitySchema = z.object({
  params: z.object({ eventId: uuid, ticketTypeId: uuid }),
  body: z.object({
    expectedCapacity: z.number().int().min(1).max(1000000),
    newCapacity: z.number().int().min(1).max(1000000),
    reason: z.string().trim().min(5).max(500)
  })
});

export const listManagedTicketHoldsSchema = z.object({
  params: z.object({ eventId: uuid }),
  query: z.object({
    status: z.enum(["ACTIVE", "RELEASED", "EXPIRED", "CONSUMED"]).optional(),
    cursor: z.string().min(1).max(2048).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25)
  })
});


export const listCustomerTicketsSchema = z.object({
  query: z.object({
    cursor: z.string().min(1).max(2048).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25)
  })
});

export const customerTicketCredentialSchema = z.object({
  params: z.object({ id: uuid })
});
