CREATE TYPE "vybe_sellable_variant_status" AS ENUM ('ACTIVE', 'PAUSED', 'ARCHIVED');
CREATE TYPE "vybe_fulfilment_location_status" AS ENUM ('ACTIVE', 'PAUSED');
CREATE TYPE "vybe_fulfilment_mode" AS ENUM ('PICKUP', 'ONSITE_SERVICE');
CREATE TYPE "vybe_stock_movement_type" AS ENUM ('RECEIPT', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'QUARANTINE', 'RELEASE_QUARANTINE', 'WASTE');
CREATE TABLE "vybe_sellable_variants" (
 "id" UUID NOT NULL, "offering_id" UUID NOT NULL, "sku" VARCHAR(80) NOT NULL, "name" VARCHAR(160) NOT NULL,
 "unit_label" VARCHAR(40) NOT NULL, "units_per_sellable" INTEGER NOT NULL DEFAULT 1, "status" "vybe_sellable_variant_status" NOT NULL DEFAULT 'ACTIVE',
 "created_by_user_id" UUID NOT NULL, "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMPTZ(6) NOT NULL,
 CONSTRAINT "vybe_sellable_variants_pkey" PRIMARY KEY ("id"), CONSTRAINT "vybe_sellable_variants_units_positive" CHECK ("units_per_sellable" > 0)
);
CREATE TABLE "vybe_fulfilment_locations" (
 "id" UUID NOT NULL, "provider_profile_id" UUID NOT NULL, "code" VARCHAR(80) NOT NULL, "name" VARCHAR(160) NOT NULL,
 "address_line" VARCHAR(300), "city" VARCHAR(100) NOT NULL, "state" VARCHAR(100) NOT NULL, "country" VARCHAR(100) NOT NULL,
 "timezone" VARCHAR(80) NOT NULL, "fulfilment_mode" "vybe_fulfilment_mode" NOT NULL DEFAULT 'PICKUP',
 "status" "vybe_fulfilment_location_status" NOT NULL DEFAULT 'ACTIVE', "created_by_user_id" UUID NOT NULL,
 "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMPTZ(6) NOT NULL,
 CONSTRAINT "vybe_fulfilment_locations_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "vybe_stock_balances" (
 "id" UUID NOT NULL, "variant_id" UUID NOT NULL, "location_id" UUID NOT NULL, "on_hand_quantity" INTEGER NOT NULL DEFAULT 0,
 "quarantined_quantity" INTEGER NOT NULL DEFAULT 0, "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updated_at" TIMESTAMPTZ(6) NOT NULL, CONSTRAINT "vybe_stock_balances_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "vybe_stock_balances_nonnegative" CHECK ("on_hand_quantity" >= 0 AND "quarantined_quantity" >= 0 AND "quarantined_quantity" <= "on_hand_quantity")
);
CREATE TABLE "vybe_stock_movements" (
 "id" UUID NOT NULL, "balance_id" UUID NOT NULL, "variant_id" UUID NOT NULL, "location_id" UUID NOT NULL,
 "actor_user_id" UUID NOT NULL, "movement_type" "vybe_stock_movement_type" NOT NULL, "quantity" INTEGER NOT NULL,
 "idempotency_key" VARCHAR(128) NOT NULL, "reason" VARCHAR(1000) NOT NULL, "evidence_reference" VARCHAR(1000),
 "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "vybe_stock_movements_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "vybe_stock_movements_quantity_positive" CHECK ("quantity" > 0)
);
CREATE UNIQUE INDEX "vybe_sellable_variants_offering_sku_key" ON "vybe_sellable_variants"("offering_id","sku");
CREATE INDEX "vybe_sellable_variants_offering_status_idx" ON "vybe_sellable_variants"("offering_id","status","created_at");
CREATE UNIQUE INDEX "vybe_fulfilment_locations_provider_code_key" ON "vybe_fulfilment_locations"("provider_profile_id","code");
CREATE INDEX "vybe_fulfilment_locations_provider_status_idx" ON "vybe_fulfilment_locations"("provider_profile_id","status","city");
CREATE UNIQUE INDEX "vybe_stock_balances_variant_location_key" ON "vybe_stock_balances"("variant_id","location_id");
CREATE INDEX "vybe_stock_balances_location_updated_idx" ON "vybe_stock_balances"("location_id","updated_at");
CREATE UNIQUE INDEX "vybe_stock_movements_actor_idempotency_key" ON "vybe_stock_movements"("actor_user_id","idempotency_key");
CREATE INDEX "vybe_stock_movements_balance_created_idx" ON "vybe_stock_movements"("balance_id","created_at");
CREATE INDEX "vybe_stock_movements_variant_location_created_idx" ON "vybe_stock_movements"("variant_id","location_id","created_at");
ALTER TABLE "vybe_sellable_variants" ADD CONSTRAINT "vybe_sellable_variants_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vybe_fulfilment_locations" ADD CONSTRAINT "vybe_fulfilment_locations_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vybe_sellable_variants" ADD CONSTRAINT "vybe_sellable_variants_offering_id_fkey" FOREIGN KEY ("offering_id") REFERENCES "vybe_offerings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vybe_fulfilment_locations" ADD CONSTRAINT "vybe_fulfilment_locations_provider_profile_id_fkey" FOREIGN KEY ("provider_profile_id") REFERENCES "vybe_provider_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vybe_stock_balances" ADD CONSTRAINT "vybe_stock_balances_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "vybe_sellable_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE, ADD CONSTRAINT "vybe_stock_balances_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "vybe_fulfilment_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vybe_stock_movements" ADD CONSTRAINT "vybe_stock_movements_balance_id_fkey" FOREIGN KEY ("balance_id") REFERENCES "vybe_stock_balances"("id") ON DELETE RESTRICT ON UPDATE CASCADE, ADD CONSTRAINT "vybe_stock_movements_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "vybe_sellable_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE, ADD CONSTRAINT "vybe_stock_movements_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "vybe_fulfilment_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE, ADD CONSTRAINT "vybe_stock_movements_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE FUNCTION prevent_vybe_stock_movement_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Vybe stock movements are immutable' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "vybe_stock_movements_immutable" BEFORE UPDATE OR DELETE ON "vybe_stock_movements" FOR EACH ROW EXECUTE FUNCTION prevent_vybe_stock_movement_mutation();
