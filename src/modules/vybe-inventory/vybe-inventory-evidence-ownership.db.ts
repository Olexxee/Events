import type {
  Prisma,
  VybeInventoryEvidenceResourceType
} from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";

type ResourceOwnerRow = { providerProfileId: string };

/**
 * Resolves the canonical Provider Profile for an inventory evidence resource.
 * Every multi-owner resource path is checked in one query so a malformed
 * cross-provider relationship cannot be hidden by selecting only one parent.
 */
export async function resolveVybeInventoryEvidenceProviderProfile(
  tx: Prisma.TransactionClient,
  input: {
    resourceType: VybeInventoryEvidenceResourceType;
    resourceId: string;
  }
): Promise<string> {
  let rows: ResourceOwnerRow[];

  switch (input.resourceType) {
    case "INVENTORY_ALLOCATION":
      rows = await tx.$queryRaw<ResourceOwnerRow[]>(Prisma.sql`
        SELECT offering.provider_profile_id AS "providerProfileId"
        FROM vybe_inventory_allocations allocation
        JOIN vybe_inventory_pools pool ON pool.id = allocation.pool_id
        JOIN vybe_offerings offering ON offering.id = pool.offering_id
        WHERE allocation.id = ${input.resourceId}::uuid
      `);
      break;

    case "STOCK_MOVEMENT":
      rows = await tx.$queryRaw<ResourceOwnerRow[]>(Prisma.sql`
        SELECT offering.provider_profile_id AS "providerProfileId"
        FROM vybe_stock_movements movement
        JOIN vybe_sellable_variants variant ON variant.id = movement.variant_id
        JOIN vybe_offerings offering ON offering.id = variant.offering_id
        JOIN vybe_stock_balances balance
          ON balance.id = movement.balance_id
         AND balance.variant_id = movement.variant_id
         AND balance.location_id = movement.location_id
        JOIN vybe_fulfilment_locations location
          ON location.id = movement.location_id
         AND location.provider_profile_id = offering.provider_profile_id
        WHERE movement.id = ${input.resourceId}::uuid
      `);
      break;

    case "ACCOMMODATION_ROOM_CATEGORY":
      rows = await tx.$queryRaw<ResourceOwnerRow[]>(Prisma.sql`
        SELECT category.provider_profile_id AS "providerProfileId"
        FROM vybe_accommodation_room_categories category
        JOIN vybe_accommodation_properties property
          ON property.id = category.property_id
         AND property.provider_profile_id = category.provider_profile_id
        JOIN vybe_offerings offering
          ON offering.id = category.offering_id
         AND offering.provider_profile_id = category.provider_profile_id
        WHERE category.id = ${input.resourceId}::uuid
      `);
      break;

    case "ACCOMMODATION_ALLOCATION":
      rows = await tx.$queryRaw<ResourceOwnerRow[]>(Prisma.sql`
        SELECT category.provider_profile_id AS "providerProfileId"
        FROM vybe_accommodation_allocations allocation
        JOIN vybe_accommodation_room_categories category
          ON category.id = allocation.room_category_id
        WHERE allocation.id = ${input.resourceId}::uuid
      `);
      break;

    case "ACCOMMODATION_ADJUSTMENT":
      rows = await tx.$queryRaw<ResourceOwnerRow[]>(Prisma.sql`
        SELECT category.provider_profile_id AS "providerProfileId"
        FROM vybe_accommodation_allocation_adjustments adjustment
        JOIN vybe_accommodation_allocation_nights allocation_night
          ON allocation_night.id = adjustment.allocation_night_id
        JOIN vybe_accommodation_room_categories category
          ON category.id = allocation_night.room_category_id
        JOIN vybe_accommodation_allocations allocation
          ON allocation.id = allocation_night.allocation_id
         AND allocation.room_category_id = allocation_night.room_category_id
        WHERE adjustment.id = ${input.resourceId}::uuid
      `);
      break;

    case "TIME_SLOT_OCCURRENCE":
      rows = await tx.$queryRaw<ResourceOwnerRow[]>(Prisma.sql`
        SELECT offering.provider_profile_id AS "providerProfileId"
        FROM vybe_time_slot_occurrences occurrence
        JOIN vybe_offerings offering ON offering.id = occurrence.offering_id
        LEFT JOIN vybe_time_slot_resource_groups resource_group
          ON resource_group.id = occurrence.resource_group_id
        WHERE occurrence.id = ${input.resourceId}::uuid
          AND (
            occurrence.resource_group_id IS NULL
            OR (
              resource_group.provider_profile_id = offering.provider_profile_id
              AND resource_group.offering_id = offering.id
            )
          )
      `);
      break;

    case "TIME_SLOT_RESOURCE_GROUP":
      rows = await tx.$queryRaw<ResourceOwnerRow[]>(Prisma.sql`
        SELECT resource_group.provider_profile_id AS "providerProfileId"
        FROM vybe_time_slot_resource_groups resource_group
        JOIN vybe_offerings offering
          ON offering.id = resource_group.offering_id
         AND offering.provider_profile_id = resource_group.provider_profile_id
        WHERE resource_group.id = ${input.resourceId}::uuid
      `);
      break;

    case "TIME_SLOT_RESOURCE":
      rows = await tx.$queryRaw<ResourceOwnerRow[]>(Prisma.sql`
        SELECT resource.provider_profile_id AS "providerProfileId"
        FROM vybe_time_slot_resources resource
        WHERE resource.id = ${input.resourceId}::uuid
      `);
      break;

    case "TIME_SLOT_RESOURCE_GROUP_MEMBER":
      rows = await tx.$queryRaw<ResourceOwnerRow[]>(Prisma.sql`
        SELECT resource_group.provider_profile_id AS "providerProfileId"
        FROM vybe_time_slot_resource_group_members member
        JOIN vybe_time_slot_resource_groups resource_group
          ON resource_group.id = member.resource_group_id
        JOIN vybe_time_slot_resources resource
          ON resource.id = member.resource_id
         AND resource.provider_profile_id = resource_group.provider_profile_id
        JOIN vybe_offerings offering
          ON offering.id = resource_group.offering_id
         AND offering.provider_profile_id = resource_group.provider_profile_id
        WHERE member.id = ${input.resourceId}::uuid
      `);
      break;

    default: {
      const exhaustive: never = input.resourceType;
      throw new AppError(
        "VYBE_INVENTORY_EVIDENCE_RESOURCE_UNSUPPORTED",
        `Unsupported inventory evidence resource type: ${String(exhaustive)}`,
        422
      );
    }
  }

  if (rows.length !== 1 || !rows[0]?.providerProfileId) {
    throw new AppError(
      "VYBE_INVENTORY_EVIDENCE_RESOURCE_INVALID",
      "The inventory resource was not found or its provider ownership is inconsistent",
      422
    );
  }

  return rows[0].providerProfileId;
}
