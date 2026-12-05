import { z } from "zod";

const uuid = z.string().uuid();
const mediaAssetId = uuid;
const isoWithOffset = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/,
    "A full ISO-8601 timestamp with an explicit UTC offset is required"
  );
const validityWindow = {
  validFrom: isoWithOffset.optional(),
  validUntil: isoWithOffset.optional()
};
const providerReadQuery = z.object({
  organizationId: uuid,
  cursor: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50)
});
const emptyBody = z.preprocess((value) => value ?? {}, z.object({}));

export const listVybeProviderTimeSlotOccurrencesSchema = z.object({
  params: z.object({}),
  query: providerReadQuery,
  body: emptyBody
});
export const listVybeProviderTimeSlotResourceGroupsSchema =
  listVybeProviderTimeSlotOccurrencesSchema;
export const listVybeProviderTimeSlotResourcesSchema =
  listVybeProviderTimeSlotOccurrencesSchema;
export const listVybeProviderTimeSlotResourceGroupMembersSchema = z.object({
  params: z.object({ groupId: uuid }),
  query: providerReadQuery,
  body: emptyBody
});

export const createVybeTimeSlotOccurrenceSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z
    .object({
      offeringId: uuid,
      inventoryMode: z.enum(["CAPACITY", "EXCLUSIVE"]),
      timezone: z.string().trim().min(1).max(80),
      serviceStartsAt: isoWithOffset,
      serviceEndsAt: isoWithOffset,
      preBufferSeconds: z.number().int().min(0).max(86400).default(0),
      postBufferSeconds: z.number().int().min(0).max(86400).default(0),
      capacity: z.number().int().min(1).max(100000).optional(),
      resourceGroupId: uuid.optional(),
      mediaAssetId
    })
    .strict()
    .superRefine((value, context) => {
      if (value.inventoryMode === "CAPACITY") {
        if (value.capacity === undefined)
          context.addIssue({
            code: "custom",
            path: ["capacity"],
            message: "Capacity is required for CAPACITY occurrences"
          });
        if (value.resourceGroupId !== undefined)
          context.addIssue({
            code: "custom",
            path: ["resourceGroupId"],
            message: "A resource group is not valid for CAPACITY occurrences"
          });
      } else {
        if (value.capacity !== undefined)
          context.addIssue({
            code: "custom",
            path: ["capacity"],
            message: "Capacity is not valid for EXCLUSIVE occurrences"
          });
        if (value.resourceGroupId === undefined)
          context.addIssue({
            code: "custom",
            path: ["resourceGroupId"],
            message: "A resource group is required for EXCLUSIVE occurrences"
          });
      }
    })
});
export const createVybeTimeSlotResourceGroupSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z
    .object({
      offeringId: uuid,
      name: z.string().trim().min(2).max(120),
      ...validityWindow,
      mediaAssetId
    })
    .strict()
});
export const createVybeTimeSlotResourceSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z
    .object({
      offeringId: uuid,
      providerResourceKey: z.string().trim().min(2).max(120),
      name: z.string().trim().min(2).max(160),
      mediaAssetId
    })
    .strict()
});
export const addVybeTimeSlotResourceGroupMemberSchema = z.object({
  params: z.object({ groupId: uuid }),
  query: z.object({}),
  body: z.object({ resourceId: uuid, ...validityWindow, mediaAssetId }).strict()
});
export const discoverPublicVybeTimeSlotOccurrencesSchema = z.object({
  params: z.object({ offeringId: uuid }),
  query: z
    .object({
      from: isoWithOffset,
      to: isoWithOffset,
      limit: z.coerce.number().int().min(1).max(100).default(50)
    })
    .superRefine((value, context) => {
      const from = new Date(value.from).getTime(),
        to = new Date(value.to).getTime();
      if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
        context.addIssue({
          code: "custom",
          path: ["to"],
          message: "The end of the availability window must be after its start"
        });
        return;
      }
      if (to - from > 31 * 24 * 60 * 60 * 1000)
        context.addIssue({
          code: "custom",
          path: ["to"],
          message: "Time-slot discovery windows cannot exceed 31 days"
        });
    }),
  body: emptyBody
});
export const getVybeTimeSlotAvailabilitySchema = z.object({
  params: z.object({ occurrenceId: uuid }),
  query: z.object({}),
  body: emptyBody
});
export const createVybeTimeSlotCapacityHoldSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z
    .object({
      occurrenceId: uuid,
      quantity: z.number().int().min(1).max(100000),
      idempotencyKey: z.string().trim().min(16).max(128)
    })
    .strict()
});
export const releaseVybeTimeSlotCapacityHoldSchema = z.object({
  params: z.object({ holdId: uuid }),
  query: z.object({}),
  body: emptyBody
});
export const getVybeTimeSlotResourceAvailabilitySchema = z.object({
  params: z.object({ occurrenceId: uuid }),
  query: z.object({}),
  body: emptyBody
});
export const createVybeTimeSlotResourceHoldSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z
    .object({
      occurrenceId: uuid,
      idempotencyKey: z.string().trim().min(16).max(128)
    })
    .strict()
});

export const updateVybeProviderTimeSlotOccurrenceSchema = z.object({
  params: z.object({ occurrenceId: uuid }),
  query: z.object({}),
  body: z
    .object({
      organizationId: uuid,
      expectedVersion: z.number().int().min(1),
      reason: z.string().trim().min(5).max(1000),
      status: z.enum(["ACTIVE", "PAUSED"]).optional(),
      timezone: z.string().trim().min(1).max(80).optional(),
      serviceStartsAt: isoWithOffset.optional(),
      serviceEndsAt: isoWithOffset.optional(),
      preBufferSeconds: z.number().int().min(0).max(86400).optional(),
      postBufferSeconds: z.number().int().min(0).max(86400).optional(),
      capacity: z.number().int().min(1).max(100000).optional()
    })
    .strict()
    .superRefine((value, context) => {
      const intervalFields = [
        value.timezone,
        value.serviceStartsAt,
        value.serviceEndsAt
      ];
      if (
        intervalFields.some((field) => field !== undefined) &&
        intervalFields.some((field) => field === undefined)
      ) {
        context.addIssue({
          code: "custom",
          path: ["serviceStartsAt"],
          message:
            "timezone, serviceStartsAt and serviceEndsAt must be supplied together"
        });
      }
      if (
        value.status === undefined &&
        value.timezone === undefined &&
        value.preBufferSeconds === undefined &&
        value.postBufferSeconds === undefined &&
        value.capacity === undefined
      ) {
        context.addIssue({
          code: "custom",
          path: ["expectedVersion"],
          message: "At least one lifecycle or configuration change is required"
        });
      }
    })
});
