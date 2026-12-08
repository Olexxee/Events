import { z } from "zod";

export const initiateReservationsSchema = z.object({
  body: z.preprocess((value) => value ?? {}, z.object({}).strict()),
  params: z.object({ orderId: z.string().uuid() }),
  query: z.object({})
});


export const acceptZeroValueOrderSchema = z.object({
  body: z.preprocess((value) => value ?? {}, z.object({}).strict()),
  params: z.object({ orderId: z.string().uuid() }),
  query: z.object({})
});
