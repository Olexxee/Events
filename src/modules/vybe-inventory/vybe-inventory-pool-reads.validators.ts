import { z } from "zod";

const uuid = z.string().uuid();
const pagination = {
  cursor: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50)
};

export const listVybeProviderInventoryPoolsSchema = z.object({
  params: z.object({}).strict(),
  query: z.object({ organizationId: uuid, ...pagination }).strict(),
  body: z.object({}).strict()
});

export const listVybeProviderInventoryPoolAllocationsSchema = z.object({
  params: z.object({ poolId: uuid }),
  query: z.object({ organizationId: uuid, ...pagination }).strict(),
  body: z.object({}).strict()
});
