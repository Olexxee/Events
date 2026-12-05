import { z } from "zod";

const uuid = z.string().uuid();
const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return (
      !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
    );
  }, "Must be a valid calendar date");
const reason = z.string().trim().min(10).max(1000);

const specifications = z
  .record(
    z.string().trim().min(1).max(80),
    z.union([
      z.string().trim().max(500),
      z.number().finite(),
      z.boolean(),
      z.array(z.string().trim().min(1).max(120)).max(20)
    ])
  )
  .default({});

export const createAccommodationPropertySchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z
    .object({
      organizationId: uuid,
      providerPropertyKey: z.string().trim().min(2).max(120),
      name: z.string().trim().min(2).max(180),
      addressLine: z.string().trim().max(300).optional(),
      city: z.string().trim().min(2).max(100),
      state: z.string().trim().min(2).max(100),
      country: z.string().trim().min(2).max(100),
      postalCode: z.string().trim().max(32).optional(),
      timezone: z.string().trim().min(3).max(80)
    })
    .strict()
});

export const createAccommodationRoomCategorySchema = z.object({
  params: z.object({ propertyId: uuid }),
  query: z.object({}),
  body: z
    .object({
      providerCategoryKey: z.string().trim().min(2).max(120),
      name: z.string().trim().min(2).max(160),
      description: z.string().trim().max(1000).optional(),
      maxOccupancy: z.number().int().min(1).max(30),
      physicalUnitCount: z.number().int().min(1).max(10000),
      mediaAssetId: uuid,
      specifications,
      offeringId: uuid
    })
    .strict()
});

export const updateAccommodationCapacitySchema = z.object({
  params: z.object({ roomCategoryId: uuid }),
  query: z.object({}),
  body: z
    .object({
      physicalUnitCount: z.number().int().min(1).max(10000),
      mediaAssetId: uuid,
      reason
    })
    .strict()
});

export const createAccommodationAllocationSchema = z.object({
  params: z.object({ roomCategoryId: uuid }),
  query: z.object({}),
  body: z
    .object({
      startDate: dateOnly,
      endDate: dateOnly,
      releaseCutoffLocal: z
        .string()
        .trim()
        .min(20)
        .max(40)
        .regex(
          /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?([+-]([01]\d|2[0-3]):[0-5]\d|Z)$/,
          "Must include an explicit UTC offset"
        ),
      agreementReference: z.string().trim().min(5).max(500),
      mediaAssetId: uuid,
      nights: z
        .array(
          z
            .object({
              stayDate: dateOnly,
              allocatedQuantity: z.number().int().min(1).max(10000)
            })
            .strict()
        )
        .min(1)
        .max(366)
    })
    .strict()
});

export const adjustAccommodationAllocationNightSchema = z.object({
  params: z.object({ allocationNightId: uuid }),
  query: z.object({}),
  body: z
    .object({
      quantityDelta: z
        .number()
        .int()
        .min(-10000)
        .max(10000)
        .refine((value) => value !== 0),
      reason,
      mediaAssetId: uuid
    })
    .strict()
});

export const releaseAccommodationAllocationSchema = z.object({
  params: z.object({ allocationId: uuid }),
  query: z.object({}),
  body: z
    .object({
      reason,
      mediaAssetId: uuid
    })
    .strict()
});

export type CreateAccommodationPropertyBody = z.infer<
  typeof createAccommodationPropertySchema
>["body"];
export type CreateAccommodationRoomCategoryBody = z.infer<
  typeof createAccommodationRoomCategorySchema
>["body"];
export type UpdateAccommodationCapacityBody = z.infer<
  typeof updateAccommodationCapacitySchema
>["body"];
export type CreateAccommodationAllocationBody = z.infer<
  typeof createAccommodationAllocationSchema
>["body"];
export type AdjustAccommodationAllocationNightBody = z.infer<
  typeof adjustAccommodationAllocationNightSchema
>["body"];
export type ReleaseAccommodationAllocationBody = z.infer<
  typeof releaseAccommodationAllocationSchema
>["body"];

export const getAccommodationAvailabilitySchema = z.object({
  params: z.object({ roomCategoryId: uuid }),
  query: z
    .object({
      checkInDate: dateOnly,
      checkOutDate: dateOnly,
      roomQuantity: z.coerce.number().int().min(1).max(20)
    })
    .strict(),
  body: z.object({})
});

export const createAccommodationHoldSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z
    .object({
      roomCategoryId: uuid,
      checkInDate: dateOnly,
      checkOutDate: dateOnly,
      roomQuantity: z.number().int().min(1).max(20),
      idempotencyKey: z.string().trim().min(8).max(128)
    })
    .strict()
});

export const accommodationHoldIdSchema = z.object({
  params: z.object({ holdId: uuid }),
  query: z.object({}),
  body: z.object({})
});

export type GetAccommodationAvailabilityQuery = z.infer<
  typeof getAccommodationAvailabilitySchema
>["query"];
export type CreateAccommodationHoldBody = z.infer<
  typeof createAccommodationHoldSchema
>["body"];

export const discoverAccommodationRoomCategorySchema = z.object({
  params: z.object({ offeringId: uuid }),
  query: z.object({}).strict(),
  body: z.preprocess((value) => value ?? {}, z.object({}))
});

const providerReadQuery = z
  .object({
    organizationId: uuid,
    cursor: uuid.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50)
  })
  .strict();

export const listProviderAccommodationPropertiesSchema = z.object({
  params: z.object({}).strict(),
  query: providerReadQuery,
  body: z.object({})
});

export const listProviderAccommodationRoomCategoriesSchema = z.object({
  params: z.object({ propertyId: uuid }),
  query: providerReadQuery,
  body: z.object({})
});

export const listProviderAccommodationAllocationsSchema = z.object({
  params: z.object({ roomCategoryId: uuid }),
  query: providerReadQuery,
  body: z.object({})
});

export const listProviderAccommodationAllocationAdjustmentsSchema = z.object({
  params: z.object({ allocationId: uuid }),
  query: providerReadQuery,
  body: z.object({})
});

export type AccommodationProviderReadQuery = z.infer<typeof providerReadQuery>;

const accommodationLifecycleBody = z
  .object({
    organizationId: uuid,
    status: z.enum(["ACTIVE", "PAUSED"]),
    expectedVersion: z.number().int().positive(),
    reason
  })
  .strict();

export const updateAccommodationPropertyStatusSchema = z.object({
  params: z.object({ propertyId: uuid }).strict(),
  query: z.object({}).strict(),
  body: accommodationLifecycleBody
});
export const updateAccommodationRoomCategoryStatusSchema = z.object({
  params: z.object({ roomCategoryId: uuid }).strict(),
  query: z.object({}).strict(),
  body: accommodationLifecycleBody
});
export const updateAccommodationAllocationStatusSchema = z.object({
  params: z.object({ allocationId: uuid }).strict(),
  query: z.object({}).strict(),
  body: accommodationLifecycleBody
});
export type UpdateAccommodationLifecycleBody = z.infer<
  typeof accommodationLifecycleBody
>;
