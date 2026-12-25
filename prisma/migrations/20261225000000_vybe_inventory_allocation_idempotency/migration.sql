ALTER TABLE "vybe_inventory_allocations"
  ADD COLUMN "idempotency_key" VARCHAR(128),
  ADD COLUMN "request_hash" CHAR(64),
  ADD COLUMN "resulting_allocated_quantity" INTEGER;

CREATE UNIQUE INDEX "vybe_inventory_allocations_pool_actor_idempotency_key"
  ON "vybe_inventory_allocations"("pool_id", "actor_user_id", "idempotency_key");