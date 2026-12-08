import { z } from "zod";

export const listDeadLetterReleasesSchema = z.object({
  body: z.preprocess((value) => value ?? {}, z.object({}).strict()),
  params: z.object({}),
  query: z.object({
    limit: z.coerce.number().int().min(1).max(100).default(25)
  })
});

export const retryDeadLetterReleaseSchema = z.object({
  body: z
    .object({
      reason: z.string().trim().min(8).max(500)
    })
    .strict(),
  params: z.object({ commandId: z.string().uuid() }),
  query: z.object({})
});
