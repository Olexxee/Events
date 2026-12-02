import { z } from "zod";

const uuid = z.string().uuid();

export const createVybeStockReservationSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z
    .object({
      quoteReference: z.string().trim().min(8).max(48),
      idempotencyKey: z.string().trim().min(16).max(128)
    })
    .strict()
});

export const releaseVybeStockReservationSchema = z.object({
  params: z.object({ reservationId: uuid }),
  query: z.object({}),
  body: z.preprocess((value) => value ?? {}, z.object({}).strict())
});
