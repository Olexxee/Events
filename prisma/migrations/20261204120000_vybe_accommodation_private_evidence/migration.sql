-- Legacy raw references are no longer the source of truth for accommodation capacity.
-- The application attaches a verified private ledger record in the same transaction
-- as each capacity mutation. Keep the database-level positive-count and allocation
-- ceiling guarantees, but remove the obsolete raw-reference requirement.
ALTER TABLE "vybe_accommodation_room_categories"
  DROP CONSTRAINT "vybe_accommodation_room_categories_capacity_evidence_check",
  ADD CONSTRAINT "vybe_accommodation_room_categories_capacity_evidence_check"
    CHECK (
      "physical_unit_count" IS NULL
      OR "physical_unit_count" > 0
    );

CREATE OR REPLACE FUNCTION vybe_guard_accommodation_physical_capacity_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  overallocated_date DATE;
  allocated_total BIGINT;
BEGIN
  IF NEW."physical_unit_count" IS DISTINCT FROM OLD."physical_unit_count" THEN
    IF NEW."physical_unit_count" IS NULL OR NEW."physical_unit_count" <= 0 THEN
      IF EXISTS (
        SELECT 1
          FROM "vybe_accommodation_allocation_nights" night
          JOIN "vybe_accommodation_allocations" allocation
            ON allocation."id" = night."allocation_id"
           AND allocation."room_category_id" = night."room_category_id"
         WHERE night."room_category_id" = NEW."id"
           AND allocation."status" IN ('ACTIVE', 'PAUSED')
      ) THEN
        RAISE EXCEPTION 'physical room count cannot be cleared while accommodation allocations exist'
          USING ERRCODE = '23514';
      END IF;
    ELSE
      SELECT night."stay_date", SUM(night."allocated_quantity")
        INTO overallocated_date, allocated_total
        FROM "vybe_accommodation_allocation_nights" night
        JOIN "vybe_accommodation_allocations" allocation
          ON allocation."id" = night."allocation_id"
         AND allocation."room_category_id" = night."room_category_id"
       WHERE night."room_category_id" = NEW."id"
         AND allocation."status" IN ('ACTIVE', 'PAUSED')
       GROUP BY night."stay_date"
      HAVING SUM(night."allocated_quantity") > NEW."physical_unit_count"
       ORDER BY night."stay_date"
       LIMIT 1;

      IF overallocated_date IS NOT NULL THEN
        RAISE EXCEPTION 'physical room count is below existing allocation total for stay date %', overallocated_date
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


-- Application writes now persist verified evidence only in the shared ledger.
-- The legacy compatibility columns must permit NULL for new allocation records.
ALTER TABLE "vybe_accommodation_allocations"
  ALTER COLUMN "evidence_reference" DROP NOT NULL;

ALTER TABLE "vybe_accommodation_allocation_adjustments"
  ALTER COLUMN "evidence_reference" DROP NOT NULL;
