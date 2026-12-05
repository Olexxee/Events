CREATE TYPE "commerce_domain" AS ENUM ('TICKETING', 'VYBE');
CREATE TYPE "commerce_order_status" AS ENUM (
  'CREATED', 'RESERVING', 'RESERVED', 'FULFILMENT_PENDING', 'CONFIRMED',
  'COMPENSATING', 'PARTIALLY_FULFILLED', 'FAILED', 'CANCELLED', 'EXPIRED'
);
CREATE TYPE "commerce_order_item_status" AS ENUM (
  'PENDING_RESERVATION', 'RESERVED', 'FULFILMENT_PENDING', 'FULFILLED', 'RELEASED', 'FAILED'
);
CREATE TYPE "commerce_reservation_source_type" AS ENUM (
  'EVENT', 'QUANTITY_POOL', 'CAPACITY_SESSION', 'EXCLUSIVE_RESOURCE'
);
CREATE TYPE "commerce_reservation_status" AS ENUM (
  'PENDING', 'RESERVING', 'RESERVED', 'RELEASE_REQUESTED', 'RELEASED',
  'CONSUMPTION_REQUESTED', 'CONSUMED', 'EXPIRED', 'FAILED', 'COMPENSATION_REQUIRED'
);
CREATE TYPE "commerce_saga_command_type" AS ENUM ('RESERVE', 'RELEASE', 'FULFIL', 'RECONCILE', 'EXPIRE');
CREATE TYPE "commerce_saga_command_status" AS ENUM ('PENDING', 'PROCESSING', 'RETRY', 'COMPLETED', 'DEAD_LETTER');
CREATE TYPE "commerce_pricing_unit" AS ENUM ('TICKET', 'ITEM', 'SESSION', 'RESOURCE');

CREATE TABLE "commerce_orders" (
  "id" UUID NOT NULL,
  "public_reference" VARCHAR(32) NOT NULL,
  "customer_user_id" UUID NOT NULL,
  "status" "commerce_order_status" NOT NULL DEFAULT 'CREATED',
  "idempotency_key" VARCHAR(128) NOT NULL,
  "request_hash" CHAR(64) NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'NGN',
  "subtotal_minor" BIGINT,
  "total_minor" BIGINT,
  "expires_at" TIMESTAMPTZ(6),
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "confirmed_at" TIMESTAMPTZ(6),
  "cancelled_at" TIMESTAMPTZ(6),
  "completed_at" TIMESTAMPTZ(6),
  CONSTRAINT "commerce_orders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_orders_customer_user_id_fkey" FOREIGN KEY ("customer_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "commerce_orders_subtotal_nonnegative_check" CHECK ("subtotal_minor" IS NULL OR "subtotal_minor" >= 0),
  CONSTRAINT "commerce_orders_total_nonnegative_check" CHECK ("total_minor" IS NULL OR "total_minor" >= 0),
  CONSTRAINT "commerce_orders_totals_match_check" CHECK (("subtotal_minor" IS NULL AND "total_minor" IS NULL) OR ("subtotal_minor" IS NOT NULL AND "total_minor" = "subtotal_minor")),
  CONSTRAINT "commerce_orders_currency_ngn_check" CHECK ("currency" = 'NGN'),
  CONSTRAINT "commerce_orders_version_positive_check" CHECK ("version" > 0)
);
CREATE UNIQUE INDEX "commerce_orders_public_reference_key" ON "commerce_orders"("public_reference");
CREATE UNIQUE INDEX "commerce_orders_customer_idempotency_key" ON "commerce_orders"("customer_user_id", "idempotency_key");
CREATE INDEX "commerce_orders_customer_history_idx" ON "commerce_orders"("customer_user_id", "created_at" DESC, "id" DESC);
CREATE INDEX "commerce_orders_status_expiry_idx" ON "commerce_orders"("status", "expires_at");

CREATE TABLE "commerce_reservation_groups" (
  "id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "domain" "commerce_domain" NOT NULL,
  "source_type" "commerce_reservation_source_type" NOT NULL,
  "source_reference" VARCHAR(180) NOT NULL,
  "source_hold_reference" VARCHAR(180),
  "idempotency_key" VARCHAR(160) NOT NULL,
  "status" "commerce_reservation_status" NOT NULL DEFAULT 'PENDING',
  "expires_at" TIMESTAMPTZ(6),
  "last_error_code" VARCHAR(100),
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_reservation_groups_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_reservation_groups_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "commerce_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "commerce_reservation_groups_version_positive_check" CHECK ("version" > 0),
  CONSTRAINT "commerce_reservation_groups_domain_source_check" CHECK (
    ("domain" = 'TICKETING' AND "source_type" = 'EVENT') OR
    ("domain" = 'VYBE' AND "source_type" IN ('QUANTITY_POOL', 'CAPACITY_SESSION', 'EXCLUSIVE_RESOURCE'))
  )
);
CREATE UNIQUE INDEX "commerce_reservation_groups_idempotency_key" ON "commerce_reservation_groups"("idempotency_key");
CREATE UNIQUE INDEX "commerce_reservation_groups_order_source_key" ON "commerce_reservation_groups"("order_id", "domain", "source_type", "source_reference");
CREATE UNIQUE INDEX "commerce_reservation_groups_domain_hold_key" ON "commerce_reservation_groups"("domain", "source_hold_reference") WHERE "source_hold_reference" IS NOT NULL;
CREATE INDEX "commerce_reservation_groups_order_status_idx" ON "commerce_reservation_groups"("order_id", "status");
CREATE INDEX "commerce_reservation_groups_status_expiry_idx" ON "commerce_reservation_groups"("status", "expires_at");

CREATE TABLE "commerce_order_items" (
  "id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "reservation_group_id" UUID NOT NULL,
  "line_number" INTEGER NOT NULL,
  "domain" "commerce_domain" NOT NULL,
  "sellable_type" VARCHAR(60) NOT NULL,
  "source_reference" VARCHAR(180) NOT NULL,
  "source_version" INTEGER,
  "title_snapshot" VARCHAR(180) NOT NULL,
  "item_snapshot" JSONB NOT NULL,
  "quantity" INTEGER NOT NULL,
  "pricing_unit" "commerce_pricing_unit" NOT NULL,
  "quote_reference" VARCHAR(180),
  "quote_snapshot" JSONB,
  "unit_amount_minor" BIGINT,
  "line_amount_minor" BIGINT,
  "currency" CHAR(3) NOT NULL DEFAULT 'NGN',
  "status" "commerce_order_item_status" NOT NULL DEFAULT 'PENDING_RESERVATION',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_order_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "commerce_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "commerce_order_items_reservation_group_id_fkey" FOREIGN KEY ("reservation_group_id") REFERENCES "commerce_reservation_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "commerce_order_items_quantity_positive_check" CHECK ("quantity" > 0),
  CONSTRAINT "commerce_order_items_amounts_nonnegative_check" CHECK (
    ("unit_amount_minor" IS NULL OR "unit_amount_minor" >= 0) AND
    ("line_amount_minor" IS NULL OR "line_amount_minor" >= 0)
  ),
  CONSTRAINT "commerce_order_items_amounts_paired_check" CHECK (
    ("unit_amount_minor" IS NULL AND "line_amount_minor" IS NULL) OR
    ("unit_amount_minor" IS NOT NULL AND "line_amount_minor" IS NOT NULL)
  ),
  CONSTRAINT "commerce_order_items_line_total_check" CHECK (
    "line_amount_minor" IS NULL OR
    "line_amount_minor"::NUMERIC = "unit_amount_minor"::NUMERIC * "quantity"::NUMERIC
  ),
  CONSTRAINT "commerce_order_items_currency_ngn_check" CHECK ("currency" = 'NGN')
);
CREATE UNIQUE INDEX "commerce_order_items_order_line_key" ON "commerce_order_items"("order_id", "line_number");
CREATE INDEX "commerce_order_items_order_status_line_idx" ON "commerce_order_items"("order_id", "status", "line_number");
CREATE INDEX "commerce_order_items_group_status_idx" ON "commerce_order_items"("reservation_group_id", "status");

CREATE TABLE "commerce_saga_commands" (
  "id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "reservation_group_id" UUID,
  "command_type" "commerce_saga_command_type" NOT NULL,
  "idempotency_key" VARCHAR(180) NOT NULL,
  "status" "commerce_saga_command_status" NOT NULL DEFAULT 'PENDING',
  "payload" JSONB NOT NULL,
  "result_snapshot" JSONB,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 8,
  "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lease_token" UUID,
  "lease_expires_at" TIMESTAMPTZ(6),
  "last_error_code" VARCHAR(100),
  "completed_at" TIMESTAMPTZ(6),
  "failed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_saga_commands_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_saga_commands_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "commerce_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "commerce_saga_commands_reservation_group_id_fkey" FOREIGN KEY ("reservation_group_id") REFERENCES "commerce_reservation_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "commerce_saga_commands_attempts_check" CHECK ("attempts" >= 0 AND "max_attempts" > 0 AND "attempts" <= "max_attempts"),
  CONSTRAINT "commerce_saga_commands_lease_pair_check" CHECK (("lease_token" IS NULL) = ("lease_expires_at" IS NULL))
);
CREATE UNIQUE INDEX "commerce_saga_commands_idempotency_key" ON "commerce_saga_commands"("idempotency_key");
CREATE INDEX "commerce_saga_commands_claim_idx" ON "commerce_saga_commands"("status", "available_at", "created_at");
CREATE INDEX "commerce_saga_commands_reclaim_idx" ON "commerce_saga_commands"("status", "lease_expires_at");
CREATE INDEX "commerce_saga_commands_order_created_idx" ON "commerce_saga_commands"("order_id", "created_at");
CREATE INDEX "commerce_saga_commands_group_status_idx" ON "commerce_saga_commands"("reservation_group_id", "status");

CREATE TABLE "commerce_order_transitions" (
  "id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "from_status" "commerce_order_status",
  "to_status" "commerce_order_status" NOT NULL,
  "reason_code" VARCHAR(100) NOT NULL,
  "actor_type" VARCHAR(40) NOT NULL,
  "actor_id" VARCHAR(180),
  "request_id" VARCHAR(100),
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "commerce_order_transitions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_order_transitions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "commerce_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "commerce_order_transitions_order_history_idx" ON "commerce_order_transitions"("order_id", "occurred_at", "id");
CREATE INDEX "commerce_order_transitions_status_time_idx" ON "commerce_order_transitions"("to_status", "occurred_at");
