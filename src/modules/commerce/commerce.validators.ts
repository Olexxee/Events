import { z } from "zod";

const uuid = z.string().uuid();

const ticketingLineSchema = z
  .object({
    domain: z.literal("TICKETING"),
    eventId: uuid,
    ticketTypeId: uuid,
    quantity: z.number().int().min(1).max(100)
  })
  .strict();

const vybeLineSchema = z
  .object({
    domain: z.literal("VYBE"),
    sourceType: z.enum([
      "QUANTITY_POOL",
      "CAPACITY_SESSION",
      "EXCLUSIVE_RESOURCE"
    ]),
    sourceReference: uuid,
    quantity: z.number().int().min(1).max(100)
  })
  .strict();

export const createOrderSchema = z.object({
  body: z
    .object({
      items: z
        .array(
          z.discriminatedUnion("domain", [ticketingLineSchema, vybeLineSchema])
        )
        .min(1)
        .max(20)
        .superRefine((items, context) => {
          const ticketTypeIds = items.flatMap((item) =>
            item.domain === "TICKETING" ? [item.ticketTypeId] : []
          );
          if (new Set(ticketTypeIds).size !== ticketTypeIds.length) {
            context.addIssue({
              code: "custom",
              message: "A ticket type may appear only once in an order"
            });
          }
        })
    })
    .strict(),
  params: z.object({}),
  query: z.object({})
});

export const listOrdersSchema = z.object({
  body: z.preprocess((value) => value ?? {}, z.object({})),
  params: z.object({}),
  query: z.object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: uuid.optional()
  })
});

export const orderIdSchema = z.object({
  body: z.preprocess((value) => value ?? {}, z.object({})),
  params: z.object({ orderId: uuid }),
  query: z.object({})
});

export type CreateOrderRequest = z.infer<typeof createOrderSchema>["body"];
