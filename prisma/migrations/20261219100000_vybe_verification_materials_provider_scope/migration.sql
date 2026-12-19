ALTER TABLE "vybe_inventory_evidence"
ADD COLUMN "provider_profile_id" UUID;

ALTER TABLE "vybe_inventory_evidence"
ALTER COLUMN "organization_id" DROP NOT NULL;

ALTER TABLE "vybe_inventory_evidence"
ADD CONSTRAINT "vybe_inventory_evidence_provider_profile_id_fkey"
FOREIGN KEY ("provider_profile_id") REFERENCES "vybe_provider_profiles"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "vybe_inventory_evidence"
ADD CONSTRAINT "vybe_inventory_evidence_exactly_one_owner_check"
CHECK (("organization_id" IS NOT NULL) <> ("provider_profile_id" IS NOT NULL));

CREATE INDEX "vybe_inventory_evidence_provider_profile_resource_status_idx"
ON "vybe_inventory_evidence"("provider_profile_id", "resource_type", "resource_id", "status");
