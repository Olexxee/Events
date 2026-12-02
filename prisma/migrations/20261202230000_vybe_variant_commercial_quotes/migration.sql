ALTER TABLE "vybe_sellable_variants"
  ADD COLUMN "current_version" INTEGER NOT NULL DEFAULT 1;

CREATE TYPE "vybe_stock_pricing_unit" AS ENUM ('PER_ITEM');

CREATE TABLE "vybe_sellable_variant_versions" (
  "id" UUID NOT NULL,
  "variant_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "unit_label" VARCHAR(40) NOT NULL,
  "units_per_sellable" INTEGER NOT NULL,
  "amount_minor" BIGINT NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'NGN',
  "idempotency_key" VARCHAR(128),
  "request_hash" CHAR(64),
  "pricing_unit" "vybe_stock_pricing_unit" NOT NULL DEFAULT 'PER_ITEM',
  "created_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vybe_sellable_variant_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vybe_sellable_variant_versions_version_positive" CHECK ("version" > 0),
  CONSTRAINT "vybe_sellable_variant_versions_units_positive" CHECK ("units_per_sellable" > 0),
  CONSTRAINT "vybe_sellable_variant_versions_amount_nonnegative" CHECK ("amount_minor" >= 0),
  CONSTRAINT "vybe_sellable_variant_versions_currency_ngn" CHECK ("currency" = 'NGN')
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "vybe_sellable_variants" v
    LEFT JOIN "vybe_offerings" o ON o."id" = v."offering_id"
    LEFT JOIN "vybe_offering_versions" ov
      ON ov."offering_id" = o."id"
     AND ov."version" = o."current_published_version"
     AND ov."status" = 'PUBLISHED'
    WHERE ov."id" IS NULL
       OR COALESCE(ov."content"->'price'->>'amountMinor', '') !~ '^[0-9]{1,18}$'
       OR COALESCE(ov."content"->'price'->>'currency', '') <> 'NGN'
  ) THEN
    RAISE EXCEPTION
      'Cannot backfill sellable variant pricing: a variant has no valid published NGN offering price';
  END IF;
END;
$$;

INSERT INTO "vybe_sellable_variant_versions" (
  "id",
  "variant_id",
  "version",
  "name",
  "unit_label",
  "units_per_sellable",
  "amount_minor",
  "currency",
  "pricing_unit",
  "created_by_user_id",
  "created_at"
)
SELECT
  gen_random_uuid(),
  v."id",
  1,
  v."name",
  v."unit_label",
  v."units_per_sellable",
  (ov."content"->'price'->>'amountMinor')::BIGINT,
  'NGN',
  'PER_ITEM',
  v."created_by_user_id",
  v."created_at"
FROM "vybe_sellable_variants" v
JOIN "vybe_offerings" o
  ON o."id" = v."offering_id"
JOIN "vybe_offering_versions" ov
  ON ov."offering_id" = o."id"
 AND ov."version" = o."current_published_version"
 AND ov."status" = 'PUBLISHED';

CREATE UNIQUE INDEX "vybe_sellable_variant_versions_variant_version_key"
  ON "vybe_sellable_variant_versions"("variant_id", "version");
CREATE UNIQUE INDEX "vybe_sellable_variant_versions_variant_idempotency_key"
  ON "vybe_sellable_variant_versions"("variant_id", "idempotency_key");
CREATE INDEX "vybe_sellable_variant_versions_variant_created_idx"
  ON "vybe_sellable_variant_versions"("variant_id", "created_at");

ALTER TABLE "vybe_sellable_variant_versions"
  ADD CONSTRAINT "vybe_sellable_variant_versions_variant_id_fkey"
    FOREIGN KEY ("variant_id") REFERENCES "vybe_sellable_variants"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "vybe_sellable_variant_versions_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "vybe_stock_quotes" (
  "id" UUID NOT NULL,
  "quote_reference" VARCHAR(48) NOT NULL,
  "customer_user_id" UUID NOT NULL,
  "offering_id" UUID NOT NULL,
  "offering_version" INTEGER NOT NULL,
  "variant_id" UUID NOT NULL,
  "variant_version" INTEGER NOT NULL,
  "location_id" UUID NOT NULL,
  "quantity" INTEGER NOT NULL,
  "unit_amount_minor" BIGINT NOT NULL,
  "line_amount_minor" BIGINT NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'NGN',
  "pricing_unit" "vybe_stock_pricing_unit" NOT NULL DEFAULT 'PER_ITEM',
  "idempotency_key" VARCHAR(128) NOT NULL,
  "request_hash" CHAR(64) NOT NULL,
  "snapshot" JSONB NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vybe_stock_quotes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vybe_stock_quotes_quantity_positive" CHECK ("quantity" > 0),
  CONSTRAINT "vybe_stock_quotes_amount_nonnegative"
    CHECK ("unit_amount_minor" >= 0 AND "line_amount_minor" >= 0),
  CONSTRAINT "vybe_stock_quotes_currency_ngn" CHECK ("currency" = 'NGN'),
  CONSTRAINT "vybe_stock_quotes_line_total_matches"
    CHECK ("line_amount_minor" = "unit_amount_minor" * "quantity"),
  CONSTRAINT "vybe_stock_quotes_expiry_after_creation"
    CHECK ("expires_at" > "created_at")
);

CREATE UNIQUE INDEX "vybe_stock_quotes_quote_reference_key"
  ON "vybe_stock_quotes"("quote_reference");
CREATE UNIQUE INDEX "vybe_stock_quotes_customer_idempotency_key"
  ON "vybe_stock_quotes"("customer_user_id", "idempotency_key");
CREATE INDEX "vybe_stock_quotes_customer_created_idx"
  ON "vybe_stock_quotes"("customer_user_id", "created_at");
CREATE INDEX "vybe_stock_quotes_variant_location_expiry_idx"
  ON "vybe_stock_quotes"("variant_id", "location_id", "expires_at");

ALTER TABLE "vybe_stock_quotes"
  ADD CONSTRAINT "vybe_stock_quotes_customer_user_id_fkey"
    FOREIGN KEY ("customer_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "vybe_stock_quotes_offering_version_fkey"
    FOREIGN KEY ("offering_id", "offering_version")
    REFERENCES "vybe_offering_versions"("offering_id", "version")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "vybe_stock_quotes_variant_version_fkey"
    FOREIGN KEY ("variant_id", "variant_version")
    REFERENCES "vybe_sellable_variant_versions"("variant_id", "version")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "vybe_stock_quotes_location_id_fkey"
    FOREIGN KEY ("location_id") REFERENCES "vybe_fulfilment_locations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION prevent_vybe_commercial_snapshot_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Vybe commercial snapshots are immutable'
    USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "vybe_sellable_variant_versions_immutable"
  BEFORE UPDATE OR DELETE ON "vybe_sellable_variant_versions"
  FOR EACH ROW EXECUTE FUNCTION prevent_vybe_commercial_snapshot_mutation();

CREATE TRIGGER "vybe_stock_quotes_immutable"
  BEFORE UPDATE OR DELETE ON "vybe_stock_quotes"
  FOR EACH ROW EXECUTE FUNCTION prevent_vybe_commercial_snapshot_mutation();
