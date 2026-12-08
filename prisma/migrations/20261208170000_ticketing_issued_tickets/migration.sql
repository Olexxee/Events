CREATE TYPE "issued_ticket_status" AS ENUM ('ACTIVE', 'REVOKED');

ALTER TABLE "ticket_holds"
  ADD COLUMN "consumed_at" TIMESTAMPTZ(6),
  ADD COLUMN "consumption_reference" VARCHAR(180);

CREATE UNIQUE INDEX "ticket_holds_consumption_reference_key"
  ON "ticket_holds"("consumption_reference");

CREATE TABLE "issued_tickets" (
  "id" UUID NOT NULL,
  "public_reference" VARCHAR(64) NOT NULL,
  "event_id" UUID NOT NULL,
  "ticket_type_id" UUID NOT NULL,
  "hold_id" UUID NOT NULL,
  "hold_line_id" UUID NOT NULL,
  "holder_user_id" UUID NOT NULL,
  "commerce_order_reference" VARCHAR(160) NOT NULL,
  "commerce_reservation_reference" VARCHAR(180) NOT NULL,
  "commerce_order_item_reference" VARCHAR(180) NOT NULL,
  "unit_number" INTEGER NOT NULL,
  "ticket_type_version" INTEGER NOT NULL,
  "ticket_name_snapshot" VARCHAR(120) NOT NULL,
  "ticket_description_snapshot" VARCHAR(2000),
  "admission_class_snapshot" VARCHAR(120),
  "benefits_snapshot" JSONB NOT NULL DEFAULT '[]',
  "unit_price_minor" BIGINT NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "credential_key_version" INTEGER NOT NULL,
  "status" "issued_ticket_status" NOT NULL DEFAULT 'ACTIVE',
  "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMPTZ(6),
  "revocation_reason" VARCHAR(500),
  CONSTRAINT "issued_tickets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "issued_tickets_unit_number_check" CHECK ("unit_number" > 0),
  CONSTRAINT "issued_tickets_ticket_type_version_check" CHECK ("ticket_type_version" > 0),
  CONSTRAINT "issued_tickets_unit_price_minor_check" CHECK ("unit_price_minor" >= 0),
  CONSTRAINT "issued_tickets_credential_key_version_check" CHECK ("credential_key_version" > 0),
  CONSTRAINT "issued_tickets_revocation_state_check" CHECK (
    ("status" = 'ACTIVE' AND "revoked_at" IS NULL AND "revocation_reason" IS NULL)
    OR ("status" = 'REVOKED' AND "revoked_at" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "issued_tickets_public_reference_key"
  ON "issued_tickets"("public_reference");
CREATE UNIQUE INDEX "issued_tickets_hold_line_id_unit_number_key"
  ON "issued_tickets"("hold_line_id", "unit_number");
CREATE UNIQUE INDEX "issued_tickets_commerce_order_item_reference_unit_number_key"
  ON "issued_tickets"("commerce_order_item_reference", "unit_number");
CREATE INDEX "issued_tickets_event_id_status_issued_at_idx"
  ON "issued_tickets"("event_id", "status", "issued_at");
CREATE INDEX "issued_tickets_holder_user_id_issued_at_idx"
  ON "issued_tickets"("holder_user_id", "issued_at");
CREATE INDEX "issued_tickets_hold_id_idx"
  ON "issued_tickets"("hold_id");

ALTER TABLE "issued_tickets"
  ADD CONSTRAINT "issued_tickets_event_id_fkey"
    FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "issued_tickets_ticket_type_id_fkey"
    FOREIGN KEY ("ticket_type_id") REFERENCES "ticket_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "issued_tickets_hold_id_fkey"
    FOREIGN KEY ("hold_id") REFERENCES "ticket_holds"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "issued_tickets_hold_line_id_fkey"
    FOREIGN KEY ("hold_line_id") REFERENCES "ticket_hold_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "issued_tickets_holder_user_id_fkey"
    FOREIGN KEY ("holder_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
