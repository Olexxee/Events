ALTER TABLE "vybe_stock_balances"
  ADD COLUMN "held_quantity" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "committed_quantity" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "vybe_stock_balances"
  DROP CONSTRAINT "vybe_stock_balances_nonnegative",
  ADD CONSTRAINT "vybe_stock_balances_capacity_nonnegative"
    CHECK (
      "on_hand_quantity" >= 0
      AND "quarantined_quantity" >= 0
      AND "held_quantity" >= 0
      AND "committed_quantity" >= 0
      AND "quarantined_quantity" + "held_quantity" + "committed_quantity"
        <= "on_hand_quantity"
    );

CREATE TYPE "vybe_stock_reservation_status" AS ENUM (
  'ACTIVE_HOLD',
  'RELEASED',
  'EXPIRED'
);

CREATE TABLE "vybe_stock_reservations" (
  "id" UUID NOT NULL,
  "quote_id" UUID NOT NULL,
  "customer_user_id" UUID NOT NULL,
  "balance_id" UUID NOT NULL,
  "variant_id" UUID NOT NULL,
  "location_id" UUID NOT NULL,
  "quantity" INTEGER NOT NULL,
  "status" "vybe_stock_reservation_status" NOT NULL DEFAULT 'ACTIVE_HOLD',
  "idempotency_key" VARCHAR(128) NOT NULL,
  "request_hash" CHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "vybe_stock_reservations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vybe_stock_reservations_quantity_positive"
    CHECK ("quantity" > 0),
  CONSTRAINT "vybe_stock_reservations_expiry_after_creation"
    CHECK ("expires_at" > "created_at")
);

CREATE UNIQUE INDEX "vybe_stock_reservations_quote_id_key"
  ON "vybe_stock_reservations"("quote_id");
CREATE UNIQUE INDEX "vybe_stock_reservations_customer_idempotency_key"
  ON "vybe_stock_reservations"("customer_user_id", "idempotency_key");
CREATE INDEX "vybe_stock_reservations_status_expiry_idx"
  ON "vybe_stock_reservations"("status", "expires_at");
CREATE INDEX "vybe_stock_reservations_balance_status_idx"
  ON "vybe_stock_reservations"("balance_id", "status");

ALTER TABLE "vybe_stock_reservations"
  ADD CONSTRAINT "vybe_stock_reservations_quote_id_fkey"
    FOREIGN KEY ("quote_id") REFERENCES "vybe_stock_quotes"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "vybe_stock_reservations_customer_user_id_fkey"
    FOREIGN KEY ("customer_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "vybe_stock_reservations_balance_id_fkey"
    FOREIGN KEY ("balance_id") REFERENCES "vybe_stock_balances"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "vybe_stock_reservations_variant_id_fkey"
    FOREIGN KEY ("variant_id") REFERENCES "vybe_sellable_variants"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "vybe_stock_reservations_location_id_fkey"
    FOREIGN KEY ("location_id") REFERENCES "vybe_fulfilment_locations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
