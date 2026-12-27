import { describe, expect, it, vi } from "vitest";
import type { Prisma, VybeInventoryEvidenceResourceType } from "@prisma/client";
import { resolveVybeInventoryEvidenceProviderProfile } from "../src/modules/vybe-inventory/vybe-inventory-evidence-ownership.db.js";

const RESOURCE_TYPES = [
  "INVENTORY_ALLOCATION",
  "STOCK_MOVEMENT",
  "ACCOMMODATION_ROOM_CATEGORY",
  "ACCOMMODATION_ALLOCATION",
  "ACCOMMODATION_ADJUSTMENT",
  "TIME_SLOT_OCCURRENCE",
  "TIME_SLOT_RESOURCE_GROUP",
  "TIME_SLOT_RESOURCE",
  "TIME_SLOT_RESOURCE_GROUP_MEMBER"
] as const satisfies readonly VybeInventoryEvidenceResourceType[];

const RESOURCE_ID = "22222222-2222-4222-8222-222222222222";
const PROVIDER_PROFILE_ID = "11111111-1111-4111-8111-111111111111";

describe("Vybe inventory evidence resource ownership", () => {
  it("resolves every supported resource type", async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValue([{ providerProfileId: PROVIDER_PROFILE_ID }]);
    const tx = { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient;

    for (const resourceType of RESOURCE_TYPES) {
      await expect(
        resolveVybeInventoryEvidenceProviderProfile(tx, {
          resourceType,
          resourceId: RESOURCE_ID
        })
      ).resolves.toBe(PROVIDER_PROFILE_ID);
    }

    expect(queryRaw).toHaveBeenCalledTimes(RESOURCE_TYPES.length);
  });

  it("rejects missing or inconsistent resource ownership", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([])
    } as unknown as Prisma.TransactionClient;

    await expect(
      resolveVybeInventoryEvidenceProviderProfile(tx, {
        resourceType: "STOCK_MOVEMENT",
        resourceId: RESOURCE_ID
      })
    ).rejects.toMatchObject({
      code: "VYBE_INVENTORY_EVIDENCE_RESOURCE_INVALID",
      statusCode: 422
    });
  });

  it("rejects ambiguous ownership results", async () => {
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValue([
          { providerProfileId: PROVIDER_PROFILE_ID },
          { providerProfileId: "33333333-3333-4333-8333-333333333333" }
        ])
    } as unknown as Prisma.TransactionClient;

    await expect(
      resolveVybeInventoryEvidenceProviderProfile(tx, {
        resourceType: "TIME_SLOT_RESOURCE_GROUP_MEMBER",
        resourceId: RESOURCE_ID
      })
    ).rejects.toMatchObject({
      code: "VYBE_INVENTORY_EVIDENCE_RESOURCE_INVALID",
      statusCode: 422
    });
  });
});
